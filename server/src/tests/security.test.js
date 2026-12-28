// Scope the historical controller regression fixture to this Jest environment.
process.env.CODEDNA_LEGACY_TEST_FIXTURE = '1';
process.env.JWT_SECRET = require('node:crypto').randomBytes(32).toString('hex');
process.env.GEMINI_API_KEY = '';
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const express = require('express');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

function findCachedMongodBinary() {
  const cacheDir = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  if (!fs.existsSync(cacheDir)) return null;
  const entries = fs.readdirSync(cacheDir);
  const exe = entries.find((name) => /^mongod.*\.exe$/i.test(name) || /^mongod-[^-]+-[^-]+-\d/.test(name));
  return exe ? path.join(cacheDir, exe) : null;
}

const authRoutes = require('../routes/auth.routes');
const auditRoutes = require('../routes/audit.routes');
const assessmentRoutes = require('../routes/assessment.routes');
const adminRoutes = require('../routes/admin.routes');
const { errorHandler } = require('../middleware/error.middleware');
const User = require('../models/User.model');
const AuditReport = require('../models/AuditReport.model');
const AssessmentSession = require('../models/AssessmentSession.model');

let app;
let mongoServer;

beforeAll(async () => {
  const cachedBinary = findCachedMongodBinary();
  mongoServer = await MongoMemoryServer.create({
    ...(cachedBinary ? { binary: { systemBinary: cachedBinary } } : {}),
    instance: { launchTimeout: 30000 },
  });
  await mongoose.connect(mongoServer.getUri());

  app = express();
  app.use(express.json());
  app.set('trust proxy', 1);

  app.use('/api/auth', authRoutes);
  app.use('/api/audit', auditRoutes);
  app.use('/api/assessment', assessmentRoutes);
  app.use('/api/admin', adminRoutes);
  app.use(errorHandler);
}, 30000);

afterAll(async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  await User.deleteMany({});
  await AuditReport.deleteMany({});
  await AssessmentSession.deleteMany({});
});

