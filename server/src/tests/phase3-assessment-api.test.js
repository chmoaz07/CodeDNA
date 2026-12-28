const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const express = require('express');
const { MongoMemoryServer } = require('mongodb-memory-server');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const User = require('../models/User.model');
const Job = require('../models/IntelligenceJob.model');
const V3 = require('../models/V3Assessment.model');
const Legacy = require('../models/AuditReport.model');
const { assessmentRoutes } = require('../routes/v3Assessment.routes');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { makeProvider } = require('../services/providers/gemini');
const { makeReasoningService } = require('../services/Reasoning/assessment');
const { samples, reviewable, toZip, syntheticResponse, syntheticConfig } = require('./fixtures/phase3/projects');

let db, owner, other, admin, app, job, foreign, mean, partial, historic, legacy, send, attempts;
const auth = (person = owner) => 'Bearer ' + jwt.sign({ id: person._id }, process.env.JWT_SECRET);
const get = (route, person) => request(app).get('/api/v3' + route).set('Authorization', auth(person));
const post = (route, body, person) => request(app).post('/api/v3' + route).set('Authorization', auth(person)).send(body);
const project = (row, tail = 'reasoning') => '/projects/' + row._id + '/' + tail;
const allow = { classification: 'SYNTHETIC_TEST', consent: true };
const generate = (row, task, criterionId) => post(project(row), { ...allow, task, ...(criterionId ? { criterionId } : {}) });
const review = (row, id, decision, person) => post('/assessments/' + row.id + '/criteria/' + id + '/review',
  { revision: row.revision, ...decision }, person);
