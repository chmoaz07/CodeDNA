const path = require('node:path');
const os = require('node:os');
const { setTimeout: delay } = require('node:timers/promises');
const { getGeminiClient } = require('../../config/gemini.config');
const { CONTEXT_BYTES } = require('../Reasoning/evidenceRetrieval');
const { validatePrivacyContext } = require('../Reasoning/privacyPolicy');
const { GROQ_MODELS, groqConfiguration, callGroqApi, toGroqStrictSchema } = require('./groq');
const { createBudgetGovernor } = require('./budgetGovernor');
const { ProviderError } = require('./geminiErrors');

const isOfflineGuardActive = (env = process.env) => env?.CODEDNA_OFFLINE_NETWORK_GUARD === 'enabled';

const MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash'
];
const LIMITS = Object.freeze({
  concurrency: 2,
  timeoutMs: 12_000,
  retries: 1,
  maxResponseBytes: 12_000,
  maxOutputTokens: 2000,
  maxInputUtf8Bytes: 42_000,
  dailyRequests: 80
});
const TASK_LIMITS = Object.freeze({
  AUTO_REASONING: Object.freeze({ timeoutMs: 14_000, retries: 1, maxOutputTokens: 1200, reasoningEffort: 'low' }),
  PROJECT_UNDERSTANDING: Object.freeze({ timeoutMs: 22_000, retries: 1, maxOutputTokens: 2600, maxResponseBytes: 24_000, reasoningEffort: 'low' }),
  VIVA_PLAN: Object.freeze({ timeoutMs: 32_000, retries: 1, maxOutputTokens: 5200, maxResponseBytes: 42_000, reasoningEffort: 'low' }),
  VIVA_ANSWER: Object.freeze({ timeoutMs: 16_000, retries: 1, maxOutputTokens: 1800, reasoningEffort: 'low' }),
  VIVA_SYNTHESIS: Object.freeze({ timeoutMs: 16_000, retries: 1, maxOutputTokens: 1800, reasoningEffort: 'low' })
});
const PILOT_TASK_LIMITS = Object.freeze({
  AUTO_REASONING: Object.freeze({ timeoutMs: 14_000, retries: 1, maxOutputTokens: 700, reasoningEffort: 'low' }),
  PROJECT_UNDERSTANDING: Object.freeze({ timeoutMs: 22_000, retries: 1, maxOutputTokens: 1500, maxResponseBytes: 24_000, reasoningEffort: 'low' }),
  VIVA_PLAN: Object.freeze({ timeoutMs: 22_000, retries: 1, maxOutputTokens: 1800, maxResponseBytes: 24_000, reasoningEffort: 'low' }),
  VIVA_ANSWER: Object.freeze({ timeoutMs: 16_000, retries: 1, maxOutputTokens: 800, reasoningEffort: 'low' }),
  VIVA_SYNTHESIS: Object.freeze({ timeoutMs: 16_000, retries: 1, maxOutputTokens: 1000, reasoningEffort: 'low' })
});

function clampPositiveInt(candidate, ceiling) {
  const n = Number(candidate);
  const c = Number(ceiling);
  const hasN = Number.isFinite(n) && n > 0;
  const hasC = Number.isFinite(c) && c > 0;
  if (hasN && hasC) return Math.min(Math.floor(n), Math.floor(c));
  if (hasC) return Math.floor(c);
  if (hasN) return Math.floor(n);
  return undefined;
}

function resolveTaskLimits(task, activeTaskLimits = null, fallbackTimeoutMs = LIMITS.timeoutMs) {
  const base = Object.hasOwn(TASK_LIMITS, task)
    ? { ...TASK_LIMITS[task] }
    : { timeoutMs: fallbackTimeoutMs, retries: LIMITS.retries, maxOutputTokens: LIMITS.maxOutputTokens, reasoningEffort: 'low' };
  const layers = Array.isArray(activeTaskLimits) ? activeTaskLimits : [activeTaskLimits];
  for (const layer of layers) {
    const override = layer && Object.hasOwn(layer, task) ? layer[task] : null;
    if (!override || typeof override !== 'object') continue;
    for (const key of ['timeoutMs', 'maxOutputTokens', 'maxResponseBytes']) {
      const clamped = clampPositiveInt(override[key], base[key]);
      if (clamped !== undefined) base[key] = clamped;
    }
    if (Number.isInteger(override.retries) && override.retries >= 0) {
      base.retries = Math.min(base.retries, override.retries);
    }
    if (typeof override.reasoningEffort === 'string' && override.reasoningEffort) {
      base.reasoningEffort = override.reasoningEffort;
    }
  }
  return base;
}

function isLoopbackHttpUrl(value) {
  if (!value || typeof value !== 'string') return false;
  try {
    const parsed = new URL(value.trim());
    const host = parsed.hostname.toLowerCase();
    return ['http:', 'https:'].includes(parsed.protocol) && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host);
  } catch {
    return false;
  }
}

function thinkingConfigForModel(model) {
  if (/^gemini-3\./i.test(model || '')) return { thinkingLevel: 'MINIMAL' };
  if (/^gemini-2\.5/i.test(model || '')) return { thinkingBudget: 0 };
  return null;
}

function localConfiguration(env = process.env) {
  const localUrl = env.CODEDNA_LOCAL_LLM_URL?.trim() || '';
  const localModel = env.CODEDNA_LOCAL_LLM_MODEL?.trim() || 'qwen2.5-coder:7b';
  const enabled = env.NODE_ENV !== 'production' && env.CODEDNA_LOCAL_LLM === 'enabled' && isLoopbackHttpUrl(localUrl);
  return {
    model: localModel,
    enabled,
    provider: 'local-llm',
    generation: 'bounded-json/2',
    policy: 'local-loopback/1',
    tier: 'local',
    zdr: true,
    ordinaryPermitted: enabled,
    keyPresent: false,
    keyFormatWarning: false,
    modelSupported: true,
    localAvailable: enabled,
    localModel,
    rpmLimit: 120,
    tpmLimit: 120_000,
    dailyLimit: 5000,
    reason: env.NODE_ENV === 'production' ? 'PRODUCTION_DISABLED' : enabled ? null : 'PROVIDER_FLAG_DISABLED'
  };
}

