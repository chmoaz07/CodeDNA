if(process.env.CODEDNA_PROFILE!=='defense')require('dotenv').config({ quiet: true });
const {requireProductionConfiguration, requireDefenseConfiguration}=require('./src/config/runtimeSecurity');
async function main(){
  requireProductionConfiguration();
  requireDefenseConfiguration();
  const defense=process.env.CODEDNA_PROFILE==='defense';
  if(defense){
    const {sign,verify}=require('./src/services/Reports/integrity');
    const probe={reportId:'startup-probe',revision:1};
    try{if(verify(probe,sign(probe,'STARTUP'),'STARTUP')!=='VALID')throw Error();}
    catch{throw Error('Provision the defense report signing key before startup.');}
  }
  const connect=require('./src/config/db');
  const jobs=require('./src/services/ProjectIntelligence/jobs');
  await connect().catch(()=>{throw Error('Could not connect to the selected MongoDB database. Check MONGO_URI and server availability.');});
  const port=Number(process.env.PORT||5000);
  const app=require('./src/app');
  const server=defense?app.listen(port,'127.0.0.1'):app.listen(port);
  await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
  jobs.start();
  console.log('CodeDNA v'+require('./package.json').version+' gateway listening on port '+port);
  let shuttingDown=false;
  async function shutdown(code=0){
    if(shuttingDown)return;
    shuttingDown=true;
    const closeServer=new Promise(r=>server.close(r));
    server.closeIdleConnections();
    await jobs.stop();
    await closeServer;
    await connect.disconnectDB();
    process.exit(code);
  }
  process.on('SIGINT',()=>void shutdown());
  process.on('SIGTERM',()=>void shutdown());
  if(process.send){
    process.on('message',m=>{if(m==='stop')void shutdown();});
    process.on('disconnect',()=>void shutdown());
  }
  process.on('unhandledRejection',()=>{console.error('Gateway rejected an operation unexpectedly.');void shutdown(1);});
}
main().catch(e=>{console.error(e.message);process.exit(1);});