async function create(files, user, legacy = false) {
  const { quality, ...result } = await analyze(toZip(files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
  return (await Job.create({ title: 'Fixture project', owner: user._id, source: { type: 'zip' }, state: 'INTELLIGENCE_READY',
    result, ...(legacy ? {} : { quality }) })).toObject();
}
beforeAll(async () => {
  const cache = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  const name = fs.existsSync(cache) && fs.readdirSync(cache).find((item) => /^mongod.*\.exe$|^mongod-[^-]+-[^-]+-\d/i.test(item));
  db = await MongoMemoryServer.create(name ? { binary: { systemBinary: path.join(cache, name) } } : {});
  await mongoose.connect(db.getUri());
  await V3.init();
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  [owner, other, admin] = await User.create(['evaluator', 'evaluator', 'admin'].map((role, i) => ({
    name: 'Review fixture', email: 'phase3-' + i + '@example.test', password: crypto.randomBytes(32).toString('hex'), role
  })));
  [job, foreign, mean, partial, historic] = await Promise.all([
    create(reviewable, owner), create(reviewable, other), create(samples.mean, owner),
    create(samples.partial, owner), create(samples.clean, owner, true)
  ]);
  legacy = await Legacy.create({ user: owner._id, submissionName: 'Historical audit.zip', status: 'completed',
    rubricEvaluation: { preset: 'genai_viva', finalScore: 76 } });
  attempts = 0;
  send = async (input) => {
    attempts++;
    await new Promise((resolve) => setTimeout(resolve, 70));
    return syntheticResponse(input);
  };
  app = express();
  app.use(express.json());
  app.use('/api/v3', assessmentRoutes(makeProvider({ config: syntheticConfig, transport: send })));
}, 30000);
afterAll(async () => { await mongoose.disconnect(); await db?.stop(); });

test('owner-scoped rubric, project, assessment and classifier checks block unauthorized requests', async () => {
  expect((await request(app).get('/api/v3/rubric')).status).toBe(401);
  expect((await get('/rubric', admin)).status).toBe(403);
  expect((await get('/rubric')).body.rubric.criteria).toHaveLength(10);
  expect((await get(project(job), other)).status).toBe(404);
  expect((await get('/projects/bad/reasoning')).status).toBe(400);
  expect((await post(project(job, 'assessment'), { weight: 20 })).status).toBe(400);
  expect((await post(project(job), { ...allow, task: 'project', classification: 'PRIVATE_CONFIDENTIAL' })).status).toBe(403);
  expect((await post(project(job), { ...allow, task: 'project', consent: false })).status).toBe(403);
  expect((await generate(historic, 'project')).body.code).toBe('REANALYSIS_REQUIRED');
  expect((await generate(partial, 'criterion', 'PQ-01')).body.code).toBe('INSUFFICIENT_EVIDENCE');
  const created = (await post(project(job, 'assessment'), {})).body.assessment;
  expect((await get('/assessments/' + created.id, other)).status).toBe(404);
  expect((await review(created, 'PQ-01', { action: 'UNRESOLVED', reason: 'An isolated review note.' }, other)).status).toBe(404);
});
test('deduplicates concurrent interpretation requests, caches completed evidence and isolates owners', async () => {
  const before = attempts;
  const replies = await Promise.all([generate(job, 'project'), generate(job, 'project')]);
  expect(replies.map(({ status }) => status).sort()).toEqual([200, 202]);
  expect(attempts - before).toBe(1);
  const cached = await generate(job, 'project');
  expect(cached.body).toMatchObject({ cached: true, assessment: { artifacts: { project: { status: 'READY' } } } });
  const another = await post(project(foreign), { ...allow, task: 'project' }, other);
  expect(another.body.cached).toBe(false);
  expect(another.body.assessment.id).not.toBe(cached.body.assessment.id);
  expect((await generate(mean, 'project')).body.assessment.artifacts.project.content.evidence[0].label).toMatch(/bookings/);
});
test('human review is revision guarded and separates recommendation, provisional marks and pending viva', async () => {
  expect((await generate(job, 'quality')).body.assessment.artifacts.quality.status).toBe('READY');
  expect((await generate(job, 'viva')).body.assessment.artifacts.viva.content.result.observations).toHaveLength(5);
  const initial = await generate(job, 'criterion', 'PQ-01');
  const record = initial.body.assessment;
  expect(record.criteria[0]).toMatchObject({ proposedLevel: 3, approvedLevel: null, status: 'PROVISIONAL' });
  expect(record.marks.total).toBeNull();
  const [accepted, conflict] = await Promise.all([
    review(record, 'PQ-01', { action: 'CONFIRM' }), review(record, 'PQ-01', { action: 'CONFIRM' })
  ]);
  expect([accepted.status, conflict.status].sort()).toEqual([200, 409]);
  let next = (accepted.status === 200 ? accepted : conflict).body.assessment;
  expect(next.marks.projectQuality).toMatchObject({ assessedMarks: 7.5, assessedMaximum: 10, subtotal: null });
  for (const id of ['PQ-02', 'PQ-03', 'PQ-05']) {
    const reply = await review(next, id, { action: 'CORRECT', level: 3, reason: 'Verified the appropriate source evidence for this anchor.' });
    expect(reply.status).toBe(200);
    next = reply.body.assessment;
  }
  expect(next.marks.projectQuality).toMatchObject({ assessedMarks: 30, assessedMaximum: 40, subtotal: null });
  const unsupported = await review(next, 'PQ-04', { action: 'CORRECT', level: 3, reason: 'Attempt to approve without scoped observation.' });
  expect(unsupported.body.code).toBe('EVIDENCE_REQUIRED');
  const controls = job.quality.findings.filter((item) => ['SEC-02', 'SEC-03'].includes(item.ruleId)).map((item) => item.findingId);
  const result = await review(next, 'PQ-04', { action: 'ADD_OBSERVATION', level: 3, evidenceIds: controls,
    reason: 'Reviewed JWT verification and the reviewer role restriction on the sampled order handler.' });
  expect(result.status).toBe(200);
  expect(result.body.assessment).toMatchObject({ lifecycle: 'QUALITY_ASSESSED', participantState: 'VIVA_PENDING',
    marks: { projectQuality: { subtotal: 37.5 }, developerUnderstanding: { subtotal: null }, total: null } });
  expect((await Legacy.findById(legacy.id)).rubricEvaluation.finalScore).toBe(76);
});
test('cancelled calls cannot publish a late result, and a failed task can retry', async () => {
  const controller = new AbortController();
  const run = makeReasoningService(makeProvider({ config: syntheticConfig, transport: async (input) => {
    controller.abort();
    return syntheticResponse(input);
  } }));
  const result = await run({ job: mean, task: 'quality', criterionId: null, signal: controller.signal, ...allow });
  expect(result).toMatchObject({ state: 'UNAVAILABLE', assessment: { artifacts: { quality: { code: 'CANCELLED' } } } });
  const stored = await V3.findOne({ project: mean._id, owner: owner._id }).lean();
  expect(stored.artifacts.quality.content).toBeUndefined();
  const retry = makeReasoningService(makeProvider({ config: syntheticConfig, transport: send }));
  const retried = await retry({ job: mean, task: 'quality', criterionId: null, ...allow });
  expect(retried.state).toBe('READY');
});