function geminiConfiguration(env = process.env) {
  const rawKey = env.GEMINI_API_KEY?.trim() || '';
  const primary = env.CODEDNA_REASONING_GEMINI_MODEL?.trim() || MODELS[0];
  const modelSupported = MODELS.includes(primary);
  const geminiFlag = env.CODEDNA_REASONING_GEMINI === 'enabled';
  const configured = Boolean(rawKey && modelSupported);
  const geminiEnabled = env.NODE_ENV !== 'production' && geminiFlag && configured;
  const tier = env.CODEDNA_GEMINI_TIER?.trim()?.toLowerCase() === 'paid' ? 'paid' : 'free';
  const allowOrdinaryGemini = geminiEnabled && tier === 'paid' && env.CODEDNA_ALLOW_ORDINARY_AI === 'enabled';
  const localCfg = localConfiguration(env);
  const keyFormatWarning = Boolean(rawKey && !/^(?:AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z._-]{20,})$/.test(rawKey));

  let reason = null;
  if (env.NODE_ENV === 'production') reason = 'PRODUCTION_DISABLED';
  else if (!geminiFlag) reason = 'PROVIDER_FLAG_DISABLED';
  else if (!rawKey) reason = 'API_KEY_MISSING';
  else if (!modelSupported) reason = 'UNSUPPORTED_MODEL';
  else if (tier !== 'paid') reason = 'FREE_TIER_SYNTHETIC_OR_PUBLIC_ONLY';
  else if (env.CODEDNA_ALLOW_ORDINARY_AI !== 'enabled') reason = 'ORDINARY_AI_OPT_IN_DISABLED';

  return {
    model: primary,
    enabled: geminiEnabled,
    provider: 'google-gemini',
    generation: 'bounded-json/2',
    policy: allowOrdinaryGemini ? 'paid-non-training/1' : 'nonconfidential/1',
    tier,
    zdr: false,
    ordinaryPermitted: allowOrdinaryGemini,
    keyPresent: Boolean(rawKey),
    keyFormatWarning,
    modelSupported,
    evidenceProfile: env.CODEDNA_EVIDENCE_PROFILE === 'enriched' ? 'enriched' : 'compact',
    localAvailable: localCfg.enabled,
    localModel: localCfg.enabled ? localCfg.localModel : null,
    rpmLimit: Number(env.CODEDNA_GEMINI_RPM) || (tier === 'paid' ? 60 : 12),
    tpmLimit: Number(env.CODEDNA_GEMINI_TPM) || (tier === 'paid' ? 120_000 : 25_000),
    dailyLimit: LIMITS.dailyRequests,
    reason
  };
}

function configuration(env = process.env) {
  const requested = (env.CODEDNA_LLM_PROVIDER || env.CODEDNA_REASONING_PROVIDER || 'auto').trim().toLowerCase();
  const groq = groqConfiguration(env);
  const gemini = geminiConfiguration(env);
  const local = localConfiguration(env);
  const fallbackEnabled = env.CODEDNA_LLM_FALLBACK === 'enabled';
  if (['helium', 'helium-evaluator', 'antigravity-cli'].includes(requested)) {
    return {
      provider: 'retired-cli',
      model: null,
      enabled: false,
      generation: 'retired/1',
      policy: 'retired/1',
      tier: 'retired',
      zdr: false,
      ordinaryPermitted: false,
      fallbackEnabled: false,
      keyPresent: false,
      keyFormatWarning: false,
      modelSupported: false,
      reason: 'PROVIDER_RETIRED'
    };
  }
  if (requested === 'groq') return { ...groq, fallbackEnabled, localAvailable: local.enabled, localModel: local.enabled ? local.localModel : null };
  if (requested === 'gemini') return { ...gemini, fallbackEnabled };
  if (requested === 'local') return { ...local, fallbackEnabled };

  // 'auto': keep legacy preferLocal or enabled Groq/Gemini precedence cleanly
  if (local.enabled && env.CODEDNA_REASONING_PROVIDER?.trim()?.toLowerCase() === 'local') return { ...local, fallbackEnabled };
  if (groq.enabled) return { ...groq, fallbackEnabled, localAvailable: local.enabled, localModel: local.enabled ? local.localModel : null };
  if (gemini.enabled) return { ...gemini, fallbackEnabled };
  if (local.enabled) return { ...local, fallbackEnabled };
  if (env.CODEDNA_REASONING_GROQ === 'enabled' || env.GROQ_API_KEY?.trim()) {
    return { ...groq, fallbackEnabled, localAvailable: local.enabled, localModel: local.enabled ? local.localModel : null };
  }
  return { ...gemini, fallbackEnabled };
}

function allConfigurations(env = process.env) {
  return {
    active: configuration(env),
    groq: groqConfiguration(env),
    gemini: geminiConfiguration(env),
    local: localConfiguration(env)
  };
}

function fallbackConfiguration(primaryCfg, env = process.env) {
  if (env.CODEDNA_LLM_FALLBACK !== 'enabled' || primaryCfg?.provider === 'retired-cli') return null;
  const all = allConfigurations(env);
  if (primaryCfg.provider === 'groq' && all.gemini.enabled) return all.gemini;
  if (primaryCfg.provider === 'google-gemini' && all.groq.enabled) return all.groq;
  return null;
}

function fallbackPermittedForPrivacy(fallbackCfg, privacyContext, task = null, primaryCfg = null, env = process.env) {
  if (primaryCfg?.tier === 'free' && fallbackCfg?.tier === 'paid' && env.CODEDNA_ALLOW_PAID_FALLBACK !== 'enabled') {
    return false;
  }
  return validatePrivacyContext(privacyContext, fallbackCfg, task).allowed;
}

function parseLocalTimeoutMs(env = process.env) {
  const n = Number(env.CODEDNA_LOCAL_LLM_TIMEOUT_MS);
  if (Number.isFinite(n) && n >= 15_000 && n <= 180_000) return Math.round(n);
  return 75_000;
}

