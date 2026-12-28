const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const { configuration, allConfigurations, fallbackConfiguration, makeProvider } = require('../services/providers/gemini');
const { capabilities } = require('../services/Reasoning/automationPolicy');
const automation = require('../services/Reasoning/automation');
const { explain } = require('../services/Reasoning/explanation');
const {
  normalizeVivaConfig,
  domainCountsFor,
  difficultyDistributionFor
} = require('../services/VivaV3/vivaConfig');
const { buildLocalVariablePlan } = require('../services/VivaV3/questions');
const { DYNAMIC_PLAN_VERSION, DYNAMIC_CONTEXT_VERSION, DYNAMIC_PROMPT_VERSION, STANDARD_DIFFICULTIES } = require('../services/EvaluatorAgent/dynamicViva');
const lifecycle = require('../services/VivaV3/lifecycle');
const reportsAssessment = require('../services/Reports/assessment');
const User = require('../models/User.model');
const Job = require('../models/IntelligenceJob.model');
const V3Assessment = require('../models/V3Assessment.model');
const Participant = require('../models/V3ParticipantAssessment.model');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { DOMAINS } = require('../services/VivaV3/policy');
const { findOrCreate, applyReview } = require('../services/Reasoning/assessment');

function findMongod() {
  if (process.env.MONGOMS_SYSTEM_BINARY && fs.existsSync(process.env.MONGOMS_SYSTEM_BINARY)) {
    return process.env.MONGOMS_SYSTEM_BINARY;
  }
  const cache = path.join(require('node:os').homedir(), '.cache', 'mongodb-binaries');
  if (fs.existsSync(cache)) {
    const match = fs.readdirSync(cache).find((f) => /^mongod.*\.exe$/i.test(f));
    if (match) return path.join(cache, match);
  }
  return null;
}

