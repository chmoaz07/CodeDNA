const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {canonical,hashObject,sign,verify}=require('../services/Reports/integrity');
const {initialize}=require('../utils/initReportKey');
const {supports}=require('../services/Reports/versions');
const payload={reportId:'rpt_'+ 'a'.repeat(24),revision:1,subject:'Synthetic assessment'};
let dir,id,env;
beforeEach(()=>{env=process.env.CODEDNA_REPORT_KEY_DIR;dir=fs.mkdtempSync(path.join(os.tmpdir(),'codedna-unit-sign-'));process.env.CODEDNA_REPORT_KEY_DIR=dir;id=initialize();});
afterEach(()=>{if(env)process.env.CODEDNA_REPORT_KEY_DIR=env;else delete process.env.CODEDNA_REPORT_KEY_DIR;fs.rmSync(dir,{recursive:true,force:true});});
test('RFC 8785 numeric and UTF-8 representation is deterministic',()=>{
 expect(canonical({z:1e-7,a:-0,b:'é'}).toString()).toBe('{"a":0,"b":"é","z":1e-7}');
 expect(hashObject({a:1,b:2})).toBe(hashObject({b:2,a:1}));
 expect(hashObject({a:[1,2]})).not.toBe(hashObject({a:[2,1]}));
});
test.each([NaN,Infinity,undefined,new Date(),String.fromCharCode(0xd800)])('rejects non-interoperable JSON values',v=>expect(()=>canonical({v})).toThrow());
test('valid signatures bind canonical bytes, artifact type, identity and revision',()=>{
 const envelope=sign(payload,'REPORT');expect(verify(payload,envelope,'REPORT')).toBe('VALID');
 for(const p of [{...payload,revision:2},{...payload,subject:'altered'},{...payload,reportId:'other'}])expect(verify(p,envelope,'REPORT')).toBe('INVALID');
 expect(verify(payload,envelope,'PDF_MANIFEST')).toBe('INVALID');
 expect(verify(payload,{...envelope,signature:crypto.randomBytes(64).toString('base64')},'REPORT')).toBe('INVALID');
 expect(verify(payload,{...envelope,keyId:'0'.repeat(64)},'REPORT')).toBe('UNKNOWN_KEY');
});
test('retired key verifies, revoked key identified, missing private key cannot issue',()=>{
 const envelope=sign(payload,'REPORT'),trust=path.join(dir,'trust.json');
 fs.writeFileSync(trust,JSON.stringify({keys:[{id,status:'RETIRED'}]}));expect(verify(payload,envelope,'REPORT')).toBe('VALID');expect(()=>sign(payload,'REPORT')).toThrow();
 fs.writeFileSync(trust,JSON.stringify({keys:[{id,status:'REVOKED'}]}));expect(verify(payload,envelope,'REPORT')).toBe('REVOKED_KEY');
 fs.writeFileSync(trust,JSON.stringify({keys:[{id,status:'ACTIVE'}]}));fs.unlinkSync(path.join(dir,id+'.pem'));
 expect(()=>sign(payload,'REPORT')).toThrow();expect(verify(payload,envelope,'REPORT')).toBe('VALID');
});
test('existing trust registry cannot be provisioned over',()=>expect(()=>initialize()).toThrow());
test('published plan versions resolve explicitly and unsupported versions abstain',()=>{
 expect(supports('plan','codedna.viva/1')).toBe(true);
 expect(supports('plan','codedna.viva-plan/2')).toBe(true);
 expect(supports('plan','codedna.viva-plan/99')).toBe(false);
});
