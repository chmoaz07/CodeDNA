const { redactModelInput } = require('../../utils/modelPrivacy');
const { ProviderError } = require('./geminiErrors');

const GROQ_MODELS = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'llama-3.3-70b-versatile',
  'qwen/qwen3-32b'
];
const STRICT_SCHEMA_MODELS = new Set(['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
const DEFAULT_GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

function isAllowedGroqEndpoint(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'https:' && host === 'api.groq.com') return true;
    return ['http:', 'https:'].includes(parsed.protocol) && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host);
  } catch {
    return false;
  }
}

function toGroqStrictSchema(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node.anyOf)) {
    return { anyOf: node.anyOf.map(toGroqStrictSchema) };
  }
  const type = typeof node.type === 'string' ? node.type.toLowerCase() : undefined;
  if (type === 'object' || node.properties) {
    const properties = {};
    for (const [key, value] of Object.entries(node.properties || {})) {
      properties[key] = toGroqStrictSchema(value);
    }
    return {
      type: 'object',
      properties,
      required: Object.keys(properties),
      additionalProperties: false
    };
  }
  if (type === 'array' || node.items) {
    return {
      type: 'array',
      items: toGroqStrictSchema(node.items || { type: 'string' })
    };
  }
  const result = {};
  if (type) result.type = type;
  if (Array.isArray(node.enum)) result.enum = node.enum;
  if (typeof node.description === 'string') result.description = node.description.slice(0, 180);
  return result;
}

function parsePositiveInt(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function parseResetDurationMs(rawValue) {
  if (rawValue === undefined || rawValue === null) return null;
  const text = String(rawValue).trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const num = Number(text);
    return Number.isFinite(num) && num >= 0 ? Math.ceil(num * 1000) : null;
  }
  let total = 0;
  let matched = false;
  for (const part of text.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/gi)) {
    matched = true;
    const val = Number(part[1]);
    const unit = part[2].toLowerCase();
    if (unit === 'ms') total += val;
    else if (unit === 's') total += val * 1000;
    else if (unit === 'm') total += val * 60_000;
    else if (unit === 'h') total += val * 3_600_000;
  }
  if (matched) return Math.ceil(total);
  const asDate = Date.parse(text);
  if (!Number.isNaN(asDate)) return Math.max(0, asDate - Date.now());
  return null;
}

function groqConfiguration(env = process.env) {
  const rawKey = env.GROQ_API_KEY?.trim() || '';
  const primary = env.CODEDNA_REASONING_GROQ_MODEL?.trim() || GROQ_MODELS[0];
  const modelSupported = GROQ_MODELS.includes(primary);
  const groqFlag = env.CODEDNA_REASONING_GROQ === 'enabled';
  const configured = Boolean(rawKey && modelSupported);
  const enabled = env.NODE_ENV !== 'production' && groqFlag && configured;
  const rawTier = env.CODEDNA_GROQ_TIER?.trim()?.toLowerCase();
  const tier = rawTier === 'paid' || rawTier === 'developer' ? rawTier : 'free';
  const zdr = env.CODEDNA_GROQ_ZDR === 'enabled';
  const allowOrdinary = enabled && env.CODEDNA_ALLOW_ORDINARY_AI === 'enabled' && (tier === 'paid' || zdr);
  const keyFormatWarning = Boolean(rawKey && !/^gsk_[0-9A-Za-z_-]{20,}$/.test(rawKey));

  let reason = null;
  if (env.NODE_ENV === 'production') reason = 'PRODUCTION_DISABLED';
  else if (!groqFlag) reason = 'PROVIDER_FLAG_DISABLED';
  else if (!rawKey) reason = 'API_KEY_MISSING';
  else if (!modelSupported) reason = 'UNSUPPORTED_MODEL';
  else if (tier !== 'paid' && !zdr) reason = 'FREE_TIER_SYNTHETIC_OR_PUBLIC_ONLY';
  else if (env.CODEDNA_ALLOW_ORDINARY_AI !== 'enabled') reason = 'ORDINARY_AI_OPT_IN_DISABLED';

  return {
    model: primary,
    enabled,
    provider: 'groq',
    generation: 'bounded-json/2',
    policy: allowOrdinary ? (zdr ? 'groq-zdr/1' : 'paid-non-training/1') : 'nonconfidential/1',
    tier,
    zdr,
    ordinaryPermitted: allowOrdinary,
    keyPresent: Boolean(rawKey),
    keyFormatWarning,
    modelSupported,
    rpmLimit: parsePositiveInt(env.CODEDNA_GROQ_RPM, tier === 'free' ? 24 : 120),
    tpmLimit: parsePositiveInt(env.CODEDNA_GROQ_TPM, tier === 'free' ? 6500 : 60000),
    dailyLimit: parsePositiveInt(env.CODEDNA_GROQ_RPD, tier === 'free' ? 800 : 5000),
    reason
  };
}