describe('Security, 2-Role RBAC & Governance Tests', () => {
  const sampleBankQuestions = [
    'system_overview',
    'feature_flow',
    'db_api_design',
    'business_logic',
    'what_if_debugging'
  ].map((cat, idx) => ({
    id: `viva-${cat}-1`,
    part: idx + 1,
    category: cat,
    categoryLabel: cat,
    academicBasis: 'Schulte Block Model (2008)',
    difficulty: 'intermediate',
    plainEnglishContext: 'Context for professor review.',
    targetFunction: `handler${idx + 1}`,
    targetFile: `src/file${idx + 1}.js`,
    functionName: `handler${idx + 1}`,
    fileName: `src/file${idx + 1}.js`,
    question: `Explain question ${idx + 1}`,
    expectedAnswerGuide: ['Point A', 'Point B', 'Point C'],
    redFlagIndicator: 'Blindly pastes jargon',
    expectedConcepts: ['ConceptA', 'ConceptB', 'ConceptC'],
    codeSnippet: `function handler${idx + 1}() { return true; }`
  }));

  describe('Auth Privilege Escalation Prevention (2-Role Institutional Model)', () => {
    it('ignores user-supplied role on /register and strictly forces "evaluator"', async () => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Escalation Attempt',
          email: 'hacker@test.com',
          password: 'password123',
          role: 'admin'
        });

      expect(res.status).toBe(201);
      expect(res.body.user.role).toBe('evaluator');
      expect(res.body.user.isActive).toBe(true);

      const user = await User.findOne({ email: 'hacker@test.com' });
      expect(user.role).toBe('evaluator');
    });
  });

  describe('Strict Separation of Duties (Evaluator vs Admin)', () => {
    it('blocks Evaluator (403) from /api/admin/* and blocks Admin (403) from audits, rubrics & Viva grading', async () => {
      const evalUser = await User.create({ name: 'Prof. Tariq', email: 'eval.sod@codedna.edu.pk', password: 'password123', role: 'evaluator' });
      await User.create({ name: 'Sys Admin', email: 'admin.sod@codedna.edu.pk', password: 'password123', role: 'admin' });

      const evalLogin = await request(app).post('/api/auth/login').send({ email: 'eval.sod@codedna.edu.pk', password: 'password123' });
      const adminLogin = await request(app).post('/api/auth/login').send({ email: 'admin.sod@codedna.edu.pk', password: 'password123' });
      const evalToken = evalLogin.body.token;
      const adminToken = adminLogin.body.token;

      const report = await AuditReport.create({
        user: evalUser._id,
        submissionName: 'FYP Project.zip',
        candidateInfo: { name: 'Ali Raza', regNo: 'SP23-BCS-031', email: 'ali@student.edu.pk' },
        status: 'completed',
        progress: 100,
        iso5055Health: { overallScore: 80 },
        rubricEvaluation: {
          preset: 'genai_viva',
          label: 'GenAI-Era Viva Focus',
          codeHealthWeight: 0.3,
          vivaWeight: 0.7,
          codeHealthScore: 80,
          provisionalCodeHealthScore: 80,
          vivaScore: null,
          finalScore: null,
          status: 'awaiting_viva'
        },
        vivaQuestions: sampleBankQuestions,
        vivaQuestionBank: sampleBankQuestions
      });

      const session = await AssessmentSession.create({
        reportId: report._id,
        candidateId: evalUser._id,
        mode: 'professor_live',
        status: 'in-progress',
        questions: sampleBankQuestions
      });

      // 1. Evaluator MUST receive 403 on ALL /api/admin/* routes
      expect((await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${evalToken}`)).status).toBe(403);
      expect((await request(app).get('/api/admin/users').set('Authorization', `Bearer ${evalToken}`)).status).toBe(403);
      expect((await request(app).post('/api/admin/users').set('Authorization', `Bearer ${evalToken}`).send({ name: 'X', email: 'x@test.com', password: 'password123' })).status).toBe(403);
      expect((await request(app).delete(`/api/admin/audits/${report._id}`).set('Authorization', `Bearer ${evalToken}`)).status).toBe(403);

      // 2. Admin MUST receive 403 on audit submission, export, rubrics & Viva grading
      expect((await request(app).post('/api/audit/submit').set('Authorization', `Bearer ${adminToken}`).send({ gitUrl: 'https://github.com/test/repo.git' })).status).toBe(403);
      expect((await request(app).patch(`/api/audit/${report._id}/rubric`).set('Authorization', `Bearer ${adminToken}`).send({ preset: 'balanced_capstone' })).status).toBe(403);
      expect((await request(app).get(`/api/audit/${report._id}/export`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(403);
      expect((await request(app).get(`/api/audit/${report._id}/viva-bank`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(403);
      expect((await request(app).post('/api/assessment/start').set('Authorization', `Bearer ${adminToken}`).send({ reportId: report._id })).status).toBe(403);
      expect((await request(app).post(`/api/assessment/${session._id}/live-grade`).set('Authorization', `Bearer ${adminToken}`).send({ ratings: [{ questionId: sampleBankQuestions[0].id, soloLevel: 5 }] })).status).toBe(403);
    });
  });

  describe('Admin Console Governance, Account Suspension & Moderation APIs', () => {
    it('supports telemetry, creating/suspending/deleting evaluators, self-protection, share revocation & cascade audit deletion', async () => {
      const adminUser = await User.create({ name: 'Root Admin', email: 'root.admin@codedna.edu.pk', password: 'password123', role: 'admin' });
      const evalUser = await User.create({ name: 'Faculty One', email: 'faculty1@codedna.edu.pk', password: 'password123', role: 'evaluator' });

      const adminLogin = await request(app).post('/api/auth/login').send({ email: 'root.admin@codedna.edu.pk', password: 'password123' });
      const adminToken = adminLogin.body.token;

      const publicReport = await AuditReport.create({
        user: evalUser._id,
        submissionName: 'SharedMERN.zip',
        candidateInfo: { name: 'Sara Khan', regNo: 'SP23-BCS-019', email: 'sara@student.edu.pk' },
        status: 'completed',
        progress: 100,
        isPublic: true,
        publicSlug: 'sara-public-slug',
        iso5055Health: { overallScore: 85 },
        projectBlueprint: { stackProfile: { frameworkType: 'MERN' } }
      });

      const junkReport = await AuditReport.create({
        user: evalUser._id,
        submissionName: 'python-flask.zip',
        status: 'completed',
        progress: 100,
        rubricEvaluation: { status: 'out_of_scope' },
        iso5055Health: null
      });

      const junkSession = await AssessmentSession.create({
        reportId: junkReport._id,
        candidateId: evalUser._id,
        mode: 'professor_live',
        questions: sampleBankQuestions
      });

      // 1. Live telemetry check
      const ovRes = await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${adminToken}`);
      expect(ovRes.status).toBe(200);
      expect(ovRes.body.users.evaluators).toBe(1);
      expect(ovRes.body.users.admins).toBe(1);
      expect(ovRes.body.audits.outOfScope).toBe(1);
      expect(ovRes.body.audits.publicLinksActive).toBe(1);
      expect(ovRes.body.systemHealth.ed25519KeyReady).toBe(true);
      expect(ovRes.body.systemHealth.publicKeyFingerprint).toBeTruthy();

      // 2. Create evaluator + duplicate 409 check
      const createRes = await request(app)
        .post('/api/admin/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Dr. Bilal', email: 'bilal@codedna.edu.pk', password: 'Password123!', role: 'evaluator', department: 'SE' });
      expect(createRes.status).toBe(201);
      expect(createRes.body.user.role).toBe('evaluator');
      expect(createRes.body.user.password).toBeUndefined();
      const bilalId = createRes.body.user._id;

      const dupRes = await request(app)
        .post('/api/admin/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Dup', email: 'bilal@codedna.edu.pk', password: 'Password123!' });
      expect(dupRes.status).toBe(409);

      // 3. Created evaluator logs in -> gets valid JWT -> admin suspends -> BOTH login & existing JWT get 403
      const bilalLogin = await request(app).post('/api/auth/login').send({ email: 'bilal@codedna.edu.pk', password: 'Password123!' });
      expect(bilalLogin.status).toBe(200);
      const bilalToken = bilalLogin.body.token;

      const suspendRes = await request(app)
        .patch(`/api/admin/users/${bilalId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: false });
      expect(suspendRes.status).toBe(200);
      expect(suspendRes.body.user.isActive).toBe(false);

      const suspendedLoginAttempt = await request(app).post('/api/auth/login').send({ email: 'bilal@codedna.edu.pk', password: 'Password123!' });
      expect(suspendedLoginAttempt.status).toBe(403);

      const suspendedJwtAttempt = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${bilalToken}`);
      expect(suspendedJwtAttempt.status).toBe(403);

      // 4. Reactivate then delete
      const reactivateRes = await request(app)
        .patch(`/api/admin/users/${bilalId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: true });
      expect(reactivateRes.status).toBe(200);
      expect((await request(app).post('/api/auth/login').send({ email: 'bilal@codedna.edu.pk', password: 'Password123!' })).status).toBe(200);

      expect((await request(app).delete(`/api/admin/users/${bilalId}`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(200);

      // 5. Admin CANNOT suspend or delete self
      expect((await request(app).patch(`/api/admin/users/${adminUser._id}/status`).set('Authorization', `Bearer ${adminToken}`).send({ isActive: false })).status).toBe(400);
      expect((await request(app).delete(`/api/admin/users/${adminUser._id}`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(400);

      // 6. Revoke public share link + cascade delete audit + verify AssessmentSession removed
      expect((await request(app).patch(`/api/admin/audits/${publicReport._id}/revoke-share`).set('Authorization', `Bearer ${adminToken}`)).status).toBe(200);
      expect((await request(app).get('/api/audit/public/sara-public-slug')).status).toBe(404);

      const delAuditRes = await request(app).delete(`/api/admin/audits/${junkReport._id}`).set('Authorization', `Bearer ${adminToken}`);
      expect(delAuditRes.status).toBe(200);
      expect(delAuditRes.body.deletedSessions).toBe(1);
      expect(await AssessmentSession.findById(junkSession._id)).toBeNull();
    }, 15000);
  });

  describe('Rubric Recalculation, Answer-Key Isolation & SOLO Viva Synchronization', () => {
    it('strips answer keys strictly in Written Exam Mode (student_defense) while grading Oral Live Viva SOLO levels', async () => {
      const evalUser = await User.create({ name: 'Prof. Sana', email: 'sana@codedna.edu.pk', password: 'password123', role: 'evaluator' });
      const evalLogin = await request(app).post('/api/auth/login').send({ email: 'sana@codedna.edu.pk', password: 'password123' });
      const evalToken = evalLogin.body.token;

      const report = await AuditReport.create({
        user: evalUser._id,
        submissionName: 'Phase 7A Viva Project',
        candidateInfo: { name: 'Usman Tariq', regNo: 'SP23-BCS-045', email: 'usman@student.edu.pk' },
        status: 'completed',
        progress: 100,
        iso5055Health: {
          overallScore: 80,
          maintainability: { label: 'Code Structure & Cleanliness', score: 80 },
          reliability: { label: 'Crash & Error Safety', score: 80 },
          security: { label: 'Security Hygiene', score: 80 }
        },
        projectEngineeringQuality: { overallScore: 80 },
        rubricEvaluation: {
          preset: 'genai_viva',
          label: 'GenAI-Era Viva Focus',
          codeHealthWeight: 0.3,
          vivaWeight: 0.7,
          codeHealthScore: 80,
          provisionalCodeHealthScore: 80,
          vivaScore: null,
          finalScore: null,
          status: 'awaiting_viva'
        },
        evidenceConfidence: {
          score: 30,
          factors: { repositoryCompleteness: true, gitHistoryPresent: false, vivaCompleted: false, testEvidencePresent: false, evaluatorVerified: false }
        },
        vivaQuestions: sampleBankQuestions,
        vivaQuestionBank: sampleBankQuestions,
        vivaGenerationModel: 'deterministic-blueprint'
      });

      // 1. Viva bank includes Answer Guides & Red Flags for Evaluator
      const bankOk = await request(app).get(`/api/audit/${report._id}/viva-bank`).set('Authorization', `Bearer ${evalToken}`);
      expect(bankOk.status).toBe(200);
      expect(bankOk.body.questions).toHaveLength(5);
      expect(bankOk.body.questions[0].expectedAnswerGuide).toEqual(['Point A', 'Point B', 'Point C']);
      expect(bankOk.body.questions[0].redFlagIndicator).toBe('Blindly pastes jargon');

      // 2. Written Exam Mode (student_defense) launched by Evaluator MUST strip all answer keys from HTTP payload
      const writtenStart = await request(app)
        .post('/api/assessment/start')
        .set('Authorization', `Bearer ${evalToken}`)
        .send({ reportId: report._id, mode: 'student_defense', questionCount: 5 });
      expect(writtenStart.status).toBe(200);
      expect(writtenStart.body.mode).toBe('student_defense');
      expect(writtenStart.body.questions).toHaveLength(5);
      for (const q of writtenStart.body.questions) {
        expect(q.expectedAnswerGuide).toBeUndefined();
        expect(q.redFlagIndicator).toBeUndefined();
        expect(q.expectedConcepts).toBeUndefined();
        expect(q.evaluatorAnswerKey).toBeUndefined();
      }

      // 3. Oral Live Viva Mode (professor_live) returns full guides & supports SOLO 1-5 grading + Rubric switch
      const profStart = await request(app)
        .post('/api/assessment/start')
        .set('Authorization', `Bearer ${evalToken}`)
        .send({ reportId: report._id, mode: 'professor_live' });
      expect(profStart.status).toBe(200);
      expect(profStart.body.questions[0].expectedAnswerGuide).toEqual(['Point A', 'Point B', 'Point C']);
      const profSessionId = profStart.body.sessionId;

      const invalidSoloRes = await request(app)
        .post(`/api/assessment/${profSessionId}/live-grade`)
        .set('Authorization', `Bearer ${evalToken}`)
        .send({ ratings: [{ questionId: sampleBankQuestions[0].id, soloLevel: 6 }] });
      expect(invalidSoloRes.status).toBe(400);

      const liveGradeOk = await request(app)
        .post(`/api/assessment/${profSessionId}/live-grade`)
        .set('Authorization', `Bearer ${evalToken}`)
        .send({
          ratings: [
            { questionId: sampleBankQuestions[0].id, soloLevel: 5 }, // 96
            { questionId: sampleBankQuestions[1].id, soloLevel: 4 }  // 82 -> avg 89
          ],
          evaluatorNotes: 'Verified live oral walkthrough.'
        });

      expect(liveGradeOk.status).toBe(200);
      expect(liveGradeOk.body.rubricEvaluation.vivaScore).toBe(89);
      expect(liveGradeOk.body.rubricEvaluation.finalScore).toBe(86);
      expect(liveGradeOk.body.rubricEvaluation.status).toBe('finalized');
      expect(liveGradeOk.body.evidenceConfidence.factors.vivaCompleted).toBe(true);
      expect(liveGradeOk.body.evidenceConfidence.factors.evaluatorVerified).toBe(true);
      expect(liveGradeOk.body.auditSignature).toBeTruthy();

      // Reload AssessmentSession directly from MongoDB to confirm subdocument ratings persisted
      const reloadedProfSession = await AssessmentSession.findById(profSessionId).lean();
      expect(reloadedProfSession.responses).toHaveLength(2);
      const r0 = reloadedProfSession.responses.find((x) => x.questionId === sampleBankQuestions[0].id);
      const r1 = reloadedProfSession.responses.find((x) => x.questionId === sampleBankQuestions[1].id);
      expect(r0.soloLevel).toBe(5);
      expect(r0.evaluatorScore).toBe(96);
      expect(r1.soloLevel).toBe(4);
      expect(r1.evaluatorScore).toBe(82);

      // Non-ZIP upload must fail cleanly with HTTP 400 (never HTTP 500)
      const invalidUploadRes = await request(app)
        .post('/api/audit/submit')
        .set('Authorization', `Bearer ${evalToken}`)
        .attach('codebase', Buffer.from('plain text payload'), 'notes.txt');
      expect(invalidUploadRes.status).toBe(400);

      // Rubric update validates custom weights & recalculates finalScore
      const invalidCustomRes = await request(app)
        .patch(`/api/audit/${report._id}/rubric`)
        .set('Authorization', `Bearer ${evalToken}`)
        .send({ preset: 'custom', codeHealthWeight: 0.7, vivaWeight: 0.7 });
      expect(invalidCustomRes.status).toBe(400);

      const okRubricRes = await request(app)
        .patch(`/api/audit/${report._id}/rubric`)
        .set('Authorization', `Bearer ${evalToken}`)
        .send({ preset: 'balanced_capstone' });
      expect(okRubricRes.status).toBe(200);
      // 80*0.5 + 89*0.5 = 84.5 -> 85
      expect(okRubricRes.body.rubricEvaluation.finalScore).toBe(85);
    });
  });

  describe('Evaluation Queue, Public PII Scrubbing, Canonical Ed25519 Verification & Comparison', () => {
    it('scopes audit operations to their owner and preserves public verification and same-owner comparison', async () => {
      const cryptoService = require('../services/CryptoService');
      const evalA = await User.create({ name: 'Prof. Alpha', email: 'evalA@codedna.edu.pk', password: 'password123', role: 'evaluator' });
      const evalB = await User.create({ name: 'Prof. Beta', email: 'evalB@codedna.edu.pk', password: 'password123', role: 'evaluator' });
      await User.create({ name: 'Sys Admin', email: 'admin.cmp@codedna.edu.pk', password: 'password123', role: 'admin' });

      const aLogin = await request(app).post('/api/auth/login').send({ email: 'evalA@codedna.edu.pk', password: 'password123' });
      const bLogin = await request(app).post('/api/auth/login').send({ email: 'evalB@codedna.edu.pk', password: 'password123' });
      const adminLogin = await request(app).post('/api/auth/login').send({ email: 'admin.cmp@codedna.edu.pk', password: 'password123' });

      const baseReport = new AuditReport({
        user: evalA._id,
        submissionName: 'mid-defense.zip',
        candidateInfo: { name: 'Zainab Ali', regNo: 'SP23-BCS-011', email: 'zainab@student.edu.pk' },
        submissionArchiveHash: 'hash_mid_1',
        status: 'completed',
        progress: 100,
        isPublic: true,
        publicSlug: 'pub-mid-slug-1',
        iso5055Health: {
          overallScore: 68,
          maintainability: { label: 'Code Structure & Cleanliness', score: 70 },
          reliability: { label: 'Crash & Error Safety', score: 65 },
          security: { label: 'Security Hygiene', score: 68 }
        },
        rubricEvaluation: {
          preset: 'genai_viva',
          label: 'GenAI-Era Viva Focus',
          codeHealthWeight: 0.3,
          vivaWeight: 0.7,
          codeHealthScore: 68,
          provisionalCodeHealthScore: 68,
          vivaScore: 60,
          finalScore: 62,
          status: 'finalized'
        },
        evidenceConfidence: { score: 75 },
        projectBlueprint: {
          stackProfile: { frameworkType: 'MERN' },
          summaryCounts: { modelsCount: 2, routesCount: 4, featureFlowsCount: 2 }
        }
      });
      baseReport.auditSignature = cryptoService.signAuditReport(baseReport);
      await baseReport.save();

      const targetReport = new AuditReport({
        user: evalB._id,
        submissionName: 'final-defense.zip',
        candidateInfo: { name: 'Zainab Ali', regNo: 'SP23-BCS-011', email: 'zainab@student.edu.pk' },
        submissionArchiveHash: 'hash_final_2',
        status: 'completed',
        progress: 100,
        iso5055Health: {
          overallScore: 86,
          maintainability: { label: 'Code Structure & Cleanliness', score: 90 },
          reliability: { label: 'Crash & Error Safety', score: 78 },
          security: { label: 'Security Hygiene', score: 88 }
        },
        rubricEvaluation: {
          preset: 'genai_viva',
          label: 'GenAI-Era Viva Focus',
          codeHealthWeight: 0.3,
          vivaWeight: 0.7,
          codeHealthScore: 86,
          provisionalCodeHealthScore: 86,
          vivaScore: 90,
          finalScore: 89,
          status: 'finalized'
        },
        evidenceConfidence: { score: 90 },
        projectBlueprint: {
          stackProfile: { frameworkType: 'MERN' },
          summaryCounts: { modelsCount: 3, routesCount: 8, featureFlowsCount: 5 }
        }
      });
      targetReport.auditSignature = cryptoService.signAuditReport(targetReport);
      await targetReport.save();

      // Both history URLs are scoped to their caller.
      const allQueue = await request(app).get('/api/audit/history').set('Authorization', `Bearer ${aLogin.body.token}`);
      expect(allQueue.status).toBe(200);
      expect(allQueue.body.count).toBe(1);
      expect(allQueue.body.reports[0].candidateInfo?.name).toBe('Zainab Ali');

      const mineQueue = await request(app).get('/api/audit/history?mine=true').set('Authorization', `Bearer ${bLogin.body.token}`);
      expect(mineQueue.status).toBe(200);
      expect(mineQueue.body.count).toBe(1);
      expect(mineQueue.body.reports[0].submissionName).toBe('final-defense.zip');

      // Admin blocked from history & compare
      expect((await request(app).get('/api/audit/history').set('Authorization', `Bearer ${adminLogin.body.token}`)).status).toBe(403);
      expect((await request(app).get(`/api/audit/compare?baseId=${baseReport._id}&targetId=${targetReport._id}`).set('Authorization', `Bearer ${adminLogin.body.token}`)).status).toBe(403);

      const pubRes = await request(app).get('/api/audit/public/pub-mid-slug-1');
      expect(pubRes.status).toBe(200);
      for (const key of ['candidateInfo', 'fileAnalyses', 'vivaQuestions', 'vivaQuestionBank']) {
        expect(pubRes.body.report[key]).toBeUndefined();
      }

      const privateAudit = '/api/audit/' + baseReport._id;
      const otherAuth = 'Bearer ' + bLogin.body.token;
      expect((await request(app).get(privateAudit)).status).toBe(401);
      expect((await request(app).get('/api/audit/invalid').set('Authorization', otherAuth)).status).toBe(400);
      for (const suffix of ['', '/verify', '/viva-bank', '/export']) {
        expect((await request(app).get(privateAudit + suffix).set('Authorization', otherAuth)).status).toBe(404);
      }
      expect((await request(app).patch(privateAudit + '/rubric').set('Authorization', otherAuth)
        .send({ preset: 'balanced_capstone' })).status).toBe(404);
      expect((await request(app).post(privateAudit + '/mastermind').set('Authorization', otherAuth)).status).toBe(404);
      expect((await request(app).post(privateAudit + '/share').set('Authorization', otherAuth)).status).toBe(404);
      expect((await request(app).delete(privateAudit + '/share').set('Authorization', otherAuth)).status).toBe(404);
      const mixedComparison = '/api/audit/compare?baseId=' + baseReport._id + '&targetId=' + targetReport._id;
      expect((await request(app).get(mixedComparison).set('Authorization', otherAuth)).status).toBe(404);
      const persisted = await AuditReport.findById(baseReport._id);
      expect(persisted.rubricEvaluation.preset).toBe('genai_viva');
      expect(persisted.isPublic).toBe(true);

      // Verify Ed25519 private/public + compare deltas + tamper rejection
      const verifyEval = await request(app).get(`/api/audit/${baseReport._id}/verify`).set('Authorization', `Bearer ${aLogin.body.token}`);
      expect(verifyEval.status).toBe(200);
      expect(verifyEval.body.verified).toBe(true);

      const verifyPublic = await request(app).get('/api/audit/public/pub-mid-slug-1/verify');
      expect(verifyPublic.status).toBe(200);
      expect(verifyPublic.body.verified).toBe(true);

      const sameOwner = new AuditReport({ ...targetReport.toObject(), _id: new mongoose.Types.ObjectId(), user: evalA._id });
      await sameOwner.save();
      const okCompare = await request(app)
        .get(`/api/audit/compare?baseId=${baseReport._id}&targetId=${sameOwner._id}`)
        .set('Authorization', `Bearer ${aLogin.body.token}`);
      expect(okCompare.status).toBe(200);
      expect(okCompare.body.deltas.codeHealthDelta).toBe(18);
      expect(okCompare.body.deltas.securityDelta).toBe(20);
      expect(okCompare.body.deltas.finalScoreDelta).toBe(27);

      await AuditReport.updateOne({ _id: baseReport._id }, { $set: { 'rubricEvaluation.finalScore': 99 } });
      const verifyTampered = await request(app).get(`/api/audit/${baseReport._id}/verify`).set('Authorization', `Bearer ${aLogin.body.token}`);
      expect(verifyTampered.status).toBe(200);
      expect(verifyTampered.body.verified).toBe(false);
    });

    it('enforces report ownership on every assessment read and write', async () => {
      const owner = await User.create({ name: 'Review Owner', email: 'owner@example.test', password: 'fixture-password', role: 'evaluator' });
      const other = await User.create({ name: 'Other Evaluator', email: 'other@example.test', password: 'fixture-password', role: 'evaluator' });
      const report = await AuditReport.create({ user: owner._id, submissionName: 'fixture.zip', status: 'completed' });
      const session = await AssessmentSession.create({
        reportId: report._id, candidateId: owner._id, mode: 'student_defense',
        questions: [{ id: 'q1', question: 'Describe the saved item.' }]
      });
      const jwt = require('jsonwebtoken');
      const header = (user) => 'Bearer ' + jwt.sign({ id: user._id }, process.env.JWT_SECRET);
      const endpoint = '/api/assessment/' + session._id;
      expect((await request(app).get(endpoint)).status).toBe(401);
      expect((await request(app).get(endpoint).set('Authorization', header(owner))).status).toBe(200);
      expect((await request(app).get(endpoint).set('Authorization', header(other))).status).toBe(404);
      expect((await request(app).get('/api/assessment/report/' + report._id).set('Authorization', header(other))).status).toBe(404);
      expect((await request(app).post('/api/assessment/start').set('Authorization', header(other))
        .send({ reportId: String(report._id) })).status).toBe(404);
      for (const route of ['answer', 'submit', 'live-grade', 'score']) {
        expect((await request(app).post(endpoint + '/' + route).set('Authorization', header(other))
          .send({ questionId: 'q1', answer: 'example', ratings: [{ questionId: 'q1', soloLevel: 3 }], overallScore: 90 })).status).toBe(404);
      }
      expect((await request(app).post(endpoint + '/answer').set('Authorization', header(owner))
        .send({ questionId: 'outside', answer: 'example' })).status).toBe(400);
      const current = await AssessmentSession.findById(session._id);
      expect(current.status).toBe('in-progress');
      expect(current.responses).toHaveLength(0);
    });

    it('guards STACK_OUT_OF_SCOPE reports with HTTP 400 on viva/rubric/compare while keeping signature verifiable and returns 200 session:null before Viva starts', async () => {
      const cryptoService = require('../services/CryptoService');
      const evalUser = await User.create({ name: 'P6A Evaluator', email: 'p6a_eval@codedna.edu', password: 'Password123!', role: 'evaluator' });
      const evalLogin = await request(app).post('/api/auth/login').send({ email: 'p6a_eval@codedna.edu', password: 'Password123!' });
      const evalToken = evalLogin.body.token;

      const inScopeReport = await AuditReport.create({
        user: evalUser._id,
        submissionName: 'mern-valid.zip',
        status: 'completed',
        progress: 100,
        iso5055Health: { overallScore: 80 },
        rubricEvaluation: { preset: 'genai_viva', status: 'awaiting_viva', codeHealthWeight: 0.3, vivaWeight: 0.7 }
      });

      const outOfScopeReport = new AuditReport({
        user: evalUser._id,
        submissionName: 'python-flask-app.zip',
        submissionArchiveHash: 'flask_hash_123',
        status: 'completed',
        progress: 100,
        progressPhase: 'Completed (Stack Out of Scope)',
        mastermindVerdict: {
          executiveVerdict: {
            headline: 'Non-MERN/MEAN Project Detected',
            primaryRiskCategory: 'STACK_OUT_OF_SCOPE',
            confidenceScore: 100
          }
        },
        iso5055Health: null,
        projectBlueprint: null,
        rubricEvaluation: {
          preset: 'genai_viva',
          label: 'GenAI-Era Viva Focus',
          codeHealthWeight: 0.3,
          vivaWeight: 0.7,
          codeHealthScore: null,
          provisionalCodeHealthScore: null,
          vivaScore: null,
          finalScore: null,
          status: 'out_of_scope'
        },
        projectEngineeringQuality: { overallScore: null },
        verifiedDeveloperCompetency: { overallScore: null },
        evidenceConfidence: { score: 0 }
      });
      outOfScopeReport.auditSignature = cryptoService.signAuditReport(outOfScopeReport);
      await outOfScopeReport.save();

      expect((await request(app).get(`/api/audit/${outOfScopeReport._id}/verify`).set('Authorization', `Bearer ${evalToken}`)).body.verified).toBe(true);
      expect((await request(app).get(`/api/audit/${outOfScopeReport._id}/viva-bank`).set('Authorization', `Bearer ${evalToken}`)).status).toBe(400);
      expect((await request(app).post('/api/assessment/start').set('Authorization', `Bearer ${evalToken}`).send({ reportId: String(outOfScopeReport._id), mode: 'student_defense' })).status).toBe(400);
      expect((await request(app).patch(`/api/audit/${outOfScopeReport._id}/rubric`).set('Authorization', `Bearer ${evalToken}`).send({ preset: 'balanced_capstone' })).status).toBe(400);
      expect((await request(app).get(`/api/audit/compare?baseId=${inScopeReport._id}&targetId=${outOfScopeReport._id}`).set('Authorization', `Bearer ${evalToken}`)).status).toBe(400);

      const noSessionRes = await request(app)
        .get(`/api/assessment/report/${inScopeReport._id}`)
        .set('Authorization', `Bearer ${evalToken}`);
      expect(noSessionRes.status).toBe(200);
      expect(noSessionRes.body).toEqual({ success: true, session: null });
    });
  });
});

test('retires historical mutation middleware by default and keeps fixture override test-only', () => {
  const guard = require('../middleware/historicalOnly');
  const prior = process.env.NODE_ENV;
  try {
    for (const environment of ['development','production']) {
      process.env.NODE_ENV=environment;
      const res={status:jest.fn().mockReturnThis(),json:jest.fn()}, next=jest.fn();
      guard({},res,next);
      expect(res.status).toHaveBeenCalledWith(410);
      expect(next).not.toHaveBeenCalled();
    }
  } finally { process.env.NODE_ENV=prior; }
});
