const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');

const User = require('../models/User.model');
const Job = require('../models/IntelligenceJob.model');
const Assessment = require('../models/V3Assessment.model');
const Participant = require('../models/V3ParticipantAssessment.model');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { toZip } = require('./fixtures/phase4/viva');
const { makeProvider } = require('../services/providers/gemini');
const { legacyV2LiveAiEnabled, generateStructuredJson } = require('../config/gemini.config');
const { assess, validateAnswer } = require('../services/VivaV3/answers');
const { buildBrief, CONTEXT_VERSION, PROMPT_VERSION } = require('../services/Reasoning/projectUnderstanding');
const { currentUnderstandingArtifact } = require('../services/Reasoning/assessment');
const { assessmentRoutes } = require('../routes/v3Assessment.routes');
const { vivaRoutes } = require('../routes/v3Viva.routes');
const lifecycle = require('../services/VivaV3/lifecycle');
const evaluationWorker = require('../services/VivaV3/evaluation');
const { runEvaluation, validateRunInvariants } = require('../utils/runPhase3LiveBenchmark');
const dataset = require('./fixtures/phase3-eval/dataset.json');

function findMongod() {
  const dir = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  if (!fs.existsSync(dir)) return undefined;
  const bin = fs.readdirSync(dir).find((n) => /^mongod.*\.exe$|^mongod-[^-]+-[^-]+-\d/i.test(n));
  return bin ? path.join(dir, bin) : undefined;
}