async function callLoopbackModel(url, input, env = process.env, fetchImpl = fetch) {
  const endpoint = new URL(url.trim());
  if (!isLoopbackHttpUrl(endpoint.href)) throw new ProviderError('PROVIDER_UNAVAILABLE');
  const target = endpoint.pathname === '/' || !endpoint.pathname
    ? new URL('/v1/chat/completions', endpoint.origin).href
    : endpoint.href;
  const userText = input?.contents?.[0]?.parts?.[0]?.text || '{}';
  const schema = input?.config?.responseJsonSchema || null;
  const schemaEnabled = Boolean(schema && env.CODEDNA_LOCAL_LLM_JSON_SCHEMA !== 'disabled');
  const maxOut = input?.config?.maxOutputTokens ?? 1600;
  const basePayload = {
    model: input.model,
    temperature: input?.config?.temperature ?? 0.2,
    max_tokens: maxOut,
    max_completion_tokens: maxOut,
    messages: [
      { role: 'system', content: input?.config?.systemInstruction || 'Return valid JSON only.' },
      { role: 'user', content: userText }
    ]
  };
  const makeResponseFormat = (useSchema) => useSchema
    ? {
        type: 'json_schema',
        json_schema: {
          name: input?.config?.schemaName || 'codedna_response',
          strict: env.CODEDNA_LOCAL_LLM_STRICT_SCHEMA === 'enabled',
          schema: toGroqStrictSchema(schema)
        }
      }
    : { type: 'json_object' };

  const headers = { 'Content-Type': 'application/json' };
  const localKey = env.CODEDNA_LOCAL_LLM_API_KEY?.trim();
  if (localKey) headers.Authorization = 'Bearer ' + localKey;

  const sendPayload = (useSchema) => fetchImpl(target, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...basePayload, response_format: makeResponseFormat(useSchema) }),
    signal: input?.config?.abortSignal
  });

  let schemaFallbackUsed = false;
  let response = await sendPayload(schemaEnabled);
  // Some local OpenAI-compatible servers (e.g. older Ollama/llama.cpp configs) reject json_schema with 400/422;
  // fall back once cleanly to json_object without infinite retries.
  if (!response.ok && schemaEnabled && [400, 422].includes(response.status)) {
    schemaFallbackUsed = true;
    await input?.config?.onSchemaFallbackRetry?.();
    response = await sendPayload(false);
  }
  if (!response.ok) {
    const err = new Error('Local model HTTP ' + response.status);
    err.status = response.status;
    throw err;
  }
  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content ?? data?.message?.content ?? data?.response ?? '';
  return {
    text: typeof text === 'string' ? text : JSON.stringify(text),
    modelVersion: data?.model || input.model,
    schemaFallbackUsed,
    candidates: [{ finishReason: 'STOP' }],
    usageMetadata: data?.usage ? {
      promptTokenCount: data.usage.prompt_tokens,
      candidatesTokenCount: data.usage.completion_tokens,
      totalTokenCount: data.usage.total_tokens,
      thoughtsIncludedInCandidates: true,
      ...(Number.isSafeInteger(data?.usage?.completion_tokens_details?.reasoning_tokens) &&
        data.usage.completion_tokens_details.reasoning_tokens >= 0
        ? { thoughtsTokenCount: data.usage.completion_tokens_details.reasoning_tokens }
        : {}),
      ...(Number.isSafeInteger(data?.usage?.prompt_tokens_details?.cached_tokens) &&
        data.usage.prompt_tokens_details.cached_tokens >= 0
        ? { cachedContentTokenCount: data.usage.prompt_tokens_details.cached_tokens }
        : {})
    } : {}
  };
}

function diagnostic(response) {
  const usage = {};
  for (const key of ['promptTokenCount', 'candidatesTokenCount', 'totalTokenCount', 'thoughtsTokenCount', 'cachedContentTokenCount', 'toolUsePromptTokenCount']) {
    if (Number.isSafeInteger(response?.usageMetadata?.[key]) && response.usageMetadata[key] >= 0) usage[key] = response.usageMetadata[key];
  }
  if (typeof response?.usageMetadata?.thoughtsIncludedInCandidates === 'boolean') {
    usage.thoughtsIncludedInCandidates = response.usageMetadata.thoughtsIncludedInCandidates;
  }
  const finish = response?.candidates?.[0]?.finishReason;
  return {
    usage,
    returnedModel: /^[a-z0-9./_-]{1,100}$/i.test(response?.modelVersion || '') ? response.modelVersion : null,
    finishReason: /^[A-Z_]{1,32}$/.test(finish || '') ? finish : null
  };
}

function classify(error) {
  if (error instanceof ProviderError) return error;
  const status = Number(error?.status ?? error?.code);
  const upstreamStatus = Number.isInteger(status) && status >= 100 && status <= 599 ? status : null;
  const rawUpstreamCode = error?.error?.status || error?.statusText || (typeof error?.code === 'string' ? error.code : null);
  const upstreamCode = rawUpstreamCode && /^[A-Z0-9_.-]{2,48}$/i.test(String(rawUpstreamCode)) ? String(rawUpstreamCode) : null;
  const meta = {
    ...(upstreamStatus !== null ? { upstreamStatus } : {}),
    ...(upstreamCode ? { upstreamCode } : {})
  };
  if (status === 400 && upstreamCode && ['json_validate_failed', 'output_parse_failed'].includes(String(upstreamCode).toLowerCase())) {
    return new ProviderError('INVALID_JSON', { ...meta, validationReason: 'UPSTREAM_JSON_VALIDATE_FAILED' });
  }
  if ([401, 403].includes(status)) return new ProviderError('AUTHENTICATION', meta);
  if ([400, 404].includes(status)) return new ProviderError('INVALID_MODEL_OR_CONFIGURATION', meta);
  if (status === 429) return new ProviderError('RATE_LIMITED', { ...meta, retryAfterMs: error?.retryAfterMs || null, rateHeaders: error?.rateHeaders || null });
  if ([408, 425, 498].includes(status) || (status >= 500 && status <= 599)) return new ProviderError('TRANSIENT', meta);
  if (['ABORT_ERR', 'AbortError', 'TimeoutError'].includes(error?.name) || error?.code === 'TIMEOUT') return new ProviderError('TIMEOUT', meta);
  if (/API key|PERMISSION_DENIED|UNAUTHENTICATED/i.test(error?.message || '')) return new ProviderError('AUTHENTICATION', meta);
  const netCode = String(error?.cause?.code || error?.code || '');
  if (/^(?:ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|ENETUNREACH|ECONNREFUSED|UND_ERR_)/i.test(netCode) ||
      /fetch failed|network|socket|connect timeout/i.test(error?.message || '')) {
    return new ProviderError('TRANSIENT', { ...meta, networkCode: netCode || null });
  }
  return new ProviderError('PROVIDER_UNAVAILABLE', meta);
}

