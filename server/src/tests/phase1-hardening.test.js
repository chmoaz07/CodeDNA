const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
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
const {
  configuration,
  groqConfiguration,
  geminiConfiguration,
  makeProvider,
  fallbackPermittedForPrivacy
} = require('../services/providers/gemini');
const { validatePrivacyContext } = require('../services/Reasoning/privacyPolicy');
const {
  makeReasoningService,
  currentProjectArtifact,
  currentUnderstandingArtifact,
  revokeArtifacts
} = require('../services/Reasoning/assessment');
const { explain } = require('../services/Reasoning/explanation');
const { buildBrief, validateOutput: validateUnderstandingOutput } = require('../services/Reasoning/projectUnderstanding');
const { assessmentRoutes } = require('../routes/v3Assessment.routes');
const { catalogue, prepare } = require('../services/VivaV3/questions');
const { projectPlan } = require('../services/VivaV3/planCache');
const { assess } = require('../services/VivaV3/answers');
const { summary: consolidatedSummary, approve: consolidatedApprove } = require('../services/Reports/consolidated');
const { render: renderPrint } = require('../services/Reports/print');
const evaluationQueue = require('../services/VivaV3/evaluation');
const lifecycle = require('../services/VivaV3/lifecycle');
const { redactModelInput, redactSensitiveData, sanitizeErrorForLog } = require('../utils/modelPrivacy');
const errorHandler = require('../middleware/error.middleware');
const logger = require('../utils/logger');
const { samples, reviewable, toZip } = require('./fixtures/phase4/viva');

function findMongod() {
  const dir = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  if (!fs.existsSync(dir)) return undefined;
  const bin = fs.readdirSync(dir).find((n) => /^mongod.*\.exe$|^mongod-[^-]+-[^-]+-\d/i.test(n));
  return bin ? path.join(dir, bin) : undefined;
}

function buildMinimalZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = zlib.crc32 ? zlib.crc32(raw) : 0;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc >>> 0, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, nameBuf, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc >>> 0, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + comp.length;
  }
  const cdSize = centrals.reduce((s, b) => s + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

describe('Phase 01 Hardening: Privacy, Provenance, Reliability, Redaction & Doc Verifier', () => {
  let db, owner, other, cleanJob, reviewJob;

  const groqFreeEnv = {
    NODE_ENV: 'test',
    GROQ_API_KEY: 'gsk_fixture_key_123456789012345',
    CODEDNA_REASONING_GROQ: 'enabled',
    CODEDNA_LLM_PROVIDER: 'groq'
  };
  const groqZdrEnv = {
    ...groqFreeEnv,
    CODEDNA_GROQ_ZDR: 'enabled',
    CODEDNA_ALLOW_ORDINARY_AI: 'enabled',
    CODEDNA_GROQ_RPM: '60',
    CODEDNA_GROQ_TPM: '6500'
  };
  const geminiFreeEnv = {
    NODE_ENV: 'test',
    GEMINI_API_KEY: 'AIzaSy_fixture_key_123456789012345',
    CODEDNA_REASONING_GEMINI: 'enabled',
    CODEDNA_GEMINI_TIER: 'free'
  };

  beforeAll(async () => {
    const systemBinary = findMongod();
    db = await MongoMemoryServer.create(systemBinary ? { binary: { systemBinary } } : {});
    await mongoose.connect(db.getUri());
    await Promise.all([Assessment.init(), Participant.init(), Job.init()]);
    process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
    [owner, other] = await User.create([
      { name: 'Owner Eval', email: 'p1-owner@example.test', password: crypto.randomBytes(16).toString('hex'), role: 'evaluator' },
      { name: 'Other Eval', email: 'p1-other@example.test', password: crypto.randomBytes(16).toString('hex'), role: 'evaluator' }
    ]);
    const [a1, a2] = await Promise.all([samples.clean, reviewable].map(async (files) => {
      const { quality, ...result } = await analyze(toZip(files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
      return { result, quality };
    }));
    cleanJob = await Job.findById((await Job.create({
      owner: owner._id, title: 'Clean Store', source: { type: 'zip', requestHash: 'a'.repeat(64) },
      state: 'INTELLIGENCE_READY', result: a1.result, quality: a1.quality,
      automation: { classification: 'AUTHORIZED_EVALUATION', state: 'READY', step: 8 }
    }))._id).select('+result +quality').lean();
    reviewJob = await Job.findById((await Job.create({
      owner: owner._id, title: 'Review Store', source: { type: 'zip', requestHash: 'b'.repeat(64) },
      state: 'INTELLIGENCE_READY', result: a2.result, quality: a2.quality,
      automation: { classification: 'AUTHORIZED_EVALUATION', state: 'READY', step: 8 }
    }))._id).select('+result +quality').lean();
  }, 30000);

  afterAll(async () => {
    evaluationQueue.stop();
    await mongoose.disconnect();
    if (db) await db.stop();
  });

  test('fails closed with zero transport invocations across omitted, false, null, malformed, revoked, and fallback boundaries', async () => {
    const transport = jest.fn(async () => ({ text: '{"ok":true}', modelVersion: 'openai/gpt-oss-120b', candidates: [{ finishReason: 'STOP' }] }));
    const groqProv = makeProvider({ config: () => configuration(groqZdrEnv), transport });
    const reqBase = {
      task: 'AUTO_REASONING',
      userData: { test: 1 },
      systemInstruction: 'Return JSON',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false },
      validate: (v) => v
    };

    const invalidContexts = [
      undefined,
      null,
      {},
      [],
      'SYNTHETIC_TEST',
      { classification: 'SYNTHETIC_TEST' }, // omitted consent — must NEVER default to true
      { classification: 'SYNTHETIC_TEST', consent: undefined },
      { classification: 'SYNTHETIC_TEST', consent: false },
      { classification: 'SYNTHETIC_TEST', consent: 'true' },
      { classification: 'UNKNOWN', consent: true },
      { classification: 'PRIVATE_CONFIDENTIAL', consent: true },
      { classification: 'PERSONAL_DATA', consent: true },
      { classification: 'INVALID_CLASS', consent: true },
      { classification: 'SYNTHETIC_TEST', consent: true, revoked: true }
    ];

    for (const ctx of invalidContexts) {
      await expect(groqProv.run({ ...reqBase, privacyContext: ctx })).rejects.toMatchObject({ code: 'PRIVACY_POLICY_BLOCKED' });
    }
    // Public GitHub visibility alone cannot authorize participant viva answers
    await expect(groqProv.run({
      ...reqBase,
      task: 'VIVA_ANSWER',
      privacyContext: { classification: 'PUBLIC_AUTHORIZED', consent: true }
    })).rejects.toMatchObject({ code: 'PRIVACY_POLICY_BLOCKED' });
    expect(transport).not.toHaveBeenCalled();

    // Free-tier provider blocks AUTHORIZED_EVALUATION with zero transport calls
    const freeGeminiProv = makeProvider({ config: () => geminiConfiguration(geminiFreeEnv), transport });
    await expect(freeGeminiProv.run({
      ...reqBase,
      privacyContext: { classification: 'AUTHORIZED_EVALUATION', consent: true }
    })).rejects.toMatchObject({ code: 'PRIVACY_POLICY_BLOCKED' });
    expect(transport).not.toHaveBeenCalled();

    // Fallback helper fails closed on omitted consent, null context, and unpermitted tier
    const zdrCfg = groqConfiguration(groqZdrEnv);
    const freeGemCfg = geminiConfiguration(geminiFreeEnv);
    expect(fallbackPermittedForPrivacy(zdrCfg, null)).toBe(false);
    expect(fallbackPermittedForPrivacy(zdrCfg, undefined)).toBe(false);
    expect(fallbackPermittedForPrivacy(zdrCfg, { classification: 'AUTHORIZED_EVALUATION' })).toBe(false);
    expect(fallbackPermittedForPrivacy(zdrCfg, { classification: 'AUTHORIZED_EVALUATION', consent: false })).toBe(false);
    expect(fallbackPermittedForPrivacy(freeGemCfg, { classification: 'AUTHORIZED_EVALUATION', consent: true })).toBe(false);
    expect(fallbackPermittedForPrivacy(freeGemCfg, { classification: 'PUBLIC_AUTHORIZED', consent: true }, 'VIVA_ANSWER')).toBe(false);
    expect(fallbackPermittedForPrivacy(zdrCfg, { classification: 'AUTHORIZED_EVALUATION', consent: true }, 'VIVA_ANSWER')).toBe(true);

    // Fallback execution blocks downgrade from ZDR primary to Free fallback on AUTHORIZED_EVALUATION 429
    let fallbackCalls = 0;
    const primary429ToFreeFallback = makeProvider({
      config: () => zdrCfg,
      fallbackConfig: () => freeGemCfg,
      transport: async () => {
        fallbackCalls++;
        const err = new Error('429');
        err.status = 429;
        err.retryAfterMs = 1000;
        throw err;
      }
    });
    await expect(primary429ToFreeFallback.run({
      ...reqBase,
      privacyContext: { classification: 'AUTHORIZED_EVALUATION', consent: true }
    })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(fallbackCalls).toBe(1); // Only primary hit once; secondary blocked cleanly!

    // Plan cache & prepare refuse external calls when privacyContext is null or unconsented
    const zeroCalls = jest.fn(async () => { throw new Error('Should not run'); });
    const guardProv = makeProvider({ config: () => zdrCfg, transport: zeroCalls });
    const localViaPlanCache = await projectPlan(
      { owner: owner._id, snapshotId: cleanJob.result.snapshotId },
      cleanJob,
      { authorized: true, cohort: 'authorized', privacyContext: { classification: 'AUTHORIZED_EVALUATION' }, provider: guardProv }
    );
    expect(localViaPlanCache.plan.origin).toBe('LOCAL_EVIDENCE');
    const localViaPrepare = await prepare(catalogue(cleanJob), guardProv, true, null);
    expect(localViaPrepare.origin).toBe('LOCAL_EVIDENCE');
    expect(zeroCalls).not.toHaveBeenCalled();
  });

  test('separates new inference, cached artifact reuse, revocation, cross-owner isolation, and immutable historical reports', async () => {
    const zdrCfg = groqConfiguration(groqZdrEnv);
    const briefMeta = buildBrief(reviewJob.result, reviewJob.quality, reviewJob.title);
    const understandingPayload = {
      projectPurpose: 'Review Store lets users place and inspect product orders through a React interface and Express API backed by Mongoose.',
      targetUsers: [{ role: 'Customer', evidenceIds: [briefMeta.brief.workflows[0].id] }],
      architectureNarrative: 'React components invoke Express endpoints that persist and read Order models in MongoDB.',
      technologyRoles: [{ name: 'Express', role: 'Handles HTTP API routes and order workflows.', evidenceIds: [briefMeta.brief.workflows[0].evidenceIds[1]] }],
      featureHighlights: briefMeta.brief.workflows.map((w) => ({
        flowId: w.id, plainTitle: 'Process orders', explanation: 'Handles order requests cleanly in Express and Mongoose.', limitations: []
      })),
      keyStrengths: [{ title: 'Server persistence', explanation: 'Mongoose models structure order storage.', evidenceIds: [briefMeta.brief.models[0].id] }],
      reviewConcerns: [],
      nextActions: [{ text: 'Confirm error handling on order submission.', evidenceIds: [briefMeta.brief.workflows[0].id] }],
      unverifiedClaims: ['Static AST analysis does not verify runtime database connectivity.']
    };

    // Simulate 429 on primary Gemini (paid) -> succeeds on Groq ZDR fallback and preserves fallback provenance!
    const paidGemEnv = { ...geminiFreeEnv, CODEDNA_GEMINI_TIER: 'paid', CODEDNA_ALLOW_ORDINARY_AI: 'enabled', CODEDNA_LLM_FALLBACK: 'enabled' };
    let transportCalls = 0;
    const gemCfg = geminiConfiguration(paidGemEnv);
    const dualProvider = makeProvider({
      config: () => ({ ...gemCfg, fallbackEnabled: true }),
      fallbackConfig: () => zdrCfg,
      transport: async ({ model }) => {
        transportCalls++;
        if (model === gemCfg.model) throw Object.assign(new Error('429'), { status: 429, retryAfterMs: 1000 });
        return {
          text: JSON.stringify(understandingPayload),
          modelVersion: 'openai/gpt-oss-120b',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 90, totalTokenCount: 240 }
        };
      }
    });

    const service = makeReasoningService(dualProvider);
    const res = await service({
      job: reviewJob, task: 'understanding', classification: 'AUTHORIZED_EVALUATION', consent: true
    });
    expect(res.state).toBe('READY');
    expect(transportCalls).toBe(2);

    const stored = await Assessment.findOne({ project: reviewJob._id, owner: owner._id }).lean();
    const uArt = stored.artifacts.understanding;
    expect(uArt.consented).toBe(true);
    expect(uArt.content.origin).toBe('GROQ_VALIDATED');
    expect(uArt.processing).toMatchObject({
      requestedProvider: 'google-gemini',
      actualProvider: 'groq',
      fallbackFrom: 'google-gemini'
    });

    // Cross-owner route isolation returns 404
    const app = express();
    app.use(express.json());
    app.use('/api/v3', assessmentRoutes(dualProvider));
    const ownerToken = 'Bearer ' + jwt.sign({ id: owner._id }, process.env.JWT_SECRET);
    const otherToken = 'Bearer ' + jwt.sign({ id: other._id }, process.env.JWT_SECRET);

    expect((await request(app).get(`/api/v3/projects/${reviewJob._id}/explanation`).set('Authorization', otherToken)).status).toBe(404);
    const expOk = await request(app).get(`/api/v3/projects/${reviewJob._id}/explanation`).set('Authorization', ownerToken);
    expect(expOk.status).toBe(200);
    expect(expOk.body.explanation.origin).toBe('GROQ_VALIDATED');
    expect(expOk.body.explanation.providerInfo.fallbackFrom).toBe('google-gemini');
    expect(expOk.body.explanation.quality.aiHighlights.origin).toBe('GROQ_VALIDATED');

    // Artifact cached reuse respects policy changes (free tier or disabled provider denies AUTHORIZED_EVALUATION cached reuse!)
    expect(currentUnderstandingArtifact(stored, reviewJob, zdrCfg)).not.toBeNull();
    expect(currentUnderstandingArtifact(stored, reviewJob, geminiConfiguration(geminiFreeEnv))).toBeNull();
    expect(currentUnderstandingArtifact(stored, reviewJob, { ...zdrCfg, enabled: false })).toBeNull();
    // Stale digest rejected
    expect(currentUnderstandingArtifact(stored, { ...reviewJob, title: 'Mutated Title' }, zdrCfg)).toBeNull();
    // Artifact without consent or explicit false rejected even with historicalReady
    expect(currentUnderstandingArtifact({ ...stored, artifacts: { understanding: { ...uArt, consented: false } } }, reviewJob, zdrCfg)).toBeNull();
    expect(currentUnderstandingArtifact({ ...stored, artifacts: { understanding: { ...uArt, consented: undefined, authorizedAt: null } } }, reviewJob, zdrCfg)).toBeNull();

    // Create approved historical report prior to revocation, then revoke project AI consent
    const partRow = await Participant.create({
      owner: owner._id, project: reviewJob._id, projectAssessment: stored._id, snapshotId: reviewJob.result.snapshotId,
      participantLabel: 'Historical Student', attemptId: 'att_' + '1'.repeat(24), phase: 'APPROVED',
      completedAt: new Date(), approvedAt: new Date(),
      pinnedQuality: { revision: stored.revision, snapshotId: reviewJob.result.snapshotId, assessmentId: String(stored._id),
        criteria: ['PQ-01', 'PQ-02', 'PQ-03', 'PQ-04', 'PQ-05'].map((c) => ({ criterionId: c, status: 'APPROVED', sufficiency: 'ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION', approvedLevel: 3 })),
        digest: 'a'.repeat(64) },
      privacy: { mode: 'LOCAL', evidenceClass: 'UNKNOWN', participantAllowed: false },
      catalogue: catalogue(reviewJob),
      plan: await prepare(catalogue(reviewJob), dualProvider, false),
      answers: Array.from({ length: 10 }, (_, idx) => ({
        questionId: 'vq_' + String(idx).padStart(2, '0'), coreIndex: idx, kind: 'CORE', disposition: 'SKIPPED', state: 'ASSESSED',
        text: '', assessment: { origin: 'GROQ', proposedLevel: 3, anchorReference: 'a', concepts: [], assessmentExplanation: 'Good answer' },
        requestDigest: 'd'.repeat(64)
      })),
      reviews: ['DU-01', 'DU-02', 'DU-03', 'DU-04', 'DU-05'].map((c) => ({ criterionId: c, action: 'CONFIRM', level: 3, at: new Date() })),
      issuedReportCount: 1,
      reportHistory: [{
        requestId: crypto.randomUUID(), fingerprint: 'f'.repeat(64),
        payload: { revision: 1, project: 'Review Store', evidenceClass: 'UNKNOWN', participant: 'Historical Student', issuedAt: new Date().toISOString(), previousDigest: null },
        envelope: { digest: 'e'.repeat(64), reportId: 'rpt_demo', revision: 1 }
      }]
    });

    // Revoke project consent -> cached artifact MUST vanish immediately, while signed reportHistory stays intact
    await revokeArtifacts(reviewJob, 'OWNER_WITHDREW_AI_CONSENT');
    const refreshedAssess = await Assessment.findById(stored._id).lean();
    const refreshedJob = await Job.findById(reviewJob._id).select('+result +quality').lean();
    expect(currentUnderstandingArtifact(refreshedAssess, refreshedJob, zdrCfg)).toBeNull();
    // Ambiguous historical consent (consented omitted even with legacy authorizedAt timestamp) must NOT authorize reuse
    expect(currentUnderstandingArtifact(
      { ...stored, consentRevokedAt: undefined, artifacts: { understanding: { ...uArt, consented: undefined, authorizedAt: new Date() } } },
      reviewJob,
      zdrCfg
    )).toBeNull();
    // Direct service invocation on revoked job/assessment fails closed with zero provider calls
    const afterRevokeCalls = transportCalls;
    await expect(service({
      job: refreshedJob, task: 'understanding', classification: 'AUTHORIZED_EVALUATION', consent: true
    })).rejects.toMatchObject({ status: 403, code: 'AUTHORIZATION_REVOKED' });
    expect(transportCalls).toBe(afterRevokeCalls);
    // Signed historical report stays untouched and local viva plan remains usable after revocation
    const persistedReport = await Participant.findById(partRow._id).select('+reportHistory').lean();
    expect(persistedReport.issuedReportCount).toBe(1);
    expect(persistedReport.reportHistory).toHaveLength(1);
    const localAfterRevoke = await projectPlan(
      { owner: owner._id, snapshotId: refreshedJob.result.snapshotId },
      refreshedJob,
      { authorized: false, cohort: 'local', provider: dualProvider }
    );
    expect(localAfterRevoke.plan.origin).toBe('LOCAL_EVIDENCE');
  });

  test('prevents in-flight provider responses or ambiguous historical consent from restoring or reusing revoked artifacts', async () => {
    const zdrCfg = groqConfiguration(groqZdrEnv);
    const raceJob = await Job.findById((await Job.create({
      owner: owner._id, title: 'Revocation Race Store', source: { type: 'zip', requestHash: 'c'.repeat(64) },
      state: 'INTELLIGENCE_READY', result: cleanJob.result, quality: cleanJob.quality,
      automation: { classification: 'AUTHORIZED_EVALUATION', state: 'READY', step: 8 }
    }))._id).select('+result +quality').lean();

    let releaseFlight;
    const inFlightGate = new Promise((resolve) => { releaseFlight = resolve; });
    let hit = 0;
    const slowProvider = makeProvider({
      config: () => zdrCfg,
      transport: async () => {
        hit++;
        await inFlightGate;
        return {
          text: JSON.stringify({ level: 3, support: ['MNT-01'], limitations: [], rationale: 'Delayed completion' }),
          modelVersion: 'openai/gpt-oss-120b',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 40, totalTokenCount: 140 }
        };
      }
    });

    // Legacy record with missing consented (even with authorizedAt set) must fail cached reuse in makeReasoningService
    const raceAssess = await Assessment.create({
      owner: owner._id, project: raceJob._id, snapshotId: raceJob.result.snapshotId, rubricVersion: 'codedna.assessment-rubric/3.0.0',
      artifacts: {
        project: {
          status: 'READY', key: 'any-legacy-key', at: new Date(), classification: 'AUTHORIZED_EVALUATION',
          authorizedAt: new Date(), content: { origin: 'GROQ_VALIDATED' }
        }
      }
    });
    expect(currentProjectArtifact(raceAssess.toObject(), raceJob, zdrCfg)).toBeNull();
    await Assessment.deleteOne({ _id: raceAssess._id });

    // Start in-flight project reasoning, revoke BEFORE provider finishes, then release in-flight completion
    const briefMeta = buildBrief(raceJob.result, raceJob.quality, raceJob.title);
    const raceUnderstanding = {
      projectPurpose: 'Clean Store sells products through a React storefront and Express API.',
      targetUsers: [{ role: 'Customer', evidenceIds: [briefMeta.brief.workflows[0].id] }],
      architectureNarrative: 'React UI calls Express routes backed by Mongoose.',
      technologyRoles: [{ name: 'Express', role: 'Routes HTTP requests', evidenceIds: [briefMeta.brief.workflows[0].evidenceIds[1]] }],
      featureHighlights: briefMeta.brief.workflows.map((w) => ({
        flowId: w.id, plainTitle: 'Manage orders', explanation: 'Processes order requests cleanly.', limitations: []
      })),
      keyStrengths: [{ title: 'Layered API', explanation: 'Express handlers delegate to services.', evidenceIds: [briefMeta.brief.models[0].id] }],
      reviewConcerns: [],
      nextActions: [{ text: 'Confirm handler edge cases.', evidenceIds: [briefMeta.brief.workflows[0].id] }],
      unverifiedClaims: ['Static source only.']
    };
    const slowUnderstandingProvider = makeProvider({
      config: () => zdrCfg,
      transport: async () => {
        hit++;
        await inFlightGate;
        return {
          text: JSON.stringify(raceUnderstanding),
          modelVersion: 'openai/gpt-oss-120b',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 60, totalTokenCount: 180 }
        };
      }
    });

    const svc = makeReasoningService(slowUnderstandingProvider);
    const pendingCall = svc({
      job: raceJob, task: 'understanding', classification: 'AUTHORIZED_EVALUATION', consent: true
    });
    // Wait until transport is actually in-flight, then revoke consent
    await new Promise((r) => setTimeout(r, 40));
    expect(hit).toBe(1);
    await revokeArtifacts(raceJob, 'MID_FLIGHT_REVOCATION');
    releaseFlight();

    const outcome = await pendingCall;
    expect(outcome).toMatchObject({ state: 'UNAVAILABLE', code: 'AUTHORIZATION_REVOKED' });
    const postRevoke = await Assessment.findOne({ owner: owner._id, project: raceJob._id }).lean();
    expect(postRevoke.consentRevokedAt).toBeTruthy();
    expect(postRevoke.artifacts.understanding.status).not.toBe('READY');
    expect(postRevoke.artifacts.understanding.consented).toBe(false);
    expect(postRevoke.artifacts.understanding.revokedAt).toBeTruthy();

    // Similarly, an in-flight external viva plan preparation cannot commit onto a revoked job
    const job2 = await Job.findById((await Job.create({
      owner: owner._id, title: 'Plan Revocation Store', source: { type: 'zip', requestHash: 'd'.repeat(64) },
      state: 'INTELLIGENCE_READY', result: cleanJob.result, quality: cleanJob.quality,
      automation: { classification: 'AUTHORIZED_EVALUATION', state: 'READY', step: 8 }
    }))._id).select('+result +quality').lean();
    let releasePlan;
    const planGate = new Promise((resolve) => { releasePlan = resolve; });
    const slowPlanProv = makeProvider({
      config: () => zdrCfg,
      transport: async () => {
        await planGate;
        return { text: JSON.stringify({ questions: [] }), modelVersion: 'openai/gpt-oss-120b', candidates: [{ finishReason: 'STOP' }] };
      }
    });
    const pendingPlan = projectPlan(
      { owner: owner._id, snapshotId: job2.result.snapshotId },
      job2,
      { authorized: true, cohort: 'authorized', privacyContext: { classification: 'AUTHORIZED_EVALUATION', consent: true }, provider: slowPlanProv }
    );
    await new Promise((r) => setTimeout(r, 40));
    await revokeArtifacts(job2, 'MID_FLIGHT_PLAN_REVOCATION');
    releasePlan();
    await expect(pendingPlan).rejects.toMatchObject({ code: 'PROJECT_PLAN_CONFLICT' });
    const postJob2 = await Job.findById(job2._id).select('+vivaPlans').lean();
    expect(postJob2.vivaPlans?.authorized?.plan).toBeUndefined();
    expect(slowProvider).toBeDefined();
  });

  test('enforces strict findingId+ruleId binding (never cross-binding opposite outcomes) and honest origin/coverage formatting', () => {
    const mockQuality = structuredClone(reviewJob.quality);
    const obsFinding = {
      findingId: 'qf_' + '1'.repeat(24), ruleId: 'SEC-02', title: 'Observed auth', outcome: 'OBSERVED_CONTROL',
      severity: 'INFORMATIONAL', evidenceStrength: 'DIRECT', description: 'JWT middleware observed.', recommendation: 'Keep verification.', sourceReferences: [{ path: 'a.js', startLine: 1, endLine: 2 }]
    };
    const issueFinding = {
      findingId: 'qf_' + '2'.repeat(24), ruleId: 'SEC-02', title: 'Missing auth on admin route', outcome: 'POTENTIAL_ISSUE',
      severity: 'HIGH', evidenceStrength: 'CORROBORATING', description: 'Unprotected endpoint detected.', recommendation: 'Add protect middleware.', sourceReferences: [{ path: 'b.js', startLine: 5, endLine: 6 }]
    };
    mockQuality.findings = [obsFinding, issueFinding];
    mockQuality.coverage.unknownConditions = 3;

    const resultWithMissingOrigin = explain({ ...reviewJob, quality: mockQuality }, null, {
      understanding: {
        schema: 'codedna.project-understanding/1',
        origin: '', // missing origin must NEVER default to GEMINI_VALIDATED!
        result: {
          projectPurpose: 'Order store API.', targetUsers: [], architectureNarrative: 'React + Express', technologyRoles: [], featureHighlights: [],
          keyStrengths: [], nextActions: [], unverifiedClaims: ['Static only'],
          reviewConcerns: [{
            findingId: issueFinding.findingId, ruleId: 'SEC-02',
            whyItMatters: 'Endpoint exposes sensitive updates.', practicalImpact: 'Unauthorized calls possible.',
            whatToInspect: 'b.js:5', recommendation: 'Attach JWT check.', scopeLimit: 'Static inspection only.'
          }]
        }
      },
      understandingProcessing: { actualProvider: 'groq', requestedProvider: 'google-gemini', fallbackFrom: 'google-gemini' }
    });

    expect(resultWithMissingOrigin.origin).toBe('GROQ_VALIDATED'); // derived from stored processing actualProvider
    const plainMissingOrigin = explain({ ...reviewJob, quality: mockQuality }, null, {
      understanding: {
        schema: 'codedna.project-understanding/1', origin: null,
        result: { projectPurpose: 'Order store API.', targetUsers: [], architectureNarrative: 'React + Express', technologyRoles: [], featureHighlights: [], keyStrengths: [], nextActions: [], unverifiedClaims: ['Static only'], reviewConcerns: [] }
      }
    });
    expect(plainMissingOrigin.origin).toBe('AI_VALIDATED_UNSPECIFIED'); // NEVER Gemini!

    const ctrlObs = resultWithMissingOrigin.quality.observations.find((o) => o.outcome === 'OBSERVED_CONTROL' && o.ruleId === 'SEC-02');
    const issueObs = resultWithMissingOrigin.quality.observations.find((o) => o.outcome === 'POTENTIAL_ISSUE' && o.ruleId === 'SEC-02');
    expect(ctrlObs.aiOrigin).toBeNull();
    expect(issueObs.aiOrigin).toBe('GROQ_VALIDATED');
    expect(issueObs.matchedFindingId).toBe(issueFinding.findingId);
    expect(resultWithMissingOrigin.quality.summary).toContain('partial or incomplete coverage');

    // validateOutput rejects mismatched ruleId vs findingId
    const meta = buildBrief(reviewJob.result, mockQuality, 'Test Store');
    expect(() => validateUnderstandingOutput({
      projectPurpose: 'Order management API.', targetUsers: [{ role: 'Shopper', evidenceIds: [meta.brief.workflows[0].id] }],
      architectureNarrative: 'Express and Mongoose handle store orders.', technologyRoles: [{ name: 'Express', role: 'Routes HTTP', evidenceIds: [meta.brief.workflows[0].evidenceIds[1]] }],
      featureHighlights: [], keyStrengths: [],
      reviewConcerns: [{
        findingId: meta.brief.findings[0].id,
        ruleId: meta.brief.findings[0].ruleId === 'ARC-01' ? 'SEC-02' : 'ARC-01',
        whyItMatters: 'x', practicalImpact: 'y', whatToInspect: 'z', recommendation: 'r', scopeLimit: 's'
      }],
      nextActions: [{ text: 'Check handlers.', evidenceIds: [meta.brief.workflows[0].id] }], unverifiedClaims: ['Static only']
    }, meta)).toThrow(/reviewConcerns/);
  });

  test('passes estimated tokens into provider.capacity during queue tick to prevent TPM saturation dispatch', async () => {
    const zdrCfg = { ...groqConfiguration(groqZdrEnv), tpmLimit: 4000, rpmLimit: 60 };
    const transport = jest.fn(async () => ({
      text: '{"ok":true}',
      modelVersion: 'openai/gpt-oss-120b',
      candidates: [{ finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 2000, candidatesTokenCount: 900, totalTokenCount: 2900 }
    }));
    const boundedProvider = makeProvider({ config: () => zdrCfg, transport });

    // Record one 2900-token request in the 60s window
    await boundedProvider.run({
      task: 'AUTO_REASONING', userData: { a: 1 }, systemInstruction: 'JSON',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false },
      validate: (v) => v, privacyContext: { classification: 'SYNTHETIC_TEST', consent: true }
    });
    expect(boundedProvider.capacity(0).busy).toBe(false); // 0 tokens previously bypassed TPM!
    expect(boundedProvider.capacity(1800).busy).toBe(true); // 2900 + 1800 > 4000!

    const storedAssess = await Assessment.findOne({ project: cleanJob._id, owner: owner._id }).lean()
      || await Assessment.create({ owner: owner._id, project: cleanJob._id, snapshotId: cleanJob.result.snapshotId, rubricVersion: 'codedna.assessment-rubric/3.0.0' });
    const cat = catalogue(cleanJob);
    const fakePlan = await prepare(cat, boundedProvider, false);
    const q0 = fakePlan.questions[0];
    const queuedRow = await Participant.create({
      owner: owner._id, project: cleanJob._id, projectAssessment: storedAssess._id, snapshotId: cleanJob.result.snapshotId,
      participantLabel: 'Queue TPM Tester', attemptId: 'att_' + '9'.repeat(24), phase: 'SUBMITTED',
      completedAt: new Date(),
      pinnedQuality: { revision: 0, snapshotId: cleanJob.result.snapshotId, assessmentId: String(storedAssess._id), criteria: [], digest: 'c'.repeat(64) },
      privacy: { mode: 'AUTHORIZED_EVALUATION', evidenceClass: 'AUTHORIZED_EVALUATION', participantAllowed: true, automatic: true, handoffMode: 'AUTHORIZED_PROVIDER_AVAILABLE' },
      catalogue: cat, plan: fakePlan,
      evaluation: { schema: 'codedna.viva-evaluation/1', status: 'QUEUED', remaining: [q0.questionId], total: 1, planDigest: fakePlan.digest, snapshotId: cleanJob.result.snapshotId },
      answers: [{
        questionId: q0.questionId, coreIndex: 0, kind: 'CORE', disposition: 'COMMITTED', externalAllowed: true,
        state: 'PENDING_REVIEW', text: 'A'.repeat(2000),
        requestDigest: crypto.createHash('sha256').update(JSON.stringify([q0.questionId, false, 'A'.repeat(2000)])).digest('hex')
      }]
    });

    const dispatched = await evaluationQueue.tick(boundedProvider, groqZdrEnv);
    expect(dispatched).toBe(false); // Blocked BEFORE retry/dispatch due to TPM!
    expect(transport).toHaveBeenCalledTimes(1); // Zero extra LLM calls!
    const untouched = await Participant.findById(queuedRow._id).lean();
    expect(untouched.evaluation.status).toBe('QUEUED');
    expect(untouched.answers[0].state).toBe('PENDING_REVIEW');
  });

  test('recursively redacts nested secrets, headers, URIs, and circular objects in errors and logs', () => {
    const err = new Error('Request failed for https://user:secretpass@api.example.com and token gsk_1234567890abcdef1234567890');
    err.config = {
      headers: {
        Authorization: 'Bearer my-super-secret-jwt-token',
        'x-api-key': 'AIzaSyRealLookingSecretKey1234567890',
        'X-Safe-Header': 'codedna-ok'
      },
      data: { password: 'plain-password', apiKey: 'AQ.Ab8RN6RealToken12345678901234567', totalTokens: 512 }
    };
    err.self = err;

    const redacted = sanitizeErrorForLog(err);
    const dumped = JSON.stringify(redacted);
    expect(dumped).not.toContain('secretpass');
    expect(dumped).not.toContain('gsk_1234567890');
    expect(dumped).not.toContain('my-super-secret-jwt-token');
    expect(dumped).not.toContain('AIzaSyRealLookingSecretKey');
    expect(dumped).not.toContain('plain-password');
    expect(dumped).not.toContain('AQ.Ab8RN6RealToken');
    expect(redacted.self).toBe('[Circular]');
    expect(redacted.config.headers['X-Safe-Header']).toBe('codedna-ok');
    expect(redacted.config.data.totalTokens).toBe(512);

    // Express errorHandler responds without leaking secrets even in development
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const jsonSpy = jest.fn();
    const res = { status: jest.fn(() => ({ json: jsonSpy })) };
    try {
      errorHandler(err, {}, res, () => {});
      expect(spy).toHaveBeenCalled();
      expect(JSON.stringify(spy.mock.calls)).not.toContain('my-super-secret-jwt-token');
      expect(JSON.stringify(jsonSpy.mock.calls[0][0])).not.toContain('gsk_1234567890');
    } finally {
      spy.mockRestore();
      process.env.NODE_ENV = prevEnv;
    }
    expect(redactModelInput('Bearer abc.def.ghi')).toBe('Bearer [redacted]');
    expect(typeof logger.info).toBe('function');
  });

  test('verify_docs.mjs verifies clean repo AND catches tampered, duplicated, malformed, untracked, stale, and secret-bearing docs/ZIPs', () => {
    const { execFileSync } = require('node:child_process');
    const { pathToFileURL } = require('node:url');
    const verifierUrl = pathToFileURL(path.resolve(__dirname, '../../../docs/testing/verify_docs.mjs')).href;
    const repoRoot = path.resolve(__dirname, '../../..');
    const invokeVerifier = (targetRoot) => {
      const script = `import(${JSON.stringify(verifierUrl)}).then(m => { console.log(JSON.stringify(m.verifyDocs({ rootDir: ${JSON.stringify(targetRoot)} }))); })`;
      const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
      return JSON.parse(out);
    };

    const posReport = invokeVerifier(repoRoot);
    expect(posReport.ok).toBe(true);
    expect(posReport.errors).toEqual([]);
    expect(posReport.archivedEvidenceVerified).toBe(25);
    expect(posReport.phase00EntriesVerified).toBe(28);
    expect(posReport.protectedFypFilesVerified).toBe(139);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codedna-verify-neg-'));
    try {
      const dummyFile = (rel, content = '# doc\n') => {
        const abs = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content);
        return crypto.createHash('sha256').update(content).digest('hex');
      };

      for (const rel of [
        'docs/README.md', 'docs/agent_context/PROJECT_CONTEXT.md', 'docs/agent_context/ENGINEERING_RULES.md',
        'docs/agent_context/CURRENT_STATE.md', 'docs/product/PRODUCT_VISION.md', 'docs/product/REQUIREMENTS.md',
        'docs/product/CURRENT_CAPABILITIES.md', 'docs/engineering/ARCHITECTURE.md', 'docs/engineering/DEVELOPMENT_GUIDE.md',
        'docs/engineering/SECURITY_PRIVACY.md', 'docs/engineering/DEPLOYMENT.md', 'docs/engineering/UI_UX_GUIDELINES.md',
        'docs/intelligence/SOURCE_INTELLIGENCE.md', 'docs/intelligence/LLM_ARCHITECTURE.md', 'docs/intelligence/ASSESSMENT_ENGINE.md',
        'docs/intelligence/RESEARCH_BENCHMARKS.md', 'docs/testing/TESTING_GUIDE.md', 'docs/testing/VERIFICATION_RESULTS.md',
        'docs/testing/KNOWN_LIMITATIONS.md', 'docs/testing/verify_docs.mjs', 'docs/planning/ROADMAP.md',
        'docs/planning/ACTIVE_PHASE.md', 'docs/planning/BACKLOG.md', 'docs/planning/DECISION_LOG.md',
        'docs/academic/DOCUMENTATION_GUIDE.md', 'docs/academic/CHAPTER_PLAN.md', 'docs/academic/thesis/CodeDNA_PreSubmission_Master.pdf',
        'docs/academic/thesis/CodeDNA_Final_LaTeX_Source.zip', 'docs/academic/presentation/DEFENSE_PRESENTATION_NOTES.md',
        'docs/academic/references/RESEARCH_EVIDENCE_INDEX.md', 'docs/FYP_Final_Documentation/main.tex',
        'docs/FYP_Final_Documentation/SRS/render_register.py', 'docs/FYP_Final_Documentation/QA/render_testing.py',
        'docs/FYP_Final_Documentation/QA/derive_historical.py', 'docs/evidence/demo-backup/codedna-synthetic-mern-demo.zip',
        'docs/evidence/demo-backup/shoppulse-verified-report.json', 'docs/evidence/demo-backup/shoppulse-verified-report.pdf',
        'docs/evidence/demo-backup/verify-report-standalone.cjs', 'docs/evidence/demo-backup/talkative-live-groq-record.json',
        'docs/releases/CHANGELOG.md', 'docs/releases/RELEASE_MANIFEST.md', 'docs/archive/HISTORY_INDEX.md',
        'docs/phases/vnext/phase-00/00_READ_ME_FIRST.md', 'docs/phases/vnext/phase-00/15_SUPERVISOR_HANDOFF.md',
        'docs/phases/v3.0/phase-06/phase6_data/sample_outputs/mern-report.json'
      ]) {
        dummyFile(rel, rel.endsWith('.json') ? '{}\n' : '# doc\n');
      }
      dummyFile('README.md', '# CodeDNA\n');
      dummyFile('docs/academic/README.md', 'compatibility note for `<../FYP Latex Templete.zip>`');
      dummyFile('docs/FYP_Final_Documentation/README.md', 'See `<../FYP Latex Templete.zip>`');
      dummyFile('server/.env.defense.example', 'GEMINI_API_KEY=\nMONGO_URI=mongodb://127.0.0.1:27029/codedna_defense\n');

      // Manipulate checksum manifest (duplicate, malformed line, path escape, wrong count) + protected FYP baseline mismatch
      const evPath = 'docs/documentation_review/phase5_data/f1.md';
      const evHash = dummyFile(evPath, 'hello\n');
      dummyFile('docs/documentation_review/phase5_data/ARCHIVED_EVIDENCE.sha256',
        `${evHash}  ${evPath}\n${evHash}  ${evPath}\nbadline_missing_hash\n${evHash}  ../escape.txt\n`);
      dummyFile('docs/FYP_Final_Documentation/unexpected-extra.tex', '% injected\n');
      dummyFile('docs/testing/protected_fyp_baseline.sha256', `${'0'.repeat(64)}  main.tex\n`);

      // Stale reference + secret in env example + ZIP containing forbidden .env and secret text + stray docs root clutter
      dummyFile('AGENTS.md', 'See docs/PROJECT_GUIDE.md\n');
      dummyFile('server/.env.example', 'GROQ_API_KEY=gsk_leakedtestvalue12345678901234567\n');
      const secretZip = buildMinimalZip([
        { name: 'server/.env', data: 'GEMINI_API_KEY=secret\n' },
        { name: 'notes.md', data: 'Key: AIzaSyLeakedSecretValueInsideArchive12345678\n' }
      ]);
      fs.writeFileSync(path.join(tmp, 'docs/evidence/demo-backup/codedna-synthetic-mern-demo.zip'), secretZip);
      dummyFile('docs/clutter.md', '# stray root doc\n');
      dummyFile('docs/stray.zip', 'not-allowed');

      const negReport = invokeVerifier(tmp);
      expect(negReport.ok).toBe(false);
      expect(negReport.errors.some((e) => e.startsWith('UNEXPECTED_DOCS_ROOT_FILE'))).toBe(true);
      expect(negReport.errors.some((e) => e.startsWith('UNEXPECTED_DOCS_ZIP'))).toBe(true);
      expect(negReport.errors.some((e) => e.startsWith('DUPLICATE_CHECKSUM_ENTRY'))).toBe(true);
      expect(negReport.errors.some((e) => e.startsWith('MALFORMED_CHECKSUM_LINE'))).toBe(true);
      expect(negReport.errors.some((e) => e.startsWith('UNSAFE_CHECKSUM_PATH'))).toBe(true);
      expect(negReport.errors.some((e) => e.startsWith('CHECKSUM_COUNT_MISMATCH'))).toBe(true);
      expect(negReport.errors.some((e) => e.startsWith('CHECKSUM_HASH_MISMATCH: protected_fyp_baseline.sha256'))).toBe(true);
      expect(negReport.errors.some((e) => e.startsWith('UNTRACKED_PROTECTED_FYP_FILE'))).toBe(true);
      expect(negReport.errors.some((e) => e.startsWith('STALE_AGENT_CONTEXT_REF'))).toBe(true);
      expect(negReport.errors.some((e) => e.startsWith('ENV_EXAMPLE_NON_EMPTY_SECRET'))).toBe(true);
      expect(negReport.errors.some((e) => e.startsWith('ZIP_FORBIDDEN_ENV_FILE'))).toBe(true);
      expect(negReport.errors.some((e) => e.startsWith('ZIP_SECRET_PATTERN'))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
