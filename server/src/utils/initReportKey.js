// Explicit local provisioning. Existing trust registries and keys are never replaced.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {keyDirectory,keyId}=require('../services/Reports/integrity');
function initialize(dir=keyDirectory()) {
  if(process.env.NODE_ENV==='production') throw Error('Use protected deployment provisioning.');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  if(fs.existsSync(path.join(dir,'trust.json'))) throw Error('A trust registry already exists.');
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
  const id=keyId(publicKey);
  fs.writeFileSync(path.join(dir,id+'.pem'),privateKey.export({type:'pkcs8',format:'pem'}),{flag:'wx',mode:0o600});
  fs.writeFileSync(path.join(dir,id+'.pub'),publicKey.export({type:'spki',format:'pem'}),{flag:'wx',mode:0o644});
  fs.writeFileSync(path.join(dir,'trust.json'),JSON.stringify({keys:[{id,status:'ACTIVE'}]},null,2),{flag:'wx',mode:0o600});
  return id;
}
if(require.main===module) console.log('Provisioned local report signing key '+initialize());
module.exports={initialize};