function experimentalGovernorConfigFromEnv(env = process.env) {
  if (env?.NODE_ENV === 'production') return null;
  const maxRequests = Number.parseInt(env?.CODEDNA_EXPERIMENT_MAX_REQUESTS || '', 10);
  const maxCombinedTokens = Number.parseInt(env?.CODEDNA_EXPERIMENT_MAX_TOKENS || '', 10);
  if (!Number.isInteger(maxRequests) || maxRequests <= 0 || !Number.isInteger(maxCombinedTokens) || maxCombinedTokens <= 0) {
    return null;
  }
  const maxRetriesRaw = env?.CODEDNA_EXPERIMENT_MAX_RETRIES;
  const maxRetries = maxRetriesRaw !== undefined && maxRetriesRaw !== ''
    ? Number.parseInt(maxRetriesRaw, 10)
    : null;
  const allowedModels = String(env?.CODEDNA_EXPERIMENT_ALLOWED_MODELS || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const usePilotLimits = env?.CODEDNA_EXPERIMENT_PILOT_LIMITS === 'enabled';
  const expUndOut = Number.parseInt(env?.CODEDNA_EXPERIMENT_UNDERSTANDING_MAX_OUTPUT || '', 10);
  const clampedUndOut = Number.isInteger(expUndOut) && expUndOut > 0
    ? Math.min(expUndOut, TASK_LIMITS.PROJECT_UNDERSTANDING.maxOutputTokens)
    : null;
  const resolvedTaskLimits = usePilotLimits
    ? Object.freeze({
        ...PILOT_TASK_LIMITS,
        ...(clampedUndOut ? {
          PROJECT_UNDERSTANDING: Object.freeze({
            ...PILOT_TASK_LIMITS.PROJECT_UNDERSTANDING,
            maxOutputTokens: clampedUndOut
          })
        } : {})
      })
    : null;
  const normalizedRetries = Number.isInteger(maxRetries) && maxRetries >= 0 ? maxRetries : null;
  const rawExpId = env?.CODEDNA_EXPERIMENT_ID?.trim() || null;
  const rawLedgerPath = env?.CODEDNA_EXPERIMENT_LEDGER_PATH?.trim() || null;
  const experimentId = rawExpId || (rawLedgerPath ? path.basename(rawLedgerPath, '.json') : null);
  const ledgerPath = rawLedgerPath
    ? path.resolve(rawLedgerPath)
    : experimentId
      ? path.join(env?.LOCALAPPDATA || os.tmpdir(), 'CodeDNA', 'experiment-ledgers', `${experimentId}.json`)
      : null;
  const signature = JSON.stringify({
    maxRequests, maxRetries: normalizedRetries, maxCombinedTokens, allowedModels, usePilotLimits, clampedUndOut,
    experimentId, ledgerPath
  });
  return {
    signature,
    options: {
      maxRequests,
      ...(normalizedRetries !== null ? { maxRetries: normalizedRetries } : {}),
      maxCombinedTokens,
      allowPaidFallback: false,
      allowedModels: allowedModels.length ? allowedModels : null,
      maxTransientRetries: 1,
      maxRateLimitRetries: 1,
      taskLimits: resolvedTaskLimits,
      ...(experimentId ? { experimentId } : {}),
      ...(ledgerPath ? { ledgerPath } : {})
    }
  };
}

function summarizeExperimentalBudget(gov) {
  if (!gov) return null;
  const s = gov.summary();
  return {
    active: true,
    experimentId: s.experimentId || null,
    persistentLedger: Boolean(s.persistentLedger),
    stopped: s.stopped,
    stopReason: s.stopReason,
    stopDetails: s.stopDetails || null,
    requestsExecuted: s.requestsExecuted,
    maxRequests: s.maxRequests,
    initialRequests: s.initialRequests,
    retriesExecuted: s.retriesExecuted,
    maxRetries: s.maxRetries,
    totalTokensCommitted: s.totalTokensCommitted,
    maxCombinedTokens: s.maxCombinedTokens,
    unresolvedReservedCount: s.unresolvedReservedCount || 0,
    promptTokensActual: s.promptTokensActual,
    completionTokensActual: s.completionTokensActual,
    thinkingTokensActual: s.thinkingTokensActual,
    estimatedCostUsd: s.estimatedCostUsd,
    taskLimitsActive: Boolean(gov.taskLimits)
  };
}

function makeProvider({ transport = null, config = configuration, fallbackConfig = null, timeoutMs = LIMITS.timeoutMs, sleep = delay, jitter = Math.random, budgetGovernor = null, taskLimits = null, runtimeContext = null, onAttempt = null, agyHooks = null, agyEnv = null } = {}) {
  const effectiveConfigSource = runtimeContext || (transport ? 'mock-transport' : config === configuration ? 'process-env' : 'custom-config');
  let envGovernor = null;
  let envGovernorSignature = null;
  let manualExperimentalGovernor = null;
  const resolveActiveGovernor = (runGovernor = null) => {
    if (runGovernor) return runGovernor;
    if (budgetGovernor) return budgetGovernor;
    if (manualExperimentalGovernor) return manualExperimentalGovernor;
    const spec = experimentalGovernorConfigFromEnv(process.env);
    if (!spec) {
      envGovernor = null;
      envGovernorSignature = null;
      return null;
    }
    if (spec.signature !== envGovernorSignature) {
      envGovernorSignature = spec.signature;
      envGovernor = createBudgetGovernor(spec.options);
    }
    return envGovernor;
  };
  const states = new Map();
  const getState = (providerName = 'google-gemini') => {
    if (!states.has(providerName)) {
      states.set(providerName, {
        active: 0,
        date: '',
        requests: 0,
        cooldownUntil: 0,
        verifiedAt: null,
        lastFailureAt: null,
        lastFailureCode: null,
        lastFailureUpstreamStatus: null,
        lastFailureUpstreamCode: null,
        lastRetryAfterMs: null,
        lastRateLimitHeaders: null,
        rpmTimestamps: [],
        tpmEvents: [],
        httpRequestsSent: 0,
        httpRequestsSucceeded: 0,
        validationRetries: 0,
        rateLimitHits: 0,
        fallbackAttempts: 0,
        fallbackSuccesses: 0,
        promptTokens: 0,
        completionTokens: 0,
        thinkingTokens: 0,
        totalTokens: 0
      });
    }
    return states.get(providerName);
  };

  function pruneWindow(state, now = Date.now()) {
    const cutoff = now - 60_000;
    while (state.rpmTimestamps.length && state.rpmTimestamps[0] <= cutoff) state.rpmTimestamps.shift();
    while (state.tpmEvents.length && state.tpmEvents[0].ts <= cutoff) state.tpmEvents.shift();
  }

  function concurrencyLimit(mode) {
    return mode.provider === 'local-llm' || mode.tier === 'paid' ? LIMITS.concurrency : 1;
  }

  function windowBusy(state, mode, estimatedTokens = 0) {
    const now = Date.now();
    pruneWindow(state, now);
    if (state.active >= concurrencyLimit(mode) || now < state.cooldownUntil) return true;
    const rpmLimit = mode.rpmLimit || 30;
    if (state.rpmTimestamps.length >= rpmLimit) return true;
    const tpmLimit = mode.tpmLimit || 60_000;
    const rollingTokens = state.tpmEvents.reduce((sum, entry) => sum + entry.tokens, 0);
    if (estimatedTokens > 0 && rollingTokens + estimatedTokens > tpmLimit && state.tpmEvents.length > 0) return true;
    if (estimatedTokens > 0 && state.lastRateLimitHeaders?.remainingTokens != null && state.lastHeaderResetAt > now &&
        state.lastRateLimitHeaders.remainingTokens < estimatedTokens) return true;
    return false;
  }

  function buildTelemetrySnapshot(mode) {
    const state = getState(mode.provider);
    pruneWindow(state);
    return {
      provider: mode.provider,
      model: mode.model,
      tier: mode.tier,
      zdr: Boolean(mode.zdr),
      ordinaryPermitted: Boolean(mode.ordinaryPermitted),
      httpRequestsSent: state.httpRequestsSent,
      httpRequestsSucceeded: state.httpRequestsSucceeded,
      validationRetries: state.validationRetries,
      rateLimitHits: state.rateLimitHits,
      fallbackAttempts: state.fallbackAttempts,
      fallbackSuccesses: state.fallbackSuccesses,
      promptTokens: state.promptTokens,
      completionTokens: state.completionTokens,
      thinkingTokens: state.thinkingTokens,
      totalTokens: state.totalTokens,
      rpmCurrentWindow: state.rpmTimestamps.length,
      rpmLimit: mode.rpmLimit || null,
      tpmCurrentWindow: state.tpmEvents.reduce((sum, item) => sum + item.tokens, 0),
      tpmLimit: mode.tpmLimit || null,
      cooldownUntil: state.cooldownUntil > Date.now() ? new Date(state.cooldownUntil).toISOString() : null,
      lastRetryAfterMs: state.lastRetryAfterMs,
      lastRateLimitHeaders: state.lastRateLimitHeaders
    };
  }

  function invokeModelForMode(mode, input) {
    if (transport) return transport(input);
    const activeEnv = agyEnv || process.env;
    if (mode.provider === 'retired-cli') {
      throw new ProviderError('PROVIDER_RETIRED', { provider: mode.provider, returnedModel: null });
    }
    if (mode.provider !== 'local-llm' && isOfflineGuardActive(activeEnv)) {
      throw new ProviderError('OFFLINE_NETWORK_GUARD', { provider: mode.provider, returnedModel: mode.model });
    }
    if (mode.provider === 'local-llm') return callLoopbackModel(process.env.CODEDNA_LOCAL_LLM_URL, input);
    if (mode.provider === 'groq') return callGroqApi(input, process.env);
    return getGeminiClient().models.generateContent(input);
  }

  async function executeOnMode(mode, { task, taskKey = null, ownerId = null, fixtureHash = null, participantInitiated = false, escalate = false, privacyContext = null, json, systemInstruction, schema, validate, signal, estimatedTokens, estimatedInputTokens = 0, governor = null, activeTaskLimits = null, fallbackFrom = null }) {
    const limits = resolveTaskLimits(task, activeTaskLimits, timeoutMs);
    const state = getState(mode.provider);
    if (!mode.enabled) throw new ProviderError(mode.reason === 'PROVIDER_RETIRED' ? 'PROVIDER_RETIRED' : 'PROVIDER_DISABLED', { provider: mode.provider, returnedModel: mode.model });
    if (signal?.aborted) throw new ProviderError('CANCELLED', { provider: mode.provider, returnedModel: mode.model });
    if (windowBusy(state, mode, estimatedTokens)) throw new ProviderError('PROVIDER_BUSY', { provider: mode.provider, returnedModel: mode.model });

    let repairHint = '';
    let consumed = 0;
    let validationRetryCount = 0;
    let lastRetryKind = null;
    state.active++;
    try {
      for (let attempt = 0; attempt <= limits.retries; attempt++) {
        if (signal?.aborted) throw new ProviderError('CANCELLED', { provider: mode.provider, returnedModel: mode.model });
        const today = new Date().toISOString().slice(0, 10);
        if (state.date !== today) { state.date = today; state.requests = 0; }
        const dailyCap = mode.dailyLimit || LIMITS.dailyRequests;
        if (state.requests >= dailyCap) throw new ProviderError('DAILY_BUDGET', { provider: mode.provider, returnedModel: mode.model });

        const attemptRepairEst = Math.ceil(Buffer.byteLength(repairHint || '', 'utf8') / 4);
        let govReservation = governor
          ? governor.reserve({
              provider: mode.provider,
              model: mode.model,
              isPaid: mode.tier === 'paid' || Boolean(mode.zdr),
              estimatedInputTokens: (estimatedInputTokens || Math.ceil(Buffer.byteLength(json || '', 'utf8') / 4)) + attemptRepairEst,
              maxOutputTokens: mode.evidenceProfile === 'enriched' && task === 'PROJECT_UNDERSTANDING'
              ? Math.max(limits.maxOutputTokens || 2600, 3200)
              : limits.maxOutputTokens,
              retryKind: attempt === 0 ? null : lastRetryKind,
              fallbackFrom: attempt === 0 ? fallbackFrom : null
            })
          : null;

        state.requests++;
        state.httpRequestsSent++;
        state.rpmTimestamps.push(Date.now());

        const effectiveTimeoutMs = mode.provider === 'local-llm'
          ? Math.max(limits.timeoutMs, parseLocalTimeoutMs(process.env))
          : mode.evidenceProfile === 'enriched'
            ? Math.max(limits.timeoutMs, task === 'PROJECT_UNDERSTANDING' ? 45_000 : 30_000)
            : limits.timeoutMs;
        const deadline = AbortSignal.timeout(effectiveTimeoutMs);
        const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
        let onAbort;
        let govReconciled = false;
        let attemptMetadata = null;
        let attemptTotalTok = null;
        try {
          const cancelled = new Promise((_, reject) => {
            onAbort = () => reject(new ProviderError(signal?.aborted ? 'CANCELLED' : 'TIMEOUT'));
            combined.addEventListener('abort', onAbort, { once: true });
          });
          const requestConfig = {
            systemInstruction: systemInstruction + repairHint,
            responseMimeType: 'application/json',
            responseJsonSchema: schema,
            task: task ? String(task).trim().toUpperCase() : '',
            schemaName: task ? String(task).toLowerCase().replace(/[^a-z0-9_]/g, '_') : '',
            ...(taskKey ? { taskKey } : {}),
            ...(ownerId ? { ownerId: String(ownerId) } : {}),
            ...(fixtureHash ? { fixtureHash: String(fixtureHash) } : {}),
            participantInitiated: participantInitiated === true,
            escalate: escalate === true,
            privacyContext,
            maxOutputTokens: mode.evidenceProfile === 'enriched' && task === 'PROJECT_UNDERSTANDING'
              ? Math.max(limits.maxOutputTokens || 2600, 3200)
              : limits.maxOutputTokens,
            reasoningEffort: limits.reasoningEffort || 'low',
            temperature: 0.2,
            abortSignal: combined,
            onSchemaFallbackRetry: governor
              ? () => {
                  governor.reconcileError(govReservation, { code: 'SCHEMA_FALLBACK', totalConsumedTokens: 0 });
                  govReservation = governor.reserve({
                    provider: mode.provider,
                    model: mode.model,
                    isPaid: mode.tier === 'paid' || Boolean(mode.zdr),
                    estimatedInputTokens: (estimatedInputTokens || Math.ceil(Buffer.byteLength(json || '', 'utf8') / 4)) + attemptRepairEst,
                    maxOutputTokens: mode.evidenceProfile === 'enriched' && task === 'PROJECT_UNDERSTANDING'
              ? Math.max(limits.maxOutputTokens || 2600, 3200)
              : limits.maxOutputTokens,
                    retryKind: 'schema',
                    fallbackFrom: attempt === 0 ? fallbackFrom : null
                  });
                  return govReservation;
                }
              : null
          };
          const thinkingConfig = mode.provider === 'google-gemini' ? thinkingConfigForModel(mode.model) : null;
          if (thinkingConfig) requestConfig.thinkingConfig = thinkingConfig;

          const response = await Promise.race([cancelled, Promise.resolve().then(() => invokeModelForMode(mode, {
            model: mode.model,
            contents: [{ role: 'user', parts: [{ text: json }] }],
            config: requestConfig
          }))]);
          if (combined.aborted) throw new ProviderError(signal?.aborted ? 'CANCELLED' : 'TIMEOUT');
          if (response?.rateHeaders) {
            state.lastRateLimitHeaders = response.rateHeaders;
            const resetWin = Math.max(response.rateHeaders.resetTokensMs || 0, response.rateHeaders.retryAfterMs || 0);
            state.lastHeaderResetAt = resetWin > 0 ? Date.now() + resetWin : 0;
          }
          if (response && (response.usageMetadata || response.modelVersion || response.responseId || response.candidates)) {
            attemptMetadata = diagnostic(response);
            const promptTokRaw = attemptMetadata.usage.promptTokenCount || 0;
            const compTokRaw = attemptMetadata.usage.candidatesTokenCount || 0;
            const thoughtTokRaw = attemptMetadata.usage.thoughtsIncludedInCandidates === true ? 0 : (attemptMetadata.usage.thoughtsTokenCount || 0);
            const toolPromptRaw = attemptMetadata.usage.toolUsePromptTokenCount || 0;
            const totalTokRaw = attemptMetadata.usage.totalTokenCount || (promptTokRaw + compTokRaw + thoughtTokRaw + toolPromptRaw);
            attemptTotalTok = totalTokRaw > 0 ? totalTokRaw : null;
          }
          if (response?.promptFeedback?.blockReason || ['SAFETY', 'PROHIBITED_CONTENT', 'RECITATION'].includes(response?.candidates?.[0]?.finishReason)) {
            throw new ProviderError('SAFETY_BLOCK');
          }
          const maxResponseBytes = limits.maxResponseBytes ?? LIMITS.maxResponseBytes;
          if (typeof response?.text !== 'string' || Buffer.byteLength(response.text) > maxResponseBytes) {
            throw new ProviderError('RESPONSE_LIMIT');
          }
          const began = performance.now();
          const metadata = attemptMetadata || diagnostic(response);
          const promptTok = metadata.usage.promptTokenCount || 0;
          const compTok = metadata.usage.candidatesTokenCount || 0;
          const thoughtTok = metadata.usage.thoughtsTokenCount || 0;
          const disjointThoughtTok = metadata.usage.thoughtsIncludedInCandidates === true ? 0 : thoughtTok;
          const toolPromptTok = metadata.usage.toolUsePromptTokenCount || 0;
          const totalTok = metadata.usage.totalTokenCount || (promptTok + compTok + disjointThoughtTok + toolPromptTok);
          attemptMetadata = metadata;
          attemptTotalTok = totalTok;
          consumed += totalTok;
          state.promptTokens += promptTok;
          state.completionTokens += compTok;
          state.thinkingTokens += thoughtTok;
          state.totalTokens += totalTok;
          if (totalTok > 0) state.tpmEvents.push({ ts: Date.now(), tokens: totalTok });
          else if (estimatedTokens > 0) state.tpmEvents.push({ ts: Date.now(), tokens: estimatedTokens });

          let parsed;
          try { parsed = JSON.parse(response.text); } catch {
            validationRetryCount++;
            state.validationRetries++;
            lastRetryKind = 'validation';
            try { onAttempt?.({ task, attempt: attempt + 1, status: 'INVALID_JSON', provider: mode.provider, model: metadata.returnedModel || mode.model, usage: metadata.usage, rateHeaders: response?.rateHeaders || null, rawText: response.text }); } catch {}
            throw new ProviderError('INVALID_JSON', { ...metadata, provider: mode.provider });
          }
          let value;
          try { value = validate(parsed); } catch (error) {
            validationRetryCount++;
            state.validationRetries++;
            lastRetryKind = 'validation';
            const knownPlanIssue = task === 'VIVA_PLAN' && /^(?:PLAN_(SHAPE|BLUEPRINT|DUPLICATE|ALIGNMENT_(?:20|1[0-9]|[1-9]))|DYNAMIC_[A-Z_]+)$/.test(error.validationReason || '');
            const validationReason = knownPlanIssue || ['COMPACT_SELECTION', 'UNSUPPORTED_SHAPE', 'UNEXPECTED_FIELD', 'MISSING_FIELD', 'MISSING_OR_INVALID_CONCEPT', 'INVALID_EVIDENCE_REFERENCE', 'INVALID_QUOTE', 'MISSING_QUOTE', 'INJECTION_ECHO', 'ANCHOR_CONFLICT', 'INCONSISTENT_LEVEL', 'UNSUPPORTED_COMBINED_ZERO', 'INVALID_CLARIFICATION_TARGET', 'PROJECT_UNDERSTANDING_SHAPE', 'PROJECT_UNDERSTANDING_EVIDENCE', 'PROJECT_UNDERSTANDING_UNVERIFIED_CLAIM', 'VIVA_SYNTHESIS_SHAPE'].includes(error.validationReason) ? error.validationReason : 'UNSUPPORTED_OUTPUT';
            try { onAttempt?.({ task, attempt: attempt + 1, status: 'INVALID_OUTPUT', validationReason, validationDetail: error.validationDetail || '', provider: mode.provider, model: metadata.returnedModel || mode.model, usage: metadata.usage, rateHeaders: response?.rateHeaders || null, rawParsed: parsed }); } catch {}
            throw new ProviderError('INVALID_OUTPUT', { ...metadata, provider: mode.provider, validationReason, validationDetail: error.validationDetail || '' });
          }
          try { onAttempt?.({ task, attempt: attempt + 1, status: 'PASSED', provider: mode.provider, model: metadata.returnedModel || mode.model, usage: metadata.usage, rateHeaders: response?.rateHeaders || null, rawParsed: parsed }); } catch {}

          if (governor && govReservation) {
            const outcome = value && value.proposedLevel === null ? 'VALID_ABSTENTION' : 'VALID_RESPONSE';
            govReconciled = true;
            governor.reconcileSuccess(govReservation, {
              usage: metadata.usage,
              returnedModel: metadata.returnedModel || mode.model,
              outcome
            });
          }

          state.httpRequestsSucceeded++;
          if (['google-gemini', 'groq', 'local-llm'].includes(mode.provider)) {
            state.verifiedAt = new Date().toISOString();
            state.lastFailureCode = null;
            state.lastFailureUpstreamStatus = null;
            state.lastFailureUpstreamCode = null;
          }
          return {
            value,
            provider: mode.provider,
            mode: mode.provider,
            requestedProvider: mode.provider,
            actualProvider: mode.provider,
            fallbackFrom: null,
            policy: mode.policy,
            tier: mode.tier,
            zdr: Boolean(mode.zdr),
            requestedModel: mode.model,
            effort: response?.effort || limits.reasoningEffort || null,
            ...(response?.streamAudit ? { streamAudit: response.streamAudit } : {}),
            ...metadata,
            totalConsumedTokens: consumed,
            attempts: attempt + 1,
            validationRetries: validationRetryCount,
            validationMs: Number((performance.now() - began).toFixed(2))
          };
        } catch (error) {
          const failure = classify(error);
          if (error?.rateHeaders) state.lastRateLimitHeaders = error.rateHeaders;
          if (['google-gemini', 'groq', 'local-llm'].includes(mode.provider)) {
            state.lastFailureAt = new Date().toISOString();
            state.lastFailureCode = failure.code;
            state.lastFailureUpstreamStatus = failure.metadata?.upstreamStatus ?? null;
            state.lastFailureUpstreamCode = failure.metadata?.upstreamCode ?? null;
          }
          failure.metadata = {
            ...failure.metadata,
            provider: mode.provider,
            returnedModel: failure.metadata?.returnedModel || mode.model,
            attempts: attempt + 1,
            totalConsumedTokens: consumed,
            validationRetries: validationRetryCount
          };
          if (governor && govReservation && !govReconciled) {
            govReconciled = true;
            if (['INVALID_JSON', 'INVALID_OUTPUT'].includes(failure.code)) {
              governor.reconcileValidationFailure(govReservation, {
                code: failure.code,
                usage: attemptMetadata?.usage || {},
                returnedModel: attemptMetadata?.returnedModel || mode.model,
                totalConsumedTokens: attemptTotalTok,
                validationReason: failure.metadata?.validationReason || null
              });
            } else {
              governor.reconcileError(govReservation, {
                code: failure.code,
                usage: attemptMetadata?.usage || null,
                returnedModel: attemptMetadata?.returnedModel || mode.model,
                totalConsumedTokens: attemptTotalTok,
                retryAfterMs: failure.metadata?.retryAfterMs || error?.retryAfterMs || null
              });
            }
          }
          if (['INVALID_JSON', 'INVALID_OUTPUT'].includes(failure.code) && ['PROJECT_UNDERSTANDING', 'VIVA_ANSWER', 'VIVA_PLAN', 'VIVA_SYNTHESIS', 'AUTO_REASONING'].includes(task)) {
            lastRetryKind = 'validation';
            repairHint = '\nPrevious output failed ' + (failure.metadata.validationReason || failure.code) +
              (failure.metadata.validationDetail ? ' (' + failure.metadata.validationDetail + ')' : '') +
              '. Keep strings concise, omit non-essential array bloat, and return the complete valid JSON.';
          } else if (failure.code === 'TRANSIENT') {
            lastRetryKind = 'transport';
          } else if (failure.code === 'RATE_LIMITED') {
            lastRetryKind = 'rate_limit';
          }
          if (failure.code === 'RATE_LIMITED') {
            state.rateLimitHits++;
            if (error?.rateHeaders) {
              state.lastRateLimitHeaders = error.rateHeaders;
              const resetWin = Math.max(error.rateHeaders.resetTokensMs || 0, error.rateHeaders.retryAfterMs || 0);
              state.lastHeaderResetAt = resetWin > 0 ? Date.now() + resetWin : 0;
            }
            const retryMs = Math.min(120_000, Math.max(1500, failure.metadata?.retryAfterMs || error?.retryAfterMs || 15_000));
            state.lastRetryAfterMs = retryMs;
            state.cooldownUntil = Date.now() + retryMs;
          }
          if (governor?.isStopped?.() || attempt >= limits.retries || !['TRANSIENT', 'INVALID_JSON', 'INVALID_OUTPUT'].includes(failure.code)) throw failure;
        } finally { combined.removeEventListener('abort', onAbort); }
        try { await sleep(150 * 2 ** attempt + Math.floor(jitter() * 100), undefined, signal ? { signal } : undefined); }
        catch { throw new ProviderError('CANCELLED'); }
      }
    } finally { state.active--; }
  }

  return {
    config,
    status() {
      const mode = config();
      const state = getState(mode.provider);
      const authFailed = state.lastFailureCode === 'AUTHENTICATION' && (!state.verifiedAt || state.lastFailureAt > state.verifiedAt);
      const st = !mode.enabled ? 'DISABLED' : Date.now() < state.cooldownUntil ? 'RATE_LIMITED' :
        authFailed ? 'AUTHENTICATION_FAILED' :
        state.lastFailureAt && (!state.verifiedAt || state.lastFailureAt > state.verifiedAt) ? 'UNAVAILABLE' :
        state.verifiedAt ? 'VERIFIED_IN_PROCESS' : 'CONFIGURED_UNVERIFIED';
      return {
        state: st,
        configSource: effectiveConfigSource,
        model: mode.model,
        provider: mode.provider,
        enabled: mode.enabled,
        tier: mode.tier,
        zdr: Boolean(mode.zdr),
        ordinaryPermitted: Boolean(mode.ordinaryPermitted),
        verifiedAt: state.verifiedAt,
        lastErrorCode: state.lastFailureCode,
        lastFailureUpstreamStatus: state.lastFailureUpstreamStatus || null,
        lastFailureUpstreamCode: state.lastFailureUpstreamCode || null,
        reason: mode.reason || null,
        keyFormatWarning: Boolean(mode.keyFormatWarning),
        telemetry: buildTelemetrySnapshot(mode),
        experimentalBudget: summarizeExperimentalBudget(resolveActiveGovernor(null))
      };
    },
    experimentalBudget() {
      const gov = resolveActiveGovernor(null);
      return gov ? gov.summary() : null;
    },
    resetExperimentalBudget(opts = null) {
      envGovernor = null;
      envGovernorSignature = null;
      manualExperimentalGovernor = opts ? createBudgetGovernor(opts) : null;
      return manualExperimentalGovernor;
    },
    telemetry(env = process.env) {
      const all = allConfigurations(env);
      return {
        activeProvider: config().provider,
        groq: buildTelemetrySnapshot(all.groq),
        gemini: buildTelemetrySnapshot(all.gemini),
        local: buildTelemetrySnapshot(all.local)
      };
    },
    capacity(estimatedTokens = 0) {
      const mode = config();
      const state = getState(mode.provider);
      const today = new Date().toISOString().slice(0, 10);
      const dailyCap = mode.dailyLimit || LIMITS.dailyRequests;
      return {
        enabled: mode.enabled,
        remaining: state.date === today ? Math.max(0, dailyCap - state.requests) : dailyCap,
        busy: windowBusy(state, mode, estimatedTokens)
      };
    },
    async run({ task, taskKey = null, ownerId = null, fixtureHash = null, participantInitiated = false, escalate = false, userData, systemInstruction, schema, validate, signal, privacyContext = null, budgetGovernor: runGovernor = null, taskLimits: runTaskLimits = null }) {
      const activeGovernor = resolveActiveGovernor(runGovernor);
      // Monotonically intersect limits (baseline TASK_LIMITS -> provider -> governor -> request) so pilot caps cannot expand.
      const activeTaskLimits = [taskLimits, activeGovernor?.taskLimits, runTaskLimits].filter(Boolean);
      const mode = config();
      if (!mode.enabled) throw new ProviderError(mode.reason === 'PROVIDER_RETIRED' ? 'PROVIDER_RETIRED' : 'PROVIDER_DISABLED', { provider: mode.provider, returnedModel: mode.model });
      const auth = validatePrivacyContext(privacyContext, mode, task);
      if (!auth.allowed) {
        throw new ProviderError(auth.reason === 'PROVIDER_DISABLED' ? 'PROVIDER_DISABLED' : 'PRIVACY_POLICY_BLOCKED', {
          validationReason: auth.reason, provider: mode.provider, returnedModel: mode.model
        });
      }
      const json = JSON.stringify(userData);
      const totalBytes = Buffer.byteLength(json + systemInstruction + JSON.stringify(schema));
      const isEnrichedMode = mode.evidenceProfile === 'enriched';
      const maxJsonBytes = isEnrichedMode ? 56_000 : CONTEXT_BYTES;
      const maxTotalBytes = isEnrichedMode ? 72_000 : LIMITS.maxInputUtf8Bytes;
      if (Buffer.byteLength(json) > maxJsonBytes || totalBytes > maxTotalBytes) {
        throw new ProviderError('INPUT_LIMIT', { provider: mode.provider, returnedModel: mode.model });
      }
      const taskLimit = resolveTaskLimits(task, activeTaskLimits, timeoutMs);
      const estimatedInputTokens = Math.ceil(totalBytes / 4);
      const estimatedTokens = estimatedInputTokens + (taskLimit.maxOutputTokens || 1000);
      try {
        return await executeOnMode(mode, { task, taskKey, ownerId, fixtureHash, participantInitiated, escalate, privacyContext, json, systemInstruction, schema, validate, signal, estimatedTokens, estimatedInputTokens, governor: activeGovernor, activeTaskLimits });
      } catch (primaryError) {
        const secondary = fallbackConfig
          ? fallbackConfig()
          : (!transport && mode.fallbackEnabled !== false ? fallbackConfiguration(mode, process.env) : null);
        if (secondary && secondary.provider !== 'retired-cli' && !activeGovernor?.isStopped?.() &&
            ['RATE_LIMITED', 'PROVIDER_BUSY', 'DAILY_BUDGET', 'TRANSIENT', 'TIMEOUT', 'INVALID_OUTPUT', 'INVALID_JSON'].includes(primaryError.code) &&
            !(secondary.provider === 'groq' && secondary.tier === 'free' && Buffer.byteLength(json) > CONTEXT_BYTES) &&
            fallbackPermittedForPrivacy(secondary, privacyContext, task, mode, process.env)) {
          const st = getState(mode.provider);
          st.fallbackAttempts++;
          const res = await executeOnMode(secondary, {
            task, json, systemInstruction, schema, validate, signal, estimatedTokens, estimatedInputTokens,
            governor: activeGovernor, activeTaskLimits, fallbackFrom: mode.provider
          });
          st.fallbackSuccesses++;
          return {
            ...res,
            provider: secondary.provider,
            mode: secondary.provider,
            requestedProvider: mode.provider,
            actualProvider: secondary.provider,
            fallbackFrom: mode.provider,
            policy: secondary.policy,
            tier: secondary.tier,
            zdr: Boolean(secondary.zdr)
          };
        }
        throw primaryError;
      }
    }
  };
}

const provider = makeProvider();
module.exports = {
  configuration,
  geminiConfiguration,
  groqConfiguration,
  localConfiguration,
  allConfigurations,
  fallbackConfiguration,
  fallbackPermittedForPrivacy,
  provider,
  makeProvider,
  callLoopbackModel,
  parseLocalTimeoutMs,
  ProviderError,
  isOfflineGuardActive,
  LIMITS,
  TASK_LIMITS,
  PILOT_TASK_LIMITS,
  resolveTaskLimits,
  experimentalGovernorConfigFromEnv,
  MODELS,
  GROQ_MODELS
};
