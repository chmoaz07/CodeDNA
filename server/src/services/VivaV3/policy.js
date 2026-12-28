const { randomBytes, createHash } = require('node:crypto');
const { byId, VERSION: RUBRIC } = require('../AssessmentRubric/policy');
const { redactModelInput } = require('../../utils/modelPrivacy');

const VERSION = 'codedna.viva/1';
const RESPONSE_POLICY = 'codedna.viva-answer-privacy/1';
const DOMAINS = Object.keys(byId).filter((id) => id.startsWith('DU-'));
const CORE_COUNT = 10;
const FOLLOWUPS = 3;
const MAX_ANSWER = 4000;
const REQUEST_LIMIT = 30;
const TOKEN_BUDGET = 128_000;
const HANDOFF_MS = 5 * 60_000;
const SESSION_MS = 90 * 60_000;
const LEASE_MS = 40_000;

class VivaError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
function requireViva(condition, status, code, message) {
  if (!condition) throw new VivaError(status, code, message);
}
const secret = (bytes = 32) => randomBytes(bytes).toString('base64url');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const keys = (input, allowed) => Boolean(input && typeof input === 'object' && !Array.isArray(input) &&
  Object.keys(input).every((key) => allowed.includes(key)));
const text = (value, max, min = 1) => typeof value === 'string' && value.trim().length >= min && value.length <= max;
const level = (value) => [0, 1, 2, 3, 4].includes(value);
const id = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
const cleanLocal = (value) => redactModelInput(value).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u202A-\u202E\u2066-\u2069]/g, '').trim();

function participantOrigin(env = process.env) {
  if (env.NODE_ENV === 'production') return null;
  try {
    const url = new URL(env.CODEDNA_VIVA_PARTICIPANT_ORIGIN || 'http://127.0.0.1:5173');
    return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && ['http:', 'https:'].includes(url.protocol) &&
      !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash ? url.origin : null;
  } catch { return null; }
}

const { configuration: providerConfiguration } = require('../providers/gemini');

const syntheticEnabled = env => env.NODE_ENV !== 'production' && env.CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS === 'enabled';
const ordinaryAnswerEnabled = (env = process.env) => providerConfiguration(env).ordinaryPermitted === true;
function answerPermission(record, env = process.env) {
  if (record?.privacy?.participantAllowed !== true) return false;
  if (record.privacy.mode === 'AUTHORIZED_EVALUATION' && record.privacy.evidenceClass === 'AUTHORIZED_EVALUATION') {
    return ordinaryAnswerEnabled(env);
  }
  return record.privacy.mode === 'SYNTHETIC_TEST' && record.privacy.evidenceClass === 'SYNTHETIC_TEST' &&
    (!record.participantLabel || record.participantLabel === 'Synthetic participant' ||
      Boolean(record.rosterMember && (record.privacy.deferEvaluation || (env.CODEDNA_DEMO_MODE === 'enabled' && env.NODE_ENV !== 'production')))) &&
    syntheticEnabled(env);
}
function answerUnavailabilityReason(record, env = process.env) {
  if (answerPermission(record, env)) return null;
  if (record?.privacy?.participantAt && record?.privacy?.participantAllowed === false) return 'PARTICIPANT_DECLINED_AI';
  const cfg = providerConfiguration(env);
  if (record?.privacy?.mode === 'LOCAL' || record?.privacy?.evidenceClass === 'UNKNOWN') {
    return cfg.ordinaryPermitted ? 'SESSION_STARTED_LOCAL_ONLY' : (cfg.reason || 'PROVIDER_DISABLED');
  }
  if (record?.privacy?.mode === 'AUTHORIZED_EVALUATION') {
    if (!cfg.ordinaryPermitted) return cfg.reason || 'ORDINARY_AI_UNAVAILABLE';
    return 'AWAITING_PARTICIPANT_CONSENT';
  }
  if (record?.privacy?.mode === 'SYNTHETIC_TEST') {
    return syntheticEnabled(env) ? (record?.privacy?.participantAllowed ? 'SYNTHETIC_POLICY_MISMATCH' : 'AWAITING_PARTICIPANT_CONSENT') : 'SYNTHETIC_ANSWERS_DISABLED';
  }
  return cfg.reason || 'PROVIDER_UNAVAILABLE';
}
function minimizedAnswer(value) {
  return cleanLocal(value)
    .replace(/[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '[redacted email]')
    .replace(/(?:\+\d{1,3}[\s-]?)?(?:\d[\s()-]?){9,14}\d/g, '[redacted number]')
    .replace(/https?:\/\/[^\s<>]+/gi, '[redacted URL]')
    .slice(0, MAX_ANSWER);
}
module.exports = { VERSION, RESPONSE_POLICY, DOMAINS, CORE_COUNT, FOLLOWUPS, MAX_ANSWER, REQUEST_LIMIT, TOKEN_BUDGET,
  HANDOFF_MS, SESSION_MS, LEASE_MS, RUBRIC, VivaError, requireViva, secret, hash, text, keys, level, id, cleanLocal,
  participantOrigin, syntheticEnabled, ordinaryAnswerEnabled, answerPermission, answerUnavailabilityReason, minimizedAnswer };

