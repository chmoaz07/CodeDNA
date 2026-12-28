
const fs = require('node:fs/promises');
const syncFs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const request = require('supertest');
const User = require('../models/User.model');
const Job = require('../models/IntelligenceJob.model');
const AuditReport = require('../models/AuditReport.model');
const intelligence = require('../routes/intelligence.routes');
const {vivaRoutes}=require('../routes/v3Viva.routes');
const { assessmentRoutes } = require('../routes/v3Assessment.routes');
const jobs = require('../services/ProjectIntelligence/jobs');
const { fixtures, toZip } = require('./fixtures/phase1/projects');
const { samples: qualityFixtures, credential } = require('./fixtures/phase2/projects');

let mongo, app, spool, owner, other, admin;
function bearer(user) { return 'Bearer ' + jwt.sign({ id: user._id }, process.env.JWT_SECRET); }

beforeAll(async () => {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  spool = await fs.mkdtemp(path.join(os.tmpdir(), 'codedna-p1-api-'));
  process.env.CODEDNA_INTAKE_SPOOL = spool;
  const cache = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  const binary = syncFs.existsSync(cache) && syncFs.readdirSync(cache).find((name) => /^mongod.*\.exe$/i.test(name) || /^mongod-[^-]+-[^-]+-\d/.test(name));
  mongo = await MongoMemoryServer.create(binary ? { binary: { systemBinary: path.join(cache, binary) } } : {});
  await mongoose.connect(mongo.getUri());
  await Job.init();
  [owner, other, admin] = await User.create(['evaluator', 'evaluator', 'admin'].map((role, i) => ({
    name: 'Fixture ' + i, email: 'project-intelligence-' + i + '@example.test',
    password: 'fixture-password', role
  })));
  app = express();
  app.use(express.json());
  app.use('/api/v3',vivaRoutes().evaluator);
  app.use('/api/v3', assessmentRoutes({ config: () => ({ enabled: false, provider: 'disabled-fixture' }) }));
  app.use('/api/v3/projects', intelligence);
}, 30000);

afterAll(async () => {
  await jobs.stop();
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
  if (spool) await fs.rm(spool, { recursive: true, force: true });
  delete process.env.CODEDNA_INTAKE_SPOOL;
});

const base = '/api/v3/projects';

