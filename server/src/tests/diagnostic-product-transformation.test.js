const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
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
      pdf: async () => Buffer.from('%PDF-1.4\n%CodeDNA-Diagnostic-PDF\n%%EOF\n', 'utf8')
    }),
    close: async () => {}
  }))
}));

const app = require('../app');
const User = require('../models/User.model');
const Job = require('../models/IntelligenceJob.model');
const V3Assessment = require('../models/V3Assessment.model');
const Participant = require('../models/V3ParticipantAssessment.model');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { buildProjectDna, buildDeveloperDna } = require('../services/Diagnostic/profile');
const { buildProjectDiagnosticReport, buildIndividualDiagnosticReport, renderDiagnosticHtml, DIAGNOSTIC_REPORT_SCHEMA } = require('../services/Reports/diagnostic');
const { explain } = require('../services/Reasoning/explanation');
const lifecycle = require('../services/VivaV3/lifecycle');
const { makeProvider } = require('../services/providers/gemini');

function findMongod() {
  if (process.env.MONGOMS_SYSTEM_BINARY && fs.existsSync(process.env.MONGOMS_SYSTEM_BINARY)) return process.env.MONGOMS_SYSTEM_BINARY;
  const cache = path.join(require('node:os').homedir(), '.cache', 'mongodb-binaries');
  if (fs.existsSync(cache)) {
    const match = fs.readdirSync(cache).find((f) => /^mongod.*\.exe$/i.test(f));
    if (match) return path.join(cache, match);
  }
  return undefined;
}

