const express = require('express');
const rateLimit = require('express-rate-limit');
const Project = require('../models/IntelligenceJob.model');
const Record = require('../models/V3ParticipantAssessment.model');
const { protect, restrictTo } = require('../middleware/auth.middleware');
const { provider: defaultProvider } = require('../services/providers/gemini');
const {Types}=require('mongoose');
const {identity,MAX_ROSTER}=require('../services/VivaV3/roster');
const lifecycle = require('../services/VivaV3/lifecycle');
const { participantOrigin, VivaError, requireViva, keys, text, level, id, MAX_ANSWER, SESSION_MS } = require('../services/VivaV3/policy');

const escapeSearch = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CID = /^DU-0[1-5]$/;
const QID = /^vq_[a-f0-9]{24}(?:_c)?$/;
const REQUEST_ID = /^[a-f0-9-]{36}$/;
const REV = Number.isSafeInteger;
const invalid = (value, message) => requireViva(value, 400, 'INVALID_REQUEST', message);

function routed(handler) {
  return (req, res) => Promise.resolve().then(() => handler(req, res)).catch((error) => {
    if (res.destroyed) return;
    const safe = error instanceof VivaError;
    res.status(safe ? error.status : 503).json({ success: false, code: safe ? error.code : 'VIVA_UNAVAILABLE',
      message: safe ? error.message : 'The viva service could not complete this operation.' });
  });
}
const readRate = rateLimit({ windowMs: 60_000, limit: 150 });
const writeRate = rateLimit({ windowMs: 60_000, limit: 40 });
const participantWriteRate = rateLimit({ windowMs: 60_000, limit: 40 });
function noStore(_req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}
function cookies(raw = '') {
  const values = raw.split(';').map((item) => item.trim()).filter((item) => item.startsWith(lifecycle.COOKIE + '='));
  return values.length === 1 ? values[0].slice(lifecycle.COOKIE.length + 1) : null;
}
function cookieOptions(origin) {
  return { httpOnly: true, sameSite: 'strict', secure: origin.startsWith('https:'), path: '/api/v3/viva/session' };
}

