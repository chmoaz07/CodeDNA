const path = require('node:path');
const fs = require('node:fs');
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
const AuditReport = require('../models/AuditReport.model');
const { vivaRoutes } = require('../routes/v3Viva.routes');
const { assessmentRoutes } = require('../routes/v3Assessment.routes');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits } = require('../services/ProjectIntelligence/policy');
const { makeProvider } = require('../services/providers/gemini');
const { hash } = require('../services/VivaV3/policy');
const { samples, reviewable, toZip, config, response, answers } = require('./fixtures/phase4/viva');

const env = { NODE_ENV: 'test', CODEDNA_VIVA_PARTICIPANT_ORIGIN: 'http://127.0.0.1:5173',
  CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS: 'enabled' };
const api = '/api/v3';
const seat = api + '/viva/session';
let app, db, owner, other, admin, project, mean, legacy, calls, mode, released, captured, baselineQuality;
const auth = (person = owner) => 'Bearer ' + jwt.sign({ id: person._id }, process.env.JWT_SECRET);
const origin = env.CODEDNA_VIVA_PARTICIPANT_ORIGIN;
const address = (id) => '127.1.0.' + id;
const evalGET = (route, person) => request(app).get(api + route).set('Authorization', auth(person)).set('X-Forwarded-For', address(1));
const evalPOST = (route, body, person) => request(app).post(api + route).set('Authorization', auth(person))
  .set('X-Forwarded-For', address(1)).send(body);
const part = (method, route, ip, cookie, body, extra = {}) => {
  const q = request(app)[method](seat + route).set('Origin', origin).set('X-CodeDNA-Viva', '1')
    .set('X-Forwarded-For', address(ip));
  if (cookie) q.set('Cookie', cookie);
  for (const [key, value] of Object.entries(extra)) q.set(key, value);
  return body === undefined ? q : q.send(body);
};
const endpoint = (row) => '/participant-assessments/' + row.id;
const key = () => crypto.randomUUID();

async function storedProject(files) {
  const { quality, ...result } = await analyze(toZip(files), { type: 'zip' }, intakeLimits({}), () => {}, undefined, { quality: true });
  return (await Job.create({ owner: owner._id, title: 'Fixture project', source: { type: 'zip' },
    state: 'INTELLIGENCE_READY', result, quality })).toObject();
}
async function make(project, synthetic) {
  const body = { participantLabel: synthetic ? 'Synthetic participant' : 'Local cohort fixture',
    evidenceClass: synthetic ? 'SYNTHETIC_TEST' : 'UNKNOWN', processing: synthetic ? 'SYNTHETIC_TEST' : 'LOCAL' };
  const created = await evalPOST('/projects/' + project._id + '/participants', body);
  expect(created.status).toBe(201);
  const row = created.body.assessment;
  const planned = await evalPOST(endpoint(row) + '/prepare', { revision: row.revision, authorizeProject: synthetic });
  expect(planned.status).toBe(200);
  return planned.body.assessment;
}
async function handoff(row, ip, consent) {
  const issued = await evalPOST(endpoint(row) + '/handoff', { revision: row.revision, approveAndFreeze: true });
  expect(issued.status).toBe(200);
  const activated = await part('post', '/activate', ip, null, { code: issued.body.code });
  expect(activated.status).toBe(200);
  const cookie = activated.headers['set-cookie'][0].split(';')[0];
  const started = await part('post', '/start', ip, cookie, { consent });
  expect(started.status).toBe(200);
  return { cookie, current: started.body.session, issued, activated };
}

