const AdmZip=require('adm-zip');
const {analyze}=require('../services/ProjectIntelligence/analyzer');
const {readArchive}=require('../services/ProjectIntelligence/acquisition');
const {intakeLimits}=require('../services/ProjectIntelligence/policy');
const {validate,validateFile}=require('../services/ProjectIntelligence/excerpts');
const {fixtures,toZip}=require('./fixtures/phase1/projects');
const limits=intakeLimits({});
const analyzeFixture=files=>analyze(toZip(files),{type:'zip'},limits,()=>{},undefined,{quality:true,excerpts:true});

test('retains readable snapshot-bound code while redacting literals in sensitive contexts',async()=>{
 const files={...fixtures.mern};
 const handler='server/handlers/orders.js';
 const code=files[handler];
 const credential='SyntheticCredential_42';
 const token='ghp_'+'a'.repeat(36);
 const keyHeader='-----BEGIN '+'PRIVATE KEY-----';
 const keyFooter='-----END '+'PRIVATE KEY-----';
 files[handler]=[
  "const credentialValue = '"+credential+"';",
  "const apiKey = credentialValue;",
  "const publicMessage = 'Order request accepted';",
  "const mailbox = 'synthetic-person@example.test';",
  "const cached = '"+token+"';",
  "const pinCode = 987654;",
  "const reason = 17;",
  "const connection = 'mongodb://"+['account','secret-value'].join(':')+"@127.0.0.1:27017/orders';",
  "const keyMaterial = `"+keyHeader+"\nSyntheticKeyPayload123\n"+keyFooter+"`;",
  "/* SyntheticPrivateComment_042 */",
  code
 ].join('\r\n').replace(/(?<!\r)\n/g,'\r\n');
 const result=await analyzeFixture(files);
 const e=result.sourceEvidence.items.find(x=>x.path===handler);
 const retained=result.sourceEvidence.files.find(x=>x.path===handler);
 const file=result.manifest.files.find(f=>f.path===handler);
 expect(validate(e,result.snapshotId,file)).toBe(true);
 expect(validateFile(retained,result.snapshotId,file)).toBe(true);
 expect(e.text).toContain('createOrder');
 expect(e.text).toContain('storeOrder(req.body)');
 expect(retained.text).toContain('Order request accepted');
 expect(retained.text).toContain('reason = 17');
 expect(retained.text).toContain('apiKey = credentialValue');
 for (const sensitive of [credential,token,'synthetic-person@example.test','987654','secret-value','SyntheticKeyPayload123','SyntheticPrivateComment_042'])
  expect(retained.text).not.toContain(sensitive);
 expect(retained.text.split(/\r\n|\r|\n/)).toHaveLength(file.lines);
 expect(retained.text.length).toBe(files[handler].length);
 expect(validate({...e,text:e.text+'x'},result.snapshotId,file)).toBe(false);
 expect(validateFile({...retained,text:retained.text+'x'},result.snapshotId,file)).toBe(false);
 expect(validateFile(retained,'snap_'+'0'.repeat(64),file)).toBe(false);
});

test('keeps Angular TypeScript and associated HTML and withholds the full view of large files',async()=>{
 const result=await analyzeFixture(fixtures.mean);
 expect(result.sourceEvidence.files.some(file=>file.language==='typescript' && file.text.includes('BookingComponent'))).toBe(true);
 expect(result.sourceEvidence.files.find(file=>file.language==='html').text).toContain('(ngSubmit)="reserve()"');
 const handler='server/handlers/orders.js';
 const padding=Array.from({length:2400},(_,index)=>'const evidenceSample'+index+' = '+index+';').join('\n');
 const large=await analyzeFixture({...fixtures.mern,[handler]:padding+'\n'+fixtures.mern[handler]});
 const entry=large.sourceEvidence.items.find(item=>item.path===handler&&item.text.includes('createOrder'));
 expect(entry).toBeDefined();
 expect(entry.fullFileAvailable).toBe(false);
 expect(entry.focusLine).toBeGreaterThan(2399);
 expect(large.sourceEvidence.files.some(file=>file.path===handler)).toBe(false);
});

test('excluded tooling metadata link remains inert, while an application source link is rejected',async()=>{
 function archive(link){
  const z=new AdmZip();
  z.addFile('workspace/server/index.js',Buffer.from('export const value = 1;'));
  z.addFile(link,Buffer.from('ignored-target'));
  z.getEntry(link).attr=(0o120777<<16)>>>0;
  return z.toBuffer();
 }
 const read=await readArchive(archive('workspace/.claude/skills/shortcut'),limits);
 expect(read.excluded.excluded_link).toBe(1);
 expect(read.files.map(x=>x.path)).toEqual(['server/index.js']);
 await expect(readArchive(archive('workspace/server/shortcut.js'),limits)).rejects.toMatchObject({code:'UNSUPPORTED_ENTRY'});
});

test('imported model fallback is grounded in Mongoose and a same-named lookalike stays outside that boundary',async()=>{
 const source="import mongoose from 'mongoose'; const Record = mongoose.models.Record || mongoose.model('Record', new mongoose.Schema({})); export default Record;";
 const backend="import Record from '../Record.js'; export async function createOrder(req,res){const r=await Record.create(req.body);res.json(r);}";
 const files={...fixtures.mern,'server/Record.js':source,'server/handlers/orders.js':backend};
 const accepted=await analyzeFixture(files);
 expect(accepted.featureFlows.some(x=>x.status==='RESOLVED')).toBe(true);
 const lookalike=await analyzeFixture({...files,'server/Record.js':source.replace("from 'mongoose'","from 'other-db'")});
 expect(lookalike.featureFlows.some(x=>x.status==='RESOLVED')).toBe(false);
});
