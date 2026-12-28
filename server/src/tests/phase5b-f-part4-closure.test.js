const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const mongoose = require('mongoose');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');

jest.mock('puppeteer', () => ({
  launch: jest.fn(async () => ({
    newPage: async () => ({
      setJavaScriptEnabled: async () => {},
      setRequestInterception: async () => {},
      on: () => {},
      setContent: async () => {},
      pdf: async () => Buffer.from('%PDF-1.4\n%CodeDNA-Part4-Test\n%%EOF\n', 'utf8')
    }),
    close: async () => {}
  }))
}));

const mockGroqTransport = jest.fn();
jest.mock('../services/providers/groq', () => {
  const actual = jest.requireActual('../services/providers/groq');
  return {
    ...actual,
    callGroqApi: (...args) => mockGroqTransport(...args)
  };
});

const app = require('../app');
const User = require('../models/User.model');
const Job = require('../models/IntelligenceJob.model');
const Assessment = require('../models/V3Assessment.model');
const Participant = require('../models/V3ParticipantAssessment.model');
const jobs = require('../services/ProjectIntelligence/jobs');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { RETENTION_MS } = require('../services/ProjectIntelligence/excerpts');
const { tick: automationTick, stop: stopAutomation } = require('../services/Reasoning/automation');
const evaluation = require('../services/VivaV3/evaluation');
const {
  PLAN_PROMPT_VERSION,
  prepare,
  validatePlan,
  blueprint,
  limitedBlueprint,
  catalogue,
  limitedCatalogue
} = require('../services/VivaV3/questions');
const { formatIntentRules } = require('../services/VivaV3/blueprint');
const {
  PROMPT_VERSION,
  assess,
  validateAnswer,
  schema: answerSchema
} = require('../services/VivaV3/answers');
const {
  provider,
  makeProvider,
  configuration,
  PILOT_TASK_LIMITS,
  experimentalGovernorConfigFromEnv
} = require('../services/providers/gemini');
const { createBudgetGovernor } = require('../services/providers/budgetGovernor');
const { initialize: initKeys } = require('../utils/initReportKey');
const { verify } = require('../services/Reports/integrity');
const { toZip } = require('./fixtures/phase1/projects');

const DATASET_PATH = path.resolve(__dirname, './fixtures/phase3-eval/dataset.json');
const DEMO_ZIP_PATH = path.resolve(__dirname, '../../../docs/evidence/demo-backup/codedna-synthetic-mern-demo.zip');
const PRIVACY = Object.freeze({ classification: 'SYNTHETIC_TEST', consent: true });

function findMongodBinary() {
  const candidates = [
    path.resolve(__dirname, '../../node_modules/.cache/mongodb-memory-server'),
    path.join(os.homedir(), '.cache', 'mongodb-binaries')
  ];
  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    const match = fs.readdirSync(dir).find((name) => /^mongod.*\.exe$|^mongod-[^-]+-[^-]+-\d/i.test(name));
    if (match) return path.join(dir, match);
  }
  return undefined;
}

