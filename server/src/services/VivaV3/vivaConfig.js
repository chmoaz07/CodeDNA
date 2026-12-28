const { DOMAINS } = require('./policy');

const MIN_QUESTIONS = 5;
const MAX_QUESTIONS = 20;
const DEFAULT_QUESTIONS = 10;
const DEFAULT_PROFILE = 'balanced';
const PRESETS = Object.freeze([
  Object.freeze({ id: 'quick', label: 'Quick review', count: 5, limitedScope: true }),
  Object.freeze({ id: 'standard', label: 'Standard viva (recommended)', count: 10, limitedScope: false }),
  Object.freeze({ id: 'detailed', label: 'Detailed viva', count: 15, limitedScope: false }),
  Object.freeze({ id: 'extended', label: 'Extended viva', count: 20, limitedScope: false })
]);
const PROFILES = Object.freeze(['fundamentals', 'balanced', 'technical']);
const PROFILE_LABELS = Object.freeze({
  fundamentals: 'Fundamentals-focused',
  balanced: 'Balanced undergraduate',
  technical: 'Deeper technical'
});

function normalizeVivaConfig(raw = {}, { evidenceLimited = false } = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  if (evidenceLimited) {
    return {
      questionCount: 5,
      difficultyProfile: PROFILES.includes(input.difficultyProfile) ? input.difficultyProfile : DEFAULT_PROFILE,
      limitedScope: true,
      evidenceLimited: true,
      scopeNote: 'Evidence-limited formative review (5 questions; non-standardized and ineligible for full 50:50 grading).'
    };
  }
  const hasCount = input.questionCount !== undefined && input.questionCount !== null && input.questionCount !== '';
  const count = hasCount ? Number(input.questionCount) : DEFAULT_QUESTIONS;
  if (!Number.isInteger(count) || count < MIN_QUESTIONS || count > MAX_QUESTIONS) {
    const err = new Error(`Choose a question count between ${MIN_QUESTIONS} and ${MAX_QUESTIONS}.`);
    err.status = 400;
    err.code = 'INVALID_VIVA_CONFIG';
    throw err;
  }
  const profile = input.difficultyProfile === undefined || input.difficultyProfile === null || input.difficultyProfile === ''
    ? DEFAULT_PROFILE
    : String(input.difficultyProfile).trim().toLowerCase();
  if (!PROFILES.includes(profile)) {
    const err = new Error('Choose a supported difficulty profile (fundamentals, balanced, or technical).');
    err.status = 400;
    err.code = 'INVALID_VIVA_CONFIG';
    throw err;
  }
  const limitedScope = count < DEFAULT_QUESTIONS;
  return {
    questionCount: count,
    difficultyProfile: profile,
    limitedScope,
    evidenceLimited: false,
    scopeNote: limitedScope
      ? `Short-scope examination (${count} questions). Limited length offers narrower coverage than the recommended 10-question undergraduate viva.`
      : count === DEFAULT_QUESTIONS
        ? 'Recommended 10-question undergraduate examination across all 5 developer-understanding domains (max 50 marks).'
        : `Extended ${count}-question examination across all 5 developer-understanding domains (max 50 marks unchanged; extra questions supply additional evidence).`
  };
}

/**
 * Deterministic distribution across DU-01..DU-05 so every domain receives >= 1 question.
 * Example: 5 -> [1,1,1,1,1], 7 -> [2,2,1,1,1], 10 -> [2,2,2,2,2], 15 -> [3,3,3,3,3], 20 -> [4,4,4,4,4].
 */
function domainCountsFor(total = DEFAULT_QUESTIONS) {
  const n = Math.max(MIN_QUESTIONS, Math.min(MAX_QUESTIONS, Number(total) || DEFAULT_QUESTIONS));
  const base = Math.floor(n / DOMAINS.length);
  const rem = n % DOMAINS.length;
  return DOMAINS.reduce((acc, d, i) => {
    acc[d] = base + (i < rem ? 1 : 0);
    return acc;
  }, {});
}

function domainOrderFor(total = DEFAULT_QUESTIONS) {
  const counts = domainCountsFor(total);
  const list = [];
  let seq = 1;
  for (const d of DOMAINS) {
    for (let k = 0; k < counts[d]; k++) {
      list.push({ sequence: seq++, criterionId: d });
    }
  }
  return list;
}

/**
 * Deterministic undergraduate difficulty distribution mapped to the 3 supported tiers:
 * - Standard 10Q balanced (recommended default): 4 FOUNDATIONAL / 5 APPLIED / 1 ANALYTICAL
 * - Evidence-limited / Quick 5Q balanced:       2 FOUNDATIONAL / 2 APPLIED / 1 ANALYTICAL
 * - General 5..20 across fundamentals / balanced / technical profiles.
 */
function difficultyDistributionFor(total = DEFAULT_QUESTIONS, profile = DEFAULT_PROFILE) {
  const n = Math.max(MIN_QUESTIONS, Math.min(MAX_QUESTIONS, Number(total) || DEFAULT_QUESTIONS));
  const p = PROFILES.includes(profile) ? profile : DEFAULT_PROFILE;

  if (n === 10 && p === 'balanced') return { FOUNDATIONAL: 4, APPLIED: 5, ANALYTICAL: 1 };
  if (n === 5 && p === 'balanced') return { FOUNDATIONAL: 2, APPLIED: 2, ANALYTICAL: 1 };
  if (n === 10 && p === 'fundamentals') return { FOUNDATIONAL: 6, APPLIED: 3, ANALYTICAL: 1 };
  if (n === 10 && p === 'technical') return { FOUNDATIONAL: 2, APPLIED: 5, ANALYTICAL: 3 };

  const ratios = p === 'fundamentals'
    ? { f: 0.55, a: 0.35, an: 0.10 }
    : p === 'technical'
      ? { f: 0.20, a: 0.50, an: 0.30 }
      : { f: 0.40, a: 0.48, an: 0.12 };

  let f = Math.max(1, Math.round(n * ratios.f));
  let an = Math.max(1, Math.round(n * ratios.an));
  let a = n - f - an;
  while (a < 1 && f > 1) { f--; a++; }
  while (a < 1 && an > 1) { an--; a++; }
  return { FOUNDATIONAL: f, APPLIED: a, ANALYTICAL: an };
}

function defaultDifficultySequence(total = DEFAULT_QUESTIONS, profile = DEFAULT_PROFILE) {
  const dist = difficultyDistributionFor(total, profile);
  return [
    ...Array(dist.FOUNDATIONAL).fill('FOUNDATIONAL'),
    ...Array(dist.APPLIED).fill('APPLIED'),
    ...Array(dist.ANALYTICAL).fill('ANALYTICAL')
  ];
}

module.exports = {
  MIN_QUESTIONS,
  MAX_QUESTIONS,
  DEFAULT_QUESTIONS,
  DEFAULT_PROFILE,
  PRESETS,
  PROFILES,
  PROFILE_LABELS,
  normalizeVivaConfig,
  domainCountsFor,
  domainOrderFor,
  difficultyDistributionFor,
  defaultDifficultySequence
};
