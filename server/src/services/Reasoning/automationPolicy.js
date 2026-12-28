const { requireViva, syntheticEnabled } = require('../VivaV3/policy');
const { configuration: providerConfiguration, allConfigurations, provider: defaultProvider } = require('../providers/gemini');

const externalEnabled = (env = process.env) => env.NODE_ENV === 'test' && env.CODEDNA_FYP_EXTERNAL === 'enabled' ||
  env.NODE_ENV === 'development' && env.CODEDNA_PROFILE === 'defense' && env.CODEDNA_FYP_EXTERNAL === 'enabled';
const demoModeEnabled = (env = process.env) => env.NODE_ENV !== 'production' &&
  env.CODEDNA_DEMO_MODE === 'enabled' && env.CODEDNA_OFFLINE_NETWORK_GUARD !== 'enabled' && externalEnabled(env);
const ordinaryEnabled = (env = process.env) => providerConfiguration(env).ordinaryPermitted === true;

function demoHashes(env) {
  const hashes=(env.CODEDNA_FYP_DEMO_SHA256 || '').split(',').map(value=>value.trim());
  return hashes.length<=3 && hashes.every(value=>/^[a-f0-9]{64}$/.test(value)) ? hashes : [];
}
const profile = (env = process.env) => ({
  publicFacts: externalEnabled(env),
  demo: externalEnabled(env) && syntheticEnabled(env) && (demoModeEnabled(env) || demoHashes(env).length > 0),
  demoMode: demoModeEnabled(env)
});

function capabilities(env = process.env, activeProvider = defaultProvider) {
  const config = providerConfiguration(env);
  const status = env === process.env && activeProvider?.status ? activeProvider.status() : {
    state: config.enabled ? 'CONFIGURED_UNVERIFIED' : 'DISABLED',
    model: config.model,
    provider: config.provider,
    enabled: config.enabled,
    tier: config.tier,
    ordinaryPermitted: config.ordinaryPermitted,
    lastErrorCode: null,
    reason: config.reason || null,
    keyFormatWarning: config.keyFormatWarning || false
  };
  const modes = profile(env);
  const all = env === process.env ? allConfigurations(env) : null;
  const telemetry = env === process.env && typeof activeProvider?.telemetry === 'function' ? activeProvider.telemetry(env) : null;
  return {
    ...modes,
    ordinary: ordinaryEnabled(env),
    provider: status,
    ...(all ? { providers: { active: all.active.provider, groq: { enabled: all.groq.enabled, model: all.groq.model, tier: all.groq.tier, zdr: all.groq.zdr, ordinaryPermitted: all.groq.ordinaryPermitted, reason: all.groq.reason },
      gemini: { enabled: all.gemini.enabled, model: all.gemini.model, tier: all.gemini.tier, ordinaryPermitted: all.gemini.ordinaryPermitted, reason: all.gemini.reason },
      local: { enabled: all.local.enabled, model: all.local.model } } } : {}),
    ...(telemetry ? { telemetry } : {}),
    modes: { local: true, ...modes, ordinary: ordinaryEnabled(env) },
    automaticAnswersAvailable: ordinaryEnabled(env) || syntheticEnabled(env)
  };
}

function ordinaryUnavailableMessage(reason) {
  if (reason === 'API_KEY_MISSING') return 'Configure a valid GROQ_API_KEY, GEMINI_API_KEY, or enable a local loopback LLM to run ordinary AI assessment.';
  if (reason === 'PROVIDER_FLAG_DISABLED') return 'Enable CODEDNA_REASONING_GROQ=enabled or CODEDNA_REASONING_GEMINI=enabled with authorized privacy tier, or enable a local loopback LLM.';
  if (reason === 'FREE_TIER_SYNTHETIC_OR_PUBLIC_ONLY') return 'Free/default retention tiers are restricted to public repositories or synthetic demo archives. Enable Groq ZDR/paid tier or paid Gemini alongside CODEDNA_ALLOW_ORDINARY_AI=enabled (or use a local loopback model) for private evaluations.';
  if (reason === 'ORDINARY_AI_OPT_IN_DISABLED') return 'Set CODEDNA_ALLOW_ORDINARY_AI=enabled alongside ZDR/paid tier opt-in (or enable a local loopback LLM) to authorize ordinary private AI evaluation.';
  return 'Ordinary AI project evaluation is unavailable in the current environment configuration.';
}

function intakeMode(choice, source, hasRoster, env = process.env) {
  requireViva(choice === undefined || ['local','public','demo','authorized'].includes(choice),400,'PROCESSING_OPTION','Choose a supported project processing option.');
  if (choice === 'authorized') {
    const config = providerConfiguration(env);
    requireViva(config.ordinaryPermitted, 422, 'ORDINARY_AI_UNAVAILABLE', ordinaryUnavailableMessage(config.reason));
    return 'AUTHORIZED_EVALUATION';
  }
  if (choice === 'public') {
    requireViva(source.type === 'github', 422, 'GITHUB_SOURCE_REQUIRED',
      'Public repository AI analysis requires a public GitHub repository URL. Switch to ZIP for archive uploads.');
    requireViva(profile(env).publicFacts, 422, 'PUBLIC_FACTS_UNAVAILABLE',
      'Public GitHub AI analysis is disabled in the current environment configuration.');
    return 'PUBLIC_AUTHORIZED';
  }
  if (choice === 'demo') {
    requireViva(source.type === 'zip', 422, 'DEMO_SOURCE_REQUIRED',
      'Demonstration ZIP mode only applies to uploaded ZIP archives. Switch to GitHub for public repository URLs.');
    const allowedZip = demoModeEnabled(env)
      ? profile(env).demo
      : (profile(env).demo && demoHashes(env).includes(source.requestHash) && !hasRoster);
    requireViva(allowedZip,
      422, 'DEMO_SOURCE_REQUIRED', demoModeEnabled(env)
        ? 'Upload a valid MERN or MEAN ZIP archive for AI demonstration mode.'
        : 'Choose the configured demonstration ZIP. CodeDNA adds the fictional demo participant.');
    return 'SYNTHETIC_TEST';
  }
  return 'UNKNOWN';
}

function classification(job, env = process.env) {
  const scope = job?.automation?.classification;
  if (scope === 'AUTHORIZED_EVALUATION' && ['zip', 'github'].includes(job?.source?.type) && ordinaryEnabled(env)) {
    return scope;
  }
  if (!externalEnabled(env)) return null;
  if (scope === 'PUBLIC_AUTHORIZED' && job.source.type === 'github') return scope;
  const digest = job.source.requestHash;
  if (scope === 'SYNTHETIC_TEST' && job.source.type === 'zip' && syntheticEnabled(env) &&
      (demoModeEnabled(env) || demoHashes(env).includes(digest)) && job.result?.sourceIdentity?.archiveHash === digest) return scope;
  return null;
}

module.exports = { externalEnabled, demoModeEnabled, ordinaryEnabled, capabilities, ordinaryUnavailableMessage, profile, intakeMode, classification };
