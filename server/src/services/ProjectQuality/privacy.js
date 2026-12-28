
const { redactModelInput } = require('../../utils/modelPrivacy');

const TOKENS = [
  ['private_key', /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/],
  ['provider_token', /\b(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9_]{22,}|AIza[A-Za-z0-9_-]{35}|AKIA[A-Z0-9]{16})\b/],
  ['database_credentials', /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|redis):\/\/[^\/\s:@]+:[^\/\s@]+@/i]
];

function tokenKind(value) {
  return TOKENS.find(([, pattern]) => pattern.test(value))?.[0] || null;
}

function protectLabel(value) {
  const input = String(value || '');
  if (tokenKind(input)) return '[redacted]';
  return redactModelInput(input).replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 128);
}

function assignedSecret(name, value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 16000) return null;
  const label = String(name).replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!/^(?:apikey|jwtsecret|jwtkey|signingkey|clientsecret|accesstoken|refreshtoken|dbpassword|databasepassword|privatekey|adminpassword|password|secret)$/.test(label)) return null;
  if (/^(?:example|sample|demo|dummy|fake|mock|placeholder|change.?me|replace.?me|test[-_ ]?only|your[-_ ]?|<|\$\{|x{6,})/i.test(value.trim())) return null;
  return 'embedded_sensitive_assignment';
}

module.exports = { tokenKind, assignedSecret, protectLabel };
