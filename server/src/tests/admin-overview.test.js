const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mongoose = require('mongoose');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { MongoMemoryServer } = require('mongodb-memory-server');
const User = require('../models/User.model');
const Job = require('../models/IntelligenceJob.model');
const Participant = require('../models/V3ParticipantAssessment.model');
const AuditReport = require('../models/AuditReport.model');
const adminRoutes = require('../routes/admin.routes');
const intelligenceRoutes = require('../routes/intelligence.routes');
const { RUBRIC, VERSION: VIVA_VERSION } = require('../services/VivaV3/policy');

let app, db, admin, evaluatorA, evaluatorB;
const tokenFor = (user) => 'Bearer ' + jwt.sign({ id: user._id }, process.env.JWT_SECRET);

beforeAll(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'a'.repeat(64);
  const cacheDirs = [
    path.resolve(__dirname, '../../node_modules/.cache/mongodb-memory-server'),
    path.join(os.homedir(), '.cache', 'mongodb-binaries'),
  ];
  let systemBinary = null;
  for (const dir of cacheDirs) {
    const found = fs.existsSync(dir) && fs.readdirSync(dir).find((name) => /^mongod.*\.exe$|^mongod-[^-]+-[^-]+-\d/i.test(name));
    if (found) { systemBinary = path.join(dir, found); break; }
  }
  db = await MongoMemoryServer.create(systemBinary ? { binary: { systemBinary } } : {});
  await mongoose.connect(db.getUri());
  app = express();
  app.use(express.json());
  app.use('/api/admin', adminRoutes);
  app.use('/api/v3/projects', intelligenceRoutes);

  admin = await User.create({
    name: 'Admin User',
    email: 'admin-overview-test@defense.example.test',
    password: 'Password!1234',
    role: 'admin',
  });
  evaluatorA = await User.create({
    name: 'Evaluator A',
    email: 'eval-a-overview-test@defense.example.test',
    password: 'Password!1234',
    role: 'evaluator',
  });
  evaluatorB = await User.create({
    name: 'Evaluator B',
    email: 'eval-b-overview-test@defense.example.test',
    password: 'Password!1234',
    role: 'evaluator',
    isActive: false,
  });

  const jobMern = await Job.create({
    owner: evaluatorA._id,
    title: 'MERN Orders Fixture',
    source: { type: 'zip' },
    state: 'INTELLIGENCE_READY',
    result: { snapshotId: 'snap_1', compatibility: { stack: 'MERN', status: 'SUPPORTED' } },
    sourceEvidence: { items: [{ referenceId: 'ev_1', text: 'SECRET_SOURCE_TOKEN_DO_NOT_LEAK' }] },
  });
  const jobMean = await Job.create({
    owner: evaluatorA._id,
    title: 'MEAN Booking Fixture',
    source: { type: 'zip' },
    state: 'PARTIALLY_SUPPORTED',
    result: { snapshotId: 'snap_2', compatibility: { stack: 'MEAN', status: 'PARTIALLY_SUPPORTED' } },
  });
  await Job.create({
    owner: evaluatorB._id,
    title: 'Unsupported Archive',
    source: { type: 'zip' },
    state: 'UNSUPPORTED',
    result: { snapshotId: 'snap_3', compatibility: { stack: 'UNKNOWN', status: 'UNSUPPORTED' } },
  });
  await Job.create({
    owner: evaluatorB._id,
    title: 'Corrupted ZIP',
    source: { type: 'zip' },
    state: 'FAILED',
  });

  const baseParticipant = {
    owner: evaluatorA._id,
    project: jobMern._id,
    projectAssessment: new mongoose.Types.ObjectId(),
    rubricVersion: RUBRIC,
    policyVersion: VIVA_VERSION,
    pinnedQuality: { digest: '0'.repeat(64) },
    privacy: { mode: 'LOCAL', evidenceClass: 'UNKNOWN' },
  };
  await Participant.create([
    {
      ...baseParticipant,
      snapshotId: 'snap_1',
      participantLabel: 'PRIVATE_PARTICIPANT_ONE_SECRET',
      attemptId: 'att_submitted',
      phase: 'SUBMITTED',
      answers: [{ questionId: 'Q1', text: 'PRIVATE_VIVA_ANSWER_DO_NOT_LEAK' }],
    },
    {
      ...baseParticipant,
      snapshotId: 'snap_1',
      participantLabel: 'PRIVATE_PARTICIPANT_TWO_SECRET',
      attemptId: 'att_issued_multi_rev',
      phase: 'APPROVED',
      issuedReportCount: 2, // Amended once -> still ONE unique active issued report
      reportHistory: [{ payload: { project: 'SECRET_REPORT_TITLE' } }, { payload: { project: 'SECRET_REPORT_TITLE_R2' } }],
    },
    {
      ...baseParticipant,
      owner: evaluatorB._id,
      project: jobMean._id,
      snapshotId: 'snap_2',
      participantLabel: 'PRIVATE_PARTICIPANT_THREE_SECRET',
      attemptId: 'att_withdrawn',
      phase: 'APPROVED',
      issuedReportCount: 1,
      withdrawal: { to: 'WITHDRAWN', reason: 'PRIVATE_WITHDRAWAL_REASON_SECRET' },
    },
    {
      ...baseParticipant,
      owner: evaluatorB._id,
      project: jobMean._id,
      snapshotId: 'snap_2',
      participantLabel: 'Cancelled Attempt',
      attemptId: 'att_cancelled',
      phase: 'CANCELLED',
    },
  ]);

  await AuditReport.create({
    user: evaluatorA._id,
    submissionName: 'Legacy v2 Audit',
    sourceType: 'zip',
    status: 'completed',
    rubricEvaluation: { status: 'finalized' },
    projectBlueprint: { stackProfile: { frameworkType: 'MERN' } },
  });
});

