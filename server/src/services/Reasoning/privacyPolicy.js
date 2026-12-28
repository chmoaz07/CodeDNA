const { allowedObservations } = require('./tasks');
const VERSION = 'codedna.provider-privacy/1';
const CLASSIFICATIONS = ['UNKNOWN', 'SYNTHETIC_TEST', 'PUBLIC_AUTHORIZED', 'AUTHORIZED_EVALUATION', 'PRIVATE_CONFIDENTIAL', 'PERSONAL_DATA'];
const EXTERNAL_PERMITTED = ['SYNTHETIC_TEST', 'PUBLIC_AUTHORIZED', 'AUTHORIZED_EVALUATION'];

function permission(classification, consent, enabled, { ordinaryPermitted = true, tier = null, policy = null } = {}) {
  if (!enabled) return { allowed: false, reason: 'PROVIDER_DISABLED' };
  if (!CLASSIFICATIONS.includes(classification) || !EXTERNAL_PERMITTED.includes(classification)) {
    return { allowed: false, reason: 'CLASSIFICATION_RESTRICTED' };
  }
  if (classification === 'AUTHORIZED_EVALUATION' && !ordinaryPermitted) {
    return { allowed: false, reason: (tier === 'free' || policy === 'free') ? 'FREE_TIER_RESTRICTED' : 'ORDINARY_AI_NOT_PERMITTED' };
  }
  return consent === true ? { allowed: true } : { allowed: false, reason: 'AUTHORIZATION_REQUIRED' };
}

function validatePrivacyContext(privacyContext, cfg = {}, task = null) {
  if (!cfg?.enabled) return { allowed: false, reason: 'PROVIDER_DISABLED' };
  if (!privacyContext || typeof privacyContext !== 'object' || Array.isArray(privacyContext)) {
    return { allowed: false, reason: 'PRIVACY_CONTEXT_REQUIRED' };
  }
  if (privacyContext.revoked === true) {
    return { allowed: false, reason: 'AUTHORIZATION_REVOKED' };
  }
  const { classification, consent } = privacyContext;
  if (typeof classification !== 'string' || !CLASSIFICATIONS.includes(classification)) {
    return { allowed: false, reason: 'PRIVACY_CONTEXT_REQUIRED' };
  }
  if (!EXTERNAL_PERMITTED.includes(classification)) {
    return { allowed: false, reason: 'CLASSIFICATION_RESTRICTED' };
  }
  if (['VIVA_ANSWER', 'VIVA_SYNTHESIS'].includes(task) && classification === 'PUBLIC_AUTHORIZED') {
    return { allowed: false, reason: 'PUBLIC_REPO_CANNOT_AUTHORIZE_ANSWERS' };
  }
  if (consent !== true) {
    return { allowed: false, reason: 'AUTHORIZATION_REQUIRED' };
  }
  if (classification === 'AUTHORIZED_EVALUATION' && !cfg.ordinaryPermitted) {
    return { allowed: false, reason: (cfg.tier === 'free' || cfg.policy === 'free') ? 'FREE_TIER_RESTRICTED' : 'ORDINARY_AI_NOT_PERMITTED' };
  }
  return { allowed: true };
}

// Provider receives a precise allowlist of machine facts. Owner-local paths, strings
// from uploaded files, text from source and authorization data stay outside it.
function providerInput(context) {
  return {
    schema: context.schema, task: context.task, criterionId: context.criterionId, stack: context.stack,
    topology: context.topology, coverage: context.coverage, omitted: context.omitted,
    entities: context.entities.map(({ id, kind, status, facts }) => ({ id, kind, status, facts })),
    relationships: context.relationships, flows: context.flows, rules: context.rules,
    findings: context.findings.map(({ id, ruleId, outcome, severity, strength, measurement, evidenceIds }) =>
      ({ id, ruleId, outcome, severity, strength, measurement, evidenceIds })),
    allowedObservations: allowedObservations(context), excerptAvailability: 'UNAVAILABLE'
  };
}
module.exports = { VERSION, CLASSIFICATIONS, EXTERNAL_PERMITTED, permission, validatePrivacyContext, providerInput };