async function waitFor(id) {
  for (let counter = 0; counter < 80; counter++) {
    const reply = await request(app).get(base + '/' + id).set('Authorization', bearer(owner));
    if (!['QUEUED', 'RUNNING'].includes(reply.body.job?.state)) return reply;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  throw new Error('Timed out waiting for synthetic intelligence');
}

test('real ZIP job persists owner-scoped evidence without changing legacy reports', async () => {
  const legacy = await AuditReport.create({
    user: owner._id, submissionName: 'older.zip', status: 'completed',
    rubricEvaluation: { preset: 'genai_viva', finalScore: 76 }
  });
  const input = toZip(fixtures.mean);
  const submit = (buffer) => request(app).post(base).set('Authorization', bearer(owner))
    .set('Idempotency-Key', 'booking-fixture-retry').field('participants',JSON.stringify([{name:'Synthetic Participant A',registration:'Lab-01'}])).attach('codebase', buffer, 'booking.zip');
  const first = await submit(input);
  expect(first.status).toBe(202);
  const id = first.body.job.id;
  const duplicate = await submit(input);
  expect(duplicate.body.job.id).toBe(id);
  expect((await submit(toZip(fixtures.mern))).status).toBe(409);
  const final = await waitFor(id);
  expect(final.body.job).toMatchObject({
    state: 'INTELLIGENCE_READY', intelligence: { compatibility: { stack: 'MEAN' }, coverage: { flows: { RESOLVED: 1 } } }
  });
  const roster = base + '/' + id + '/roster';
  const readRoster = who=>request(app).get(roster).set('Authorization',bearer(who));
  const {items}=(await readRoster(owner)).body;
  expect(items).toMatchObject([{name:'Synthetic Participant A',registration:'Lab-01',attempt:null}]);
  expect((await readRoster(other)).status).toBe(404);
  expect((await readRoster(admin)).status).toBe(403);
  expect((await request(app).post(roster).set('Authorization',bearer(owner)).send({name:'Duplicate',registration:'LAB-01'})).status).toBe(409);
  const create=()=>request(app).post(base+'/'+id+'/participants').set('Authorization',bearer(owner)).send({memberId:items[0].id});
  const attempts=await Promise.all([create(),create()]);
  expect(attempts.map(reply=>reply.status)).toEqual([201,201]);
  expect(attempts[0].body.assessment.id).toBe(attempts[1].body.assessment.id);
  expect((await request(app).patch(roster+'/'+items[0].id).set('Authorization',bearer(owner))
    .send({name:'Corrected display',registration:'Lab-02'})).status).toBe(200);
  expect((await readRoster(owner)).body.items[0].name).toBe('Corrected display');
  const captured=await require('../models/V3ParticipantAssessment.model').findById(items[0].id).lean();
  expect(captured.participantLabel).toBe('Synthetic Participant A');
  expect(captured.participantRegistration).toBe('Lab-01');
  const repeat=()=>request(app).post(base+'/'+id+'/participants').set('Authorization',bearer(owner))
    .send({memberId:items[0].id,previousAttemptId:items[0].id});
  expect((await repeat()).status).toBe(409);
  await require('../models/V3ParticipantAssessment.model').updateOne({_id:captured._id},{$set:{phase:'CANCELLED'}});
  const repeated=await Promise.all([repeat(),repeat()]);
  expect(repeated.map(reply=>reply.status)).toEqual([201,201]);
  expect(repeated[0].body.assessment.id).toBe(repeated[1].body.assessment.id);
  expect(repeated[0].body.assessment.id).not.toBe(items[0].id);
  expect(repeated[0].body.assessment.participantLabel).toBe('Corrected display');
  const results = await request(app).get(base + '/' + id + '/evidence?collection=entities').set('Authorization', bearer(owner));
  expect(results.status).toBe(200);
  expect(results.body.items.some((entity) => entity.kind === 'angular_template')).toBe(true);
  expect(JSON.stringify(results.body)).not.toContain('process.env.MONGO_URI');
  expect((await request(app).get(base + '/' + id).set('Authorization', bearer(other))).status).toBe(404);
  expect((await request(app).get(base + '/' + id + '/evidence').set('Authorization', bearer(other))).status).toBe(404);
  expect((await request(app).get(base + '/' + id + '/evidence').set('Authorization', bearer(admin))).status).toBe(403);
  expect((await request(app).get(base + '/' + id + '/evidence')).status).toBe(401);
  const briefing = (user) => request(app).get(base + '/' + id + '/explanation').set('Authorization', bearer(user));
  const explanation = await briefing(owner);
  expect(explanation.status).toBe(200);
  expect(explanation.headers['cache-control']).toContain('no-store');
  expect(explanation.body).toMatchObject({
    explanation: { schema: 'codedna.explanation/1', snapshotId: final.body.job.intelligence.snapshotId,
      origin: 'DETERMINISTIC_SOURCE', runtimeVerified: false },
    provider: { state: 'DETERMINISTIC' }
  });
  expect(explanation.body.explanation.project.summary).toContain('/api/bookings');
  expect(JSON.stringify(explanation.body)).not.toMatch(/sourceEvidence|process\.env\.MONGO_URI/);
  expect((await briefing(other)).status).toBe(404);
  expect((await briefing(admin)).status).toBe(403);
  expect((await request(app).get(base + '/invalid').set('Authorization', bearer(owner))).status).toBe(400);
  const endpoint = results.body.items.find((entity) => entity.kind === 'express_endpoint');
  expect(endpoint).toBeDefined();
  const excerpt = base + '/' + id + '/excerpts/' + endpoint.id;
  const getExcerpt = (user, snapshotId=endpoint.snapshotId, view='excerpt') => request(app).get(excerpt).query({snapshotId,view}).set('Authorization',bearer(user));
  const graph = user => request(app).get(base + '/' + id + '/visual').query({mode:'architecture',snapshotId:endpoint.snapshotId}).set('Authorization',bearer(user));
  const mapped = await graph(owner);
  expect(mapped.status).toBe(200);
  expect(mapped.body.edges.length).toBeGreaterThan(0);
  expect(mapped.body.edges.every(edge => edge.example.from && edge.example.to)).toBe(true);
  expect((await graph(other)).status).toBe(404);
  expect((await graph(admin)).status).toBe(403);
  const visible = await getExcerpt(owner);
  expect(visible.status).toBe(200);
  expect(visible.headers['cache-control']).toContain('no-store');
  expect(visible.body.excerpt).toMatchObject({snapshotId:endpoint.snapshotId, referenceId:endpoint.id});
  expect(JSON.stringify(final.body)).not.toContain('sourceEvidence');
  expect((await getExcerpt(other)).status).toBe(404);
  expect((await getExcerpt(admin)).status).toBe(403);
  expect((await getExcerpt(owner,'snap_'+'0'.repeat(64))).status).toBe(404);
  const full = await getExcerpt(owner, endpoint.snapshotId, 'file');
  const router = results.body.items.find(entity => entity.kind === 'express_router' && entity.location.path === endpoint.location.path);
  expect(router).toBeDefined();
  const getRouterSource = (user, view='excerpt') => request(app).get(base+'/'+id+'/excerpts/'+router.id)
    .query({snapshotId:endpoint.snapshotId,view}).set('Authorization',bearer(user));
  expect((await getRouterSource(owner)).status).toBe(200);
  await Job.updateOne({_id:id},{$pull:{'sourceEvidence.items':{referenceId:router.id}}});
  const recovered = await getRouterSource(owner);
  expect(recovered.status).toBe(200);
  expect(recovered.body.excerpt).toMatchObject({
    referenceId:router.id, focusLine:router.location.startLine, path:router.location.path, fullFileAvailable:true
  });
  const fullRouter = await getRouterSource(owner,'file');
  expect(fullRouter.status).toBe(200);
  expect(fullRouter.body.file.path).toBe(router.location.path);
  expect((await getRouterSource(other)).status).toBe(404);
  expect((await getRouterSource(admin)).status).toBe(403);
  expect((await graph(owner)).body.sourceAccess.references).toContain(router.id);
  expect(full.status).toBe(200);
  expect(full.body.file).toMatchObject({startLine:1,path:visible.body.excerpt.path,snapshotId:endpoint.snapshotId});
  expect(full.body.file.text).toContain('router.post');
  expect((await getExcerpt(other, endpoint.snapshotId, 'file')).status).toBe(404);
  expect((await getExcerpt(admin, endpoint.snapshotId, 'file')).status).toBe(403);
  expect((await getExcerpt(owner, 'snap_'+'0'.repeat(64), 'file')).status).toBe(404);
  expect((await getExcerpt(owner, endpoint.snapshotId, 'invalid')).status).toBe(400);
  await Job.updateOne({_id:id,'sourceEvidence.files.path':full.body.file.path},
    {$set:{'sourceEvidence.files.$.text':'Mismatched retained bytes'}});
  expect((await getExcerpt(owner, endpoint.snapshotId, 'file')).body.code).toBe('SOURCE_FILE_UNAVAILABLE');
  expect((await getRouterSource(owner)).body.code).toBe('EXCERPT_UNAVAILABLE');
  await Job.updateOne({_id:id},{$set:{'sourceEvidence.policy':'codedna.source-excerpt/1'}});
  expect((await getExcerpt(owner)).body.code).toBe('EXCERPT_REANALYSIS_REQUIRED');
  expect((await getExcerpt(other)).status).toBe(404);
  await Job.updateOne({_id:id},{$set:{sourceEvidenceExpiresAt:new Date(1)}});
  expect((await getExcerpt(owner)).body.code).toBe('EXCERPT_EXPIRED');
  expect((await getExcerpt(owner, endpoint.snapshotId, 'file')).body.code).toBe('EXCERPT_EXPIRED');
  expect((await request(app).get(base).set('Authorization', bearer(other))).body.projects).toEqual([]);
  expect((await AuditReport.findById(legacy._id)).rubricEvaluation.finalScore).toBe(76);
}, 20000);

test('failed acquisition, queue cancellation and exhausted stale jobs are terminal', async () => {
  const first = await request(app).post(base).set('Authorization', bearer(owner))
    .attach('codebase', Buffer.from('not a zip'), 'invalid.zip');
  const id = first.body.job.id;
  expect((await waitFor(id)).body.job).toMatchObject({ state: 'FAILED', error: { code: 'INVALID_ARCHIVE' } });
  const future = new Date(Date.now() + 60_000);
  const pending = await Job.create({ owner: owner._id, title: 'cancel future', source: { type: 'github' }, nextAt: future });
  expect((await request(app).post(base + '/' + pending.id + '/cancel').set('Authorization', bearer(other))).status).toBe(404);
  expect((await request(app).post(base + '/' + pending.id + '/cancel').set('Authorization', bearer(owner))).body.state).toBe('CANCELLED');
  expect((await request(app).post(base + '/' + pending.id + '/cancel').set('Authorization', bearer(owner))).body.state).toBe('CANCELLED');
  const stale = await Job.create({ owner: owner._id, title: 'old worker', state: 'RUNNING',
    source: { type: 'zip', fileId: 'c1a49bf6-8cf5-48b7-bed0-d96465a7516c.zip' }, attempt: 2, leaseUntil: new Date(1) });
  await jobs.recoverJobs();
  expect(await Job.findById(stale.id).lean()).toMatchObject({ state: 'FAILED', error: { code: 'RESUBMISSION_REQUIRED' } });
}, 20000);

test('production returns an explicit intake-disabled response before accepting a body', async () => {
  const mode = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const reply = await request(app).post(base).set('Authorization', bearer(owner)).send({ gitUrl: 'https://github.com/example/project' });
    expect(reply.status).toBe(503);
    expect(reply.body.code).toBe('INTAKE_DISABLED');
  } finally {
    process.env.NODE_ENV = mode;
  }
});

