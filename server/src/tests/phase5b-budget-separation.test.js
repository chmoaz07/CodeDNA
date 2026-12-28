const { makeProvider, TASK_LIMITS, PILOT_TASK_LIMITS } = require('../services/providers/gemini');
const { callGroqApi } = require('../services/providers/groq');
const { createBudgetGovernor } = require('../services/providers/budgetGovernor');
const { assess } = require('../services/VivaV3/answers');
const dataset = require('./fixtures/phase3-eval/dataset.json');

describe('Phase 05B — Pilot vs Runtime Output-Limit Separation & Reasoning Token Accounting', () => {
  const paidConfig = () => ({
    enabled: true,
    provider: 'google-gemini',
    model: 'gemini-3.5-flash-lite',
    tier: 'paid',
    zdr: true,
    ordinaryPermitted: true,
    policy: 'google-gemini-paid/1',
    dailyLimit: 50,
    rpmLimit: 50,
    tpmLimit: 100_000
  });

  const freeConfig = () => ({
    enabled: true,
    provider: 'google-gemini',
    model: 'gemini-3.5-flash-lite',
    tier: 'free',
    zdr: false,
    ordinaryPermitted: false,
    policy: 'nonconfidential/1',
    dailyLimit: 50,
    rpmLimit: 12,
    tpmLimit: 25_000
  });

  const ac1 = dataset.answerCases.find((c) => c.id === 'a01-concise-1');

  test('ordinary runtime uses baseline TASK_LIMITS while bounded pilot inherits PILOT_TASK_LIMITS cleanly', async () => {
    const seenOrdinary = {};
    const ordinaryProvider = makeProvider({
      config: paidConfig,
      transport: async (input) => {
        seenOrdinary[input.config.schemaName] = input.config.maxOutputTokens;
        return {
          text: JSON.stringify(ac1.mockOutput),
          modelVersion: 'gemini-3.5-flash-lite',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 60, totalTokenCount: 260 }
        };
      }
    });

    await assess(ordinaryProvider, ac1.question, ac1.response, null, {
      postSubmission: true,
      privacyContext: { classification: 'AUTHORIZED_EVALUATION', consent: true }
    });
    expect(seenOrdinary.viva_answer).toBe(TASK_LIMITS.VIVA_ANSWER.maxOutputTokens);
    expect(TASK_LIMITS.VIVA_ANSWER.maxOutputTokens).toBe(1800);
    expect(TASK_LIMITS.PROJECT_UNDERSTANDING.maxOutputTokens).toBe(2600);
    expect(TASK_LIMITS.VIVA_PLAN.maxOutputTokens).toBe(5200);

    const pilotGovernor = createBudgetGovernor({
      maxRequests: 16,
      maxCombinedTokens: 40_000,
      taskLimits: PILOT_TASK_LIMITS,
      allowedModels: ['gemini-3.5-flash-lite']
    });
    const seenPilot = {};
    const pilotProvider = makeProvider({
      config: paidConfig,
      budgetGovernor: pilotGovernor,
      transport: async (input) => {
        seenPilot[input.config.schemaName] = input.config.maxOutputTokens;
        return {
          text: JSON.stringify(ac1.mockOutput),
          modelVersion: 'gemini-3.5-flash-lite',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 60, totalTokenCount: 260 }
        };
      }
    });

    await assess(pilotProvider, ac1.question, ac1.response, null, {
      postSubmission: true,
      privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }
    });
    expect(seenPilot.viva_answer).toBe(PILOT_TASK_LIMITS.VIVA_ANSWER.maxOutputTokens);
    expect(PILOT_TASK_LIMITS.VIVA_ANSWER.maxOutputTokens).toBe(800);
    expect(PILOT_TASK_LIMITS.PROJECT_UNDERSTANDING.maxOutputTokens).toBe(1500);
    expect(PILOT_TASK_LIMITS.VIVA_PLAN.maxOutputTokens).toBe(1800);
    expect(pilotGovernor.summary().totalTokensCommitted).toBe(260);
  });

  test('accounts Gemini disjoint thoughtsTokenCount vs Groq inclusive reasoning_tokens without double counting', async () => {
    // 1. Gemini disjoint semantics (totalTokenCount omitted -> must add thoughtsTokenCount cleanly)
    const gemGov = createBudgetGovernor({
      maxRequests: 5,
      maxCombinedTokens: 10_000,
      pricingPerMillion: { input: 1.0, output: 2.0 },
      allowedModels: ['gemini-3.5-flash-lite']
    });
    const gemProvider = makeProvider({
      config: paidConfig,
      budgetGovernor: gemGov,
      transport: async () => ({
        text: JSON.stringify(ac1.mockOutput),
        modelVersion: 'gemini-3.5-flash-lite',
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200, thoughtsTokenCount: 300 }
      })
    });
    await assess(gemProvider, ac1.question, ac1.response, null, {
      postSubmission: true,
      privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }
    });
    expect(gemGov.summary()).toMatchObject({
      promptTokensActual: 1000,
      completionTokensActual: 200,
      thinkingTokensActual: 300,
      totalTokensCommitted: 1500,
      estimatedCostUsd: 0.002 // (1000 * 1 + 500 * 2) / 1e6
    });

    // 2. Groq inclusive semantics (completion_tokens includes reasoning_tokens)
    const groqParsed = await callGroqApi(
      { model: 'openai/gpt-oss-120b', contents: [{ parts: [{ text: '{}' }] }] },
      { GROQ_API_KEY: 'dummy-groq-test-credential' },
      async () => ({
        ok: true,
        headers: new Headers(),
        json: async () => ({
          model: 'openai/gpt-oss-120b',
          choices: [{ message: { content: JSON.stringify(ac1.mockOutput) }, finish_reason: 'stop' }],
          usage: {
            prompt_tokens: 1000,
            completion_tokens: 500,
            total_tokens: 1500,
            completion_tokens_details: { reasoning_tokens: 300 }
          }
        })
      })
    );
    expect(groqParsed.usageMetadata).toEqual({
      promptTokenCount: 1000,
      candidatesTokenCount: 500,
      totalTokenCount: 1500,
      thoughtsTokenCount: 300,
      thoughtsIncludedInCandidates: true
    });

    const groqGov = createBudgetGovernor({
      maxRequests: 5,
      maxCombinedTokens: 10_000,
      pricingPerMillion: { input: 1.0, output: 2.0 }
    });
    const r = groqGov.reserve({ provider: 'groq', model: 'openai/gpt-oss-120b', estimatedInputTokens: 1000, maxOutputTokens: 700 });
    groqGov.reconcileSuccess(r, { usage: groqParsed.usageMetadata, returnedModel: 'openai/gpt-oss-120b' });
    expect(groqGov.summary()).toMatchObject({
      promptTokensActual: 1000,
      completionTokensActual: 500,
      thinkingTokensActual: 300,
      totalTokensCommitted: 1500,
      estimatedCostUsd: 0.002 // Must NOT double-bill 300 reasoning tokens on top of 500 completion tokens
    });
  });

  test('preserves fail-closed privacy rejection regardless of pilot or runtime taskLimits', async () => {
    let called = 0;
    const pilotGov = createBudgetGovernor({ maxRequests: 16, maxCombinedTokens: 40_000, taskLimits: PILOT_TASK_LIMITS });
    const freeProvider = makeProvider({
      config: freeConfig,
      budgetGovernor: pilotGov,
      transport: async () => { called++; throw new Error('Should not execute'); }
    });

    await expect(freeProvider.run({
      task: 'PROJECT_UNDERSTANDING',
      userData: { test: true },
      systemInstruction: 'Analyze project.',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      validate: (v) => v,
      privacyContext: { classification: 'AUTHORIZED_EVALUATION', consent: true },
      taskLimits: TASK_LIMITS
    })).rejects.toMatchObject({ code: 'PRIVACY_POLICY_BLOCKED' });

    expect(called).toBe(0);
    expect(pilotGov.summary().requestsExecuted).toBe(0);
  });

  test('handles explicit provider semantics with cached/tool tokens, prevents pilot expansion via request overrides, and stops immediately on post-reconcile overshoot', async () => {
    // 1. Gemini with cachedContentTokenCount + toolUsePromptTokenCount + thoughtsTokenCount
    const gemExtraGov = createBudgetGovernor({
      maxRequests: 5,
      maxCombinedTokens: 10_000,
      pricingPerMillion: { input: 1.0, output: 2.0 },
      allowedModels: ['gemini-3.5-flash-lite']
    });
    const gemExtraProv = makeProvider({
      config: paidConfig,
      budgetGovernor: gemExtraGov,
      transport: async () => ({
        text: JSON.stringify(ac1.mockOutput),
        modelVersion: 'gemini-3.5-flash-lite',
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: {
          promptTokenCount: 1000,
          cachedContentTokenCount: 400,
          toolUsePromptTokenCount: 100,
          candidatesTokenCount: 200,
          thoughtsTokenCount: 300,
          totalTokenCount: 2000
        }
      })
    });
    await assess(gemExtraProv, ac1.question, ac1.response, null, {
      postSubmission: true,
      privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }
    });
    expect(gemExtraGov.summary()).toMatchObject({
      promptTokensActual: 1100,
      completionTokensActual: 200,
      thinkingTokensActual: 300,
      cachedTokensActual: 400,
      totalTokensCommitted: 2000
    });
    expect(gemExtraGov.summary().estimatedCostUsd).toBeGreaterThan(0.0021);

    // 2. External budgetGovernor with PILOT_TASK_LIMITS blocks request-level expansion to wider TASK_LIMITS
    const seenClamped = [];
    const extPilotGov = createBudgetGovernor({
      maxRequests: 16,
      maxCombinedTokens: 40_000,
      taskLimits: PILOT_TASK_LIMITS,
      allowedModels: ['gemini-3.5-flash-lite']
    });
    const ordinaryProv = makeProvider({
      config: paidConfig,
      transport: async (input) => {
        seenClamped.push(input.config.maxOutputTokens);
        return {
          text: JSON.stringify(ac1.mockOutput),
          modelVersion: 'gemini-3.5-flash-lite',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 60, totalTokenCount: 260 }
        };
      }
    });
    await ordinaryProv.run({
      task: 'VIVA_PLAN',
      userData: { test: true },
      systemInstruction: 'Plan viva.',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      validate: (v) => v,
      privacyContext: { classification: 'SYNTHETIC_TEST', consent: true },
      budgetGovernor: extPilotGov,
      taskLimits: TASK_LIMITS // Attempted wider runtime override (3200) must clamp to pilot 1800
    });
    expect(seenClamped[0]).toBe(PILOT_TASK_LIMITS.VIVA_PLAN.maxOutputTokens);

    // 3. Narrower request-level override IS allowed (e.g., 500 < 1800)
    await ordinaryProv.run({
      task: 'VIVA_PLAN',
      userData: { test: true },
      systemInstruction: 'Plan viva.',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      validate: (v) => v,
      privacyContext: { classification: 'SYNTHETIC_TEST', consent: true },
      budgetGovernor: extPilotGov,
      taskLimits: { VIVA_PLAN: { maxOutputTokens: 500 } }
    });
    expect(seenClamped[1]).toBe(500);

    // 4. Truncated MAX_TOKENS / invalid JSON consumes upstream tokens, cleans reservation, and stops fail-closed without retrying
    const tightGov = createBudgetGovernor({
      maxRequests: 5,
      maxCombinedTokens: 2500,
      taskLimits: PILOT_TASK_LIMITS,
      allowedModels: ['gemini-3.5-flash-lite']
    });
    const overshootProv = makeProvider({
      config: paidConfig,
      budgetGovernor: tightGov,
      transport: async () => ({
        text: '{"broken": ',
        modelVersion: 'gemini-3.5-flash-lite',
        candidates: [{ finishReason: 'MAX_TOKENS' }],
        usageMetadata: { promptTokenCount: 2000, candidatesTokenCount: 650, totalTokenCount: 2650 }
      })
    });
    await expect(assess(overshootProv, ac1.question, ac1.response, null, {
      postSubmission: true,
      privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }
    })).rejects.toMatchObject({ code: 'INVALID_JSON' });

    expect(tightGov.summary()).toMatchObject({
      requestsExecuted: 1,
      reservedTokensOpen: 0,
      totalTokensCommitted: 2650,
      stopped: true,
      stopReason: 'BUDGET_TOKEN_LIMIT_EXCEEDED',
      reserveCeilingNature: 'PRE_CALL_ESTIMATE_ACTUAL_UPSTREAM_MAY_EXCEED',
      outcomes: { INVALID_JSON: 1 }
    });

    // 5. Ambiguous zero totalTokenCount without explicit 0 prompt/comp retains conservative estimate
    const ambGov = createBudgetGovernor({ maxRequests: 5, maxCombinedTokens: 10_000 });
    const ambRes = ambGov.reserve({ provider: 'google-gemini', model: 'gemini-3.5-flash-lite', estimatedInputTokens: 300, maxOutputTokens: 200 });
    ambGov.reconcileSuccess(ambRes, { usage: { totalTokenCount: 0 }, returnedModel: 'gemini-3.5-flash-lite' });
    expect(ambGov.summary()).toMatchObject({
      usageUnavailableCount: 1,
      totalTokensCommitted: 500,
      reservedTokensOpen: 0
    });
  });
});