describe('Final Backend Simplification, Academic Intelligence & Configurable Viva', () => {
  let mongo;
  let owner;

  beforeAll(async () => {
    const systemBinary = findMongod();
    mongo = await MongoMemoryServer.create(systemBinary ? { binary: { systemBinary } } : {});
    await mongoose.connect(mongo.getUri());
    await Promise.all([User.init(), Job.init(), V3Assessment.init(), Participant.init()]);
    owner = await User.create({ name: 'Teacher', email: 'teacher-final@test.example', password: 'Password123!', role: 'evaluator' });
  }, 45_000);

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongo) await mongo.stop();
  });

  test('1. Helium and Antigravity CLI are fully retired and unreachable while historical labels remain readable', async () => {
    expect(fs.existsSync(path.resolve(__dirname, '../services/providers/antigravityCli.js'))).toBe(false);
    expect(fs.existsSync(path.resolve(__dirname, '../services/providers/heliumEvaluator.js'))).toBe(false);

    for (const retiredName of ['helium', 'helium-evaluator', 'antigravity-cli']) {
      const cfg = configuration({ NODE_ENV: 'development', CODEDNA_LLM_PROVIDER: retiredName, CODEDNA_LLM_FALLBACK: 'enabled', GEMINI_API_KEY: 'unused_test_key_0000000000000', CODEDNA_REASONING_GEMINI: 'enabled' });
      expect(cfg.enabled).toBe(false);
      expect(cfg.provider).toBe('retired-cli');
      expect(cfg.reason).toBe('PROVIDER_RETIRED');
      expect(cfg.fallbackEnabled).toBe(false);
      expect(fallbackConfiguration(cfg, { CODEDNA_LLM_FALLBACK: 'enabled', GEMINI_API_KEY: 'unused_test_key_0000000000000', CODEDNA_REASONING_GEMINI: 'enabled' })).toBeNull();

      const prov = makeProvider({ config: () => cfg });
      await expect(prov.run({
        task: 'VIVA_PLAN',
        userData: { test: true },
        systemInstruction: 'test',
        schema: { type: 'object' },
        validate: (v) => v,
        privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }
      })).rejects.toMatchObject({ code: 'PROVIDER_RETIRED' });
    }

    const all = allConfigurations({ NODE_ENV: 'development' });
    expect(Object.keys(all).sort()).toEqual(['active', 'gemini', 'groq', 'local']);
    const caps = capabilities(process.env);
    expect(caps.providers).not.toHaveProperty('helium');
    expect(caps.providers).not.toHaveProperty('antigravity-cli');

    // Historical Helium provenance stays accurately labeled as Helium (never relabeled as Gemini)
    const printSrc = fs.readFileSync(path.resolve(__dirname, '../services/Reports/print.js'), 'utf8');
    expect(printSrc).toContain("ANTIGRAVITY_HELIUM:'Helium'");
  });

  test('2. Upload-time automation pipeline is minimized to 1 comprehensive understanding step (no redundant cohort plan or PQ calls)', () => {
    expect(automation.steps).toBe(1);
    const autoSrc = fs.readFileSync(path.resolve(__dirname, '../services/Reasoning/automation.js'), 'utf8');
    expect(autoSrc).not.toMatch(/projectPlan/);
    expect(autoSrc).not.toMatch(/antigravityCli/);
    expect(autoSrc).not.toMatch(/PQ-01/);
  });

  test('3. Generalized fallback feature naming never mislabels POST /api/orders as retrieving product records', () => {
    const snap = 'snap_' + '7'.repeat(64);
    const e = (c) => 'ev_' + c.repeat(24);
    const ui = e('1'), reqPost = e('2'), epPost = e('3'), hPost = e('4'), opFindProd = e('5'), mProd = e('6'), mOrder = e('7');
    const flowId = 'flow_' + 'a'.repeat(24);
    const job = {
      result: {
        snapshotId: snap,
        analyzerVersion: 'test/1',
        compatibility: { stack: 'MERN', layers: { frontend: [ui], backend: [epPost], database: [mProd, mOrder] } },
        topology: { packages: [{ frameworks: ['React'], express: true, dependencies: ['express', 'mongoose'] }] },
        coverage: { parsedFiles: 4, parseEligible: 4, flows: { RESOLVED: 1, PARTIALLY_RESOLVED: 0, UNRESOLVED: 0 } },
        entities: [
          { id: ui, snapshotId: snap, kind: 'ui_component', symbol: 'CheckoutScreen', status: 'OBSERVED', location: { path: 'CheckoutScreen.jsx', startLine: 1, endLine: 20 }, facts: { framework: 'React' } },
          { id: reqPost, snapshotId: snap, kind: 'http_request', symbol: 'post', status: 'OBSERVED', location: { path: 'CheckoutScreen.jsx', startLine: 5, endLine: 6 }, facts: { method: 'POST', path: '/api/orders' } },
          { id: epPost, snapshotId: snap, kind: 'express_endpoint', symbol: 'POST /api/orders', status: 'OBSERVED', location: { path: 'orders.js', startLine: 1, endLine: 3 }, facts: {} },
          { id: hPost, snapshotId: snap, kind: 'route_handler', symbol: 'createOrder', status: 'OBSERVED', location: { path: 'orders.js', startLine: 4, endLine: 20 }, facts: {} },
          { id: opFindProd, snapshotId: snap, kind: 'mongo_operation', symbol: 'find', status: 'OBSERVED', location: { path: 'orders.js', startLine: 6, endLine: 7 }, facts: {} },
          { id: mProd, snapshotId: snap, kind: 'mongoose_model', symbol: 'Product', status: 'OBSERVED', location: { path: 'Product.js', startLine: 1, endLine: 10 }, facts: {} },
          { id: mOrder, snapshotId: snap, kind: 'mongoose_model', symbol: 'Order', status: 'OBSERVED', location: { path: 'Order.js', startLine: 1, endLine: 10 }, facts: {} }
        ],
        relationships: [{ type: 'targets_data', from: opFindProd, to: mProd }],
        featureFlows: [{ id: flowId, status: 'RESOLVED', name: 'POST /api/orders', frontend: ui, endpoint: epPost, databaseOperations: [opFindProd], evidenceIds: [ui, reqPost, epPost, hPost, opFindProd, mProd], limitations: [] }],
        limitations: []
      },
      quality: { snapshotId: snap, analysisStatus: 'READY', engineVersion: 'test/1', findings: [], ruleResults: [], coverage: { parsedFiles: 4, parseEligible: 4 } }
    };
    const exp = explain(job, null, {});
    expect(exp.project.features[0].activity).toBe('save order records');
    expect(exp.project.features[0].displayTitle).toBe('Add order');
  });

  test('4. Configurable viva length (5-20, default 10), 4/5/1 balanced calibration, teacher edits/add/remove/freeze, supplementary questions, and variable report integrity', async () => {
    expect(STANDARD_DIFFICULTIES).toEqual({ FOUNDATIONAL: 4, APPLIED: 5, ANALYTICAL: 1 });
    expect(DYNAMIC_CONTEXT_VERSION).toBe('codedna.viva-dynamic-context/4');
    expect(DYNAMIC_PROMPT_VERSION).toBe('codedna.viva-dynamic-prompt/4');

    expect(normalizeVivaConfig({ questionCount: 5 })).toMatchObject({ questionCount: 5, limitedScope: true });
    expect(normalizeVivaConfig({})).toMatchObject({ questionCount: 10, difficultyProfile: 'balanced', limitedScope: false });
    expect(normalizeVivaConfig({ questionCount: 15, difficultyProfile: 'fundamentals' })).toMatchObject({ questionCount: 15, limitedScope: false });
    expect(normalizeVivaConfig({ questionCount: 20, difficultyProfile: 'technical' })).toMatchObject({ questionCount: 20, limitedScope: false });
    expect(() => normalizeVivaConfig({ questionCount: 4 })).toThrow();
    expect(() => normalizeVivaConfig({ questionCount: 21 })).toThrow();
    expect(normalizeVivaConfig({ questionCount: 20 }, { evidenceLimited: true })).toMatchObject({ questionCount: 5, evidenceLimited: true, limitedScope: true });

    expect(domainCountsFor(5)).toEqual({ 'DU-01': 1, 'DU-02': 1, 'DU-03': 1, 'DU-04': 1, 'DU-05': 1 });
    expect(domainCountsFor(7)).toEqual({ 'DU-01': 2, 'DU-02': 2, 'DU-03': 1, 'DU-04': 1, 'DU-05': 1 });
    expect(domainCountsFor(15)).toEqual({ 'DU-01': 3, 'DU-02': 3, 'DU-03': 3, 'DU-04': 3, 'DU-05': 3 });
    expect(difficultyDistributionFor(10, 'balanced')).toEqual({ FOUNDATIONAL: 4, APPLIED: 5, ANALYTICAL: 1 });
    expect(Object.values(difficultyDistributionFor(15, 'fundamentals')).reduce((a, b) => a + b, 0)).toBe(15);
    expect(Object.values(difficultyDistributionFor(20, 'technical')).reduce((a, b) => a + b, 0)).toBe(20);

    // End-to-end DB lifecycle with 5-question quick viva + teacher-authored question (6Q) + edit + supplementary + report inspect/assemble/validate
    const demoZip = path.resolve(__dirname, '../../../docs/evidence/demo-backup/codedna-synthetic-mern-demo.zip');
    const parsed = await analyze(fs.readFileSync(demoZip), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true, excerpts: true });
    const { quality, sourceEvidence, ...result } = parsed;
    const job = await Job.create({
      owner: owner._id,
      title: 'Configurable Viva Test App',
      source: { type: 'zip', requestHash: crypto.randomBytes(32).toString('hex') },
      state: 'INTELLIGENCE_READY',
      result,
      quality,
      sourceEvidence
    });
    const assessment = await findOrCreate(job.toObject());
    const { publicRecord } = require('../services/Reasoning/assessment');
    const { accessCandidates } = require('../services/AssessmentRubric/scopedQuality');
    // Approve all 5 PQ criteria cleanly within actual source-supported bounds
    let curAssessment = assessment;
    for (const cid of ['PQ-01', 'PQ-02', 'PQ-03', 'PQ-04', 'PQ-05']) {
      const rec = publicRecord(curAssessment, job.toObject());
      const crit = rec.criteria.find((c) => c.criterionId === cid);
      if (cid === 'PQ-04' && crit.sufficiency !== 'ELIGIBLE') {
        const cands = accessCandidates(job.toObject());
        const cand = cands.find((c) => c.accessScope?.policy === 'RESTRICTED_ENDPOINT') || cands[0];
        await applyReview(job.toObject(), curAssessment, cid, {
          action: 'ADD_SCOPED_OBSERVATION',
          revision: curAssessment.revision,
          level: Math.min(3, cand.maximum),
          accessScope: cand.accessScope,
          evidenceIds: cand.evidenceIds,
          reason: 'Verified authentication middleware coverage in offline test.'
        });
      } else {
        const approvedLv = Math.min(3, crit.maximumSupportedLevel ?? 2);
        await applyReview(job.toObject(), curAssessment, cid, {
          action: 'CORRECT',
          revision: curAssessment.revision,
          level: approvedLv,
          reason: 'Verified project quality criterion in offline test.'
        });
      }
      curAssessment = await V3Assessment.findById(assessment._id).lean();
    }

    const offlineProvider = makeProvider({ config: () => ({ provider: 'google-gemini', model: 'gemini-3.5-flash-lite', enabled: false, tier: 'free', reason: 'PROVIDER_DISABLED' }) });
    let row = await lifecycle.create(owner._id, String(job._id), {
      participantLabel: 'Student A', evidenceClass: 'UNKNOWN', processing: 'LOCAL', questionCount: 5, difficultyProfile: 'balanced'
    });
    row = await lifecycle.preparePlan(row, { authorizeProject: false, context: {}, questionCount: 5, difficultyProfile: 'balanced' }, offlineProvider);
    expect(row.plan.questions).toHaveLength(5);
    expect(row.plan.version).toBe(DYNAMIC_PLAN_VERSION);
    expect(row.config.limitedScope).toBe(true);

    // Edit Q1 -> clears unrelated AI evidence and flags manualGradingOnly
    const q1Id = row.plan.questions[0].questionId;
    row = await lifecycle.editPlanQuestion(row, row.revision, q1Id, {
      questionText: 'What real problem does your project solve for ordinary users?',
      gradingGuidance: 'Explains the main user goal concisely.'
    });
    expect(row.plan.questions[0].manualGradingOnly).toBe(true);
    expect(row.plan.questions[0].evidenceIds).toEqual([]);

    // Add teacher-authored question -> 6Q total, zero invented source evidence
    row = await lifecycle.addTeacherQuestion(row, row.revision, {
      criterionId: 'DU-02',
      questionText: 'Why did you choose MongoDB for storing project records instead of flat files?',
      difficulty: 'FOUNDATIONAL',
      gradingGuidance: 'Mentions querying, structure, or persistence benefit.'
    });
    expect(row.plan.questions).toHaveLength(6);
    const addedQ = row.plan.questions[5];
    expect(addedQ.teacherAuthored).toBe(true);
    expect(addedQ.evidenceIds).toEqual([]);

    // Cannot remove below 1 question per domain
    await expect(lifecycle.removePlanQuestion(row, row.revision, row.plan.questions[0].questionId)).rejects.toMatchObject({ code: 'DOMAIN_COVERAGE_REQUIRED' });

    // Approve & freeze plan -> further edits rejected
    row = await lifecycle.approvePlan(row, row.revision);
    expect(row.planApprovedAt).toBeTruthy();
    await expect(lifecycle.addTeacherQuestion(row, row.revision, { criterionId: 'DU-01', questionText: 'Extra question after freeze attempt?' })).rejects.toMatchObject({ code: 'PLAN_FROZEN' });

    // Complete 6Q viva session + record supplementary question (zero max-marks increase!)
    const handoff = await lifecycle.issueHandoff(row, row.revision, 'LOCAL_COLLECTION');
    const act = await lifecycle.activate(handoff.code);
    let sess = await lifecycle.start(act.row, false);
    for (let i = 0; i < 6; i++) {
      const pub = lifecycle.publicState(sess, offlineProvider);
      expect(pub.question).not.toHaveProperty('concepts');
      expect(pub.question).not.toHaveProperty('anchors');
      sess = await lifecycle.submit(sess, { questionId: pub.question.id, requestId: crypto.randomUUID(), response: 'Concise student explanation for Q' + (i + 1), skip: false }, offlineProvider);
    }
    sess = await lifecycle.complete(sess, offlineProvider);
    sess = await lifecycle.addSupplementaryQuestion(sess, sess.revision, {
      criterionId: 'DU-05',
      questionText: 'What would happen if the backend server stopped responding?',
      responseText: 'Frontend requests would fail and show an error message.',
      note: 'Good practical awareness.'
    });
    expect(sess.supplementaryQuestions).toHaveLength(1);
    expect(sess.supplementaryQuestions[0].increasesMaxMarks).toBe(false);

    // Review all 5 domains (DU-02 has 2 questions, others have 1!) -> approve -> max DU marks strictly 50!
    const states = lifecycle.domainStates(sess);
    for (const d of states) {
      sess = await lifecycle.review(sess, sess.revision, d.criterionId, {
        action: 'CORRECT', level: 4, questionIds: d.questionIds, reason: 'Demonstrated clear undergraduate understanding in viva.'
      });
    }
    sess = await lifecycle.finalize(sess, sess.revision);
    const view = lifecycle.evaluatorState(sess, true, offlineProvider);
    expect(view.marks.developerUnderstanding.subtotal).toBe(50);
    expect(view.marks.projectQuality.subtotal).not.toBeNull();
    expect(view.marks.total).toBe(view.marks.projectQuality.subtotal + 50);

    const ready = reportsAssessment.inspect(sess, job.toObject());
    expect(ready.status).toBe('READY');
    const assembled = reportsAssessment.assemble(sess, job.toObject(), ready, { revision: 1, issuedAt: new Date().toISOString() });
    expect(assembled.marks.total).toBe(view.marks.total);
    expect(assembled.viva.questions).toHaveLength(6);
    expect(assembled.viva.supplementaryQuestions).toHaveLength(1);
    expect(assembled.viva.supplementaryQuestions[0]).toMatchObject({ manualOnly: true, increasesMaxMarks: false, criterionId: 'DU-05' });
    expect(assembled.limitations.some((l) => l.includes('Short-scope examination: 6 questions'))).toBe(true);
    const printHtml = require('../services/Reports/print').render(
      assembled,
      { keyId: 'k1', algorithm: 'Ed25519', signature: 'sig', digest: '0'.repeat(64) },
      { esc: (s) => String(s ?? ''), table: () => '', section: (t, b) => `<section><h2>${t}</h2>${b}</section>`, p: (t) => `<p>${t}</p>` },
      'codedna.print/7'
    );
    expect(printHtml).toContain('Short-scope examination (6 questions');
    expect(printHtml).toContain('Teacher supplementary questions (manual only');

    // §6: Verify extended local fallback alignment across 5, 7, 10, 15, and 20Q plans (zero inherited unrelated evidence/concepts!)
    const cat = require('../services/VivaV3/projectContext').catalogue(job.toObject());
    for (const n of [5, 7, 10, 15, 20]) {
      const planN = buildLocalVariablePlan(cat, { questionCount: n, difficultyProfile: n === 15 ? 'technical' : 'balanced' });
      expect(planN.questions).toHaveLength(n);
      expect(planN.origin).toBe('LOCAL_EVIDENCE');
      expect(new Set(planN.questions.map((q) => q.criterionId)).size).toBe(5);
      expect(new Set(planN.questions.map((q) => q.questionText)).size).toBe(n);
      for (const q of planN.questions.filter((item) => item.localExtension)) {
        expect(q.featureId).toBeNull();
        expect(q.evidenceIds).toEqual([]);
        expect(q.manualGradingOnly).toBe(true);
        expect(q.followUpEligible).toBe(false);
        expect(q.concepts).toHaveLength(1);
        expect(q.concepts[0].id).toBe('local_extension_criterion');
        expect(q.concepts[0].evidenceIds).toEqual([]);
        expect(q.anchors[4]).toBe(q.concepts[0].description);
      }
    }

    // §8: Verify unapproved handoff is blocked, useLocalPlan is blocked after approvePlan, and concurrent edit/approve allows only 1 winner
    let row2 = await lifecycle.create(owner._id, String(job._id), {
      participantLabel: 'Student B', evidenceClass: 'UNKNOWN', processing: 'LOCAL', questionCount: 7, difficultyProfile: 'fundamentals'
    });
    row2 = await lifecycle.preparePlan(row2, { authorizeProject: false, context: {}, questionCount: 7, difficultyProfile: 'fundamentals' }, offlineProvider);
    await expect(lifecycle.issueHandoff(row2, row2.revision, 'LOCAL_COLLECTION')).rejects.toMatchObject({ code: 'PLAN_APPROVAL_REQUIRED' });
    const raceResults = await Promise.allSettled([
      lifecycle.approvePlan(row2, row2.revision),
      lifecycle.editPlanQuestion(row2, row2.revision, row2.plan.questions[0].questionId, { questionText: 'Concurrent edit attempt on unapproved plan?' })
    ]);
    expect(raceResults.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(raceResults.filter((r) => r.status === 'rejected')).toHaveLength(1);
    row2 = await Participant.findById(row2._id).lean();
    if (!row2.planApprovedAt) row2 = await lifecycle.approvePlan(row2, row2.revision);
    expect(row2.planApprovedDigest).toBe(row2.plan.digest);
    await expect(lifecycle.useLocalPlan(row2, row2.revision, offlineProvider)).rejects.toMatchObject({ code: 'PLAN_FROZEN' });
    const ho2 = await lifecycle.issueHandoff(row2, row2.revision, 'LOCAL_COLLECTION');
    expect(ho2.planApprovedDigest).toBe(row2.plan.digest);

    // §10: Verify authorized interactive clarification (deferEvaluation: false) still triggers neutral follow-up cleanly
    const { followup } = require('../services/VivaV3/answers');
    const qBase = {
      questionId: 'vq_clarify',
      criterionId: 'DU-03',
      sequence: 5,
      followUpEligible: true,
      intent: 'trace',
      concepts: [
        { id: 'ui', description: 'UI action', essential: true },
        { id: 'request', description: 'API request', essential: true },
        { id: 'result', description: 'Screen result', essential: true }
      ]
    };
    const neutralFollow = followup(qBase, {
      status: 'PROVISIONAL',
      proposedLevel: 2,
      concepts: [
        { id: 'ui', status: 'DEMONSTRATED' },
        { id: 'request', status: 'NOT_DEMONSTRATED' },
        { id: 'result', status: 'NOT_DEMONSTRATED' }
      ],
      clarificationTarget: 'request'
    }, 0);
    expect(neutralFollow).toBeTruthy();
    expect(neutralFollow.publicId).toBe('vq_clarify_c');
    expect(neutralFollow.wording).toMatch(/\?$/);

    // Lean wire schema for 15Q/20Q avoids Gemini FSM state explosion; <=10Q keeps strict wire bounds
    const { buildDynamicSchema } = require('../services/EvaluatorAgent/dynamicViva');
    expect(buildDynamicSchema(10).properties.questions.minItems).toBe(10);
    expect(buildDynamicSchema(15).properties.questions.minItems).toBeUndefined();
    expect(buildDynamicSchema(20).properties.questions.maxItems).toBeUndefined();
  });
});
