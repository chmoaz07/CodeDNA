const {
  groqConfiguration,
  toGroqStrictSchema,
  parseResetDurationMs,
  callGroqApi
} = require('../services/providers/groq');
const {
  configuration,
  allConfigurations,
  fallbackConfiguration,
  makeProvider
} = require('../services/providers/gemini');
const { SCHEMA_DEF: UNDERSTANDING_SCHEMA } = require('../services/Reasoning/projectUnderstanding');
const { schema: ANSWER_SCHEMA } = require('../services/VivaV3/answers');
const { planSchema: PLAN_SCHEMA } = require('../services/VivaV3/questions');
const { compactRequest } = require('../services/Reasoning/compact');

describe('Groq OpenAI-compatible provider, strict schemas & multi-provider coexistence', () => {
  test('separates Groq and Gemini privacy/tier flags cleanly', () => {
    const base = { NODE_ENV: 'development', GROQ_API_KEY: 'gsk_fixture_key_1234567890123', CODEDNA_REASONING_GROQ: 'enabled' };
    const groqFree = groqConfiguration(base);
    expect(groqFree).toMatchObject({
      provider: 'groq',
      model: 'openai/gpt-oss-120b',
      enabled: true,
      tier: 'free',
      zdr: false,
      ordinaryPermitted: false,
      reason: 'FREE_TIER_SYNTHETIC_OR_PUBLIC_ONLY'
    });

    const groqZdrNoOptIn = groqConfiguration({ ...base, CODEDNA_GROQ_ZDR: 'enabled' });
    expect(groqZdrNoOptIn.ordinaryPermitted).toBe(false);
    expect(groqZdrNoOptIn.reason).toBe('ORDINARY_AI_OPT_IN_DISABLED');

    const groqZdrOpted = groqConfiguration({
      ...base,
      CODEDNA_GROQ_ZDR: 'enabled',
      CODEDNA_ALLOW_ORDINARY_AI: 'enabled',
      GEMINI_API_KEY: 'AIzaSy_fixture_key_1234567890123',
      CODEDNA_REASONING_GEMINI: 'enabled',
      CODEDNA_GEMINI_TIER: 'free'
    });
    expect(groqZdrOpted.ordinaryPermitted).toBe(true);
    expect(groqZdrOpted.policy).toBe('groq-zdr/1');

    // Gemini tier must stay independent of Groq ZDR flag
    const all = allConfigurations({
      ...base,
      CODEDNA_GROQ_ZDR: 'enabled',
      CODEDNA_ALLOW_ORDINARY_AI: 'enabled',
      GEMINI_API_KEY: 'AIzaSy_fixture_key_1234567890123',
      CODEDNA_REASONING_GEMINI: 'enabled',
      CODEDNA_GEMINI_TIER: 'free',
      CODEDNA_LLM_PROVIDER: 'groq'
    });
    expect(all.active.provider).toBe('groq');
    expect(all.groq.ordinaryPermitted).toBe(true);
    expect(all.gemini.ordinaryPermitted).toBe(false);
    expect(all.gemini.tier).toBe('free');
  });

  test('converts all CodeDNA JSON schemas into Groq strict subset without unsupported bounds', () => {
    const checkStrict = (node) => {
      if (!node || typeof node !== 'object') return;
      for (const forbidden of ['maxLength', 'minLength', 'minItems', 'maxItems', 'minimum', 'maximum', 'pattern']) {
        expect(Object.hasOwn(node, forbidden)).toBe(false);
      }
      if (node.type === 'object') {
        expect(node.additionalProperties).toBe(false);
        expect(node.required).toEqual(Object.keys(node.properties || {}));
        Object.values(node.properties || {}).forEach(checkStrict);
      } else if (node.type === 'array') {
        checkStrict(node.items);
      } else if (Array.isArray(node.anyOf)) {
        node.anyOf.forEach(checkStrict);
      }
    };

    const dummyCtx = {
      task: 'criterion',
      criterionId: 'PQ-01',
      stack: 'MERN',
      entities: [],
      flows: [],
      rules: [],
      findings: [],
      omitted: { severe: 0 }
    };
    const compactSchema = compactRequest(dummyCtx, 3).schema;

    for (const s of [UNDERSTANDING_SCHEMA, ANSWER_SCHEMA, PLAN_SCHEMA, compactSchema]) {
      checkStrict(toGroqStrictSchema(s));
    }
  });

  test('parses Groq Retry-After & x-ratelimit reset durations cleanly and enforces redacted payloads', async () => {
    expect(parseResetDurationMs('2s')).toBe(2000);
    expect(parseResetDurationMs('1m30s')).toBe(90_000);
    expect(parseResetDurationMs('450ms')).toBe(450);

    let capturedBody;
    const mockFetch = jest.fn(async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'x-ratelimit-remaining-requests': '29', 'x-ratelimit-reset-requests': '2s' }),
        json: async () => ({
          model: 'openai/gpt-oss-120b',
          choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
          usage: { prompt_tokens: 120, completion_tokens: 18, total_tokens: 138 }
        })
      };
    });

    const out = await callGroqApi({
      model: 'openai/gpt-oss-120b',
      contents: [{ role: 'user', parts: [{ text: 'email@private.test gsk_secret_token_should_redact_123456789' }] }],
      config: {
        systemInstruction: 'Return JSON only.',
        responseJsonSchema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false },
        schemaName: 'test_schema',
        maxOutputTokens: 400
      }
    }, { GROQ_API_KEY: 'gsk_fixture_key_1234567890123' }, mockFetch);

    expect(out.text).toBe('{"ok":true}');
    expect(out.usageMetadata.totalTokenCount).toBe(138);
    expect(capturedBody.reasoning_effort).toBe('low');
    expect(capturedBody.response_format.type).toBe('json_schema');
    expect(capturedBody.response_format.json_schema.strict).toBe(true);
    expect(capturedBody.messages[1].content).not.toContain('email@private.test');
    expect(capturedBody.messages[1].content).not.toContain('gsk_secret_token');

    const throttledFetch = jest.fn(async () => ({
      ok: false,
      status: 429,
      headers: new Headers({ 'retry-after': '7' }),
      json: async () => ({ error: { message: 'Rate limit exceeded' } })
    }));
    await expect(callGroqApi({
      model: 'openai/gpt-oss-120b',
      contents: [{ role: 'user', parts: [{ text: '{}' }] }],
      config: { systemInstruction: 'Return JSON only.' }
    }, { GROQ_API_KEY: 'gsk_fixture_key_1234567890123' }, throttledFetch)).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 7000
    });

    const tpmHeaderFetch = jest.fn(async () => ({
      ok: false,
      status: 429,
      headers: new Headers({
        'x-ratelimit-remaining-requests': '999',
        'x-ratelimit-reset-requests': '1m26.4s',
        'x-ratelimit-remaining-tokens': '3793',
        'x-ratelimit-reset-tokens': '31.552s',
        'retry-after': '3'
      }),
      json: async () => ({ error: { message: 'TPM limit exceeded' } })
    }));
    await expect(callGroqApi({
      model: 'openai/gpt-oss-120b',
      contents: [{ role: 'user', parts: [{ text: '{}' }] }],
      config: { systemInstruction: 'Return JSON only.' }
    }, { GROQ_API_KEY: 'gsk_fixture_key_1234567890123' }, tpmHeaderFetch)).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 31552
    });
  });

  test('tracks validation retries separately from HTTP sends and preserves cooldown on 429', async () => {
    const groqEnv = {
      NODE_ENV: 'test',
      GROQ_API_KEY: 'gsk_fixture_key_1234567890123',
      CODEDNA_REASONING_GROQ: 'enabled',
      CODEDNA_LLM_PROVIDER: 'groq'
    };
    let attempt = 0;
    const p = makeProvider({
      config: () => configuration(groqEnv),
      sleep: async () => {},
      transport: async () => {
        attempt++;
        if (attempt === 1) {
          return {
            text: '{"bad":true}',
            modelVersion: 'openai/gpt-oss-120b',
            candidates: [{ finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 }
          };
        }
        if (attempt === 2) {
          return {
            text: '{"good":true}',
            modelVersion: 'openai/gpt-oss-120b',
            candidates: [{ finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 6, totalTokenCount: 18 }
          };
        }
        const err = new Error('Too Many Requests');
        err.status = 429;
        err.retryAfterMs = 4500;
        throw err;
      }
    });

    const schema = { type: 'object', properties: { good: { type: 'boolean' } }, required: ['good'], additionalProperties: false };
    const ok = await p.run({
      task: 'AUTO_REASONING',
      userData: { test: 1 },
      systemInstruction: 'Return JSON',
      schema,
      validate: (v) => {
        if (!v.good) throw Object.assign(new Error('bad'), { validationReason: 'UNSUPPORTED_SHAPE' });
        return v;
      },
      privacyContext: { classification: 'PUBLIC_AUTHORIZED', consent: true }
    });
    expect(ok.attempts).toBe(2);
    expect(ok.validationRetries).toBe(1);
    expect(p.status().telemetry.httpRequestsSent).toBe(2);
    expect(p.status().telemetry.httpRequestsSucceeded).toBe(1);
    expect(p.status().telemetry.validationRetries).toBe(1);
    expect(p.status().telemetry.totalTokens).toBe(33);

    await expect(p.run({
      task: 'AUTO_REASONING',
      userData: { test: 2 },
      systemInstruction: 'Return JSON',
      schema,
      validate: (v) => v,
      privacyContext: { classification: 'PUBLIC_AUTHORIZED', consent: true }
    })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(p.status().state).toBe('RATE_LIMITED');
    expect(p.status().telemetry.rateLimitHits).toBe(1);
    expect(p.status().telemetry.lastRetryAfterMs).toBe(4500);
  });

  test('allows fallback only when target provider permits the exact data classification', () => {
    const dualEnv = {
      NODE_ENV: 'test',
      GROQ_API_KEY: 'gsk_fixture_key_1234567890123',
      CODEDNA_REASONING_GROQ: 'enabled',
      CODEDNA_GROQ_ZDR: 'enabled',
      CODEDNA_ALLOW_ORDINARY_AI: 'enabled',
      GEMINI_API_KEY: 'AIzaSy_fixture_key_1234567890123',
      CODEDNA_REASONING_GEMINI: 'enabled',
      CODEDNA_GEMINI_TIER: 'free',
      CODEDNA_LLM_PROVIDER: 'groq',
      CODEDNA_LLM_FALLBACK: 'enabled'
    };
    const primary = configuration(dualEnv);
    const secondary = fallbackConfiguration(primary, dualEnv);
    expect(primary.provider).toBe('groq');
    expect(secondary.provider).toBe('google-gemini');
    expect(secondary.ordinaryPermitted).toBe(false);
  });

  test('provides explicit PQ-03 validationDetail and feeds AUTO_REASONING repairHint on retry', async () => {
    const { validateOutput } = require('../services/Reasoning/tasks');
    const { compactRequest } = require('../services/Reasoning/compact');
    const { ELIGIBLE } = require('../services/AssessmentRubric/evidence');
    const context = {
      task: 'criterion',
      criterionId: 'PQ-03',
      stack: 'MERN',
      entities: [],
      flows: [],
      rules: [
        { id: 'REL-01', outcome: 'OBSERVED_CONTROL', usage: 'CORROBORATING_EVIDENCE', metrics: [{ key: 'explicit_handlers', value: 10, denominator: 10 }] },
        { id: 'REL-02', outcome: 'PARTIAL_EVIDENCE', usage: 'CORROBORATING_EVIDENCE', metrics: [{ key: 'locally_or_framework_handled', value: 16, denominator: 32 }] },
        { id: 'REL-03', outcome: 'OBSERVED_CONTROL', usage: 'DIRECT_EVIDENCE', metrics: [{ key: 'empty_catches', value: 0, denominator: null }] }
      ],
      findings: [
        { id: 'qf_rel03', ruleId: 'REL-03', outcome: 'OBSERVED_CONTROL', severity: 'INFORMATIONAL', strength: 'CORROBORATED' }
      ],
      omitted: { severe: 0 }
    };
    const comp = compactRequest(context, 4);
    expect(comp.instruction).toContain('EVIDENCE_SUPPORTS_LEVEL');
    expect(comp.instruction).toContain('DIRECT_EVIDENCE');
    expect(() => validateOutput('criterion', comp.restore({
      proposedLevel: 3,
      reason: 'HUMAN_REVIEW_REQUIRED',
      support: [1, 3],
      limitations: [2]
    }), context, ELIGIBLE)).toThrow(expect.objectContaining({
      message: 'INVALID_REASONING_OUTPUT',
      validationDetail: expect.stringContaining('EVIDENCE_SUPPORTS_LEVEL')
    }));
    expect(() => validateOutput('criterion', comp.restore({
      proposedLevel: 4,
      reason: 'EVIDENCE_SUPPORTS_LEVEL',
      support: [3],
      limitations: [2]
    }), context, ELIGIBLE)).toThrow(expect.objectContaining({
      message: 'INVALID_REASONING_OUTPUT',
      validationDetail: expect.stringContaining('at least 2 support items')
    }));

    const groqEnv = {
      NODE_ENV: 'test',
      GROQ_API_KEY: 'gsk_fixture_key_1234567890123',
      CODEDNA_REASONING_GROQ: 'enabled',
      CODEDNA_LLM_PROVIDER: 'groq'
    };
    const seenInstructions = [];
    let attempt = 0;
    const p = makeProvider({
      config: () => configuration(groqEnv),
      sleep: async () => {},
      transport: async ({ config }) => {
        attempt++;
        seenInstructions.push(config?.systemInstruction || '');
        return {
          text: JSON.stringify(attempt === 1
            ? { proposedLevel: 3, reason: 'HUMAN_REVIEW_REQUIRED', support: [3], limitations: [2] }
            : { proposedLevel: 3, reason: 'EVIDENCE_SUPPORTS_LEVEL', support: [1, 3], limitations: [2] }),
          modelVersion: 'openai/gpt-oss-120b',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10, totalTokenCount: 30 }
        };
      }
    });
    const res = await p.run({
      task: 'AUTO_REASONING',
      userData: comp.userData,
      systemInstruction: comp.instruction,
      schema: comp.schema,
      validate: (out) => validateOutput('criterion', comp.restore(out), context, ELIGIBLE),
      privacyContext: { classification: 'PUBLIC_AUTHORIZED', consent: true }
    });
    expect(res.attempts).toBe(2);
    expect(res.value.proposedLevel).toBe(3);
    expect(seenInstructions[1]).toContain('EVIDENCE_SUPPORTS_LEVEL');
  });

  test('classifies transient fetch/socket resets as TRANSIENT and retries once', async () => {
    const groqEnv = {
      NODE_ENV: 'test',
      GROQ_API_KEY: 'gsk_fixture_key_1234567890123',
      CODEDNA_REASONING_GROQ: 'enabled',
      CODEDNA_LLM_PROVIDER: 'groq'
    };
    let calls = 0;
    const p = makeProvider({
      config: () => configuration(groqEnv),
      sleep: async () => {},
      transport: async () => {
        calls++;
        if (calls === 1) {
          throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
        }
        return {
          text: '{"ok":true}',
          modelVersion: 'openai/gpt-oss-120b',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4, totalTokenCount: 12 }
        };
      }
    });
    const res = await p.run({
      task: 'AUTO_REASONING',
      userData: { test: 1 },
      systemInstruction: 'JSON',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false },
      validate: (v) => v,
      privacyContext: { classification: 'PUBLIC_AUTHORIZED', consent: true }
    });
    expect(calls).toBe(2);
    expect(res.value.ok).toBe(true);
  });
});