beforeAll(async () => {
  const cache = path.join(os.homedir(), '.cache', 'mongodb-binaries');
  const binary = fs.existsSync(cache) && fs.readdirSync(cache).find((name) => /^mongod.*\.exe$|^mongod-[^-]+-[^-]+-\d/i.test(name));
  db = await MongoMemoryServer.create(binary ? { binary: { systemBinary: path.join(cache, binary) } } : {});
  await mongoose.connect(db.getUri());
  await Promise.all([Participant.init(), Assessment.init()]);
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  [owner, other, admin] = await User.create(['evaluator', 'evaluator', 'admin'].map((role, i) => ({
    name: 'Viva fixture', email: 'phase4-' + i + '@example.test', password: key(), role
  })));
  [project, mean] = await Promise.all([storedProject(reviewable), storedProject(samples.mean)]);
  legacy = await AuditReport.create({ user: owner._id, submissionName: 'Legacy fixture.zip', status: 'completed',
    rubricEvaluation: { preset: 'genai_viva', finalScore: 76 } });
  calls = 0;
  const transport = async (input) => {
    const data = JSON.parse(input.contents[0].parts[0].text);
    if (data.task === 'VIVA_ANSWER') {
      calls++;
      captured = data;
      if (mode === 'fail') throw { status: 503 };
      if (mode === 'hold') await new Promise((resolve) => { released = resolve; });
    }
    return response(input, { partial: mode === 'partial' });
  };
  const router = vivaRoutes(makeProvider({ config, transport }), env);
  app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '10kb' }));
  app.use(api, router.evaluator, assessmentRoutes());
  app.use(seat, router.participant);
  const virgin = await evalPOST('/projects/' + project._id + '/assessment', {});
  baselineQuality = virgin.body.assessment;
  for (const criterionId of ['PQ-01', 'PQ-02', 'PQ-03', 'PQ-04', 'PQ-05']) {
    const security = criterionId === 'PQ-04';
    const approved = await evalPOST('/assessments/' + baselineQuality.id + '/criteria/' + criterionId + '/review',
      { revision: baselineQuality.revision, action: security ? 'ADD_OBSERVATION' : 'CORRECT', level: 3,
        reason: 'Reviewed the applicable fixture evidence and source-linked control scope.',
        ...(security ? { evidenceIds: project.quality.findings.filter((item) => ['SEC-02', 'SEC-03'].includes(item.ruleId))
          .map((item) => item.findingId) } : {}) });
    expect(approved.status).toBe(200);
    baselineQuality = approved.body.assessment;
  }
  expect(baselineQuality.marks.projectQuality.subtotal).toBe(37.5);
}, 30000);
afterAll(async () => { released?.(); await mongoose.disconnect(); await db?.stop(); });

test('validates Origin, rate-limits bad exchanges and rejects expired or replayed credentials', async () => {
  const row = await make(mean, false);
  const issued = await evalPOST(endpoint(row) + '/handoff', { revision: row.revision, approveAndFreeze: true });
  expect(issued.status).toBe(200);
  const body = { code: issued.body.code };
  const cross = await part('post', '/activate', 2, null, body, { Origin: 'http://localhost:5173' });
  expect(cross.status).toBe(403);
  expect((await part('post', '/activate', 2, null, body, { Authorization: auth() })).status).toBe(403);
  expect((await part('post', '/activate', 2, null, body, { 'X-CodeDNA-Viva': '0' })).status).toBe(403);
  for (let i = 0; i < 6; i++) expect((await part('post', '/activate', 3, null, { code: 'xxxxxxxxxxxxxxxx' })).status).toBe(401);
  expect((await part('post', '/activate', 3, null, body)).body.code).toBe('HANDOFF_RATE_LIMIT');
  await Participant.updateOne({ _id: row.id }, { handoffUntil: new Date(Date.now() - 1000) });
  expect((await part('post', '/activate', 2, null, body)).body.code).toBe('INVALID_HANDOFF');
  const refreshed = (await evalGET(endpoint(row))).body.assessment;
  const active = await handoff(refreshed, 2, false);
  expect(active.current.question.wording).toMatch(/\bbookings?\b/i);
  const cookie = active.activated.headers['set-cookie'][0];
  expect(cookie).toMatch(/Path=\/api\/v3\/viva\/session;.*HttpOnly; SameSite=Strict/);
  expect(active.activated.body.session).not.toHaveProperty('token');
  expect((await part('post', '/activate', 2, 'codedna_viva=' + 'a'.repeat(43), { code: active.issued.body.code })).status).toBe(401);
  await Participant.updateOne({ _id: row.id }, { sessionUntil: new Date(Date.now() - 1000) });
  expect((await part('get', '', 2, active.cookie)).body.code).toBe('INVALID_SESSION');
  expect((await evalGET(endpoint(row), other)).status).toBe(404);
  expect((await evalGET(endpoint(row), admin)).status).toBe(403);
});