describe('Final Product Transformation — Qualitative Project DNA, Developer DNA & Diagnostic Reports', () => {
  let mongo, owner, other, token, demoJob;

  beforeAll(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
    const sys = findMongod();
    mongo = await MongoMemoryServer.create(sys ? { binary: { systemBinary: sys } } : {});
    await mongoose.connect(mongo.getUri());
    await Promise.all([User.init(), Job.init(), V3Assessment.init(), Participant.init()]);
    owner = await User.create({ name: 'Evaluator A', email: 'diag-a@test.example', password: 'Password123!', role: 'evaluator' });
    other = await User.create({ name: 'Evaluator B', email: 'diag-b@test.example', password: 'Password123!', role: 'evaluator' });
    token = 'Bearer ' + jwt.sign({ id: owner._id, role: 'evaluator' }, process.env.JWT_SECRET);

    const demoZip = path.resolve(__dirname, '../../../docs/evidence/demo-backup/codedna-synthetic-mern-demo.zip');
    const parsed = await analyze(fs.readFileSync(demoZip), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true, excerpts: true });
    const { quality, sourceEvidence, ...result } = parsed;
    demoJob = await Job.create({
      owner: owner._id,
      title: 'ShopPulse Diagnostic Demo',
      source: { type: 'zip', requestHash: crypto.randomBytes(32).toString('hex') },
      state: 'INTELLIGENCE_READY',
      result,
      quality,
      sourceEvidence
    });
  }, 45_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo?.stop();
  });

  test('1. Project DNA produces 5 descriptive areas with honest evidence states, zero numerical marks, and rule epistemic guardrails', () => {
    const jobObj = demoJob.toObject();
    const dna = buildProjectDna(jobObj, null);
    expect(dna.schema).toBe('codedna.project-dna/1');
    expect(dna.areas.map((a) => a.id)).toEqual(['architecture', 'maintainability', 'reliability', 'security', 'verification']);
    for (const area of dna.areas) {
      expect(['SUPPORTED_OBSERVATION', 'POTENTIAL_CONCERN', 'INSUFFICIENT_EVIDENCE', 'NOT_APPLICABLE', 'NOT_ASSESSED']).toContain(area.evidenceState);
      expect(area.examined.length).toBeGreaterThan(15);
      expect(area.observed.length).toBeGreaterThan(15);
      expect(area).not.toHaveProperty('marks');
      expect(area).not.toHaveProperty('score');
      expect(area).not.toHaveProperty('level');
    }
    const sec = dna.areas.find((a) => a.id === 'security');
    expect(sec.limitations.some((l) => /cannot certify security/i.test(l))).toBe(true);
    const ver = dna.areas.find((a) => a.id === 'verification');
    expect(ver.observed + ' ' + ver.limitations.join(' ')).toMatch(/not executed|never executes/i);

    // Partial / unresolved flows never label architecture as defective
    const partialDna = buildProjectDna({
      _id: 'fake',
      result: {
        snapshotId: 'snap_' + '1'.repeat(64),
        compatibility: { stack: null, status: 'INSUFFICIENT_EVIDENCE' },
        coverage: { parsed: 31, parseEligible: 31, flows: { RESOLVED: 0, PARTIALLY_RESOLVED: 6, UNRESOLVED: 1 } }
      },
      quality: {
        snapshotId: 'snap_' + '1'.repeat(64),
        analysisStatus: 'PARTIAL',
        ruleResults: [
          { ruleId: 'ARC-02', dimension: 'architecture', outcome: 'PARTIAL_EVIDENCE', metrics: [] },
          { ruleId: 'MNT-01', dimension: 'maintainability', outcome: 'PASS', metrics: [{ key: 'eligible_functions', value: 10 }, { key: 'above_complexity', value: 0 }] },
          { ruleId: 'MNT-03', dimension: 'maintainability', outcome: 'PASS', metrics: [{ key: 'excluded_small_or_nested', value: 8 }] },
          { ruleId: 'SEC-02', dimension: 'security', outcome: 'NOT_ASSESSED', metrics: [] }
        ],
        findings: []
      }
    });
    const archArea = partialDna.areas.find((a) => a.id === 'architecture');
    expect(archArea.evidenceState).toBe('INSUFFICIENT_EVIDENCE');
    expect(archArea.observed).toMatch(/does not establish poor architecture/i);
    const mntArea = partialDna.areas.find((a) => a.id === 'maintainability');
    expect(mntArea.observed).toMatch(/only 2 eligible functions/i);
    const secArea = partialDna.areas.find((a) => a.id === 'security');
    expect(secArea.evidenceState).toBe('NOT_ASSESSED');
    expect(secArea.concerns).toEqual([]); // Missing evidence NEVER becomes a negative concern!
  });

  test('2. Developer DNA preserves mixed understanding with misconceptions (no majority-vote erasure) and requires zero marks', () => {
    const devDna = buildDeveloperDna({
      _id: new mongoose.Types.ObjectId(),
      participantLabel: 'Student Mixed',
      phase: 'SUBMITTED',
      config: { questionCount: 5, difficultyProfile: 'balanced' },
      plan: {
        origin: 'GEMINI_GENERATED',
        questions: [
          { questionId: 'q1', sequence: 1, criterionId: 'DU-01', difficulty: 'FOUNDATIONAL', questionText: 'Purpose?', evidenceIds: [] },
          { questionId: 'q2', sequence: 2, criterionId: 'DU-02', difficulty: 'FOUNDATIONAL', questionText: 'Tech?', evidenceIds: [] },
          { questionId: 'q3', sequence: 3, criterionId: 'DU-03', difficulty: 'APPLIED', questionText: 'Flow?', evidenceIds: [] },
          { questionId: 'q4', sequence: 4, criterionId: 'DU-04', difficulty: 'APPLIED', questionText: 'DB?', evidenceIds: [] },
          { questionId: 'q5', sequence: 5, criterionId: 'DU-05', difficulty: 'ANALYTICAL', questionText: 'Fail?', evidenceIds: [] }
        ]
      },
      answers: [
        { coreIndex: 0, kind: 'CORE', disposition: 'COMMITTED', text: 'App tracks student orders.', assessment: { status: 'PROVISIONAL', origin: 'GEMINI', assessmentExplanation: 'Clear purpose.', concepts: [{ id: 'purpose', status: 'DEMONSTRATED', quote: 'tracks student orders', evidenceIds: [] }] } },
        { coreIndex: 1, kind: 'CORE', disposition: 'COMMITTED', text: 'React talks directly to MongoDB and Express parses JSON.', assessment: { status: 'PROVISIONAL', origin: 'GEMINI', assessmentExplanation: 'Incorrect direct DB claim alongside valid Express role.', concepts: [{ id: 'frontend', status: 'DEMONSTRATED', quote: 'Express parses JSON', evidenceIds: [] }, { id: 'boundary', status: 'CONTRADICTED', quote: 'React talks directly to MongoDB', evidenceIds: [] }] } },
        { coreIndex: 2, kind: 'CORE', disposition: 'SKIPPED', text: '' },
        { coreIndex: 3, kind: 'CORE', disposition: 'COMMITTED', text: 'Mongoose stores docs.', assessment: null, pendingReason: 'MANUAL_TEACHER_QUESTION' },
        { coreIndex: 4, kind: 'CORE', disposition: 'COMMITTED', text: 'Check Network tab.', assessment: { status: 'PROVISIONAL', origin: 'GEMINI', assessmentExplanation: 'Good partial step.', concepts: [{ id: 'diagnostic', status: 'PARTIALLY_DEMONSTRATED', quote: 'Check Network tab', evidenceIds: [] }] } }
      ],
      supplementaryQuestions: [{ id: 'sq1', criterionId: 'DU-05', questionText: 'What if server stops?', responseText: 'Shows error.', note: 'Good.' }]
    });

    expect(devDna.examinationConfig.shortScope).toBe(true);
    expect(devDna.partial).toBe(true); // q4 pending manual review -> honest partial report!
    expect(devDna.domains.find((d) => d.id === 'DU-01').outcome).toBe('UNDERSTANDING_DEMONSTRATED');
    expect(devDna.domains.find((d) => d.id === 'DU-02').outcome).toBe('MIXED_WITH_MISCONCEPTION');
    expect(devDna.domains.find((d) => d.id === 'DU-03').outcome).toBe('NOT_ESTABLISHED');
    expect(devDna.domains.find((d) => d.id === 'DU-04').outcome).toBe('NOT_AUTOMATICALLY_ASSESSED');
    expect(devDna.domains.find((d) => d.id === 'DU-05').supplementaryCount).toBe(1);
    expect(devDna).not.toHaveProperty('totalMarks');
    expect(devDna).not.toHaveProperty('score');
  });

  test('3. Non-auth domain workflows are prioritized over auth routes in generic fallback explanations', () => {
    const snap = 'snap_' + 'a'.repeat(64);
    const out = explain({
      result: {
        snapshotId: snap,
        compatibility: { stack: 'MERN', status: 'PARTIALLY_SUPPORTED', layers: {} },
        topology: { packages: [], inventory: [] },
        coverage: { parsed: 10, parseEligible: 10, flows: { RESOLVED: 0, PARTIALLY_RESOLVED: 3, UNRESOLVED: 0 } },
        entities: [],
        relationships: [],
        featureFlows: [
          { id: 'flow_' + '1'.repeat(24), name: 'POST /api/auth/login', method: 'POST', status: 'PARTIALLY_RESOLVED', evidenceIds: [], databaseOperations: [], limitations: [] },
          { id: 'flow_' + '2'.repeat(24), name: 'POST /api/auth/register', method: 'POST', status: 'PARTIALLY_RESOLVED', evidenceIds: [], databaseOperations: [], limitations: [] },
          { id: 'flow_' + '3'.repeat(24), name: 'GET /api/items', method: 'GET', status: 'PARTIALLY_RESOLVED', evidenceIds: [], databaseOperations: [], limitations: [] }
        ]
      },
      quality: { snapshotId: snap, analysisStatus: 'PARTIAL', ruleResults: [], findings: [], limitations: [] }
    }, null, {});
    expect(out.project.features[0].title).toBe('GET /api/items');
    expect(out.project.summary).toContain('GET /api/items');
  });

  test('4. Project-only and individual diagnostic APIs require zero marks, render XSS-safe HTML, and enforce owner isolation', async () => {
    // Project-only diagnostic report works immediately with ZERO participant vivas and ZERO criterion marks!
    const dnaRes = await request(app).get(`/api/v3/projects/${demoJob._id}/dna`).set('Authorization', token).expect(200);
    expect(dnaRes.body.projectDna.areas).toHaveLength(5);

    const projRpt = await request(app).get(`/api/v3/projects/${demoJob._id}/diagnostic-report`).set('Authorization', token).expect(200);
    expect(projRpt.body.schema).toBe(DIAGNOSTIC_REPORT_SCHEMA);
    expect(projRpt.body.reportKind).toBe('PROJECT_ONLY');
    expect(projRpt.body.developerDna).toBeNull();

    // Cross-owner isolation
    const otherToken = 'Bearer ' + jwt.sign({ id: other._id, role: 'evaluator' }, process.env.JWT_SECRET);
    await request(app).get(`/api/v3/projects/${demoJob._id}/dna`).set('Authorization', otherToken).expect(404);
    await request(app).get(`/api/v3/projects/${demoJob._id}/diagnostic-report`).set('Authorization', otherToken).expect(404);

    // Individual diagnostic report works right after SUBMITTED without any Level 0-4 approval!
    const offlineProvider = makeProvider({ config: () => ({ provider: 'google-gemini', model: 'gemini-3.5-flash-lite', enabled: false, tier: 'free', reason: 'PROVIDER_DISABLED' }) });
    let row = await lifecycle.create(owner._id, String(demoJob._id), {
      participantLabel: 'Student <script>alert(1)</script>', evidenceClass: 'UNKNOWN', processing: 'LOCAL', questionCount: 5, difficultyProfile: 'balanced'
    });
    row = await lifecycle.preparePlan(row, { authorizeProject: false, context: {}, questionCount: 5, difficultyProfile: 'balanced' }, offlineProvider);
    row = await lifecycle.approvePlan(row, row.revision);
    const ho = await lifecycle.issueHandoff(row, row.revision, 'LOCAL_COLLECTION');
    const act = await lifecycle.activate(ho.code);
    let sess = await lifecycle.start(act.row, false);
    for (let i = 0; i < 5; i++) {
      const pub = lifecycle.publicState(sess, offlineProvider);
      sess = await lifecycle.submit(sess, { questionId: pub.question.id, requestId: crypto.randomUUID(), response: 'Concise response ' + (i + 1), skip: false }, offlineProvider);
    }
    sess = await lifecycle.complete(sess, offlineProvider);

    const indRes = await request(app).get(`/api/v3/participant-assessments/${sess._id}/diagnostic-report`).set('Authorization', token).expect(200);
    expect(indRes.body.reportKind).toBe('INDIVIDUAL');
    expect(indRes.body.partial).toBe(true);
    expect(indRes.body.developerDna.examinationConfig.shortScope).toBe(true);

    // XSS escaping + CSP check on rendered HTML
    const html = renderDiagnosticHtml(indRes.body);
    expect(html).toContain("default-src 'none'");
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('no automatic university marks');

    // Diagnostic register lists both project-only and completed individual session
    const listRes = await request(app).get('/api/v3/diagnostic-reports').set('Authorization', token).expect(200);
    expect(listRes.body.projects.some((p) => p.id === String(demoJob._id))).toBe(true);
    expect(listRes.body.individuals.some((i) => i.id === String(sess._id))).toBe(true);
  });
});