function stripJsonFences(rawText = '') {
  const trimmed = String(rawText).trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function extractRateHeaders(headers) {
  if (!headers || typeof headers.get !== 'function') return null;
  const pick = (name) => headers.get(name) ?? headers.get(name.toLowerCase()) ?? null;
  const remainingRequests = pick('x-ratelimit-remaining-requests');
  const remainingTokens = pick('x-ratelimit-remaining-tokens');
  const resetRequests = pick('x-ratelimit-reset-requests');
  const resetTokens = pick('x-ratelimit-reset-tokens');
  const retryAfter = pick('retry-after');
  if (![remainingRequests, remainingTokens, resetRequests, resetTokens, retryAfter].some(Boolean)) return null;
  return {
    remainingRequests: remainingRequests !== null ? Number(remainingRequests) : null,
    remainingTokens: remainingTokens !== null ? Number(remainingTokens) : null,
    resetRequestsMs: parseResetDurationMs(resetRequests),
    resetTokensMs: parseResetDurationMs(resetTokens),
    retryAfterMs: parseResetDurationMs(retryAfter)
  };
}

async function callGroqApi(input, env = process.env, fetchImpl = fetch) {
  if (fetchImpl === fetch && env.CODEDNA_OFFLINE_NETWORK_GUARD === 'enabled') {
    throw new ProviderError('OFFLINE_NETWORK_GUARD', { validationReason: 'OFFLINE_NETWORK_GUARD', provider: 'groq' });
  }
  if (fetchImpl === fetch) {
    try { require('node:dns').setDefaultResultOrder?.('ipv4first'); } catch {}
  }
  const apiKey = env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error('GROQ_API_KEY is not configured.');
    err.status = 401;
    throw err;
  }
  const configuredEndpoint = env.CODEDNA_GROQ_BASE_URL?.trim() || DEFAULT_GROQ_URL;
  if (!isAllowedGroqEndpoint(configuredEndpoint)) {
    const err = new Error('Invalid Groq endpoint configuration.');
    err.status = 400;
    throw err;
  }
  const endpoint = new URL(configuredEndpoint).href;
  const userText = redactModelInput(input?.contents?.[0]?.parts?.[0]?.text || '{}');
  const schema = input?.config?.responseJsonSchema || null;
  const model = input.model || GROQ_MODELS[0];
  const payload = {
    model,
    temperature: input?.config?.temperature ?? 0.2,
    max_completion_tokens: input?.config?.maxOutputTokens ?? 2000,
    messages: [
      { role: 'system', content: input?.config?.systemInstruction || 'Return valid JSON only.' },
      { role: 'user', content: userText }
    ]
  };
  if (model.startsWith('openai/gpt-oss-')) {
    payload.reasoning_effort = input?.config?.reasoningEffort || 'low';
  }
  if (schema) {
    payload.response_format = {
      type: 'json_schema',
      json_schema: {
        name: input?.config?.schemaName || 'codedna_response',
        strict: STRICT_SCHEMA_MODELS.has(model),
        schema: toGroqStrictSchema(schema)
      }
    };
  } else {
    payload.response_format = { type: 'json_object' };
  }

  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + apiKey
    },
    body: JSON.stringify(payload),
    signal: input?.config?.abortSignal
  });
  const rateHeaders = extractRateHeaders(response.headers);

  if (!response.ok) {
    let errorDetail = '';
    let apiErrCode = null;
    try {
      const body = await response.json();
      errorDetail = body?.error?.message || body?.message || '';
      apiErrCode = body?.error?.code || body?.error?.type || null;
    } catch {}
    const err = new Error('Groq HTTP ' + response.status + (errorDetail ? ': ' + String(errorDetail).slice(0, 140) : ''));
    err.status = response.status;
    if (apiErrCode) {
      err.upstreamCode = String(apiErrCode);
      err.error = { status: String(apiErrCode) };
    }
    err.rateHeaders = rateHeaders;
    const retryCandidates = [
      rateHeaders?.retryAfterMs,
      rateHeaders?.resetTokensMs,
      rateHeaders?.remainingRequests === 0 ? rateHeaders?.resetRequestsMs : null
    ].filter((ms) => Number.isFinite(ms) && ms > 0);
    if (retryCandidates.length) err.retryAfterMs = Math.max(...retryCandidates);
    throw err;
  }

  const data = await response.json();
  const choice = data?.choices?.[0];
  const rawContent = choice?.message?.content ?? '';
  const finish = String(choice?.finish_reason || 'STOP').toUpperCase();
  const cleanJson = stripJsonFences(typeof rawContent === 'string' ? rawContent : JSON.stringify(rawContent));
  return {
    text: cleanJson,
    modelVersion: data?.model || model,
    candidates: [{ finishReason: finish === 'LENGTH' ? 'MAX_TOKENS' : finish === 'CONTENT_FILTER' ? 'SAFETY' : 'STOP' }],
    rateHeaders,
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

module.exports = {
  GROQ_MODELS,
  STRICT_SCHEMA_MODELS,
  DEFAULT_GROQ_URL,
  groqConfiguration,
  toGroqStrictSchema,
  parseResetDurationMs,
  extractRateHeaders,
  callGroqApi
};