function vivaRoutes(provider = defaultProvider, env = process.env) {
  const evaluator = express.Router();
  const participant = express.Router();
  const sessionBase = '/viva/session';
  const guarded = [protect, restrictTo('evaluator'), readRate, noStore];
  const activationRate = rateLimit({ windowMs: 60_000, limit: 6, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ success: false, code: 'HANDOFF_RATE_LIMIT', message: 'Wait before trying another handoff code.' }) });
  const activationBudget = rateLimit({ windowMs: 60_000, limit: 25, keyGenerator: () => 'participant-activation',
    standardHeaders: false, legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ success: false, code: 'HANDOFF_RATE_LIMIT', message: 'Wait before trying another handoff code.' }) });
  const origin = () => participantOrigin(env);
  participant.use(noStore, (req, res, next) => {
    const expected = origin();
    const from = req.get('Origin');
    const sameContext = !req.get('Sec-Fetch-Site') || ['same-origin', 'none'].includes(req.get('Sec-Fetch-Site'));
    const allowed = expected && sameContext && !req.get('Authorization') &&
      (req.method === 'GET' ? !from || from === expected : from === expected && req.get('X-CodeDNA-Viva') === '1');
    if (!allowed) return res.status(403).json({ success: false, code: 'PARTICIPANT_ORIGIN_REQUIRED',
      message: 'Open the participant session from its isolated browser context.' });
    next();
  }, readRate);
  const show = (res, row) => res.json({ success: true, assessment: lifecycle.evaluatorState(row, true, provider, env) });
  const present = (res, row) => res.json({ success: true, session: lifecycle.publicState(row, provider) });
  const currentFor = async (req) => lifecycle.recover(await lifecycle.authenticate(cookies(req.headers.cookie)));
  const ownerRecord = async (req) => lifecycle.recover(await lifecycle.owned(req.user._id, req.params.id));

  async function listParticipants(req, res) {
    const { page = '1', search = '', status = '' } = req.query;
    invalid(keys(req.query, ['page', 'search', 'status']) && typeof page === 'string' &&
      /^[1-9][0-9]{0,3}$/.test(page) && typeof search === 'string' && search.length <= 80 &&
      typeof status === 'string' && (!status || ['PREPARING', 'PREPARATION_FAILED', 'READY', 'HANDOFF_PENDING', 'INTRO',
        'ACTIVE', 'ASSESSING', 'PAUSED', 'AWAITING_COMPLETION', 'SUBMITTED', 'APPROVED', 'CANCELLED'].includes(status)), 'Invalid participant list filters.');
    const filter = { owner: req.user._id };
    if (req.params.id) filter.project = req.params.id;
    if (search.trim()) {
      const query = {$regex:escapeSearch(search.trim()),$options:'i'};
      filter.$or=[{participantLabel:query},{participantRegistration:query}];
    }
    if (status) filter.phase = status;
    const [records, total] = await Promise.all([
      Record.find(filter).sort({ createdAt: -1, _id: -1 }).skip((Number(page) - 1) * 25)
        .limit(25).select('project participantLabel participantRegistration phase cursor revision createdAt').lean(), Record.countDocuments(filter)
    ]);
    const [projects, issued] = await Promise.all([
      Project.find({owner:req.user._id,_id:{$in:records.map(r=>r.project)}}).select('title result.compatibility.stack').lean(),
      Record.aggregate([{$match:{owner:req.user._id,_id:{$in:records.map(r=>r._id)},issuedReportCount:{$gt:0}}},
        {$project:{withdrawn:{$eq:['$withdrawal.to','WITHDRAWN']},total:{$arrayElemAt:['$reportHistory.payload.marks.total',-1]}}}])
    ]);
    const projectsById = new Map(projects.map(p=>[String(p._id),p]));
    const issuedById = new Map(issued.map(r=>[String(r._id),r]));
    res.json({ success:true,page:Number(page),total,pageSize:25,items:records.map(({_id,...row})=>{
      const project=projectsById.get(String(row.project)), report=issuedById.get(String(_id));
      return {...row,id:_id,projectTitle:project?.title,stack:project?.result?.compatibility?.stack,
        issuedMarks:report && !report.withdrawn ? report.total : null,withdrawn:Boolean(report?.withdrawn)};
    }) });
  }
  evaluator.get('/registered-participants',guarded,routed(async(req,res)=>{
    const {search='',page='1'}=req.query;
    invalid(typeof search==='string' && search.length<=80 && typeof page==='string' && /^[1-9][0-9]{0,3}$/.test(page),'Invalid register search.');
    const query={$regex:escapeSearch(search.trim()),$options:'i'};
    const [result]=await Project.aggregate([
      {$match:{owner:req.user._id,'roster.0':{$exists:true}}},{$unwind:'$roster'},
      {$match:{$or:[{'roster.name':query},{'roster.registration':query},{title:query}]}},
      {$lookup:{from:Record.collection.name,localField:'roster._id',foreignField:'rosterMember',
        pipeline:[{$match:{owner:req.user._id}},{$limit:1},{$project:{_id:1}}],as:'attempts'}},
      {$match:{'attempts.0':{$exists:false}}},{$sort:{_id:-1,'roster._id':1}},
      {$facet:{total:[{$count:'count'}],items:[{$skip:(Number(page)-1)*25},{$limit:25},{$project:{
        _id:0,project:'$_id',projectTitle:'$title',stack:'$result.compatibility.stack',id:'$roster._id',
        participantLabel:'$roster.name',participantRegistration:'$roster.registration',phase:{$literal:'REGISTERED'}
      }}]}}
    ]);
    res.json({items:result.items,total:result.total[0]?.count || 0,pageSize:25});
  }));
  evaluator.get('/workspace-summary', guarded, routed(async (req, res) => {
    const owner = req.user._id;
    const [analyzing, analyzed, failedProjects, readyNotStarted, inProgress, awaitingReview, approved, cancelled, projects, participantRecords, labelRows, reports, recentProjects, recentVivas] = await Promise.all([
      Project.countDocuments({owner, state: {$in:['QUEUED','RUNNING']}}),
      Project.countDocuments({owner, state: {$in:['INTELLIGENCE_READY','INSUFFICIENT_EVIDENCE']}}),
      Project.countDocuments({owner, state: {$in:['FAILED','CANCELLED']}}),
      Record.countDocuments({owner, phase: {$in:['PREPARING','READY','HANDOFF_PENDING']}}),
      Record.countDocuments({owner, phase: {$in:['INTRO','ACTIVE','ASSESSING','PAUSED','AWAITING_COMPLETION']}}),
      Record.countDocuments({owner, phase:'SUBMITTED'}),
      Record.countDocuments({owner, phase:'APPROVED'}),
      Record.countDocuments({owner, phase:'CANCELLED'}),
      Project.countDocuments({owner}),
      Record.countDocuments({owner, phase:{$ne:'CANCELLED'}}),
      Record.distinct('participantLabel', {owner}),
      Record.countDocuments({owner,issuedReportCount:{$gt:0},'withdrawal.to':{$ne:'WITHDRAWN'}}),
      Project.find({owner}).sort({updatedAt:-1}).limit(4).select('title state updatedAt').lean(),
      Record.find({owner}).sort({updatedAt:-1}).limit(4).select('project participantLabel phase updatedAt').lean()
    ]);
    const uniqueParticipants = new Set((labelRows || []).map(v => String(v || '').trim().toLowerCase()).filter(Boolean)).size;
    const recentActivity = [
      ...recentProjects.map(p => ({ kind: 'PROJECT', id: String(p._id), title: p.title || 'Submitted project', status: p.state, at: p.updatedAt, to: '/upload?project=' + p._id })),
      ...recentVivas.map(v => ({ kind: 'VIVA', id: String(v._id), title: v.participantLabel, status: v.phase, at: v.updatedAt, to: '/upload?project=' + v.project + '&view=Participants&individual=' + v._id }))
    ].filter(item => item.at).sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 6);
    res.json({
      analyzing, analyzed, failedProjects,
      readyNotStarted, inProgress, awaitingReview, approved, cancelled,
      projects,
      participants: uniqueParticipants,
      assessmentRecords: participantRecords,
      reports,
      diagnosticReports: analyzed + awaitingReview + approved,
      projectReportsEligible: analyzed,
      individualReportsEligible: awaitingReview + approved,
      recentActivity
    });
  }));
  evaluator.get('/participant-assessments', guarded, routed(listParticipants));
  evaluator.get('/projects/:id/participants', guarded, routed(async (req, res) => {
    invalid(id(req.params.id), 'Invalid project identifier.');
    requireViva(await Project.exists({_id:req.params.id, owner:req.user._id}), 404, 'PROJECT_NOT_FOUND', 'Project not found.');
    return listParticipants(req, res);
  }));
  evaluator.get('/participant-assessments/:id/status', guarded, routed(async (req, res) => {
    invalid(id(req.params.id), 'Invalid assessment identifier.');
    let row = await Record.findOne({_id:req.params.id,owner:req.user._id}).select('phase cursor revision processing.until').lean();
    requireViva(row, 404, 'PARTICIPANT_NOT_FOUND','Participant assessment not found.');
    if (row.processing?.until <= new Date()) row = await ownerRecord(req);
    res.json({ success: true, id: row._id, phase: row.phase, progress: row.cursor, revision: row.revision });
  }));
  const rosterPath = '/projects/:id/roster';
  async function rosterProject(req) {
    invalid(id(req.params.id),'Invalid project identifier.');
    const filter={_id:req.params.id,owner:req.user._id};
    const project=await Project.findOne(filter).select('+roster state automation').lean();
    requireViva(project,404,'PROJECT_NOT_FOUND','Project not found.');
    return {filter,project};
  }
  evaluator.get(rosterPath,guarded,routed(async(req,res)=>{
    const {project}=await rosterProject(req);
    const members=project.roster || [];
    const attempts=await Record.find({owner:req.user._id,project:project._id,rosterMember:{$in:members.map(row=>row._id)}})
      .sort({createdAt:-1,_id:-1}).select('rosterMember phase issuedReportCount').lean();
    const latest = new Map();
    for (const attempt of attempts) {
      const key=String(attempt.rosterMember);
      if (!latest.has(key)) latest.set(key,attempt);
    }
    res.json({automatic:Boolean(project.automation),items:members.map(({_id,name,registration,demo})=>({
      id:_id,name,registration,demo:demo===true,attempt:latest.get(String(_id)) || null
    }))});
  }));
  evaluator.post(rosterPath,guarded,writeRate,routed(async(req,res)=>{
    const {filter}=await rosterProject(req);
    const member=identity(req.body);
    const existing=await Project.findOneAndUpdate({...filter,'roster.key':{$ne:member.key},
      $expr:{$lt:[{$size:{$ifNull:['$roster',[]]}},MAX_ROSTER]}},
    {$push:{roster:{...member,_id:new Types.ObjectId()}}},{new:true}).select('_id').lean();
    requireViva(existing,409,'ROSTER_CONFLICT','This local ID is already registered, or the project roster is full.');
    res.status(201).json({success:true});
  }));
  evaluator.patch(rosterPath+'/:member',guarded,writeRate,routed(async(req,res)=>{
    const {filter}=await rosterProject(req);
    invalid(id(req.params.member),'Invalid participant identifier.');
    const member=identity(req.body), memberId=new Types.ObjectId(req.params.member);
    const saved=await Project.findOneAndUpdate({...filter,$and:[
      {roster:{$elemMatch:{_id:memberId,demo:{$ne:true}}}},
      {roster:{$not:{$elemMatch:{_id:{$ne:memberId},key:member.key}}}}
    ]},
    {$set:{'roster.$[member].name':member.name,'roster.$[member].registration':member.registration,'roster.$[member].key':member.key}},
    {arrayFilters:[{'member._id':memberId}]}).select('_id').lean();
    requireViva(saved,409,'ROSTER_CONFLICT','This participant is unavailable or that local ID is already registered.');
    res.json({success:true});
  }));
  evaluator.post('/projects/:id/participants', guarded, writeRate, routed(async (req, res) => {
    requireViva(origin(), 503, 'VIVA_DISABLED', 'Participant sessions are unavailable in this deployment.');
    const body = req.body;
    const validCfg = (b) => (b.questionCount === undefined || (Number.isInteger(b.questionCount) && b.questionCount >= 5 && b.questionCount <= 20)) &&
      (b.difficultyProfile === undefined || ['fundamentals', 'balanced', 'technical'].includes(b.difficultyProfile));
    if (keys(body,['memberId','previousAttemptId','syntheticEvaluation','evidenceLimited','questionCount','difficultyProfile']) && id(body.memberId) && validCfg(body) && (body.previousAttemptId===undefined || id(body.previousAttemptId)) && (body.syntheticEvaluation===undefined || typeof body.syntheticEvaluation==='boolean') && (body.evidenceLimited===undefined || typeof body.evidenceLimited==='boolean')) {
      res.status(201);
      let row=await lifecycle.create(req.user._id,req.params.id,body,env);
      if(row.privacy.automatic && ['PREPARING','PREPARATION_FAILED'].includes(row.phase)) {
        try {row=await lifecycle.preparePlan(row,{context:{}, questionCount: body.questionCount, difficultyProfile: body.difficultyProfile},provider,env);}
        catch(error) {
          if(!['PREPARATION_IN_PROGRESS','PROJECT_PLAN_BUSY','REVISION_CONFLICT','INVALID_STATE'].includes(error.code)) throw error;
          row=await lifecycle.owned(req.user._id,String(row._id));
        }
      }
      return show(res,row);
    }
    invalid(keys(body, ['participantLabel', 'evidenceClass', 'processing', 'questionCount', 'difficultyProfile']) && validCfg(body) && text(body.participantLabel, 80) &&
      ['UNKNOWN', 'SYNTHETIC_TEST', 'PUBLIC_AUTHORIZED', 'AUTHORIZED_EVALUATION', 'PRIVATE_CONFIDENTIAL'].includes(body.evidenceClass) &&
      ['LOCAL', 'SYNTHETIC_TEST', 'AUTHORIZED_EVALUATION'].includes(body.processing), 'Provide a local participant label, processing policy, and valid viva configuration (5-20 questions).');
    res.status(201);
    return show(res, await lifecycle.create(req.user._id, req.params.id, body, env));
  }));
  evaluator.get('/participant-assessments/:id', guarded, routed(async (req, res) => show(res, await ownerRecord(req))));
  evaluator.post('/participant-assessments/:id/prepare', guarded, writeRate, routed(async (req, res) => {
    const body = req.body;
    const context = body?.context || {};
    invalid(keys(body, ['revision', 'authorizeProject', 'context', 'questionCount', 'difficultyProfile']) && REV(body.revision) &&
      (body.questionCount === undefined || (Number.isInteger(body.questionCount) && body.questionCount >= 5 && body.questionCount <= 20)) &&
      (body.difficultyProfile === undefined || ['fundamentals', 'balanced', 'technical'].includes(body.difficultyProfile)) &&
      typeof body.authorizeProject === 'boolean' && keys(context, ['purpose', 'users', 'labels']) &&
      (context.purpose === undefined || text(context.purpose, 220)) && (context.users === undefined || text(context.users, 120)) &&
      (context.labels === undefined || Array.isArray(context.labels) && context.labels.length <= 12 &&
        new Set(context.labels.map((item) => item?.flowId)).size === context.labels.length &&
        context.labels.every((item) => keys(item, ['flowId', 'label']) && /^flow_[a-f0-9]{24}$/.test(item.flowId) &&
          typeof item.label === 'string' && /^[a-z][a-z0-9 -]{0,47}$/i.test(item.label))), 'Check the preparation fields.');
    const row = await ownerRecord(req);
    requireViva(row.revision === body.revision, 409, 'REVISION_CONFLICT', 'Reload before preparing the attempt.');
    return show(res, await lifecycle.preparePlan(row, { ...body, context }, provider, env));
  }));
  evaluator.post('/participant-assessments/:id/use-local-plan', guarded, writeRate, routed(async (req, res) => {
    invalid(keys(req.body,['revision']) && REV(req.body.revision),'Provide the current assessment revision.');
    return show(res,await lifecycle.useLocalPlan(await ownerRecord(req),req.body.revision,provider));
  }));
  evaluator.post('/participant-assessments/:id/handoff', guarded, writeRate, routed(async (req, res) => {
    requireViva(origin(), 503, 'VIVA_DISABLED', 'Participant sessions are unavailable in this deployment.');
    invalid(keys(req.body, ['revision', 'approveAndFreeze']) && REV(req.body.revision) &&
      (req.body.approveAndFreeze === undefined || typeof req.body.approveAndFreeze === 'boolean'),
      'Provide the current assessment revision.');
    const row = await ownerRecord(req);
    const preflight = lifecycle.preflight(row, provider, env);
    const output = await lifecycle.issueHandoff(row, req.body.revision, preflight.mode, { approveAndFreeze: req.body.approveAndFreeze === true });
    res.json({ success: true, ...output, preflight, participantUrl: origin() + '/participant.html' });
  }));
  evaluator.post('/participant-assessments/:id/control', guarded, writeRate, routed(async (req, res) => {
    invalid(keys(req.body, ['revision', 'action']) && REV(req.body.revision) && ['PAUSE', 'CANCEL'].includes(req.body.action),
      'Choose a supported session action.');
    const row = await ownerRecord(req);
    return show(res, await lifecycle.control(row, req.body.revision, req.body.action));
  }));
  evaluator.post('/participant-assessments/:id/plan/approve', guarded, writeRate, routed(async (req, res) => {
    invalid(keys(req.body, ['revision']) && REV(req.body.revision), 'Provide the current assessment revision.');
    return show(res, await lifecycle.approvePlan(await ownerRecord(req), req.body.revision));
  }));
  evaluator.post('/participant-assessments/:id/plan/questions', guarded, writeRate, routed(async (req, res) => {
    const body = req.body;
    invalid(keys(body, ['revision', 'criterionId', 'questionText', 'difficulty', 'gradingGuidance']) &&
      REV(body.revision) && CID.test(body.criterionId) && text(body.questionText, 250, 12), 'Provide valid question details.');
    return show(res, await lifecycle.addTeacherQuestion(await ownerRecord(req), body.revision, body));
  }));
  evaluator.patch('/participant-assessments/:id/plan/questions/:questionId', guarded, writeRate, routed(async (req, res) => {
    const body = req.body;
    invalid(QID.test(req.params.questionId) && keys(body, ['revision', 'questionText', 'difficulty', 'gradingGuidance']) &&
      REV(body.revision) && text(body.questionText, 250, 12), 'Provide valid question edits.');
    return show(res, await lifecycle.editPlanQuestion(await ownerRecord(req), body.revision, req.params.questionId, body));
  }));
  evaluator.delete('/participant-assessments/:id/plan/questions/:questionId', guarded, writeRate, routed(async (req, res) => {
    invalid(QID.test(req.params.questionId) && keys(req.body, ['revision']) && REV(req.body.revision), 'Provide the current assessment revision.');
    return show(res, await lifecycle.removePlanQuestion(await ownerRecord(req), req.body.revision, req.params.questionId));
  }));
  evaluator.post('/participant-assessments/:id/supplementary', guarded, writeRate, routed(async (req, res) => {
    const body = req.body;
    invalid(keys(body, ['revision', 'criterionId', 'questionText', 'responseText', 'note']) &&
      REV(body.revision) && CID.test(body.criterionId) && text(body.questionText, 300, 8), 'Provide a valid supplementary question.');
    return show(res, await lifecycle.addSupplementaryQuestion(await ownerRecord(req), body.revision, body));
  }));
  evaluator.post('/participant-assessments/:id/competencies/:criterionId/review', guarded, writeRate, routed(async (req, res) => {
    const body = req.body;
    invalid(CID.test(req.params.criterionId) && keys(body, ['revision', 'action', 'reason', 'level', 'questionIds']) &&
      REV(body.revision) && ['CONFIRM', 'CORRECT', 'UNRESOLVED'].includes(body.action) &&
      (body.reason === undefined || typeof body.reason === 'string' && body.reason.length <= 500) &&
      (body.action === 'CORRECT' ? level(body.level) && Array.isArray(body.questionIds) && body.questionIds.length >= 1 && body.questionIds.length <= 20 &&
        body.questionIds.every((qid) => typeof qid === 'string' && QID.test(qid)) : body.level === undefined && body.questionIds === undefined),
    'Check the review decision and referenced questions.');
    return show(res, await lifecycle.review(await ownerRecord(req), body.revision, req.params.criterionId, body));
  }));
  evaluator.post('/participant-assessments/:id/evaluate', guarded, writeRate, routed(async(req,res)=>{
    invalid(keys(req.body,['revision']) && REV(req.body.revision),'Reload the submitted attempt.');
    const row=await require('../services/VivaV3/evaluation').queue(await ownerRecord(req),req.body.revision,provider,env);
    if(row.evaluation?.status==='QUEUED') res.status(202);
    return show(res,row);
  }));
  evaluator.post('/participant-assessments/:id/holistic-review', guarded, writeRate, routed(async (req, res) => {
    invalid(keys(req.body || {}, ['revision']) && (req.body?.revision === undefined || REV(req.body.revision)), 'Reload the submitted attempt.');
    const row = await ownerRecord(req);
    if (req.body?.revision !== undefined) requireViva(row.revision === req.body.revision, 409, 'REVISION_CONFLICT', 'Reload the assessment before refreshing holistic review.');
    return show(res, await lifecycle.refreshHolisticReview(row, provider, env));
  }));
  evaluator.post('/participant-assessments/:id/reassess', guarded, writeRate, routed(async (req, res) => {
    invalid(keys(req.body, ['revision', 'questionId']) && REV(req.body.revision) && QID.test(req.body.questionId), 'Select a pending answer.');
    return show(res, await lifecycle.retry(await ownerRecord(req), req.body.revision, req.body.questionId, provider, env));
  }));
  for (const [path, operation] of [['adopt-quality', lifecycle.adopt], ['finalize', lifecycle.finalize]]) {
    evaluator.post('/participant-assessments/:id/' + path, guarded, writeRate, routed(async (req, res) => {
      invalid(keys(req.body, ['revision']) && REV(req.body.revision), 'Provide the current assessment revision.');
      return show(res, await operation(await ownerRecord(req), req.body.revision));
    }));
  }

  participant.post('/activate', activationBudget, activationRate, routed(async (req, res) => {
    invalid(keys(req.body, ['code']), 'Enter the one-time handoff code.');
    const { row, token } = await lifecycle.activate(req.body.code);
    res.cookie(lifecycle.COOKIE, token, { ...cookieOptions(origin()), maxAge: SESSION_MS });
    return present(res, row);
  }));
  participant.get('/', routed(async (req, res) => present(res, await currentFor(req))));
  participant.get('/current-question', routed(async (req, res) => present(res, await currentFor(req))));
  participant.post('/start', participantWriteRate, routed(async (req, res) => {
    invalid(keys(req.body, ['consent']) && typeof req.body.consent === 'boolean', 'Confirm your response-processing choice.');
    return present(res, await lifecycle.start(await currentFor(req), req.body.consent));
  }));
  for (const skip of [false, true]) {
    participant.post(skip ? '/skip' : '/answer', participantWriteRate, routed(async (req, res) => {
      const body = req.body;
      invalid(keys(body, skip ? ['questionId', 'requestId'] : ['questionId', 'requestId', 'response']) &&
        typeof body.questionId === 'string' && QID.test(body.questionId) &&
        typeof body.requestId === 'string' && REQUEST_ID.test(body.requestId) && (skip || text(body.response, MAX_ANSWER)),
      'Check the current question and response.');
      return present(res, await lifecycle.submit(await currentFor(req), { ...body, skip }, provider, env));
    }));
  }
  participant.post('/complete', participantWriteRate, routed(async (req, res) => {
    invalid(keys(req.body, []), 'Complete the current attempt.');
    const row = await lifecycle.complete(await currentFor(req),provider,env);
    res.clearCookie(lifecycle.COOKIE, cookieOptions(origin()));
    return present(res, row);
  }));
  return { evaluator, participant, sessionBase };
}
module.exports = { vivaRoutes };

