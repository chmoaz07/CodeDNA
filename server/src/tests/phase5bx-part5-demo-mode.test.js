const { demoModeEnabled, intakeMode, classification, profile, capabilities } = require('../services/Reasoning/automationPolicy');
const { answerPermission } = require('../services/VivaV3/policy');
const { geminiConfiguration } = require('../services/providers/gemini');

const SHOPPULSE_SHA = '085a042e188606c326cc401a654bb82dfdf72541f56e4795238a3f74e4953a56';
const OTHER_SHA = '1111111111111111111111111111111111111111111111111111111111111111';

function demoEnv(overrides = {}) {
  return {
    NODE_ENV: 'development',
    CODEDNA_PROFILE: 'defense',
    CODEDNA_FYP_EXTERNAL: 'enabled',
    CODEDNA_DEMO_MODE: 'enabled',
    CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS: 'enabled',
    CODEDNA_OFFLINE_NETWORK_GUARD: 'disabled',
    CODEDNA_LLM_PROVIDER: 'gemini',
    CODEDNA_REASONING_GEMINI: 'enabled',
    CODEDNA_REASONING_GEMINI_MODEL: 'gemini-3.5-flash-lite',
    CODEDNA_GEMINI_TIER: 'free',
    CODEDNA_EVIDENCE_PROFILE: 'enriched',
    GEMINI_API_KEY: 'placeholder-test-key-only',
    CODEDNA_ALLOW_ORDINARY_AI: 'disabled',
    ...overrides
  };
}

describe('Phase 05B-X Part 5: Demonstration Mode & Generalized Intake', () => {
  test('accepts any valid MERN/MEAN ZIP in demo mode without hardcoded ShopPulse SHA while keeping legacy mode strict', () => {
    const env = demoEnv();
    expect(demoModeEnabled(env)).toBe(true);
    expect(profile(env).demo).toBe(true);
    expect(profile(env).demoMode).toBe(true);

    // Non-ShopPulse ZIP accepted with or without custom roster in demo mode
    expect(intakeMode('demo', { type: 'zip', requestHash: OTHER_SHA }, false, env)).toBe('SYNTHETIC_TEST');
    expect(intakeMode('demo', { type: 'zip', requestHash: OTHER_SHA }, true, env)).toBe('SYNTHETIC_TEST');

    // Public GitHub URL accepted
    expect(intakeMode('public', { type: 'github', requestHash: 'owner/repo' }, false, env)).toBe('PUBLIC_AUTHORIZED');

    // Private ordinary AI remains strictly blocked on free tier
    expect(() => intakeMode('authorized', { type: 'zip', requestHash: OTHER_SHA }, false, env)).toThrow();

    // Auto-fingerprint integrity still enforced at classification time
    const prev = { ...process.env };
    Object.assign(process.env, env);
    try {
      expect(classification({
        automation: { classification: 'SYNTHETIC_TEST' },
        source: { type: 'zip', requestHash: OTHER_SHA },
        result: { sourceIdentity: { archiveHash: OTHER_SHA } }
      }, env)).toBe('SYNTHETIC_TEST');
      expect(classification({
        automation: { classification: 'SYNTHETIC_TEST' },
        source: { type: 'zip', requestHash: OTHER_SHA },
        result: { sourceIdentity: { archiveHash: SHOPPULSE_SHA } }
      }, env)).toBeNull();
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k];
      Object.assign(process.env, prev);
    }

    // Legacy non-demo mode stays strict (requires ShopPulse SHA and no custom roster)
    const legacyEnv = demoEnv({ CODEDNA_DEMO_MODE: 'disabled', CODEDNA_FYP_DEMO_SHA256: SHOPPULSE_SHA });
    expect(demoModeEnabled(legacyEnv)).toBe(false);
    expect(() => intakeMode('demo', { type: 'zip', requestHash: OTHER_SHA }, false, legacyEnv)).toThrow();
    expect(() => intakeMode('demo', { type: 'zip', requestHash: SHOPPULSE_SHA }, true, legacyEnv)).toThrow();
    expect(intakeMode('demo', { type: 'zip', requestHash: SHOPPULSE_SHA }, false, legacyEnv)).toBe('SYNTHETIC_TEST');
  });

  test('disables demo mode when offline guard or production is active and exposes accurate capabilities', () => {
    expect(demoModeEnabled(demoEnv({ CODEDNA_OFFLINE_NETWORK_GUARD: 'enabled' }))).toBe(false);
    expect(demoModeEnabled(demoEnv({ NODE_ENV: 'production' }))).toBe(false);

    const gemCfg = geminiConfiguration(demoEnv());
    expect(gemCfg.evidenceProfile).toBe('enriched');
    expect(gemCfg.ordinaryPermitted).toBe(false);
    expect(gemCfg.tier).toBe('free');

    const caps = capabilities(demoEnv());
    expect(caps.demo).toBe(true);
    expect(caps.demoMode).toBe(true);
    expect(caps.publicFacts).toBe(true);
    expect(caps.ordinary).toBe(false);
  });

  test('allows semantic answer evaluation for independent demo roster participants in demo mode when participant consents', () => {
    const env = demoEnv();
    const record = {
      rosterMember: 'aaaaaaaaaaaaaaaaaaaaaaaa',
      participantLabel: 'Ali Raza (Demo)',
      privacy: { mode: 'SYNTHETIC_TEST', evidenceClass: 'SYNTHETIC_TEST', participantAllowed: true, deferEvaluation: false }
    };
    expect(answerPermission(record, env)).toBe(true);
    // Still blocked if participant declined consent
    expect(answerPermission({ ...record, privacy: { ...record.privacy, participantAllowed: false } }, env)).toBe(false);
    // Still blocked if mode is LOCAL / UNKNOWN
    expect(answerPermission({ ...record, privacy: { ...record.privacy, mode: 'LOCAL', evidenceClass: 'UNKNOWN' } }, env)).toBe(false);
    // Blocked in legacy non-demo mode without deferEvaluation
    expect(answerPermission(record, demoEnv({ CODEDNA_DEMO_MODE: 'disabled' }))).toBe(false);
  });
});
