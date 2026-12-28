const fs = require('node:fs');
const {createHash} = require('node:crypto');
const AdmZip = require('adm-zip');
const {reviewable,samples} = require('../tests/fixtures/phase4/viva');

function demoArchive(kind='orders') {
  if(!['orders','booking'].includes(kind))throw Error('Choose orders or booking.');
  const files=kind==='booking'?samples.mean:reviewable;
  const zip=new AdmZip();
  for (const name of Object.keys(files).sort()) {
    zip.addFile(name,Buffer.from(files[name],'utf8'));
    zip.getEntry(name).header.time=new Date(2000,0,1);
  }
  return zip.toBuffer();
}
if (require.main===module) {
  const target=process.argv[2];
  if (!target) throw Error('Provide an output path for the synthetic demo ZIP.');
  const bytes=demoArchive(process.argv[3]);
  fs.writeFileSync(target,bytes,{flag:'wx'});
  console.log('CODEDNA_FYP_DEMO_SHA256='+createHash('sha256').update(bytes).digest('hex'));
}
module.exports={demoArchive};