test('runs independent attempts, only presents an authorized current question, and approves actual unified marks', async () => {
  const [a, b] = await Promise.all([make(project, true), make(project, false)]);
  expect(a.id).not.toBe(b.id);
  expect(a.snapshotId).toBe(b.snapshotId);
  expect(a.plan.questions).toHaveLength(10);
  const started = await handoff(a, 4, true);
  const otherSession = await handoff(b, 5, false);
  const { cookie } = started;
  expect(cookie).not.toBe(otherSession.cookie);
  const first = started.current.question;
  expect(Object.keys(first).sort()).toEqual(['clarification', 'domain', 'id', 'sequence', 'wording']);
  const foreignWorkspace = await request(app).get(api + endpoint(b)).set('Cookie', cookie);
  expect(foreignWorkspace.status).toBe(401);
  expect((await request(app).get(api + '/rubric').set('Cookie', cookie)).status).toBe(401);
  expect((await part('get', '/future-questions', 4, cookie)).status).toBe(404);
  expect((await part('get', '', 4, cookie, undefined, { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
  expect((await part('post', '/answer', 4, cookie, { questionId: a.plan.questions[1].questionId, requestId: key(), response: answers.complete })).body.code)
    .toBe('WRONG_QUESTION');
  expect((await part('post', '/answer', 4, cookie, { questionId: first.id, requestId: key(), response: answers.complete, level: 4 })).status).toBe(400);
  expect((await part('post', '/answer', 4, cookie, { questionId: first.id, requestId: key(), response: answers.complete, attemptId: b.id })).status).toBe(400);
  mode = 'partial';
  const submitted = { questionId: first.id, requestId: key(), response: answers.partial };
  const before = calls;
  const [x, y] = await Promise.all([part('post', '/answer', 4, cookie, submitted), part('post', '/answer', 4, cookie, submitted)]);
  expect([x.status, y.status]).toEqual([200, 200]);
  expect(calls - before).toBe(1);
  let current = (await part('get', '/current-question', 4, cookie)).body.session;
  expect(current.question.clarification).toBe(true);
  expect(current.question.sequence).toBe(1);
  expect((await part('get', '', 5, otherSession.cookie)).body.session.progress).toBe(0);
  const clarifying = await part('post', '/answer', 4, cookie, { questionId: current.question.id, requestId: key(), response: answers.complete });
  expect(clarifying.status).toBe(200);
  current = clarifying.body.session;
  expect(current.progress).toBe(1);
  mode = 'normal';
  while (current.question) {
    const next = await part('post', '/answer', 4, cookie, { questionId: current.question.id, requestId: key(), response: answers.roman });
    expect(next.status).toBe(200);
    current = next.body.session;
  }
  expect(current.phase).toBe('AWAITING_COMPLETION');
  expect((await part('post', '/complete', 4, cookie, {})).body.session.phase).toBe('SUBMITTED');
  expect((await part('get', '', 4, cookie)).status).toBe(401);
  let record = (await evalGET(endpoint(a))).body.assessment;
  expect(record.answers).toHaveLength(11);
  expect(record.domains.map(({ proposedLevel }) => proposedLevel)).toEqual([4, 4, 4, 4, 4]);
  expect(record.marks.total).toBeNull();
  expect((await evalPOST(endpoint(a) + '/finalize', { revision: record.revision })).status).toBe(422);
  for (const domain of record.domains) {
    const approved = await evalPOST(endpoint(a) + '/competencies/' + domain.criterionId + '/review',
      { revision: record.revision, action: 'CONFIRM' });
    expect(approved.status).toBe(200);
    record = approved.body.assessment;
  }
  const completed = await evalPOST(endpoint(a) + '/finalize', { revision: record.revision });
  expect(completed.body.assessment).toMatchObject({ participantState: 'VIVA_APPROVED', marks: {
    projectQuality: { subtotal: 37.5 }, developerUnderstanding: { subtotal: 50 }, total: 87.5
  } });
  expect((await evalPOST(endpoint(a) + '/adopt-quality', { revision: completed.body.assessment.revision })).status).toBe(409);
  expect((await evalGET(endpoint(b))).body.assessment.answers).toHaveLength(0);
  expect((await AuditReport.findById(legacy.id)).rubricEvaluation.finalScore).toBe(76);
  const previousKeyDirectory=process.env.CODEDNA_REPORT_KEY_DIR;
  const keys=fs.mkdtempSync(path.join(os.tmpdir(),'codedna-viva-report-test-'));
  try {
    process.env.CODEDNA_REPORT_KEY_DIR=keys;
    require('../utils/initReportKey').initialize(keys);
    const report=await require('../services/Reports/registry').issue(owner._id,a.id,{
      revision:completed.body.assessment.revision,requestId:key()
    });
    expect(report.verification).toBe('VALID');
    expect(report.payload.snapshot.policies.plan).toBe('codedna.viva-plan/6');
    expect(report.payload.snapshot.planDigest).toBe(record.plan.digest);
    expect(report.payload.marks.total).toBe(87.5);
  } finally {
    if(previousKeyDirectory===undefined) delete process.env.CODEDNA_REPORT_KEY_DIR;
    else process.env.CODEDNA_REPORT_KEY_DIR=previousKeyDirectory;
    for(const file of fs.readdirSync(keys)) fs.unlinkSync(path.join(keys,file));
    fs.rmdirSync(keys);
  }
});

test('persists before grading and rejects stale results after explicit revocation', async () => {
  const row = await make(project, true);
  const { cookie, current } = await handoff(row, 6, true);
  mode = 'hold';
  const submitted = part('post', '/answer', 6, cookie,
    { questionId: current.question.id, requestId: key(), response: 'Use review@example.test for this synthetic test.' }).then((reply) => reply);
  for (let i = 0; i < 40 && !released; i++) await new Promise((done) => setTimeout(done, 20));
  expect(typeof released).toBe('function');
  expect(JSON.stringify(captured)).not.toContain('review@example.test');
  const saved = (await evalGET(endpoint(row))).body.assessment;
  expect(saved.phase).toBe('ASSESSING');
  expect(saved.answers[0].text).toContain('review@example.test');
  const cancelled = await evalPOST(endpoint(row) + '/control', { revision: saved.revision, action: 'CANCEL' });
  expect(cancelled.body.assessment.phase).toBe('CANCELLED');
  released();
  expect((await submitted).status).toBe(409);
  expect((await part('get', '', 6, cookie)).status).toBe(401);
  const stored = await Participant.findById(row.id).lean();
  expect(stored.answers[0]).toMatchObject({ state: 'PENDING_REVIEW', pendingReason: 'EVALUATOR_INTERRUPTED', assessment: null });
  expect(stored.sessionHash).toBeUndefined();
  mode = 'normal';
  released = null;
});

test('provider failure retains answer, skip is explicit, and pause invalidates the old session', async () => {
  const row = await make(project, true);
  const { cookie, current } = await handoff(row, 7, true);
  mode = 'fail';
  const next = await part('post', '/answer', 7, cookie, { questionId: current.question.id, requestId: key(), response: answers.complete });
  expect(next.body.session).toMatchObject({ progress: 1, pendingReview: true });
  const second = next.body.session.question;
  const skip = await part('post', '/skip', 7, cookie, { questionId: second.id, requestId: key() });
  expect(skip.body.session.progress).toBe(2);
  const saved = (await evalGET(endpoint(row))).body.assessment;
  expect(saved.answers[0]).toMatchObject({ state: 'PENDING_REVIEW', pendingReason: 'TRANSIENT', assessment: null });
  expect(saved.answers[1].assessment).toMatchObject({ origin: 'EXPLICIT_SKIP', proposedLevel: 0 });
  const paused = await evalPOST(endpoint(row) + '/control', { revision: saved.revision, action: 'PAUSE' });
  expect((await part('get', '', 7, cookie)).status).toBe(401);
  mode = 'normal';
  const resumed = await handoff(paused.body.assessment, 7, false);
  expect(resumed.cookie).not.toBe(cookie);
  expect(resumed.current.progress).toBe(2);
  const stored = await Participant.findById(row.id).select('+sessionHash').lean();
  expect(stored.sessionHash).toBe(hash(resumed.cookie.split('=')[1]));
});


test('pages and searches scoped participant summaries without returning answer or credential material', async () => {
  const projectId = project._id;
  await Participant.collection.insertMany(Array.from({length:29}, (_,index)=>({
    owner: index===28 ? other._id : owner._id, project:projectId, participantLabel:'Directory fixture ['+index+']',
    phase:index===0 ? 'APPROVED':'PREPARING', cursor:0, revision:0, createdAt:new Date(), answers:[{text:'private fixture'}]
  })));
  const base='/projects/'+projectId+'/participants';
  const first=await evalGET(base+'?search=Directory%20fixture');
  const second=await evalGET(base+'?search=Directory%20fixture&page=2');
  expect(first.body.total).toBe(28);
  expect(first.body.items).toHaveLength(25);
  expect(second.body.items).toHaveLength(3);
  expect(new Set([...first.body.items,...second.body.items].map(r=>r.id)).size).toBe(28);
  expect(first.body.items[0]).not.toHaveProperty('answers');
  expect((await evalGET('/participant-assessments?search=%5B0%5D&status=APPROVED')).body.total).toBe(1);
  expect((await evalGET(base+'?page=0')).status).toBe(400);
  expect((await evalGET(base+'?status=unknown')).status).toBe(400);
  expect((await evalGET(base,other)).status).toBe(404);
});


test('reuses a cohort plan and only replaces generated wording before the first handoff',async()=>{
  const lifecycle=require('../services/VivaV3/lifecycle');
  let calls=0;
  const adapter=makeProvider({config,transport:async input=>{calls++;return response(input);}});
  const sameProject=await storedProject(reviewable);
  async function prepareOne(){
    const row=await lifecycle.create(owner._id,String(sameProject._id),{
      participantLabel:'Synthetic participant',evidenceClass:'SYNTHETIC_TEST',processing:'SYNTHETIC_TEST'
    },env);
    return lifecycle.preparePlan(row,{authorizeProject:true,context:{}},adapter,env);
  }
  const first=await prepareOne();
  const second=await prepareOne();
  expect(calls).toBe(1);
  expect(first.plan.origin).toBe('SYNTHETIC_GENERATED');
  expect(second.plan).toEqual(first.plan);
  expect(second.preparation.reused).toBe(true);
  expect((await evalPOST('/participant-assessments/'+first._id+'/use-local-plan',{revision:first.revision},other)).status).toBe(404);
  const changed=await lifecycle.useLocalPlan(first,first.revision,adapter);
  expect(changed.plan.origin).toBe('LOCAL_EVIDENCE');
  expect(changed.plan.digest).not.toEqual(first.plan.digest);
  await lifecycle.issueHandoff(second,second.revision,'LOCAL_COLLECTION',{approveAndFreeze:true});
  const after=await Participant.findById(second._id).lean();
  await expect(lifecycle.useLocalPlan(after,after.revision,adapter)).rejects.toMatchObject({code:'PLAN_FROZEN'});
});

test('recovers only unassigned synthetic fallback plans',async()=>{
  const {projectPlan,canRecoverPlan}=require('../services/VivaV3/planCache');
  const lifecycle=require('../services/VivaV3/lifecycle');
  const offline=makeProvider({config,sleep:async()=>{},transport:async()=>{throw {status:503};}});
  let calls=0;
  const online=makeProvider({config,transport:async input=>{calls++;return response(input);}});
  const makeScope=job=>({owner:job.owner,snapshotId:job.result.snapshotId});
  const fresh=await storedProject(reviewable);
  const waiting=await projectPlan(makeScope(fresh),fresh,{authorized:true,privacyContext:{classification:'SYNTHETIC_TEST',consent:true},provider:offline});
  expect(waiting.plan).toMatchObject({origin:'LOCAL_EVIDENCE',processing:{unavailable:'TRANSIENT'}});
  expect(await canRecoverPlan(fresh)).toBe(true);
  const recovered=await projectPlan(makeScope(fresh),fresh,{authorized:true,privacyContext:{classification:'SYNTHETIC_TEST',consent:true},provider:online,recover:true});
  expect(recovered.plan.origin).toBe('SYNTHETIC_GENERATED');
  expect(recovered.plan.digest).not.toBe(waiting.plan.digest);
  const old=await storedProject(reviewable);
  const attempt=await lifecycle.create(owner._id,String(old._id),{
    participantLabel:'Synthetic participant',evidenceClass:'SYNTHETIC_TEST',processing:'SYNTHETIC_TEST'
  },env);
  const pinned=await lifecycle.preparePlan(attempt,{authorizeProject:true},offline,env);
  expect(pinned.plan.origin).toBe('LOCAL_EVIDENCE');
  expect(await canRecoverPlan(old)).toBe(false);
  await Job.updateOne({_id:old._id},{$unset:{'vivaPlans.synthetic.pinnedAt':1}});
  expect(await canRecoverPlan(old)).toBe(false);
  const unchanged=await projectPlan(makeScope(old),old,{authorized:true,privacyContext:{classification:'SYNTHETIC_TEST',consent:true},provider:online,recover:true});
  expect(unchanged.plan.digest).toBe(pinned.plan.digest);
  expect(calls).toBe(1);
  const invalidFirst=makeProvider({config,sleep:async()=>{},transport:async()=>({text:'{invalid',modelVersion:'gemini-3.5-flash-lite',candidates:[{finishReason:'STOP'}]})});
  const invalidJob=await storedProject(reviewable);
  const failedInvalid=await projectPlan(makeScope(invalidJob),invalidJob,{authorized:true,privacyContext:{classification:'SYNTHETIC_TEST',consent:true},provider:invalidFirst});
  expect(failedInvalid.plan).toMatchObject({origin:'LOCAL_EVIDENCE',processing:{unavailable:'INVALID_JSON'}});
  const invalidOutJob=await storedProject(reviewable);
  await Job.updateOne({_id:invalidOutJob._id},{$set:{'vivaPlans.authorized':{catalogue:waiting.catalogue,plan:{...waiting.plan,processing:{unavailable:'INVALID_OUTPUT'}}}}});
  expect(await canRecoverPlan(invalidOutJob,false)).toBe(false);
  expect(await canRecoverPlan(invalidOutJob,true)).toBe(true);
  const recoveredInvalid=await projectPlan(makeScope(invalidOutJob),invalidOutJob,{authorized:true,cohort:'authorized',privacyContext:{classification:'PUBLIC_AUTHORIZED',consent:true},provider:online,recover:true});
  expect(recoveredInvalid.plan.origin).toBe('SYNTHETIC_GENERATED');
  expect(calls).toBe(2);
});

test('submitted evaluation resumes its leased work, preserves validated answers and rejects cross-owner queue requests',async()=>{
  mode=null;
  const lifecycle=require('../services/VivaV3/lifecycle');
  const batch=require('../services/VivaV3/evaluation');
  const driver=makeProvider({config,transport:async input=>{
    if(mode==='offline') throw {status:403};
    return response(input,{});
  }});
  const person=new mongoose.Types.ObjectId();
  await Job.updateOne({_id:mean._id},{$push:{roster:{_id:person,name:'Synthetic Queue',registration:'Queue-01',key:'queue-01'}}});
  const registered=await evalGET('/registered-participants?search=Queue-01');
  expect(registered.body.items).toEqual([expect.objectContaining({participantRegistration:'Queue-01',phase:'REGISTERED'})]);
  expect((await evalGET('/registered-participants?search=Queue-01',other)).body.items).toEqual([]);
  const prepared=await lifecycle.preparePlan(await lifecycle.create(owner._id,String(mean._id),
    {memberId:String(person),syntheticEvaluation:true},env),{authorizeProject:false,context:{}},driver);
  const issued=await lifecycle.issueHandoff(prepared,prepared.revision,'SYNTHETIC_PROVIDER_AVAILABLE',{approveAndFreeze:true});
  let row=await lifecycle.start((await lifecycle.activate(issued.code)).row,true);
  for(let i=0;i<10;i++)row=await lifecycle.submit(row,{questionId:row.plan.questions[i].questionId,requestId:key(),
    response:answers.complete,skip:i>=2},driver,env);
  row=await lifecycle.complete(row);
  const endpointPath='/participant-assessments/'+row._id+'/evaluate';
  expect((await evalPOST(endpointPath,{revision:row.revision},other)).status).toBe(404);
  const [a,b]=await Promise.all([evalPOST(endpointPath,{revision:row.revision}),evalPOST(endpointPath,{revision:row.revision})]);
  expect([a.status,b.status]).toEqual([202,202]);
  const queued=await Participant.findById(row._id).lean();
  const busy={...driver,run:async()=>{throw Object.assign(Error('Capacity changed before dispatch.'),{code:'PROVIDER_BUSY'});}};
  await batch.tick(busy,env);
  const deferred=await Participant.findById(row._id).lean();
  expect(deferred.evaluation.status).toBe('QUEUED');
  expect(deferred.evaluation.remaining).toEqual(queued.evaluation.remaining);
  expect(deferred.budget).toEqual(queued.budget);
  expect(deferred.answers[0].pendingReason).toBe('PROVIDER_BUSY');
  await Participant.updateOne({_id:row._id},{$set:{processing:{lease:'expired',until:new Date(0),answerIndex:0},'answers.0.state':'PROCESSING'}});
  await batch.tick(driver,env);
  const first=await Participant.findById(row._id).lean();
  expect(first.answers[0].assessment.binding).toMatchObject({snapshotId:row.snapshotId,planDigest:row.plan.digest});
  mode='offline';
  await batch.tick(driver,env);
  await batch.tick(driver,env);
  const partial=await Participant.findById(row._id).lean();
  expect(partial.evaluation.status).toBe('PARTIAL');
  expect(partial.answers[1].pendingReason).toBe('AUTHENTICATION');
  mode=null;
  await batch.queue(partial,partial.revision,driver,env);
  await batch.tick(driver,env);
  await batch.tick(driver,env);
  const done=await Participant.findById(row._id).lean();
  expect(done.evaluation.status).toBe('COMPLETE');
  expect(done.answers[0].assessment).toEqual(first.answers[0].assessment);
  expect(done.answers[1].assessment).not.toBeNull();
  expect(done.attemptId).toBe(row.attemptId);
  expect(done.budget.requests).toBe(6);
  expect((await evalPOST(endpointPath,{revision:done.revision})).status).toBe(200);
});