describe('Phase 05B-F Part 4: Restart-Safe Ledger, Unified Viva Contract, Q1 Root Cause & Integration Closure', () => {
  const dataset = JSON.parse(fs.readFileSync(DATASET_PATH, 'utf8'));
  const p01 = dataset.projects.find((p) => p.id === 'p01-shoppulse-mern');
  const p02 = dataset.projects.find((p) => p.id === 'p02-clinic-mean-di');
  const p05 = dataset.projects.find((p) => p.id === 'p05-partial-notes');

  let mongoServer;
  let keyDir;
  let tempRoot;
  const savedEnv = { ...process.env };

  beforeAll(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codedna-part4-'));
    keyDir = path.join(tempRoot, 'keys');
    fs.mkdirSync(keyDir, { recursive: true });
    process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
    process.env.COOKIE_SECRET = crypto.randomBytes(32).toString('hex');
    process.env.CODEDNA_REPORT_KEY_DIR = keyDir;
    await initKeys();

    const systemBinary = findMongodBinary();
    mongoServer = await MongoMemoryServer.create(systemBinary ? { binary: { systemBinary } } : {});
    await mongoose.connect(mongoServer.getUri());
    await Promise.all([User.init(), Job.init(), Assessment.init(), Participant.init()]);
  }, 45_000);

  afterEach(() => {
    stopAutomation();
    evaluation.stop();
    mockGroqTransport.mockReset();
    provider.resetExperimentalBudget(null);
    for (const k of Object.keys(process.env)) {
      if (!(k in savedEnv)) delete process.env[k];
    }
    Object.assign(process.env, savedEnv);
    process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
    process.env.COOKIE_SECRET = process.env.COOKIE_SECRET || crypto.randomBytes(32).toString('hex');
    process.env.CODEDNA_REPORT_KEY_DIR = keyDir;
  });

  afterAll(async () => {
    await jobs.stop();
    stopAutomation();
    evaluation.stop();
    await mongoose.disconnect().catch(() => {});
    if (mongoServer) await mongoServer.stop().catch(() => {});
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test('Section 7: Persistent BudgetGovernor survives process restarts, retains crashed in-flight debits, locks ceilings, blocks concurrent overspend, and emits zero secrets', async () => {
    const ledgerPath = path.join(tempRoot, 'restart-ledger.json');
    const expId = 'part4-restart-test';

    // Process 1 reserves 2 calls, settles #1, and "crashes" with #2 still RESERVED
    const gov1 = createBudgetGovernor({
      experimentId: expId,
      ledgerPath,
      maxRequests: 3,
      maxRetries: 1,
      maxCombinedTokens: 9000,
      allowedModels: ['openai/gpt-oss-120b']
    });
    const r1 = gov1.reserve({ provider: 'groq', model: 'openai/gpt-oss-120b', estimatedInputTokens: 1500, maxOutputTokens: 800 });
    gov1.reconcileSuccess(r1, { usage: { promptTokenCount: 1100, candidatesTokenCount: 300, totalTokenCount: 1400 }, returnedModel: 'openai/gpt-oss-120b' });
    const r2Crashed = gov1.reserve({ provider: 'groq', model: 'openai/gpt-oss-120b', estimatedInputTokens: 1600, maxOutputTokens: 900, retryKind: 'validation' });
    expect(r2Crashed.status).toBe('RESERVED');

    // Simulated process restart with the same identity
    const gov2 = createBudgetGovernor({
      experimentId: expId,
      ledgerPath,
      maxRequests: 3,
      maxRetries: 1,
      maxCombinedTokens: 9000,
      allowedModels: ['openai/gpt-oss-120b']
    });
    expect(gov2.summary()).toMatchObject({
      experimentId: expId,
      persistentLedger: true,
      requestsExecuted: 2,
      initialRequests: 1,
      retriesExecuted: 1,
      unresolvedReservedCount: 1,
      totalTokensCommitted: 1400 + 2500
    });

    // Attempting to silently raise the ceiling or swap allowedModels under the SAME experimentId fails closed without corrupting disk ledger
    const sneakGov = createBudgetGovernor({
      experimentId: expId,
      ledgerPath,
      maxRequests: 10,
      maxRetries: 4,
      maxCombinedTokens: 50_000,
      allowedModels: ['openai/gpt-oss-120b']
    });
    expect(sneakGov.summary().stopped).toBe(true);
    expect(sneakGov.summary().stopReason).toBe('BUDGET_LEDGER_CONFIG_CONFLICT');
    expect(() => sneakGov.reserve({ provider: 'groq', model: 'openai/gpt-oss-120b', estimatedInputTokens: 1000, maxOutputTokens: 500 }))
      .toThrow(/BUDGET_STOP_TRIGGERED/);

    // Original authorized process can still take ONLY its final remaining slot (#3 of 3), and #4 blocks cleanly
    const r3 = gov2.reserve({ provider: 'groq', model: 'openai/gpt-oss-120b', estimatedInputTokens: 1200, maxOutputTokens: 800 });
    gov2.reconcileSuccess(r3, { usage: { promptTokenCount: 1000, candidatesTokenCount: 250, totalTokenCount: 1250 }, returnedModel: 'openai/gpt-oss-120b' });
    expect(() => gov2.reserve({ provider: 'groq', model: 'openai/gpt-oss-120b', estimatedInputTokens: 1000, maxOutputTokens: 800 }))
      .toThrow(/BUDGET_REQUEST_LIMIT/);

    // Ledger contains no secrets or prompts
    const rawLedger = fs.readFileSync(ledgerPath, 'utf8');
    expect(rawLedger).not.toMatch(/gsk_|AIza|Bearer|JWT_SECRET|promptText|userData/i);

    // Concurrent multi-process locking check (4 parallel child processes racing for maxRequests = 2)
    const concurrentLedger = path.join(tempRoot, 'concurrent-ledger.json');
    const bgModulePath = path.resolve(__dirname, '../services/providers/budgetGovernor.js').replace(/\\/g, '/');
    const childCode = `
      const { createBudgetGovernor } = require(${JSON.stringify(bgModulePath)});
      const g = createBudgetGovernor({
        experimentId: 'part4-race',
        ledgerPath: ${JSON.stringify(concurrentLedger)},
        maxRequests: 2,
        maxCombinedTokens: 10000,
        allowedModels: ['openai/gpt-oss-120b']
      });
      try {
        const r = g.reserve({ provider: 'groq', model: 'openai/gpt-oss-120b', estimatedInputTokens: 1000, maxOutputTokens: 500 });
        g.reconcileSuccess(r, { usage: { promptTokenCount: 900, candidatesTokenCount: 100, totalTokenCount: 1000 } });
        process.stdout.write('RESERVED:' + r.id);
      } catch (e) {
        process.stdout.write('BLOCKED:' + (e.code || e.message));
      }
    `;
    const runChild = () => new Promise((resolve) => {
      const child = spawn(process.execPath, ['-e', childCode], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => { out += d.toString(); });
      child.on('exit', () => resolve(out.trim()));
    });
    const results = await Promise.all([runChild(), runChild(), runChild(), runChild()]);
    expect(results.filter((r) => r.startsWith('RESERVED:')).length).toBe(2);
    expect(results.filter((r) => r.startsWith('BLOCKED:BUDGET_')).length).toBe(2);

    // Ordinary env config without CODEDNA_EXPERIMENT_ID/LEDGER_PATH remains purely in-memory
    const noLedgerSpec = experimentalGovernorConfigFromEnv({
      NODE_ENV: 'development',
      CODEDNA_EXPERIMENT_MAX_REQUESTS: '4',
      CODEDNA_EXPERIMENT_MAX_TOKENS: '10000'
    });
    expect(noLedgerSpec.options.ledgerPath).toBeUndefined();
    expect(configuration({}).provider).toBeTruthy();
  });

  test('Sections 9-10: Unified VIVA_PLAN contract covers all 10 standard intents + limited intents, prompt derivation, and rejection boundaries', async () => {
    const parsedMern = await analyze(toZip(p01.files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true, excerpts: true });
    const ctxMern = catalogue({ result: parsedMern, quality: parsedMern.quality }, {});
    const slotsMern = blueprint(ctxMern);

    const parsedDemo = await analyze(fs.readFileSync(DEMO_ZIP_PATH), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true, excerpts: true });
    const ctxDemo = catalogue({ result: parsedDemo, quality: parsedDemo.quality }, {});
    const slotsDemo = blueprint(ctxDemo);

    const parsedMean = await analyze(toZip(p02.files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true, excerpts: true });
    const ctxMean = catalogue({ result: parsedMean, quality: parsedMean.quality }, {});
    const slotsMean = blueprint(ctxMean);

    const parsedPartial = await analyze(toZip(p05.files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true, excerpts: true });
    const ctxLimited = limitedCatalogue({ result: parsedPartial, quality: parsedPartial.quality }, {});
    const slotsLimited = limitedBlueprint(ctxLimited);

    expect(PLAN_PROMPT_VERSION).toBe('codedna.viva-plan-prompt/5');
    expect(slotsMern.length).toBe(10);
    expect(slotsDemo.length).toBe(10);
    expect(slotsLimited.length).toBe(5);

    // Inspect derived systemInstruction actually sent to provider for MERN p01 (api-response), Demo MERN (api-responsibility), and Partial limited plans
    const capturedPrompts = [];
    for (const [label, ctx, slots] of [['mern', ctxMern, slotsMern], ['demo', ctxDemo, slotsDemo], ['limited', ctxLimited, slotsLimited]]) {
      const capProvider = makeProvider({
        config: () => ({ enabled: true, provider: 'groq', model: 'openai/gpt-oss-120b', tier: 'free', zdr: false, ordinaryPermitted: false, policy: 'nonconfidential/1', dailyLimit: 50, rpmLimit: 24, tpmLimit: 12000 }),
        sleep: async () => {},
        transport: async (req) => {
          capturedPrompts.push({ label, sys: req.config.systemInstruction });
          return {
            text: JSON.stringify({
              questions: slots.map((s) => ({
                sequence: s.sequence,
                criterionId: s.criterionId,
                difficulty: s.difficulty,
                featureId: s.feature.id,
                questionText: s.wording
              }))
            }),
            modelVersion: 'openai/gpt-oss-120b',
            usageMetadata: { promptTokenCount: 1500, candidatesTokenCount: 500, totalTokenCount: 2000 }
          };
        }
      });
      const res = await prepare(ctx, capProvider, true, PRIVACY);
      expect(res.origin).toBe('GROQ_GENERATED');
    }

    const demoSys = capturedPrompts.find((x) => x.label === 'demo').sys;
    for (const ruleLine of formatIntentRules(slotsDemo, false)) {
      expect(demoSys).toContain(ruleLine);
    }
    expect(demoSys).toContain('intent "api-responsibility"');
    expect(capturedPrompts.find((x) => x.label === 'mern').sys).toContain('intent "api-response"');
    expect(demoSys).toContain('remove');
    expect(capturedPrompts.find((x) => x.label === 'limited').sys).toContain('partially linked static code evidence');

    const makeQuestions = (slots, overrides = {}) => slots.map((s) => ({
      sequence: s.sequence,
      criterionId: s.criterionId,
      difficulty: s.difficulty,
      featureId: s.feature.id,
      questionText: overrides[s.sequence] || s.wording
    }));

    // Positive: legitimate concise equivalent questions across ALL 10 slots (with Slot 4 api-responsibility & harmless Unicode on Demo MERN)
    const demoEquiv = {
      1: 'What practical problem does looking up orders solve for users in this storefront?',
      2: 'If I wanted to look up products, where would we start the demonstration?',
      3: 'How does React manage the user browser interface when looking up orders?',
      4: 'Once a request to retrieve products reaches Express, what does the API handler run?',
      5: 'In React, how does clicking place order send a request via the API to the Express server?',
      6: 'What updated state should be visible on screen once fetching orders succeeds?',
      7: 'What is the main advantage of isolating database access on the server for products?',
      8: 'What is the database responsible for during the workflow for orders?',
      9: 'Suppose placing an order shows no confirmation\u2014what would you check first, and why?',
      10: 'If fetching products returns an error, what small interface feedback would you add?'
    };
    const demoValidated = validatePlan(ctxDemo, slotsDemo, { questions: makeQuestions(slotsDemo, demoEquiv) });
    expect(demoValidated).toHaveLength(10);
    expect(demoValidated[8].questionText).not.toContain('\u2014');

    // Negative coverage across every failure category in Section 10:
    // 1. Slot 4 api-responsibility missing delivery cue ("request/receives/reaches/arrives") -> PLAN_ALIGNMENT_4
    const slot4Index = slotsDemo.findIndex((s) => s.intent === 'api-responsibility');
    expect(slot4Index).toBe(3);
    expect(() => validatePlan(ctxDemo, slotsDemo, {
      questions: makeQuestions(slotsDemo, { 4: 'What is the Express server responsible for when looking up products?' })
    })).toThrow();
    // 2. Missing workflow stage on trace (slot 5)
    expect(() => validatePlan(ctxMern, slotsMern, {
      questions: makeQuestions(slotsMern, { 5: 'What does React render on screen when placing an order?' })
    })).toThrow();
    // 3. Wrong framework attribution (Angular on React MERN; React on Angular MEAN)
    expect(() => validatePlan(ctxMern, slotsMern, {
      questions: makeQuestions(slotsMern, { 3: 'What does Angular handle in the browser for orders?' })
    })).toThrow();
    expect(() => validatePlan(ctxMean, slotsMean, {
      questions: makeQuestions(slotsMean, { 3: 'What does React handle in the browser for bookings?' })
    })).toThrow();
    // 4. Generic technology trivia & unsupported source claims (Redis/Kubernetes + path leakage)
    expect(() => validatePlan(ctxMern, slotsMern, {
      questions: makeQuestions(slotsMern, { 2: 'How would you show Kubernetes caching first for looking up products?' })
    })).toThrow();
    expect(() => validatePlan(ctxMern, slotsMern, {
      questions: makeQuestions(slotsMern, { 4: 'When server/routes/orders.js receives a request for products, what happens?' })
    })).toThrow();
    // 5. Unrelated workflow topic (invoices on products)
    expect(() => validatePlan(ctxMern, slotsMern, {
      questions: makeQuestions(slotsMern, { 2: 'What would you show first to look up invoices here?' })
    })).toThrow();
    // 6. Excessive question length (>205)
    const longQ = 'Why would someone open this storefront application just to inspect every historical campus merchandise order entry including timestamps and line-item quantities inside their personal history view right now today?';
    expect(longQ.length).toBeGreaterThan(205);
    expect(() => validatePlan(ctxMern, slotsMern, {
      questions: makeQuestions(slotsMern, { 1: longQ })
    })).toThrow();
    // 7. Answer / verb leakage ("remove" / "save" on persistence; "JSON" on api-response)
    expect(() => validatePlan(ctxMern, slotsMern, {
      questions: makeQuestions(slotsMern, { 8: 'Which MongoDB collection does Mongoose remove or update for orders?' })
    })).toThrow();
    const apiRespIdx = slotsMean.findIndex((s) => s.intent === 'api-response');
    if (apiRespIdx >= 0) {
      expect(() => validatePlan(ctxMean, slotsMean, {
        questions: makeQuestions(slotsMean, { [apiRespIdx + 1]: 'Why does Express return JSON back when booking?' })
      })).toThrow();
    }
    // 8. Lexical compliance vs pedagogical check: keyword-stuffed question passes lexical cues cleanly, proving evaluator preview stays required
    const lexicalOnly = 'What does Express handle when a request for products arrives?';
    expect(validatePlan(ctxDemo, slotsDemo, {
      questions: makeQuestions(slotsDemo, { 4: lexicalOnly })
    })[3].questionText).toContain('request');
    expect(lexicalOnly.endsWith('?')).toBe(true);
  });

  test('Section 11: Q1 MISSING_OR_INVALID_CONCEPT sub-causes produce pinpointed validationDetail, repair on retry, and preserve safe PENDING_REVIEW when unrecovered', async () => {
    expect(PROMPT_VERSION).toBe('codedna.answer-prompt/5');
    const q1 = {
      questionId: 'vq_829aa45037b642c265c0b68f',
      criterionId: 'DU-01',
      questionText: 'Why would someone open this application to look up orders?',
      objective: 'Explain a useful outcome',
      concepts: [{
        id: 'purpose',
        description: 'Describes a plausible user goal consistent with looking up orders.',
        evidenceIds: ['ev_36ab2406b611603f7e66109b', 'ev_4649cf6f940b8b69957138aa'],
        alternatives: ['explains a real user need or outcome addressed by this workflow'],
        essential: true
      }],
      anchors: [
        'Shows no relevant understanding of the question.',
        'Identifies an isolated point related to the question.',
        'Explains a relevant part with an important gap.',
        'Explains the main idea with a limited omission.',
        'Describes a plausible user goal consistent with looking up orders.'
      ]
    };
    const q1Answer = 'Users open the storefront to check their past campus merchandise purchases, quantities, and product titles fetched by loadMyOrders.';
    const validOut = {
      questionId: q1.questionId,
      criterionId: 'DU-01',
      proposedLevel: 4,
      concepts: [{
        id: 'purpose',
        status: 'DEMONSTRATED',
        quote: 'check their past campus merchandise purchases, quantities, and product titles',
        evidenceIds: ['ev_36ab2406b611603f7e66109b', 'ev_4649cf6f940b8b69957138aa']
      }],
      explanation: 'Explains a plausible user goal (checking past campus purchases, quantities, and titles) grounded in loadMyOrders.',
      clarificationTarget: null
    };

    // Assert Groq strict schema keeps field descriptions since maxLength/minItems/maximum are stripped on wire
    expect(answerSchema.properties.explanation.description).toContain('480');
    expect(answerSchema.properties.concepts.description).toContain('1-to-1');

    // Pinpoint EVERY sub-cause that previously collapsed into silent MISSING_OR_INVALID_CONCEPT
    const cases = [
      [{ ...validOut, questionId: 'Q1' }, 'questionId mismatch'],
      [{ ...validOut, criterionId: 'DU-02' }, 'criterionId mismatch'],
      [{ ...validOut, proposedLevel: 5 }, 'proposedLevel must be null or integer 0..4'],
      [{ ...validOut, explanation: 'x'.repeat(495) }, 'explanation must be 8..480 chars (got 495)'],
      [{ ...validOut, concepts: [...validOut.concepts, ...validOut.concepts] }, 'concepts must contain exactly 1 item(s)']
    ];
    for (const [badOut, expectedDetail] of cases) {
      let caught = null;
      try { validateAnswer(q1, q1Answer, null, badOut); } catch (e) { caught = e; }
      expect(caught).not.toBeNull();
      expect(caught.validationReason).toBe('MISSING_OR_INVALID_CONCEPT');
      expect(caught.validationDetail).toContain(expectedDetail);
    }

    // Verify retry repair loop passes exact pinpointed validationDetail and recovers cleanly on Attempt 2
    const seenInstructions = [];
    let attempt = 0;
    const recoverProvider = makeProvider({
      config: () => ({ enabled: true, provider: 'groq', model: 'openai/gpt-oss-120b', tier: 'free', zdr: false, ordinaryPermitted: false, policy: 'nonconfidential/1', dailyLimit: 50, rpmLimit: 24, tpmLimit: 20_000 }),
      sleep: async () => {},
      transport: async (req) => {
        attempt++;
        seenInstructions.push(req.config.systemInstruction);
        return {
          text: JSON.stringify(attempt === 1 ? { ...validOut, explanation: 'A'.repeat(492) } : validOut),
          modelVersion: 'openai/gpt-oss-120b',
          usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 220, totalTokenCount: 1420 }
        };
      }
    });
    const repaired = await assess(recoverProvider, q1, q1Answer, null, { postSubmission: true, privacyContext: PRIVACY });
    expect(repaired.attempts).toBe(2);
    expect(repaired.proposedLevel).toBe(4);
    expect(seenInstructions[0]).toContain('Identity fields (questionId, criterionId) are bound deterministically by the server');
    expect(seenInstructions[1]).toContain('explanation must be 8..480 chars (got 492)');

    // Persistent bad output preserves safe PENDING_REVIEW
    const badProvider = makeProvider({
      config: () => ({ enabled: true, provider: 'groq', model: 'openai/gpt-oss-120b', tier: 'free', zdr: false, ordinaryPermitted: false, policy: 'nonconfidential/1', dailyLimit: 50, rpmLimit: 24, tpmLimit: 20_000 }),
      sleep: async () => {},
      transport: async () => ({
        text: JSON.stringify({ ...validOut, concepts: [] }),
        modelVersion: 'openai/gpt-oss-120b',
        usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 150, totalTokenCount: 1350 }
      })
    });
    await expect(assess(badProvider, q1, q1Answer, null, { postSubmission: true, privacyContext: PRIVACY }))
      .rejects.toMatchObject({
        code: 'INVALID_OUTPUT',
        metadata: {
          validationReason: 'MISSING_OR_INVALID_CONCEPT',
          validationDetail: expect.stringContaining('concepts must contain exactly 1 item(s)')
        }
      });
  });

  test('Section 16: Offline AI-origin MERN viva plan integrates into evaluator preview, participant handoff, concept checklists, and signed report without reusing mismatched answers', async () => {
    const ledgerPath = path.join(tempRoot, 'integration-closure-ledger.json');
    delete process.env.CODEDNA_OFFLINE_NETWORK_GUARD;
    process.env.CODEDNA_PROFILE = 'defense';
    process.env.GROQ_API_KEY = 'gsk_test_offline_mock_00000000000000000000';
    process.env.CODEDNA_REASONING_GROQ = 'enabled';
    process.env.CODEDNA_REASONING_GROQ_MODEL = 'openai/gpt-oss-120b';
    process.env.CODEDNA_GROQ_TIER = 'free';
    process.env.CODEDNA_GROQ_RPM = '60';
    process.env.CODEDNA_GROQ_TPM = '60000';
    process.env.CODEDNA_LLM_PROVIDER = 'groq';
    process.env.CODEDNA_LLM_FALLBACK = 'disabled';
    process.env.CODEDNA_REASONING_GEMINI = 'disabled';
    process.env.CODEDNA_ALLOW_ORDINARY_AI = 'disabled';
    process.env.CODEDNA_FYP_EXTERNAL = 'enabled';
    process.env.CODEDNA_FYP_DEMO_SHA256 = '085a042e188606c326cc401a654bb82dfdf72541f56e4795238a3f74e4953a56';
    process.env.CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS = 'enabled';
    process.env.CODEDNA_EXPERIMENT_ID = 'part4-integration-offline';
    process.env.CODEDNA_EXPERIMENT_LEDGER_PATH = ledgerPath;
    process.env.CODEDNA_EXPERIMENT_MAX_REQUESTS = '20';
    process.env.CODEDNA_EXPERIMENT_MAX_RETRIES = '2';
    process.env.CODEDNA_EXPERIMENT_MAX_TOKENS = '36000';
    process.env.CODEDNA_EXPERIMENT_PILOT_LIMITS = 'enabled';
    process.env.CODEDNA_EXPERIMENT_UNDERSTANDING_MAX_OUTPUT = '2100';
    process.env.CODEDNA_EXPERIMENT_ALLOWED_MODELS = 'openai/gpt-oss-120b';

    const evalUser = await User.create({
      name: 'Part 4 Integration Evaluator',
      email: `p4-eval-${Date.now()}@example.test`,
      password: 'Part4!Password123',
      role: 'evaluator'
    });
    const token = jwt.sign({ id: evalUser._id, role: evalUser.role }, process.env.JWT_SECRET, { expiresIn: '1h' });

    const aiSlotQuestions = (slots) => slots.map((s) => ({
      sequence: s.sequence,
      criterionId: s.criterionId,
      difficulty: s.difficulty,
      featureId: s.featureId,
      questionText: {
        purpose: `What user need does looking up ${s.topic || 'orders'} serve in this storefront?`,
        demonstration: `If you demonstrate looking up ${s.topic || 'products'}, what do you show first?`,
        interface: `What does React handle in the browser for looking up ${s.topic || 'orders'}?`,
        'api-responsibility': `When a browser request for ${s.topic || 'products'} arrives, what does the Express handler do?`,
        trace: `How does submitting an ${s.topic || 'order'} in React travel via an API request to Express?`,
        'visible-outcome': `What should a user see after their request for ${s.topic || 'orders'} succeeds?`,
        'data-boundary': `Why keep MongoDB access behind the server instead of the browser for ${s.topic || 'products'}?`,
        persistence: `What role does the database play during the workflow for ${s.topic || 'orders'}?`,
        diagnose: `Suppose no confirmation appears for ${s.topic || 'orders'}. What would you check first, and why?`,
        change: `If a ${s.topic || 'products'} request fails, what UI feedback change would you add?`
      }[s.intent] || `How does ${s.topic || 'workflow'} operate here?`
    }));

    mockGroqTransport.mockImplementation(async (input) => {
      const schemaName = input?.config?.schemaName || '';
      const userData = JSON.parse(input?.contents?.[0]?.parts?.[0]?.text || '{}');
      if (schemaName === 'viva_plan') {
        return {
          text: JSON.stringify({ questions: aiSlotQuestions(userData.slots) }),
          modelVersion: 'openai/gpt-oss-120b',
          usageMetadata: { promptTokenCount: 1650, candidatesTokenCount: 620, totalTokenCount: 2270, thoughtsIncludedInCandidates: true }
        };
      }
      if (schemaName === 'project_understanding') {
        const flows = userData.workflows || [];
        const findings = userData.findings || [];
        const models = userData.models || [];
        const components = userData.components || [];
        const validId = flows[0]?.id || models[0]?.id || components[0]?.id || 'MNT-01';
        return {
          text: JSON.stringify({
            projectPurpose: 'ShopPulse Campus Store enables campus merchandise browsing and ordering with React, Express, and MongoDB.',
            targetUsers: [{ role: 'Customer', evidenceIds: [flows[0]?.id || validId] }],
            architectureNarrative: 'React StorefrontApp sends Axios calls to /api/products and /api/orders, Express checks JWT tokens and persists Orders.',
            technologyRoles: [
              { name: 'React', role: 'Handles StorefrontApp catalog and order UI.', evidenceIds: [components[0]?.id || validId] },
              { name: 'Express', role: 'Handles /api/products and /api/orders API endpoints.', evidenceIds: [flows[0]?.id || validId] },
              { name: 'MongoDB', role: 'Stores Product and Order documents via Mongoose.', evidenceIds: [models[0]?.id || validId] }
            ],
            featureHighlights: flows.slice(0, 3).map((f) => ({
              flowId: f.id,
              plainTitle: f.name || 'Storefront workflow',
              explanation: 'Static trace connects StorefrontApp HTTP calls through Express handlers to Mongoose operations.',
              limitations: ['Runtime behavior is unverified by static analysis.']
            })),
            keyStrengths: [{ title: 'Authenticated order route', explanation: 'Order handlers require JWT auth.', evidenceIds: [flows.at(-1)?.id || validId] }],
            reviewConcerns: findings.slice(0, 2).map((f) => ({
              findingId: f.id,
              ruleId: f.ruleId,
              whyItMatters: 'Recorded static pattern needs human review during assessment.',
              practicalImpact: 'Unchecked inputs can affect API reliability.',
              whatToInspect: 'Inspect controller validation and query filters in Express.',
              recommendation: 'Review the handler before approving criteria.',
              scopeLimit: 'Static analysis cannot confirm runtime inputs.'
            })),
            nextActions: [{ text: 'Review static SEC-04 and REL-01 findings in source explorer.', evidenceIds: [findings[0]?.id || validId] }],
            unverifiedClaims: ['Runtime server execution and live MongoDB queries were not executed.']
          }),
          modelVersion: 'openai/gpt-oss-120b',
          usageMetadata: { promptTokenCount: 2500, candidatesTokenCount: 650, totalTokenCount: 3150, thoughtsIncludedInCandidates: true }
        };
      }
      if (schemaName === 'auto_reasoning') {
        if (userData.task !== 'criterion') {
          const candidates = userData.candidates || [];
          const connected = candidates.filter((c) => c.type === 'CONNECTED_WORKFLOW').slice(0, 2);
          const others = candidates.filter((c) => c.type !== 'CONNECTED_WORKFLOW').slice(0, 4);
          const picks = [...new Set([...connected, ...others].map((c) => c.n))].slice(0, 6);
          return {
            text: JSON.stringify({ picks }),
            modelVersion: 'openai/gpt-oss-120b',
            usageMetadata: { promptTokenCount: 440, candidatesTokenCount: 80, totalTokenCount: 520, thoughtsIncludedInCandidates: true }
          };
        }
        const candidates = userData.candidates || [];
        const proposedLevel = Math.min(3, userData.maximumSupportedLevel ?? 2);
        const directCandidates = candidates.filter((c) =>
          c.status === 'RESOLVED' ||
          (c.rule && c.usage === 'DIRECT_EVIDENCE' && ['PASS', 'OBSERVED_CONTROL', 'ISSUE_DETECTED'].includes(c.outcome) && Array.isArray(c.metrics) && c.metrics.length > 0) ||
          (!c.rule && ['OBSERVED_CONTROL', 'ISSUE_DETECTED'].includes(c.outcome) && ['DIRECT', 'CORROBORATED'].includes(c.strength))
        );
        const support = (directCandidates.length ? directCandidates : candidates).slice(0, 2).map((c) => c.n);
        const used = new Set(support);
        const limitations = candidates.filter((c) => !used.has(c.n)).slice(0, 1).map((c) => c.n);
        return {
          text: JSON.stringify({ proposedLevel, reason: 'EVIDENCE_SUPPORTS_LEVEL', support, limitations }),
          modelVersion: 'openai/gpt-oss-120b',
          usageMetadata: { promptTokenCount: 750, candidatesTokenCount: 150, totalTokenCount: 900, thoughtsIncludedInCandidates: true }
        };
      }
      if (schemaName === 'viva_answer') {
        const quote = String(userData.answer || '').slice(0, 60);
        return {
          text: JSON.stringify({
            questionId: userData.questionId,
            criterionId: userData.criterionId,
            proposedLevel: 4,
            concepts: userData.concepts.map((c) => ({
              id: c.id,
              status: 'DEMONSTRATED',
              quote,
              evidenceIds: [c.evidenceIds[0]]
            })),
            explanation: 'Answer explicitly addresses the generated prompt and concept evidence cleanly.',
            clarificationTarget: null
          }),
          modelVersion: 'openai/gpt-oss-120b',
          usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 220, totalTokenCount: 1420, thoughtsIncludedInCandidates: true }
        };
      }
      throw new Error('Unexpected mock schema: ' + schemaName);
    });

    const zipBuf = fs.readFileSync(DEMO_ZIP_PATH);
    process.env.CODEDNA_VIVA_PARTICIPANT_ORIGIN = 'http://127.0.0.1:5185';

    // Submit demo project matching actual v3 projects multipart contract
    const up = await request(app)
      .post('/api/v3/projects')
      .set('Authorization', 'Bearer ' + token)
      .set('Idempotency-Key', 'part4-int-' + Date.now())
      .field('processing', 'demo')
      .field('displayName', 'ShopPulse Part 4 AI Plan Closure')
      .attach('codebase', zipBuf, 'codedna-synthetic-mern-demo.zip')
      .expect(202);
    await jobs.stop();
    const projectId = up.body.job.id;

    // Deterministically complete static AST analysis cleanly
    const rawJob = await Job.findById(projectId).lean();
    const analyzed = await analyze(zipBuf, { type: 'zip', requestHash: '085a042e188606c326cc401a654bb82dfdf72541f56e4795238a3f74e4953a56' }, intakeLimits({}), () => {}, undefined, { quality: true, excerpts: true });
    const { quality, sourceEvidence, ...result } = analyzed;
    await Job.updateOne({ _id: projectId }, {
      $set: {
        state: 'INTELLIGENCE_READY',
        phase: 'INTELLIGENCE_READY',
        result,
        quality,
        sourceEvidence,
        sourceEvidenceExpiresAt: new Date(Date.now() + RETENTION_MS),
        finishedAt: new Date()
      }
    });
    await jobs.releaseFile(rawJob.source.fileId);

    // Consolidated upload pipeline runs 1 understanding task; cohort viva plan is prepared on demand.
    await Job.updateOne({ _id: projectId }, { $set: { 'automation.nextAt': new Date(0) } });
    await automationTick(provider, process.env);

    const doneJob = await Job.findById(projectId).select('+result +quality +sourceEvidence').lean();
    expect(doneJob.automation.state).toBe('READY');
    expect(doneJob.automation.issues || {}).toEqual({});
    // Explicitly prepare the cohort /5 plan on demand (matching the consolidated pipeline contract)
    const { projectPlan } = require('../services/VivaV3/planCache');
    await projectPlan({ owner: doneJob.owner, snapshotId: doneJob.result.snapshotId }, doneJob, {
      provider, authorized: true, cohort: 'synthetic',
      privacyContext: { classification: 'SYNTHETIC_TEST', consent: true, scope: 'PROJECT_FACTS' },
      recover: true
    });

    // Verify PQ-04 human review + participant viva creation yields GROQ_GENERATED AI-origin plan in preview!
    const assRes = await request(app).post(`/api/v3/projects/${projectId}/assessment`).set('Authorization', 'Bearer ' + token).send({}).expect(201);
    const reasoningRes = await request(app).get(`/api/v3/projects/${projectId}/reasoning`).set('Authorization', 'Bearer ' + token).expect(200);
    const pq04Cand = (reasoningRes.body.automation?.accessCandidates || []).find((c) => c.accessScope?.policy === 'RESTRICTED_ENDPOINT') ||
      reasoningRes.body.automation?.accessCandidates?.[0];
    await request(app)
      .post(`/api/v3/assessments/${assRes.body.assessment.id}/criteria/PQ-04/review`)
      .set('Authorization', 'Bearer ' + token)
      .send({
        action: 'ADD_SCOPED_OBSERVATION',
        revision: assRes.body.assessment.revision,
        level: Math.min(3, pq04Cand.maximum),
        accessScope: pq04Cand.accessScope,
        evidenceIds: pq04Cand.evidenceIds,
        reason: 'Verified authentication middleware coverage across order routes.'
      })
      .expect(200);

    const roster = (await Job.findById(projectId).select('+roster').lean()).roster;
    const demoMember = roster.find((m) => m.demo === true);
    const partCreate = await request(app)
      .post(`/api/v3/projects/${projectId}/participants`)
      .set('Authorization', 'Bearer ' + token)
      .send({ memberId: String(demoMember._id), syntheticEvaluation: true })
      .expect(201);
    const aid = partCreate.body.assessment.id;

    // Preview endpoint MUST surface GROQ_GENERATED plan + verified concept checklists BEFORE handoff
    const previewRes = await request(app)
      .get(`/api/v3/participant-assessments/${aid}`)
      .set('Authorization', 'Bearer ' + token)
      .expect(200);
    const plan = previewRes.body.assessment.plan;
    expect(plan.origin).toBe('GROQ_GENERATED');
    expect(plan.processing.promptVersion).toBe('codedna.viva-plan-prompt/5');
    expect(plan.questions).toHaveLength(10);
    expect(plan.questions.every((q) => Array.isArray(q.concepts) && q.concepts.length >= 1 && q.questionText.endsWith('?'))).toBe(true);
    expect(plan.questions[3].intent).toBe('api-responsibility');

    // Participant handoff -> session activation -> domain-matched answers -> deferred Groq evaluation -> signed report
    const handoffRes = await request(app)
      .post(`/api/v3/participant-assessments/${aid}/handoff`)
      .set('Authorization', 'Bearer ' + token)
      .send({ revision: previewRes.body.assessment.revision, approveAndFreeze: true })
      .expect(200);
    const seatHeaders = { Origin: 'http://127.0.0.1:5185', 'X-CodeDNA-Viva': '1' };
    const activateRes = await request(app)
      .post('/api/v3/viva/session/activate')
      .set(seatHeaders)
      .send({ code: handoffRes.body.code })
      .expect(200);
    const cookie = activateRes.headers['set-cookie'][0].split(';')[0];
    await request(app).post('/api/v3/viva/session/start').set(seatHeaders).set('Cookie', cookie).send({ consent: true }).expect(200);

    // Explicitly submit tailored answers directly matching each newly generated AI question's intent
    const answersByIntent = {
      purpose: 'Users open the storefront to check past campus merchandise purchases loaded via loadMyOrders.',
      demonstration: 'I would first demonstrate StorefrontApp mounting and calling loadCatalog with the catalog grid.',
      interface: 'React loads order history into component state via loadMyOrders and renders order items.',
      'api-responsibility': 'Express handles GET /api/products in listProducts, queries Product documents, and returns items.',
      trace: 'React submits POST /api/orders from StorefrontApp through Axios to Express createOrder after auth.',
      'visible-outcome': 'The user sees the refreshed Order History list showing their purchased product title and quantity.',
      'data-boundary': 'Keeping MongoDB queries on the Express server prevents exposing raw database credentials or bypasses.',
      persistence: 'MongoDB creates and stores the new Order document linking product and user records.',
      diagnose: 'I would first check the Network tab and POST /api/orders status to see whether the client or server failed.',
      change: 'I would display a clear inline error alert below the product list with a retry action.'
    };

    for (let i = 0; i < 10; i++) {
      const s = await request(app).get('/api/v3/viva/session').set(seatHeaders).set('Cookie', cookie).expect(200);
      const qObj = plan.questions[i];
      expect(s.body.session.question.id).toBe(qObj.questionId);
      expect(s.body.session.question.wording).toBe(qObj.questionText);
      await request(app)
        .post('/api/v3/viva/session/answer')
        .set(seatHeaders)
        .set('Cookie', cookie)
        .send({ questionId: qObj.questionId, requestId: crypto.randomUUID(), response: answersByIntent[qObj.intent] })
        .expect(200);
    }
    await request(app).post('/api/v3/viva/session/complete').set(seatHeaders).set('Cookie', cookie).send({}).expect(200);

    for (let i = 0; i < 12; i++) {
      await evaluation.tick(provider, process.env);
      const r = await Participant.findById(aid).lean();
      if (r.evaluation?.status !== 'QUEUED') break;
    }

    let evalRes = await request(app).get(`/api/v3/participant-assessments/${aid}/result`).set('Authorization', 'Bearer ' + token).expect(200);
    const pendingQualityIds = evalRes.body.review.quality.filter((q) => q.needsReview).map((q) => q.criterionId);
    if (pendingQualityIds.length) {
      expect(evalRes.body.review.ready).toBe(false);
      let curAss = (await request(app).get(`/api/v3/assessments/${assRes.body.assessment.id}`).set('Authorization', 'Bearer ' + token).expect(200)).body.assessment;
      for (const cid of pendingQualityIds) {
        const crit = curAss.criteria.find((c) => c.criterionId === cid);
        const upd = await request(app)
          .post(`/api/v3/assessments/${assRes.body.assessment.id}/criteria/${cid}/review`)
          .set('Authorization', 'Bearer ' + token)
          .send({
            action: 'CORRECT',
            revision: curAss.revision,
            level: Math.min(3, crit.maximumSupportedLevel ?? 2),
            reason: `Human evaluator reviewed ${cid} source evidence under the consolidated 1-step pipeline.`
          })
          .expect(200);
        curAss = upd.body.assessment;
      }
      evalRes = await request(app).get(`/api/v3/participant-assessments/${aid}/result`).set('Authorization', 'Bearer ' + token).expect(200);
    }
    expect(evalRes.body.review.ready).toBe(true);
    expect(evalRes.body.individual.evaluation.status).toBe('COMPLETE');

    const approveRes = await request(app)
      .post(`/api/v3/participant-assessments/${aid}/result/approve`)
      .set('Authorization', 'Bearer ' + token)
      .send({
        revision: evalRes.body.revision,
        qualityRevision: evalRes.body.review.qualityRevision,
        requestId: crypto.randomUUID()
      })
      .expect(200);

    const rptRes = await request(app).get(`/api/v3/reports/${approveRes.body.payload.reportId}`).set('Authorization', 'Bearer ' + token).expect(200);
    expect(verify(rptRes.body.payload, rptRes.body.envelope, 'REPORT')).toBe('VALID');
    expect(rptRes.body.payload.viva.origin).toBe('GROQ_GENERATED');
    expect(fs.existsSync(ledgerPath)).toBe(true);
  }, 45_000);
});
