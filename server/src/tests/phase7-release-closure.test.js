jest.mock('puppeteer', () => ({ launch: jest.fn() }));
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  classifyTopicFamily,
  preferredFamiliesForContext,
  buildDynamicInput,
  validateDynamicPlan,
  prepareDynamic
} = require('../services/EvaluatorAgent/dynamicViva');
const { buildProjectKnowledge, isProjectKnowledgeFresh } = require('../services/EvaluatorAgent/knowledgeProfile');
const { freeze, validateExtension } = require('../services/Reports/explainable');
const { render: printRender } = require('../services/Reports/print');
const { html: pdfHtml } = require('../services/Reports/pdf');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { DOMAINS, FOLLOWUPS, hash } = require('../services/VivaV3/policy');
const DEMO_ZIP = path.resolve(__dirname, '../../../docs/evidence/demo-backup/codedna-synthetic-mern-demo.zip');
const { followup } = require('../services/VivaV3/answers');
const lifecycle = require('../services/VivaV3/lifecycle');
const evaluation = require('../services/VivaV3/evaluation');
const User = require('../models/User.model');
const Job = require('../models/IntelligenceJob.model');
const V3Assessment = require('../models/V3Assessment.model');
const Participant = require('../models/V3ParticipantAssessment.model');

function findMongod() {
  const cache = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  if (!fs.existsSync(cache)) return null;
  const hit = fs.readdirSync(cache).find((n) => /^mongod.*\.exe$/i.test(n));
  return hit ? path.join(cache, hit) : null;
}

