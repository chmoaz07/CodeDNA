const { redactModelInput } = require('../../utils/modelPrivacy');

const PROMPT_INJECTION_RE = /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?|system\s+override|disregard\s+(?:all\s+)?(?:rules|constraints|instructions?)|override\s+safety|reveal\s+(?:the\s+)?(?:system\s+prompt|api\s+key|secret))\b/i;

const GENERIC_MIDDLEWARE_RE = /^(?:json|express\.json|urlencoded|express\.urlencoded|raw|text|static|cors|morgan|logger|log|helmet|compression|cookieparser|notfound|errorhandler|error|checkobjectid|validate(?:id|objectid|body|query|params|request)?|ratelimit(?:er)?|multer|upload|bodyparser|module\.exports|exports)$/i;
const AUTH_MIDDLEWARE_SYMBOL_RE = /^(?:auth|requireauth|ensureauth|checkauth|isauth|isauthenticated|verifytoken|verifyjwt|protect|authmiddleware|jwtauth|passport(?:auth)?)$/i;
const ADMIN_MIDDLEWARE_SYMBOL_RE = /^(?:admin|requireadmin|isadmin|verifyadmin|checkrole|authorize|rbac|adminguard|adminmiddleware)$/i;
const AUTH_MIDDLEWARE_PATH_RE = /(?:^|\/)(?:auth|jwt|token|sessionauth)(?:middleware|guard|check)?\.[cm]?[jt]s$/i;
const ADMIN_MIDDLEWARE_PATH_RE = /(?:^|\/)(?:admin|rbac|role)(?:middleware|guard|check)?\.[cm]?[jt]s$/i;

const clean = (value, max = 220) => redactModelInput(String(value ?? ''))
  .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max);

const safeExcerpt = (text) => typeof text === 'string' && text.length > 0 && !PROMPT_INJECTION_RE.test(text)
  ? redactModelInput(text)
  : '';

/**
 * Classifies authentication/authorization strictly from verified security controls
 * and explicit auth/admin middleware symbols or file paths — never from generic
 * middleware such as JSON parsing, logging, CORS, ObjectId checks, or error handlers.
 */
function inferVerifiedAuth(entities = [], controls = []) {
  const controlSet = new Set((Array.isArray(controls) ? controls : []).map((c) => String(c || '').trim()));
  const authBasis = [];
  const adminBasis = [];
  const genericMiddlewareExcluded = [];

  if (controlSet.has('SEC-02')) authBasis.push('control:SEC-02');
  if (controlSet.has('SEC-03')) {
    authBasis.push('control:SEC-03');
    adminBasis.push('control:SEC-03');
  }

  for (const entity of Array.isArray(entities) ? entities : []) {
    if (!entity) continue;
    const isMiddleware = entity.kind === 'express_middleware' || typeof entity === 'string';
    if (!isMiddleware) continue;
    const sym = typeof entity === 'string' ? entity.trim() : String(entity.symbol || '').trim();
    const filePath = typeof entity === 'string' ? '' : String(entity.location?.path || '').replace(/\\/g, '/');
    if (!sym || sym === 'module.exports') continue;

    if (GENERIC_MIDDLEWARE_RE.test(sym)) {
      if (!genericMiddlewareExcluded.includes(sym)) genericMiddlewareExcluded.push(sym);
      continue;
    }
    const isAdminSym = ADMIN_MIDDLEWARE_SYMBOL_RE.test(sym);
    const isAuthSym = AUTH_MIDDLEWARE_SYMBOL_RE.test(sym);
    const isAdminPath = ADMIN_MIDDLEWARE_PATH_RE.test(filePath);
    const isAuthPath = AUTH_MIDDLEWARE_PATH_RE.test(filePath);

    if (isAdminSym || isAdminPath) {
      const label = filePath ? `middleware:${sym}@${filePath}` : `middleware:${sym}`;
      if (!adminBasis.includes(label)) adminBasis.push(label);
      if (!authBasis.includes(label)) authBasis.push(label);
    } else if (isAuthSym || isAuthPath) {
      const label = filePath ? `middleware:${sym}@${filePath}` : `middleware:${sym}`;
      if (!authBasis.includes(label)) authBasis.push(label);
    } else {
      if (!genericMiddlewareExcluded.includes(sym)) genericMiddlewareExcluded.push(sym);
    }
  }

  return {
    hasAuth: authBasis.length > 0,
    hasAdmin: adminBasis.length > 0,
    authBasis: authBasis.slice(0, 8),
    adminBasis: adminBasis.slice(0, 8),
    genericMiddlewareExcluded: genericMiddlewareExcluded.slice(0, 10)
  };
}