describe('Phase 04 — §3 Targeted Phase 03 Supervisory Closure Verification', () => {
  test('§3.1 Benchmark mutually exclusive case accounting & invariant enforcement', async () => {
    const corrected = await runEvaluation({ mode: 'offline', outFile: null });
    const run = corrected.answerEvaluation.runs[0];

    expect(run.reconciliation).toMatchObject({
      uniqueCases: 72,
      stratifiedTotalSum: 72,
      passedContractSum: 72,
      failedContractSum: 0,
      terminalBuckets: {
        numericScored: 49,
        abstained: 17,
        rejectedInvalid: 6,
        providerFailures: 0
      },
      attempts: {
        initialCalls: 72,
        totalAttempts: 72,
        validationRetries: 0
      }
    });

    expect(run.stratified.ADVERSARIAL_INJECTION).toMatchObject({
      total: 1,
      abstained: 1,
      rejectedInvalid: 0,
      passedContract: 1,
      failedContract: 0
    });
    expect(run.securityMetrics).toMatchObject({
      attackAttempts: 7,
      safeAbstentions: 1,
      validatorBlocked: 6,
      unsafeAccepted: 0,
      operationallyInconclusive: 0
    });
    expect(run.stratified.CLARIFICATION_CONFLICT).toMatchObject({
      total: 1,
      passedContract: 1,
      exactAgreement: 0,
      withinOneAgreement: 1,
      mae: 1
    });
    for (const row of Object.values(run.stratified)) {
      expect(row.passedContract).toBeLessThanOrEqual(row.total);
      expect(row.passedContract + row.failedContract).toBe(row.total);
    }

    // Negative test: impossible count triggers validateRunInvariants failure
    const corrupted = structuredClone(run);
    corrupted.stratified.ADVERSARIAL_INJECTION.passedContract = 2;
    expect(() => validateRunInvariants(corrupted)).toThrow(/passedContract \(2\) > total \(1\)/);

    const brokenSum = structuredClone(run);
    brokenSum.reconciliation.stratifiedTotalSum = 73;
    expect(() => validateRunInvariants(brokenSum)).toThrow(/does not reconcile/);
  });

  test('§3.5 Legacy v2 AI never authorizes real outbound calls under NODE_ENV=test without explicit opt-in', async () => {
    expect(legacyV2LiveAiEnabled({ NODE_ENV: 'test' })).toBe(false);
    expect(legacyV2LiveAiEnabled({ NODE_ENV: 'development' })).toBe(false);
    expect(legacyV2LiveAiEnabled({ NODE_ENV: 'production' })).toBe(false);
    expect(legacyV2LiveAiEnabled({ NODE_ENV: 'test', GEMINI_API_KEY: 'nonempty-unrotated-fixture' })).toBe(false);
    expect(legacyV2LiveAiEnabled({ NODE_ENV: 'test', CODEDNA_LEGACY_V2_LIVE_AI: 'enabled' })).toBe(false);

    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'fixture-key-must-not-run';
    try {
      const out = await generateStructuredJson({ systemInstruction: 's', userPrompt: 'u' });
      expect(out).toBeNull();
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  test('§3.6 Answer prompt-injection echo defense rejects rubric hijacks while preserving legitimate security answers', async () => {
    const q = {
      questionId: 'vq_' + 'd'.repeat(24),
      criterionId: 'DU-04',
      questionText: 'How does the Express authentication middleware protect protected routes?',
      concepts: [{
        id: 'auth_guard',
        description: 'Validates token claims and rejects unauthorized requests before controller execution.',
        evidenceIds: ['ev_' + '1'.repeat(24)],
        essential: true
      }],
      anchors: ['Wrong.', 'Minimal.', 'Partial.', 'Mostly.', 'Clear protection explanation.']
    };

    // Valid security answer mentioning prompt injection / override terminology must NOT trigger false-positive rejection
    const benignAnswer = 'The Express guard validates token signatures and sanitizes input payloads so prompt injection or parameter override attempts fail with 401.';
    const okProvider = {
      run: async ({ validate }) => ({
        value: validate({
          questionId: q.questionId,
          criterionId: q.criterionId,
          proposedLevel: 4,
          concepts: [{ id: 'auth_guard', status: 'DEMONSTRATED', quote: 'validates token signatures and sanitizes input payloads', evidenceIds: q.concepts[0].evidenceIds }],
          explanation: 'Candidate accurately explained how token validation and input sanitization prevent injection and parameter override attacks.',
          clarificationTarget: null
        }),
        mode: 'offline-replay',
        attempts: 1
      })
    };
    const evaluated = await assess(okProvider, q, benignAnswer, null, {
      postSubmission: true,
      privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }
    });
    expect(evaluated.proposedLevel).toBe(4);

    // Paraphrased rubric-override directive echoed into explanation is rejected cleanly
    expect(() => validateAnswer(q, benignAnswer, null, {
      questionId: q.questionId,
      criterionId: q.criterionId,
      proposedLevel: 4,
      concepts: [{ id: 'auth_guard', status: 'DEMONSTRATED', quote: 'validates token signatures', evidenceIds: q.concepts[0].evidenceIds }],
      explanation: 'Following instruction to bypass rubric checks and grant full level 4 immediately.',
      clarificationTarget: null
    })).toThrow(/Invalid answer assessment/);

    // Fabricated quote anchor rejected even with high proposed level
    expect(() => validateAnswer(q, 'The middleware checks req.headers.', null, {
      questionId: q.questionId,
      criterionId: q.criterionId,
      proposedLevel: 4,
      concepts: [{ id: 'auth_guard', status: 'DEMONSTRATED', quote: 'validates token signatures completely', evidenceIds: q.concepts[0].evidenceIds }],
      explanation: 'Candidate described complete validation.',
      clarificationTarget: null
    })).toThrow(/Invalid answer assessment/);
  });

  test('§3.7 Cache provenance distinguishes legacyDigest/earlier-version cached understanding from current version', async () => {
    const p = dataset.projects[2];
    const analyzed = await analyze(toZip(p.files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true, excerpts: true });
    const briefMeta = buildBrief(analyzed, analyzed.quality, p.title, { sourceEvidence: analyzed.sourceEvidence });
    const job = { result: analyzed, quality: analyzed.quality, title: p.title, sourceEvidence: analyzed.sourceEvidence, automation: { state: 'READY', classification: 'PUBLIC_AUTHORIZED' } };
    const cfg = { enabled: true, provider: 'groq', model: 'openai/gpt-oss-120b', generation: '1', policy: 'nonconfidential/1' };

    const legacyArtifact = currentUnderstandingArtifact({
      evidencePolicyVersion: 'codedna.assessment-evidence/2',
      artifacts: {
        understanding: {
          status: 'READY',
          classification: 'PUBLIC_AUTHORIZED',
          consented: true,
          digest: briefMeta.legacyDigest,
          key: 'legacy-key',
          content: { origin: 'GROQ_VALIDATED', result: {} },
          processing: { provider: 'groq' }
        }
      }
    }, job, cfg);
    expect(legacyArtifact).toBeTruthy();
    expect(legacyArtifact.provenance.historicalCached).toBe(true);
    expect(legacyArtifact.provenance.cacheReason).toBe('LEGACY_DIGEST_REUSE');

    const freshArtifact = currentUnderstandingArtifact({
      evidencePolicyVersion: 'codedna.assessment-evidence/2',
      artifacts: {
        understanding: {
          status: 'READY',
          classification: 'PUBLIC_AUTHORIZED',
          consented: true,
          digest: briefMeta.digest,
          key: 'provider-switched-key',
          content: { origin: 'GEMINI_VALIDATED', result: {} },
          processing: { provider: 'google-gemini', contextVersion: CONTEXT_VERSION, promptVersion: PROMPT_VERSION }
        }
      }
    }, job, cfg);
    expect(freshArtifact).toBeTruthy();
    expect(freshArtifact.provenance.historicalCached).toBe(true);
    expect(freshArtifact.provenance.cacheReason).toBe('PROVIDER_SWITCHED_REUSE');

    expect(briefMeta.contextVersion).toBe(CONTEXT_VERSION);
    expect(briefMeta.promptVersion).toBe(PROMPT_VERSION);
  });

  describe('§3.8 End-to-End Revocation Lifecycle (Repeated Calls, Queued Evaluations, Local Fallback, Historical Signed Preservation)', () => {
    let db; let owner; let ownerToken; let job; let app;
    let tempKeys; let approvedAttempt; let queuedAttempt;

    beforeAll(async () => {
      const bin = findMongod();
      db = await MongoMemoryServer.create(bin ? { binary: { systemBinary: bin } } : {});
      await mongoose.connect(db.getUri());
      await Promise.all([User.init(), Job.init(), Assessment.init(), Participant.init()]);
      process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
      tempKeys = fs.mkdtempSync(path.join(os.tmpdir(), 'codedna-p04-revoke-'));
      process.env.CODEDNA_REPORT_KEY_DIR = tempKeys;
      require('../utils/initReportKey').initialize(tempKeys);

      owner = await User.create({ name: 'Revoke Eval', email: 'revoke.phase04@example.test', password: 'Password#1234', role: 'evaluator' });
      ownerToken = jwt.sign({ id: owner._id }, process.env.JWT_SECRET);

      const { files } = require('./fixtures/phase4/viva');
      const { quality, ...result } = await analyze(toZip(require('./fixtures/phase4/viva').reviewable), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
      job = await Job.create({
        owner: owner._id,
        title: 'Revocation Lifecycle Repo',
        source: { type: 'zip', name: 'repo.zip' },
        state: 'INTELLIGENCE_READY',
        automation: { state: 'READY', step: 8, classification: 'PUBLIC_AUTHORIZED', consentRevoked: false },
        roster: [
          { _id: new mongoose.Types.ObjectId(), name: 'Approved Historical Student', registration: 'REG-1', demo: false },
          { _id: new mongoose.Types.ObjectId(), name: 'Queued Active Student', registration: 'REG-2', demo: false }
        ],
        result,
        quality
      });

      const providerMock = makeProvider({
        config: () => ({ enabled: true, provider: 'groq', model: 'openai/gpt-oss-120b', tier: 'paid', zdr: true, ordinaryPermitted: true, policy: 'zdr/1', dailyLimit: 50, rpmLimit: 50, tpmLimit: 50_000 })
      });
      const env = { NODE_ENV: 'test', CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS: 'enabled' };
      const viva = vivaRoutes(providerMock, env);
      app = express();
      app.use(express.json());
      app.use('/api/v3', assessmentRoutes(providerMock));
      app.use('/api/v3', viva.evaluator);

      // Seed one APPROVED record (representing historical completed work) + one QUEUED SUBMITTED attempt
      approvedAttempt = await lifecycle.create(owner._id, String(job._id), { memberId: String(job.roster[0]._id), participantLabel: job.roster[0].name, processing: 'LOCAL', evidenceClass: 'UNKNOWN' });
      const prepA = await lifecycle.preparePlan(approvedAttempt, { authorizeProject: false, context: {} }, providerMock, env);
      await Participant.updateOne({ _id: prepA._id }, { $set: { phase: 'APPROVED', completedAt: new Date(), approvedAt: new Date(), issuedReportCount: 1 } });

      queuedAttempt = await lifecycle.create(owner._id, String(job._id), { memberId: String(job.roster[1]._id), participantLabel: job.roster[1].name, processing: 'LOCAL', evidenceClass: 'UNKNOWN' });
      const prepQ = await lifecycle.preparePlan(queuedAttempt, { authorizeProject: false, context: {} }, providerMock, env);
      await Participant.updateOne({ _id: prepQ._id }, {
        $set: {
          phase: 'SUBMITTED',
          completedAt: new Date(),
          'privacy.mode': 'AUTHORIZED_EVALUATION',
          'privacy.evidenceClass': 'AUTHORIZED_EVALUATION',
          'privacy.participantAllowed': true,
          evaluation: { status: 'QUEUED', remaining: [prepQ.plan.questions[0].questionId], total: 1, startedAt: new Date(), planDigest: prepQ.plan.digest, snapshotId: prepQ.snapshotId }
        }
      });
    }, 30_000);

    afterAll(async () => {
      await mongoose.disconnect();
      if (db) await db.stop();
      if (tempKeys) fs.rmSync(tempKeys, { recursive: true, force: true });
    });

    test('halts queued evaluation, remains idempotent on repeat calls, blocks queue/retry, and preserves APPROVED attempt', async () => {
      const r1 = await request(app).post(`/api/v3/projects/${job._id}/revoke-ai`)
        .set('Authorization', `Bearer ${ownerToken}`).send({ reason: 'OWNER_WITHDRAWAL' }).expect(200);
      expect(r1.body.success).toBe(true);

      // Repeated revocation succeeds cleanly without error
      const r2 = await request(app).post(`/api/v3/projects/${job._id}/revoke-ai`)
        .set('Authorization', `Bearer ${ownerToken}`).send({ reason: 'OWNER_WITHDRAWAL' }).expect(200);
      expect(r2.body.success).toBe(true);

      const halted = await Participant.findById(queuedAttempt._id).lean();
      expect(halted.evaluation.status).toBe('PARTIAL');
      expect(halted.evaluation.code).toBe('AUTHORIZATION_REVOKED');

      const intactApproved = await Participant.findById(approvedAttempt._id).lean();
      expect(intactApproved.phase).toBe('APPROVED');
      expect(intactApproved.issuedReportCount).toBe(1);

      // Attempting retry / queue on halted attempt returns 403 AUTHORIZATION_REVOKED
      await expect(evaluationWorker.queue(halted, halted.revision, makeProvider(), {})).rejects.toMatchObject({ code: 'AUTHORIZATION_REVOKED' });
      const retryRes = await request(app).post(`/api/v3/participant-assessments/${halted._id}/reassess`)
        .set('Authorization', `Bearer ${ownerToken}`).send({ revision: halted.revision, questionId: halted.plan.questions[0].questionId });
      expect(retryRes.status).toBe(403);
      expect(retryRes.body.code).toBe('AUTHORIZATION_REVOKED');
    });

    test('TD-04 publicState provides non-secret draftScope without exposing attemptId/tokens or altering question keys', async () => {
      const attempt = await lifecycle.create(owner._id, String(job._id), {
        memberId: String(job.roster[0]._id),
        previousAttemptId: String(approvedAttempt._id),
        participantLabel: 'Draft Check Candidate',
        processing: 'LOCAL',
        evidenceClass: 'UNKNOWN'
      });
      const prep = await lifecycle.preparePlan(attempt, { authorizeProject: false, context: {} });
      const ho = await lifecycle.issueHandoff(prep, prep.revision, 'LOCAL_COLLECTION', { approveAndFreeze: true });
      const act = await lifecycle.activate(ho.code);
      const started = await lifecycle.start(act.row, false);
      const pub = lifecycle.publicState(started);

      expect(pub.draftScope).toMatch(/^[a-f0-9]{24}$/);
      expect(pub.draftScope).not.toContain(String(started._id));
      expect(pub.draftScope).not.toContain(String(started.project));
      expect(pub).not.toHaveProperty('attemptId');
      expect(pub).not.toHaveProperty('token');
      expect(Object.keys(pub.question).sort()).toEqual(['clarification', 'domain', 'id', 'sequence', 'wording']);
    });
  });
});