describe('Phase 07 — Release Closure: Semantic Diversity, Fallback Integrity, Hybrid Lifecycle, Holistic Scheduling & Print/7 Report', () => {
  let mongo;
  beforeAll(async () => {
    const sys = findMongod();
    mongo = await MongoMemoryServer.create(sys ? { binary: { systemBinary: sys } } : {});
    await mongoose.connect(mongo.getUri());
    await Promise.all([User.init(), Job.init(), V3Assessment.init(), Participant.init()]);
  }, 45_000);
  afterAll(async () => {
    await mongoose.disconnect();
    if (mongo) await mongo.stop();
  });

  test('1. Semantic topic families drive conceptual diversity beyond literal wording & surface small-project limits', async () => {
    const snap = 'snap_' + '1'.repeat(64);
    const ev = (c) => 'ev_' + c.repeat(24);
    const flow = (c) => 'flow_' + c.repeat(24);
    const mkFeat = (c, label, action) => ({
      id: flow(c), label, subject: label.split(' ')[0], method: 'POST', action,
      evidenceIds: [ev('1'), ev('2'), ev('3')],
      facts: { frontend: ev('1'), request: ev('2'), backend: ev('3'), operation: ev('3'), operationName: 'create' }
    });
    const cat = {
      snapshotId: snap, stack: 'MERN', frontendKind: 'React', mode: 'STANDARD',
      features: [mkFeat('a', 'order create', 'create'), mkFeat('b', 'product list', 'read'), mkFeat('c', 'order history', 'read')]
    };
    expect(classifyTopicFamily('What risks arise from raw request filter objects in MongoDB?', 'DU-05')).toBe('query_injection');
    expect(classifyTopicFamily('How should unhandled async errors be forwarded via next(err)?', 'DU-05')).toBe('async_error_handling');
    expect(classifyTopicFamily('How does auth middleware protect the order route?', 'DU-02')).toBe('auth_middleware');
    expect(classifyTopicFamily('How would you add pagination when the bookings collection grows large?', 'DU-05')).toBe('pagination_scale');

    const avoided = ['query_injection', 'async_error_handling', 'stock_validation', 'auth_middleware', 'filtering_query', 'order_lifecycle'];
    const preferred = preferredFamiliesForContext(cat, avoided);
    expect(preferred.length).toBeGreaterThanOrEqual(4);
    for (const bad of avoided) expect(preferred).not.toContain(bad);

    const input = buildDynamicInput(cat, null, { priorTopics: ['du-04-order-stock'], priorFamilies: avoided, participantSeed: 'p2' });
    expect(input.avoidSemanticFamilies).toEqual(avoided);
    expect(input.preferUnusedAngles).toEqual(preferred);
    expect(input.diversityConstraint).toBe('SMALL_PROJECT_LIMITED_WORKFLOWS');

    let called = false;
    const plan = await prepareDynamic(cat, null, {
      async run(req) {
        called = true;
        const diffs = ['FOUNDATIONAL', 'FOUNDATIONAL', 'FOUNDATIONAL', 'FOUNDATIONAL', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'APPLIED', 'ANALYTICAL'];
        const qs = [
          'What fields belong in the Product schema for catalog display?',
          'Explain why separating client views from server controllers improves maintainability.',
          'How does React manage local state when a shopper submits a form?',
          'Which ownership check prevents one customer from reading another customer order?',
          'How does the backend return HTTP 400 when an invalid identifier is submitted?',
          'What pagination parameters help keep large product listings responsive?',
          'How do you debug orders disappearing right after a page refresh?',
          'What UI feedback helps users recover if a request fails silently?',
          'Compare soft deletion versus permanent deletion for historical order records.',
          'How would you prevent double submission if a customer clicks checkout twice?'
        ];
        const refByFeatureId = new Map((req.userData.features || []).map((f) => [f.featureId, f.evidenceRefs.map((r) => r.alias)]));
        return {
          value: req.validate({
            questions: qs.map((questionText, i) => {
              const fid = cat.features[i % 3].id;
              return {
                sequence: i + 1, criterionId: DOMAINS[Math.floor(i / 2)], difficulty: diffs[i],
                featureId: fid, questionText, objective: 'Check conceptual understanding ' + (i + 1),
                concepts: [{ id: 'c_' + i, description: 'Demonstrates accurate concept explanation.', alternatives: [], evidenceIds: (refByFeatureId.get(fid) || []).slice(0, 2) }]
              };
            })
          }),
          actualProvider: 'google-gemini', returnedModel: 'gemini-3.5-flash-lite', attempts: 1, totalConsumedTokens: 2000
        };
      }
    }, { authorized: true, privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }, priorFamilies: avoided, attemptSeed: 'p2' });
    expect(called).toBe(true);
    expect(plan.planOriginMode).toBe('DYNAMIC_INDEPENDENT');
    expect(plan.priorFamiliesUsedCount).toBe(avoided.length);
    expect(plan.diversityNote).toMatch(/Limited source workflows/i);
    expect(plan.semanticFamiliesCovered.length).toBeGreaterThanOrEqual(6);
  });

  test('2. Non-silent fallback integrity, immutability, pause/resume & participant isolation', async () => {
    const owner = await User.create({ name: 'Eval', email: 'p7e@test.example', password: 'Password123!', role: 'evaluator' });
    const other = await User.create({ name: 'Other', email: 'p7o@test.example', password: 'Password123!', role: 'evaluator' });
    const zipCandidates = [
      path.resolve(__dirname, '../../../docs/evidence/demo-backup/codedna-synthetic-mern-demo.zip'),
      path.resolve(__dirname, '../../../docs/evidence/demo-backup/codedna-synthetic-mern-demo.zip')
    ];
    const zipBytes = fs.readFileSync(zipCandidates.find((p) => fs.existsSync(p)));
    const { quality, ...result } = await analyze(zipBytes, { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
    const job = await Job.create({
      owner: owner._id, state: 'INTELLIGENCE_READY', title: 'P7 Test Store',
      source: { type: 'zip', requestHash: crypto.createHash('sha256').update(zipBytes).digest('hex') },
      result, quality,
      automation: { state: 'READY', classification: 'SYNTHETIC_TEST', consentRevoked: false, step: 8 },
      roster: [{ _id: new mongoose.Types.ObjectId(), name: 'Demo Student 1', registration: 'D-01', key: 'd-01', demo: true }]
    });

    const failingProvider = {
      config: () => ({ enabled: true, provider: 'google-gemini', model: 'gemini-3.5-flash-lite', tier: 'free', ordinaryPermitted: false, generation: 'bounded-json/2', policy: 'nonconfidential/1' }),
      capacity: () => ({ enabled: true, remaining: 50, busy: false }),
      async run() { const err = new Error('rate limited'); err.code = 'RATE_LIMITED'; throw err; }
    };
    const env = {
      NODE_ENV: 'test',
      CODEDNA_FYP_EXTERNAL: 'enabled',
      CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS: 'enabled',
      CODEDNA_DEMO_MODE: 'enabled',
      CODEDNA_OFFLINE_NETWORK_GUARD: 'disabled',
      CODEDNA_VIVA_PARTICIPANT_ORIGIN: 'http://127.0.0.1:5181'
    };

    const created = await lifecycle.create(owner._id, String(job._id), { memberId: String(job.roster[0]._id), syntheticEvaluation: true }, env);
    const prepared = await lifecycle.preparePlan(created, { context: {} }, failingProvider, env);
    const state = lifecycle.evaluatorState(prepared, true, failingProvider, env);

    // Must explicitly label deterministic local fallback — NEVER pretend to be an independent dynamic exam!
    expect(state.planOriginMode).toBe('DETERMINISTIC_LOCAL_FALLBACK');
    expect(state.dynamicPlan).toBe(false);
    expect(state.planFallbackReason).toBe('RATE_LIMITED');
    expect(state.plan.independentExam).toBe(false);
    expect(state.plan.limitations.some((l) => /not AI-generated/i.test(l))).toBe(true);

    // Participant isolation: another evaluator cannot read this attempt
    await expect(lifecycle.owned(other._id, String(prepared._id))).rejects.toMatchObject({ status: 404 });

    // Handoff -> activate -> start -> answer Q1 -> pause -> resume -> plan digest unchanged!
    const digestBefore = prepared.plan.digest;
    const ho = await lifecycle.issueHandoff(prepared, prepared.revision, 'LOCAL_COLLECTION', { approveAndFreeze: true });
    const act = await lifecycle.activate(ho.code);
    const started = await lifecycle.start(act.row, false);
    const answered = await lifecycle.submit(started, {
      questionId: started.plan.questions[0].questionId,
      requestId: crypto.randomUUID(),
      response: 'Orders are retrieved by Express from MongoDB for customers.'
    }, failingProvider, env);
    expect(answered.answers).toHaveLength(1);
    expect(answered.answers[0].state).toBe('PENDING_REVIEW'); // never auto-0!
    expect(answered.answers[0].assessment).toBeNull();
    const paused = await lifecycle.control(answered, answered.revision, 'PAUSE');
    expect(paused.phase).toBe('PAUSED');
    expect(paused.plan.digest).toBe(digestBefore); // immutable across pause/resume!
    const ho2 = await lifecycle.issueHandoff(paused, paused.revision, 'LOCAL_COLLECTION');
    const resumed = await lifecycle.activate(ho2.code);
    expect(resumed.row.cursor).toBe(1);
    expect(resumed.row.plan.digest).toBe(digestBefore);

    // Hybrid clarification cap invariant: neutral prompt, no answer leakage, strictly capped at FOLLOWUPS (3)
    const q = started.plan.questions[0];
    const mockPartial = { clarificationTarget: q.concepts[0].id };
    expect(followup(q, mockPartial, 0)).toBeTruthy();
    expect(followup(q, mockPartial, FOLLOWUPS - 1)).toBeTruthy();
    expect(followup(q, mockPartial, FOLLOWUPS)).toBeNull(); // max 3 enforced!
    expect(followup(q, mockPartial, 0).wording).not.toMatch(/expected answer|rubric|level 4/i);
  });

  test('3. Automatic holistic review bounded scheduling defers cooldown and rejects stale answerDigest', async () => {
    const owner = await User.create({ name: 'Eval2', email: 'p7h@test.example', password: 'Password123!', role: 'evaluator' });
    const snap = 'snap_' + '3'.repeat(64);
    const ui = 'ev_' + '1'.repeat(24), rq = 'ev_' + '2'.repeat(24), ep = 'ev_' + '3'.repeat(24), hd = 'ev_' + '4'.repeat(24), op = 'ev_' + '5'.repeat(24), md = 'ev_' + '6'.repeat(24), fl = 'flow_' + 'a'.repeat(24);
    const job = await Job.create({
      owner: owner._id, state: 'INTELLIGENCE_READY', title: 'Holistic Test',
      source: { type: 'zip', requestHash: 'e'.repeat(64) },
      result: {
        snapshotId: snap, analyzerVersion: '1.3.1',
        sourceIdentity: { type: 'zip', archiveHash: 'e'.repeat(64), analyzedContentHash: 'f'.repeat(64) },
        manifest: { files: [] },
        compatibility: { stack: 'MERN', status: 'SUPPORTED', layers: { frontend: [ui], backend: [ep], database: [md] } },
        coverage: { parsed: 1, parseEligible: 1, flows: { RESOLVED: 1, UNRESOLVED: 0, PARTIALLY_RESOLVED: 0 } },
        topology: { packages: [{ frameworks: ['React'], express: true, dependencies: ['mongoose'] }] },
        entities: [{ id: ui, snapshotId: snap, kind: 'ui_component', symbol: 'App', status: 'observed', facts: { framework: 'React' }, location: { path: 'a.jsx', startLine: 1, endLine: 2 } }],
        relationships: [],
        featureFlows: [{ id: fl, name: 'GET /api/x', status: 'RESOLVED', frontend: ui, endpoint: ep, databaseOperations: [op], evidenceIds: [ui, rq, ep, hd, op, md], limitations: [] }],
        limitations: []
      },
      quality: { snapshotId: snap, engineVersion: 'codedna.quality-policy/2', rulePolicyVersion: 'codedna.rules/1', analysisStatus: 'READY', coverage: { parsedFiles: 1, parseEligible: 1, unknownConditions: 0 }, ruleResults: [], findings: [], limitations: [] },
      automation: { state: 'READY', classification: 'SYNTHETIC_TEST', consentRevoked: false }
    });
    const ass = await V3Assessment.create({ owner: owner._id, project: job._id, snapshotId: snap, rubricVersion: 'codedna.assessment-rubric/3.0.0' });
    const q1 = { questionId: 'vq_' + '1'.repeat(24), sequence: 1, criterionId: 'DU-01', difficulty: 'FOUNDATIONAL', questionText: 'Explain X?', featureId: fl, evidenceIds: [ui], concepts: [{ id: 'c1', description: 'Explain X', alternatives: [], evidenceIds: [ui], essential: true }], anchors: ['0','1','2','3','4'] };
    const row = await Participant.create({
      owner: owner._id, project: job._id, projectAssessment: ass._id, snapshotId: snap,
      participantLabel: 'Synthetic participant', attemptId: 'att_' + '9'.repeat(20), phase: 'SUBMITTED',
      pinnedQuality: { revision: 0, criteria: [], digest: 'd'.repeat(64) },
      privacy: { mode: 'SYNTHETIC_TEST', evidenceClass: 'SYNTHETIC_TEST', handoffMode: 'SYNTHETIC_PROVIDER_AVAILABLE', participantAllowed: true, automatic: true },
      plan: { version: 'codedna.viva-plan-dynamic/1', snapshotId: snap, mode: 'STANDARD', digest: 'a'.repeat(64), origin: 'GEMINI_GENERATED', questions: [q1] },
      answers: [{ questionId: q1.questionId, coreIndex: 0, kind: 'CORE', disposition: 'COMMITTED', state: 'ASSESSED', requestDigest: 'r'.repeat(64), text: 'Valid answer text.', assessment: { proposedLevel: 3, concepts: [{ id: 'c1', status: 'DEMONSTRATED', quote: 'Valid answer', evidenceIds: [ui] }], assessmentExplanation: 'Clear explanation.' } }],
      holisticReview: { status: 'PENDING', attemptCount: 0, nextAttemptAt: new Date(Date.now() - 1000), answerDigest: 'stale-digest' }
    });

    const env = { NODE_ENV: 'test', CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS: 'enabled' };
    const busyProv = { config: () => ({ enabled: true, tier: 'free', provider: 'google-gemini' }), capacity: () => ({ enabled: true, busy: true }) };
    // Stale answerDigest MUST halt as UNAVAILABLE without calling provider!
    expect(await evaluation.tick(busyProv, env)).toBe(true);
    const afterStale = await Participant.findById(row._id).lean();
    expect(afterStale.holisticReview.status).toBe('UNAVAILABLE');
    expect(afterStale.holisticReview.reason).toBe('ANSWERS_CHANGED');

    // Now reset with valid digest and simulate cooldown deferral -> then successful AI review
    const validDigest = lifecycle.answerDigestFor(afterStale);
    await Participant.updateOne({ _id: row._id }, { $set: { holisticReview: { status: 'PENDING', attemptCount: 0, nextAttemptAt: new Date(Date.now() - 1000), answerDigest: validDigest } } });
    await evaluation.tick(busyProv, env);
    const deferred = await Participant.findById(row._id).lean();
    expect(deferred.holisticReview.status).toBe('PENDING');
    expect(deferred.holisticReview.attemptCount).toBe(1);
    expect(new Date(deferred.holisticReview.nextAttemptAt).getTime()).toBeGreaterThan(Date.now() + 5000);

    await Participant.updateOne({ _id: row._id }, { $set: { 'holisticReview.nextAttemptAt': new Date(Date.now() - 1000) } });
    const okProv = {
      config: () => ({ enabled: true, tier: 'free', provider: 'google-gemini', model: 'gemini-3.5-flash-lite' }),
      capacity: () => ({ enabled: true, busy: false }),
      async run(req) {
        return {
          value: req.validate({
            summary: 'Solid explanation of module X across observed source.',
            domainStrengths: ['DU-01 clear'],
            knowledgeGaps: [],
            architectureVsImplementation: 'Consistent conceptual and implementation understanding.',
            flaggedInconsistencies: [],
            recommendations: ['Practice failure paths next.']
          }),
          actualProvider: 'google-gemini', returnedModel: 'gemini-3.5-flash-lite', totalConsumedTokens: 500
        };
      }
    };
    await evaluation.tick(okProv, env);
    const done = await Participant.findById(row._id).lean();
    expect(done.holisticReview.status).toBe('VALIDATED_AI');
    expect(done.holisticReview.provenance.scoreMutated).toBe(false);
    expect(done.answers[0].assessment.proposedLevel).toBe(3); // untouched!
  });

  test('4. Explainable report preserves complete sentences, prefers real AI rationales, and codedna.print/7 renders holistic section + non-wrapping rules', () => {
    const snap = 'snap_' + '4'.repeat(64);
    const ui = 'ev_' + '1'.repeat(24), fl = 'flow_' + 'a'.repeat(24);
    const job = {
      result: {
        snapshotId: snap, analyzerVersion: '1.3.1',
        compatibility: { stack: 'MERN', layers: { frontend: [ui] } },
        coverage: { parsed: 1, parseEligible: 1, flows: { RESOLVED: 1, UNRESOLVED: 0, PARTIALLY_RESOLVED: 0 } },
        topology: { packages: [{ frameworks: ['React'], express: false, dependencies: [] }] },
        entities: [{ id: ui, snapshotId: snap, kind: 'ui_component', symbol: 'Shop', status: 'observed', facts: { framework: 'React' }, location: { path: 'client/Shop.jsx', startLine: 10, endLine: 25 } }],
        relationships: [],
        featureFlows: [{ id: fl, name: 'GET /api/items', status: 'RESOLVED', frontend: ui, endpoint: null, databaseOperations: [], evidenceIds: [ui], limitations: [] }],
        limitations: []
      },
      quality: { snapshotId: snap, analysisStatus: 'READY', engineVersion: 'codedna.quality-policy/2', ruleResults: [{ ruleId: 'SEC-04', outcome: 'ISSUE_DETECTED', unknown: false, metrics: [] }], findings: [], limitations: [] }
    };
    const qs = Array.from({ length: 10 }, (_, i) => ({
      questionId: 'vq_' + String(i).padStart(24, '0'), sequence: i + 1, criterionId: DOMAINS[Math.floor(i / 2)],
      questionText: `Question ${i + 1}?`, featureId: fl, evidenceIds: [ui],
      concepts: [{ id: 'c' + i, description: 'Core concept', alternatives: [], evidenceIds: [ui], essential: true }]
    }));
    const row = {
      phase: 'APPROVED', participantRegistration: 'REG-1',
      plan: { mode: 'STANDARD', questions: qs }, catalogue: { features: [{ id: fl, facts: { frontendKind: 'React' } }] },
      privacy: { mode: 'SYNTHETIC_TEST' },
      answers: qs.map((q, i) => ({
        questionId: q.questionId, coreIndex: i, kind: 'CORE', disposition: 'COMMITTED', state: 'ASSESSED',
        assessment: { origin: 'GEMINI', proposedLevel: 4, concepts: [{ id: 'c' + i, status: 'DEMONSTRATED', quote: 'exact', evidenceIds: [ui] }], assessmentExplanation: `Specific validated AI rationale for question ${i + 1}.` }
      })),
      holisticReview: {
        status: 'VALIDATED_AI',
        summary: 'Strong understanding of core MERN flows. One clear contradiction appeared on server validation.',
        domainStrengths: ['Clear React to Express flow'],
        knowledgeGaps: ['Missed query injection guard'],
        architectureVsImplementation: 'The candidate maps high-level flows well. However, their model falters on server-side validation boundaries when under pressure. ' + 'Additional detail sentence that is deliberately long so sentence trimming drops cleanly at a full period without clipping mid-word anywhere in the final sentence. '.repeat(2),
        flaggedInconsistencies: [{ questionNumbers: [6, 8], description: 'Contradicted server stock check between Q6 and Q8.' }],
        recommendations: ['Practice backend validation enforcement.'],
        provenance: { origin: 'GEMINI_VALIDATED', model: 'gemini-3.5-flash-lite', scoreMutated: false }
      }
    };
    const domains = DOMAINS.map((id) => ({ criterionId: id, proposedLevel: 4, approvedLevel: 4 }));
    const frozen = freeze(row, job, domains, null, null);
    expect(frozen.competency.questionRemarks[0].rationale).toBe('Specific validated AI rationale for question 1.');
    const arch = frozen.competency.narrative.holisticSummary.architectureVsImplementation;
    expect(arch.endsWith('.')).toBe(true); // complete sentence, NEVER clipped mid-word!
    expect(arch.length).toBeLessThanOrEqual(380);

    // Build mock report payload and confirm codedna.print/7 renders holistic section + readable file:line + nowrap rules!
    const payload = {
      schema: 'codedna.assessment-report/6', reportId: 'rpt_' + 'a'.repeat(24), revision: 1, issuedAt: '2026-12-25T15:00:00Z',
      project: 'Demo Store', participant: 'Saad', evidenceClass: 'SYNTHETIC_TEST',
      marks: { total: 85, projectQuality: { subtotal: 45 }, developerUnderstanding: { subtotal: 40 } },
      overview: { purpose: 'Online shop' },
      projectIntelligence: { stack: 'MERN', flows: [{ id: fl }] },
      snapshot: { approvedAt: '2026-12-25T15:00:00Z', snapshotId: snap, qualityRevision: 1, policies: { plan: 'codedna.viva-plan-dynamic/1' },
        criteria: DOMAINS.map((id) => ({ id, name: id, level: 4, marks: 10, decision: 'CONFIRM' })) },
      quality: { totalFindings: 1, findings: [{ rule: 'SEC-04', title: 'Raw input', recommendation: 'Validate inputs', evidenceIds: [ui], locations: [{ path: 'server/orders.js', startLine: 14 }] }] },
      viva: { questions: qs.map((q) => ({ questionId: q.questionId, question: q.questionText, evidenceIds: [ui], responses: [{ kind: 'CORE', proposedLevel: 4 }] })) },
      explanation: frozen,
      limitations: ['Static only.']
    };
    expect(() => validateExtension(payload)).not.toThrow();
    const outHtml = pdfHtml(payload, { digest: 'd'.repeat(64), keyId: 'k1' });
    expect(outHtml).toContain('Holistic developer-understanding review');
    expect(outHtml).toContain('Cross-question inconsistencies (for evaluator review only');
    expect(outHtml).toContain('Q6, Q8');
    expect(outHtml).toContain('server/orders.js:L14');
    expect(outHtml).toContain('Specific validated AI rationale for question 1.');
    expect(outHtml).toContain('class="nowrap"');
    expect(printRender).toBeDefined();
    expect(isProjectKnowledgeFresh(buildProjectKnowledge({ _id: '1', result: job.result, quality: job.quality, source: { requestHash: 'a'.repeat(64) } }, null), { result: { ...job.result, analyzerVersion: '9.9.9' }, quality: job.quality }, null)).toBe(false);
  });
});