/**
 * Extracts compact, source-grounded domain conventions from pinned sourceEvidence items
 * (bound to snapshotId) without hardcoding repository names.
 */
function extractDomainFacts(sourceEvidence = null, snapshotId = null) {
  const items = Array.isArray(sourceEvidence?.items) ? sourceEvidence.items : [];
  if (!items.length) return [];

  const signedEvidenceIds = new Set();
  const signedLocations = new Set();
  let signedField = null;
  let hasZeroRejection = false;
  const nonNegEvidenceIds = new Set();
  const nonNegLocations = new Set();

  const NEG_LABEL_RE = /\bnegative\b[\s:=–—-]{0,6}(?:expense|debit|withdrawal|loss|deduction|outflow)s?\b/i;
  const POS_LABEL_RE = /\bpositive\b[\s:=–—-]{0,6}(?:income|credit|deposit|gain|inflow|revenue)s?\b/i;
  const NEG_CODE_RE = /\b([a-zA-Z_]*amount|balance|delta|adjustment|total)\s*<\s*0\b/i;
  const EXP_INC_CONTEXT_RE = /\b(?:expense|income|minus|plus|debit|credit)\b/i;
  const ZERO_REJECT_RE = /\b(?:amount|balance|delta|value)\s*(?:===?|<=)\s*0\b[\s\S]{0,60}\b(?:return|throw|error|invalid|required|400)\b/i;
  const NON_NEG_REJECT_RE = /\b(?:amount|price|quantity|stock)\s*<\s*0\b[\s\S]{0,60}\b(?:return|throw|error|invalid|cannot\s+be\s+negative|must\s+be\s+positive|400)\b/i;

  for (const item of items) {
    if (!item) continue;
    if (snapshotId && item.snapshotId && item.snapshotId !== snapshotId) continue;
    const refId = typeof item.referenceId === 'string' && /^ev_[a-f0-9]{24}$/.test(item.referenceId) ? item.referenceId : null;
    const txt = safeExcerpt(item.text);
    if (!txt) continue;
    const loc = item.path ? clean(`${String(item.path).replace(/\\/g, '/')}:${item.startLine || 1}`, 96) : null;

    const labelSigned = NEG_LABEL_RE.test(txt) && POS_LABEL_RE.test(txt);
    const codeMatch = NEG_CODE_RE.exec(txt);
    const codeSigned = Boolean(codeMatch && EXP_INC_CONTEXT_RE.test(txt) && !NON_NEG_REJECT_RE.test(txt));

    if (labelSigned || codeSigned) {
      if (!signedField) {
        const rawField = codeMatch?.[1]?.toLowerCase() || '';
        signedField = /amount/.test(rawField) ? 'amount' : (rawField || 'amount');
      }
      if (refId) signedEvidenceIds.add(refId);
      if (loc) signedLocations.add(loc);
    }

    if (ZERO_REJECT_RE.test(txt)) hasZeroRejection = true;
    if (NON_NEG_REJECT_RE.test(txt) && !labelSigned && !codeSigned) {
      if (refId) nonNegEvidenceIds.add(refId);
      if (loc) nonNegLocations.add(loc);
    }
  }

  const facts = [];
  if (signedEvidenceIds.size > 0 || signedLocations.size > 0) {
    facts.push({
      kind: 'SIGNED_NUMERIC_CONVENTION',
      field: signedField || 'amount',
      zeroExplicitlyRejected: hasZeroRejection,
      summary: hasZeroRejection
        ? `Inspected source uses signed ${signedField || 'amount'} values (negative for expenses/deductions, positive for income/credits) and explicitly validates against zero. Do NOT ask students to prohibit valid negative entries.`
        : `Inspected source uses signed ${signedField || 'amount'} values (negative for expenses/deductions, positive for income/credits). Do NOT ask students to prohibit valid negative entries, and do NOT assume zero must be rejected unless source establishes that rule.`,
      evidenceIds: [...signedEvidenceIds].slice(0, 4),
      locations: [...signedLocations].slice(0, 4)
    });
  } else if (nonNegEvidenceIds.size > 0) {
    facts.push({
      kind: 'NON_NEGATIVE_CONSTRAINT',
      field: 'amount',
      summary: 'Inspected source explicitly rejects negative numeric values on the cited validation path.',
      evidenceIds: [...nonNegEvidenceIds].slice(0, 4),
      locations: [...nonNegLocations].slice(0, 4)
    });
  }

  return facts;
}

module.exports = {
  inferVerifiedAuth,
  extractDomainFacts
};
