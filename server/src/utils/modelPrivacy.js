const SENSITIVE_KEY_EXCLUSION = /^(?:totalTokens|promptTokens|completionTokens|promptTokenCount|candidatesTokenCount|totalTokenCount|thoughtsTokenCount|maxOutputTokens|reservedTokens|measuredTokens|tokenBudget|tpmLimit|tpmCurrentWindow|remainingTokens|resetTokensMs|keyId|publicKeyFingerprint|keyPresent|keyFormatWarning|keyLength|sourceEvidence|sourceAccess|sourceReferences|sourceIdentity|snapshotId|projectId|evidenceIds|rawSourceFiles|sourceCodeState)$/i;
const SENSITIVE_KEY_PATTERN = /(?:^authorization$|^proxy-authorization$|^x-api-key$|^api[-_]?key$|^password$|^passwd$|^passphrase$|^secret$|^jwt[-_]?secret$|^session[-_]?secret$|^client[-_]?secret$|^access[-_]?token$|^refresh[-_]?token$|^id[-_]?token$|^bearer$|^cookie$|^set-cookie$|^private[-_]?key$|^signing[-_]?key$|^credential(?:s)?$|^mongo(?:db)?[-_]?uri$|^connection[-_]?string$|^database[-_]?url$|^raw[-_]?source$|^participant[-_]?answer$|^source[-_]?code$)/i;

function redactModelInput(input) {
  return String(input ?? '')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted key]')
    .replace(/\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis|https?):\/\/[^\s"'\\/@]+:[^\s"'\\/@]+@/gi, '[redacted credential URL]@')
    .replace(/\bBearer[ \t]+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/\b(?:AIza[\w-]{20,}|AQ\.[\w.-]{20,}|gsk_[\w-]{20,}|github_pat_[\w]+|gh[pousr]_[\w]+|sk-[\w-]{16,}|AKIA[A-Z0-9]{16})\b/g, '[redacted token]')
    .replace(/\b[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi, '[redacted email]')
    .replace(/((?:api[_-]?key|password|secret|access[_-]?token|refresh[_-]?token|authorization|x-api-key|cookie)(?:\\?["']|\b)\s*[:=]\s*)(\\?["'])([^"'\r\n]*?)(\\?["'])/gi,
      '$1$2[redacted]$4');
}

function redactSensitiveData(value, seen = new WeakSet(), depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactModelInput(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'function') return '[Function]';
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return `[Buffer length=${value.length}]`;
  if (depth > 8) return '[redacted deep]';
  if (typeof value !== 'object') return redactModelInput(String(value));
  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, seen, depth + 1));
  }

  if (typeof Headers !== 'undefined' && value instanceof Headers) {
    const out = {};
    value.forEach((v, k) => {
      out[k] = SENSITIVE_KEY_PATTERN.test(k) ? '[redacted]' : redactModelInput(v);
    });
    return out;
  }

  const out = {};
  if (value instanceof Error) {
    if (value.name) out.name = String(value.name);
    out.message = redactModelInput(value.message || '');
    if (value.code !== undefined) out.code = value.code;
    const status = value.status ?? value.statusCode;
    if (status !== undefined) out.status = status;
    if (value.stack) out.stack = redactModelInput(value.stack);
  }

  for (const key of Object.keys(value)) {
    if (key === '_req' || key === 'res' || key === 'socket' || key === 'agent') continue;
    const prop = value[key];
    if (typeof prop === 'function') continue;
    if (!SENSITIVE_KEY_EXCLUSION.test(key) && SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[redacted]';
    } else if (/^headers$/i.test(key) && prop && typeof prop === 'object') {
      const safeHeaders = {};
      if (typeof prop.forEach === 'function' && typeof prop.get === 'function') {
        prop.forEach((v, hk) => {
          safeHeaders[hk] = SENSITIVE_KEY_PATTERN.test(hk) ? '[redacted]' : redactModelInput(v);
        });
      } else {
        for (const hk of Object.keys(prop)) {
          safeHeaders[hk] = SENSITIVE_KEY_PATTERN.test(hk) ? '[redacted]' : redactSensitiveData(prop[hk], seen, depth + 2);
        }
      }
      out[key] = safeHeaders;
    } else {
      out[key] = redactSensitiveData(prop, seen, depth + 1);
    }
  }
  return out;
}

function sanitizeErrorForLog(err) {
  if (!err || typeof err !== 'object') return redactModelInput(err ?? 'Unknown error');
  return redactSensitiveData(err);
}

module.exports = { redactModelInput, redactSensitiveData, sanitizeErrorForLog };