afterAll(async () => {
  await mongoose.disconnect();
  if (db) await db.stop();
});

test('admin overview aggregates v3 projects, unique reports, and legacy v2 telemetry without leaking private data', async () => {
  expect((await request(app).get('/api/admin/overview')).status).toBe(401);
  expect((await request(app).get('/api/admin/overview').set('Authorization', tokenFor(evaluatorA))).status).toBe(403);
  expect((await request(app).get('/api/admin/users').set('Authorization', tokenFor(evaluatorA))).status).toBe(403);
  expect((await request(app).get('/api/v3/projects').set('Authorization', tokenFor(admin))).status).toBe(403);

  const res = await request(app).get('/api/admin/overview').set('Authorization', tokenFor(admin));
  expect(res.status).toBe(200);
  expect(res.body.users).toMatchObject({
    total: 3,
    evaluators: 2,
    activeEvaluators: 1,
    suspendedEvaluators: 1,
    admins: 1,
  });
  expect(res.body.v3).toEqual({
    projects: {
      total: 4,
      ready: 1,
      partialOrLimited: 2,
      inProgress: 0,
      failed: 1,
      byStack: { MERN: 1, MEAN: 1, Other: 1 },
    },
    assessments: {
      total: 4,
      active: 0,
      activeExaminations: 0,
      readyToStart: 0,
      inProgress: 0,
      submitted: 1,
      approved: 2,
      preparationFailed: 0,
      cancelled: 1,
    },
    reports: {
      issued: 1,
      withdrawn: 1,
      totalWithHistory: 2,
    },
  });
  expect(res.body.audits).toMatchObject({
    total: 1,
    completed: 1,
    vivaFinalized: 1,
    byStack: { MERN: 1, MEAN: 0, Other: 0 },
  });

  const serialized = JSON.stringify(res.body);
  expect(serialized).not.toMatch(/SECRET_SOURCE_TOKEN|PRIVATE_VIVA_ANSWER|PRIVATE_PARTICIPANT|SECRET_REPORT_TITLE|PRIVATE_WITHDRAWAL_REASON/);

  const usersRes = await request(app).get('/api/admin/users').set('Authorization', tokenFor(admin));
  expect(usersRes.status).toBe(200);
  const aRow = usersRes.body.users.find((u) => u.email === 'eval-a-overview-test@defense.example.test');
  const bRow = usersRes.body.users.find((u) => u.email === 'eval-b-overview-test@defense.example.test');
  expect(aRow).toMatchObject({ projectCount: 2, auditCount: 1 });
  expect(bRow).toMatchObject({ projectCount: 2, auditCount: 0 });
});
