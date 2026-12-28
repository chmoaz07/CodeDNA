const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const canonicalize = require('canonicalize');

const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function canonical(value) {
  function check(node, depth) {
    if (depth > 32) throw Error('Excessive JSON nesting');
    if (node === null || typeof node === 'boolean') return;
    if (typeof node === 'number' && Number.isFinite(node)) return;
    if (typeof node === 'string' && !/[\uD800-\uDFFF]/u.test(node)) return;
    if (Array.isArray(node)) {
      for (let i=0;i<node.length;i++) check(node[i], depth+1);
      return;
    }
    if (typeof node === 'object' && Object.getPrototypeOf(node) === Object.prototype) {
      for (const [key,v] of Object.entries(node)) { check(key,depth+1); check(v,depth+1); }
      return;
    }
    throw Error('Unsupported canonical JSON value');
  }
  check(value,0);
  return Buffer.from(canonicalize(value),'utf8');
}
const hashObject = value => digest(canonical(value));
const keyDirectory = () => process.env.CODEDNA_REPORT_KEY_DIR || path.join(process.env.LOCALAPPDATA || os.homedir(),'CodeDNA','report-keys');
const keyId = key => digest(key.export({format:'der',type:'spki'}));
function ring() {
  const dir = keyDirectory();
  const config = JSON.parse(fs.readFileSync(path.join(dir,'trust.json'),'utf8'));
  if (!Array.isArray(config.keys) || config.keys.length > 32 || !config.keys.every(k=>/^[a-f0-9]{64}$/.test(k.id) && ['ACTIVE','RETIRED','REVOKED'].includes(k.status)) ||
      new Set(config.keys.map(k=>k.id)).size !== config.keys.length || config.keys.filter(k=>k.status==='ACTIVE').length>1) throw Error('Invalid trust registry');
  return {dir,keys:config.keys};
}
function sign(payload, artifact) {
  if (process.env.NODE_ENV === 'production') throw Error('Signing unavailable in this deployment');
  const {dir,keys} = ring();
  const active = keys.find(k=>k.status==='ACTIVE');
  if (!active) throw Error('No active signing key');
  const key = crypto.createPrivateKey(fs.readFileSync(path.join(dir,active.id+'.pem')));
  const trusted = crypto.createPublicKey(fs.readFileSync(path.join(dir,active.id+'.pub')));
  if (key.asymmetricKeyType !== 'ed25519' || keyId(crypto.createPublicKey(key)) !== active.id || keyId(trusted)!==active.id) throw Error('Signing key mismatch');
  const meta={schema:'codedna.signature/1',artifact,algorithm:'Ed25519',canonicalization:'RFC8785',keyId:active.id,
    reportId:payload.reportId,revision:payload.revision,digest:hashObject(payload)};
  return {...meta,signature:crypto.sign(null,canonical(meta),key).toString('base64')};
}
function verify(payload,envelope,artifact) {
  try {
    const {signature,...meta}=envelope;
    if (Object.keys(meta).length!==8 || meta.artifact!==artifact || meta.schema!=='codedna.signature/1' || meta.algorithm!=='Ed25519' ||
        meta.canonicalization!=='RFC8785' || meta.reportId!==payload.reportId || meta.revision!==payload.revision ||
        meta.digest!==hashObject(payload) || typeof signature!=='string' || !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return 'INVALID';
    if(Buffer.from(signature,'base64').toString('base64')!==signature) return 'INVALID';
    const {dir,keys}=ring();
    const entry=keys.find(k=>k.id===meta.keyId);
    if (!entry) return 'UNKNOWN_KEY';
    const key=crypto.createPublicKey(fs.readFileSync(path.join(dir,entry.id+'.pub')));
    if(key.asymmetricKeyType!=='ed25519'||keyId(key)!==entry.id || !crypto.verify(null,canonical(meta),key,Buffer.from(signature,'base64'))) return 'INVALID';
    return entry.status==='REVOKED'?'REVOKED_KEY':'VALID';
  } catch { return 'UNVERIFIABLE'; }
}
module.exports={canonical,digest,hashObject,keyId,keyDirectory,sign,verify};