test('quality result and scoped finding pages are published with the job, with explicit old-record handling', async () => {
  const response = await request(app).post(base).set('Authorization', bearer(owner))
    .attach('codebase', toZip(qualityFixtures.defect), 'quality-fixture.zip');
  expect(response.status).toBe(202);
  const id = response.body.job.id;
  expect((await waitFor(id)).body.job.state).toBe('INTELLIGENCE_READY');
  const section = base + '/' + id + '/quality';
  const summary = await request(app).get(section).set('Authorization', bearer(owner));
  expect(summary.body).toMatchObject({ analysisStatus: 'READY', quality: { schemaVersion: 'codedna.quality/1' } });
  expect(summary.body.quality.dimensions).toHaveLength(5);
  expect(summary.body.quality.findings).toBeUndefined();
  expect(summary.headers['cache-control']).toContain('no-store');
  const { snapshotId } = summary.body.quality;
  expect(summary.body.review).toMatchObject({
    brief: { priority: { findingId: expect.stringMatching(/^qf_/), action: expect.any(String), impact: expect.any(String) } },
    guidance: { 'REL-04': { impact: expect.any(String), limitation: expect.any(String) } }
  });
  const filtered = await request(app).get(section + '/findings?dimension=security&severity=HIGH&limit=1').set('Authorization', bearer(owner));
  expect(filtered.body.items).toHaveLength(1);
  expect(filtered.body.nextOffset).toBe(1);
  expect(filtered.body.total).toBeGreaterThan(1);
  expect(Object.values(filtered.body.groupTotals).reduce((a, b) => a + b, 0)).toBe(filtered.body.total);
  const uri = section + '/findings/' + filtered.body.items[0].findingId;
  const detail = await request(app).get(uri).set('Authorization', bearer(owner));
  expect(detail.body.finding).toMatchObject({ dimension: 'security', severity: 'HIGH' });
  expect(JSON.stringify(detail.body)).not.toContain(credential);
  for (const endpoint of [section, section + '/findings', uri]) {
    expect((await request(app).get(endpoint).set('Authorization', bearer(other))).status).toBe(404);
    expect((await request(app).get(endpoint).set('Authorization', bearer(admin))).status).toBe(403);
  }
  expect((await request(app).get(section + '/findings?severity=unknown&limit=100').set('Authorization', bearer(owner))).status).toBe(400);
  expect((await request(app).get(section + '/findings/invalid').set('Authorization', bearer(owner))).status).toBe(400);
  expect((await request(app).get(base + '/invalid/quality').set('Authorization', bearer(owner))).status).toBe(400);

  const get = (url, query) => request(app).get(url).query(query).set('Authorization', bearer(owner));
  const priority = await get(section + '/findings', { snapshotId, view: 'review', limit: 2 });
  expect(priority.body).toMatchObject({ snapshotId, nextOffset: 2 });
  expect(priority.headers['cache-control']).toContain('no-store');
  expect(priority.body.items[0].findingId).toBe(summary.body.review.brief.priority.findingId);
  expect(priority.body.items[0].severity).toBe('HIGH');
  const later = await get(section + '/findings', { snapshotId, view: 'review', offset: priority.body.nextOffset, limit: 2 });
  expect(later.body.total).toBe(priority.body.total);
  expect(later.body.groupTotals).toEqual(priority.body.groupTotals);
  expect(later.body.items.every(item => !priority.body.items.some(first => first.findingId === item.findingId))).toBe(true);
  expect((await get(section + '/findings', { snapshotId: 'bad' })).status).toBe(400);
  const replacement = 'snap_' + '1'.repeat(64);
  await Job.updateOne({ _id: id }, { $set: { 'result.snapshotId': replacement } });
  for (const endpoint of [section, section + '/findings', uri]) {
    const stale = await get(endpoint, { snapshotId, offset: 2 });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'QUALITY_SNAPSHOT_CHANGED' });
    expect(stale.body.items).toBeUndefined();
  }
  expect((await get(section + '/findings', { snapshotId: replacement })).status).toBe(409);
  const old = await Job.create({ owner: owner._id, title: 'Historical intelligence', state: 'INTELLIGENCE_READY',
    source: { type: 'zip' }, result: { schemaVersion: 'codedna.intelligence/1', snapshotId: 'historical-fixture' } });
  expect((await request(app).get(base + '/' + old.id + '/quality').set('Authorization', bearer(owner))).body)
    .toMatchObject({ analysisStatus: 'REANALYSIS_REQUIRED', quality: null });
}, 20000);

