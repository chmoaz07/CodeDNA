const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const {fork} = require('node:child_process');
const {randomUUID,createHash} = require('node:crypto');
const {parse} = require('dotenv');
const root = path.resolve(__dirname,'..');
const workspace = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0,16);
const dir = path.join(process.env.LOCALAPPDATA || os.homedir(),'CodeDNA','defense',workspace);
const state = path.join(dir,'owner.json');
const command = process.argv[2];
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
function alive(pid){
  if(!Number.isSafeInteger(pid)||pid<1)return false;
  try {process.kill(pid,0);return true;}catch(error){return error.code!=='ESRCH';}
}
async function stop(){
  if(!fs.existsSync(state)){console.log('No tracked CodeDNA supervisor.');return;}
  const owner=read(state);
  if(!alive(owner.pid)){console.log('The tracked supervisor has exited. No process was stopped.');return;}
  if(!/^[a-f0-9-]{36}$/.test(owner.run))throw Error('Invalid supervisor record.');
  fs.writeFileSync(path.join(dir,'stop-'+owner.run),'stop',{mode:0o600});
  for(let i=0;i<60;i++){await pause(250);if(!fs.existsSync(state)||read(state).run!==owner.run){console.log('CodeDNA services stopped.');return;}}
  throw Error('The recorded supervisor did not acknowledge shutdown. No unrelated process was terminated.');
}
const appVersion = require('./package.json').version;
async function free(port){
  const busy = await new Promise((resolve)=>{
    const socket=net.createServer().once('error',()=>resolve(true));
    socket.listen(port,'127.0.0.1',()=>socket.close(()=>resolve(false)));
  });
  if (!busy) return;
  let hint = '';
  try {
    const res = await fetch('http://127.0.0.1:'+port+'/api/health',{signal:AbortSignal.timeout(800)});
    const body = await res.json().catch(()=>null);
    if (body?.version && body.version !== appVersion) {
      hint = ' (responding as v'+body.version+' instead of v'+appVersion+')';
    }
  } catch {}
  throw Error('Loopback port '+port+' is occupied'+hint+'. Run "node server/defense.cjs stop" if a tracked CodeDNA session is active, or configure unused PORT, CLIENT_URL, and CODEDNA_VIVA_PARTICIPANT_ORIGIN values in your defense config.');
}
async function start(){
  const config = process.env.CODEDNA_DEFENSE_CONFIG || path.join(__dirname,'.env.defense');
  if(!fs.existsSync(config))throw Error('Create server/.env.defense from .env.defense.example.');
  const settings = parse(fs.readFileSync(config));
  const env = {
    ...process.env,
    GEMINI_API_KEY:'',
    CODEDNA_REASONING_GEMINI:'disabled',
    CODEDNA_GEMINI_TIER:'free',
    GROQ_API_KEY:'',
    CODEDNA_REASONING_GROQ:'disabled',
    CODEDNA_REASONING_GROQ_MODEL:'openai/gpt-oss-120b',
    CODEDNA_GROQ_TIER:'free',
    CODEDNA_GROQ_ZDR:'disabled',
    CODEDNA_LLM_PROVIDER:'auto',
    CODEDNA_LLM_FALLBACK:'disabled',
    CODEDNA_DEMO_MODE:'disabled',
    CODEDNA_EVIDENCE_PROFILE:'compact',
    CODEDNA_ALLOW_ORDINARY_AI:'disabled',
    CODEDNA_LOCAL_LLM:'disabled',
    CODEDNA_LOCAL_LLM_URL:'',
    CODEDNA_LOCAL_LLM_MODEL:'',
    REDIS_URL:'',
    ...settings,
    NODE_ENV:'development',
    CODEDNA_PROFILE:'defense'
  };
  for(const key of ['JWT_SECRET','MONGO_URI','CLIENT_URL','CODEDNA_VIVA_PARTICIPANT_ORIGIN','CODEDNA_REPORT_KEY_DIR','CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS']){
    if(!Object.hasOwn(settings,key))throw Error('Set '+key+' in the defense configuration.');
  }
  require('./src/config/runtimeSecurity').requireDefenseConfiguration(env);
  if(command==='provision'){
    Object.assign(process.env,env);
    const {initialize}=require('./src/utils/initReportKey');
    if(!fs.existsSync(path.join(env.CODEDNA_REPORT_KEY_DIR,'trust.json')))initialize();
    const m=require('mongoose'),User=require('./src/models/User.model');
    await m.connect(env.MONGO_URI,{serverSelectionTimeoutMS:4500});
    try{
      for(const role of ['evaluator','admin']){
        const email=role+'@defense.example.test';
        if(await User.exists({email})){console.log(role+' account already exists.');continue;}
        const password=require('node:crypto').randomBytes(22).toString('base64url');
        await User.create({name:'Defense '+role,email,password,role});
        console.log(role+' '+email+' '+password);
      }
    }finally{await m.disconnect();}
    return;
  }
  const port=Number(settings.PORT||5000), frontend=Number(new URL(env.CLIENT_URL).port||80);
  if(!Number.isInteger(port)||port<1024||port>65535||frontend<1024||frontend===port)throw Error('Use distinct valid backend and frontend ports above 1023.');
  await Promise.all([free(port),free(frontend)]);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  if(fs.existsSync(state)){
    const old=read(state);
    if(alive(old.pid))throw Error('A tracked CodeDNA supervisor already exists. Stop it first.');
    fs.renameSync(state,path.join(dir,'stale-'+randomUUID()+'.json'));
  }
  const run=randomUUID(),stopFile=path.join(dir,'stop-'+run);
  fs.writeFileSync(state,JSON.stringify({pid:process.pid,run}),{flag:'wx',mode:0o600});
  const children=[];
  let stopping=false,failed=false,poll;
  async function close(exitCode=0){
    if(stopping)return;
    stopping=true;
    clearInterval(poll);
    await Promise.all(children.map(child=>new Promise(resolve=>{
      if(child.exitCode!==null||child.signalCode!==null)return resolve();
      const timeout=setTimeout(()=>{child.kill();resolve();},7000);
      child.once('exit',()=>{clearTimeout(timeout);resolve();});
      if(child.connected)child.send('stop',()=>{});
    })));
    fs.rmSync(stopFile,{force:true});
    if(read(state).run===run)fs.rmSync(state);
    process.exitCode=exitCode;
  }
  function launch(file,args,cwd,extra){
    const child=fork(file,args,{cwd,env:{...env,...extra},stdio:['ignore','inherit','inherit','ipc'],windowsHide:true});
    children.push(child);
    child.on('error',()=>{failed=true;});
    child.on('exit',()=>{failed=true;if(!stopping)void close(1);});
  }
  process.on('SIGINT',()=>void close());
  process.on('SIGTERM',()=>void close());
  poll=setInterval(()=>{if(fs.existsSync(stopFile))void close();},250);
  const backend='http://127.0.0.1:'+port;
  launch(path.join(__dirname,'server.js'),[],__dirname,{PORT:String(port)});
  try{
    async function ready(url,check){
      for(let i=0;i<60;i++){
        if(stopping||failed)throw Error('A CodeDNA server stopped during startup.');
        try{const r=await fetch(url,{signal:AbortSignal.timeout(1200)});if(r.ok&&await check(r))return r;}catch{}
        await pause(300);
      }
      throw Error('Readiness check failed for '+url);
    }
    const database=new URL(env.MONGO_URI).pathname.slice(1);
    const matches=async r=>{const v=await r.json();return v.ready&&v.profile==='defense'&&v.database===database;};
    const healthy=async r=>{const v=await r.json();return v.version===appVersion;};
    await ready(backend+'/api/ready',matches);
    await ready(backend+'/api/health',healthy);
    launch(path.join(__dirname,'src/utils/defenseFrontend.mjs'),[],path.join(root,'client'),{CODEDNA_DEFENSE_BACKEND:backend});
    await ready(env.CLIENT_URL+'/login',async r=>(await r.text()).includes('CodeDNA'));
    await ready(env.CLIENT_URL+'/api/ready',matches);
    await ready(env.CLIENT_URL+'/api/health',healthy);
    console.log('CodeDNA v'+appVersion+' (profile: defense) ready at '+env.CLIENT_URL+'/login using '+database+'.');
    if(!process.argv.includes('--no-open'))require('node:child_process').spawn('rundll32.exe',['url.dll,FileProtocolHandler',env.CLIENT_URL+'/login'],{stdio:'ignore',windowsHide:true}).unref();
  }catch(error){await close(1);throw error;}
}
(command==='stop'?stop():start()).catch(e=>{console.error(e.message);process.exitCode=1;});