test('back-pressure rejects overflow and releases pending and failed upload artifacts', async () => {
  process.env.CODEDNA_BACKLOG = '1';
  const pending = await Job.create({ owner: owner._id, title: 'waiting', source: { type: 'github' }, nextAt: new Date(Date.now() + 60_000) });
  try {
    const reply = await request(app).post(base).set('Authorization', bearer(owner))
      .attach('codebase', toZip(fixtures.mern), 'full.zip');
    expect(reply.status).toBe(429);
    expect(reply.body.code).toBe('QUEUE_FULL');
    for (let attempt = 0; attempt < 20; attempt++) {
      if ((await fs.readdir(jobs.root())).length === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    expect(await fs.readdir(jobs.root())).toEqual([]);
  } finally {
    await request(app).post(base + '/' + pending.id + '/cancel').set('Authorization', bearer(owner));
    delete process.env.CODEDNA_BACKLOG;
  }
});

test('worker deadline is enforced and the orphan sweep preserves active or unrelated files', async () => {
  process.env.CODEDNA_JOB_MS = '1';
  try {
    const reply = await request(app).post(base).set('Authorization', bearer(owner))
      .attach('codebase', toZip(fixtures.mern), 'deadline.zip');
    expect(reply.status).toBe(202);
    expect((await waitFor(reply.body.job.id)).body.job).toMatchObject({ state: 'FAILED', error: { code: 'ANALYSIS_TIMEOUT' } });
  } finally {
    delete process.env.CODEDNA_JOB_MS;
  }
  const orphan = crypto.randomUUID() + '.zip';
  const active = crypto.randomUUID() + '.zip';
  const old = new Date(Date.now() - 7_200_000);
  for (const filename of [orphan, active, 'unrelated.txt']) {
    const file = path.join(jobs.root(), filename);
    await fs.writeFile(file, 'synthetic cleanup marker');
    await fs.utimes(file, old, old);
  }
  const referenced = await Job.create({ owner: owner._id, title: 'waiting', source: { type: 'zip', fileId: active },
    nextAt: new Date(Date.now() + 60_000) });
  await jobs.sweepFiles();
  expect((await fs.readdir(jobs.root())).sort()).toEqual([active, 'unrelated.txt'].sort());
  await request(app).post(base + '/' + referenced.id + '/cancel').set('Authorization', bearer(owner));
}, 20000);

test('GET /api/v3/projects/:id exposes EVIDENCE_LIMITED_AVAILABLE readiness for partial React+Express submissions', async () => {
  const partialUpload = toZip({
    'client/package.json': JSON.stringify({ dependencies: { react: '^18', axios: '^1' } }),
    'client/src/App.jsx': "import React from 'react'; import axios from 'axios'; export function NotesApp() { return <button onClick={() => axios.get('/api/notes')}>Load</button>; }",
    'server/package.json': JSON.stringify({ dependencies: { express: '^4.18.2' } }),
    'server/index.js': "const express = require('express'); const app = express(); app.get('/api/notes', (_req, res) => res.json([])); app.listen(5000);"
  });
  const reply = await request(app).post(base).set('Authorization', bearer(owner)).attach('codebase', partialUpload, 'partial-notes.zip');
  expect(reply.status).toBe(202);
  const done = await waitFor(reply.body.job.id);
  expect(done.body.job).toMatchObject({
    state: 'PARTIALLY_SUPPORTED',
    intelligence: {
      readiness: {
        standardizedViva: 'EVIDENCE_REQUIRED',
        limitedViva: 'EVIDENCE_LIMITED_AVAILABLE'
      }
    }
  });
}, 20000);
