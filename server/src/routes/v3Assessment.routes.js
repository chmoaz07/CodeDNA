const express = require('express');
const rateLimit = require('express-rate-limit');
const { protect, restrictTo } = require('../middleware/auth.middleware');
const Job = require('../models/IntelligenceJob.model');
const Assessment = require('../models/V3Assessment.model');
const { rubric, byId, SCALE } = require('../services/AssessmentRubric/policy');
const { fields } = require('../services/AssessmentRubric/evidence');
const { SECURITY_SCOPES, accessCandidates } = require('../services/AssessmentRubric/scopedQuality');
const { CLASSIFICATIONS, VERSION } = require('../services/Reasoning/privacyPolicy');
const { provider } = require('../services/providers/gemini');
const { AssessmentError, assert, findOrCreate, publicRecord, makeReasoningService, applyReview, TASKS, currentProjectArtifact, currentUnderstandingArtifact, revokeArtifacts } =
  require('../services/Reasoning/assessment');
const { explain } = require('../services/Reasoning/explanation');
const { AGENT_ID, AGENT_NAME, AGENT_VERSION } = require('../services/EvaluatorAgent/identity');
const { publicKnowledgeSummary, resolveProjectKnowledge } = require('../services/EvaluatorAgent/knowledgeProfile');
const {classification:automaticClassification}=require('../services/Reasoning/automationPolicy');

const idPattern = /^[a-f0-9]{24}$/i;
const withErrorHandling = (handler) => (req, res, next) => Promise.resolve().then(() => handler(req, res)).catch((error) => {
  if (res.destroyed) return;
  if (error instanceof AssessmentError) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
  next(new Error('The v3 assessment request could not be completed.'));
});
const readRate = rateLimit({ windowMs: 60_000, max: 140 });
const writeRate = rateLimit({ windowMs: 60_000, max: 20 });
const reasoningRate = rateLimit({ windowMs: 60_000, max: 12 });
const ownerScope = (req) => req.user._id;
const AUTOMATION_STEP_KEYS = ['understanding'];
async function retryStep(job,mode){
  if(job.automation?.state!=='LIMITED'||!mode.enabled||!automaticClassification(job))return null;
  const issues = job.automation.issues || {};
  if(issues.understanding)return 0;
  if (job.automation.externalBlocked) return 0;
  return null;
}

async function ownedProject(id, owner) {
  assert(idPattern.test(id), 400, 'INVALID_PROJECT_ID', 'Invalid project identifier.');
  const job = await Job.findOne({ _id: id, owner }).select('+result +quality +sourceEvidence').lean();
  assert(job, 404, 'PROJECT_NOT_FOUND', 'Project not found.');
  assert(job.result, 409, 'EVIDENCE_PENDING', 'Project evidence is unavailable or still processing.');
  return job;
}

async function graphSourceAccess(job, graph) {
  const [retained] = await Job.aggregate([
    { $match: { _id: job._id, owner: job.owner } },
    { $project: { _id: 0, snapshotId: '$sourceEvidence.snapshotId', policy: '$sourceEvidence.policy',
      expiresAt: '$sourceEvidenceExpiresAt', references: '$sourceEvidence.items.referenceId',
      files: '$sourceEvidence.files.path' } }
  ]);
  const { POLICY, LEGACY_POLICY } = require('../services/ProjectIntelligence/excerpts');
  if (retained?.snapshotId !== graph.snapshotId) return { state: 'UNAVAILABLE', references: [] };
  if (!(retained.expiresAt > new Date())) return { state: 'EXPIRED', references: [] };
  if (retained.policy === LEGACY_POLICY) return { state: 'LEGACY', references: [] };
  if (retained.policy !== POLICY) return { state: 'UNAVAILABLE', references: [] };
  const ids = new Set(retained.references || []);
  const paths = new Set(retained.files || []);
  const displayed = new Set(graph.nodes.flatMap(node => (node.examples || [node]).map(item => item.id)));
  for (const relationship of graph.edges) {
    const { from, to } = relationship.example || relationship;
    displayed.add(from);
    displayed.add(to);
  }
  const references = job.result.entities.filter(item => displayed.has(item.id) && item.snapshotId === graph.snapshotId &&
    (ids.has(item.id) || paths.has(item.location?.path))).map(item => item.id);
  return { state: 'AVAILABLE', references, expiresAt: retained.expiresAt };
}

function assessmentRoutes(activeProvider) {
  const router = express.Router();
  const run = makeReasoningService(activeProvider);
  const settings = () => (activeProvider || provider).config();
  const evaluator = [protect, restrictTo('evaluator'), readRate];
  router.get('/rubric', evaluator, withErrorHandling((_req, res) => res.json({ success: true, rubric })));
  router.get('/projects/:id/visual', evaluator, withErrorHandling(async (req,res) => {
    const { mode = 'features', feature = '', filter = '', snapshotId } = req.query;
    const page = Number(req.query.page || 0);
    assert(['architecture','features','feature','technical'].includes(mode) && Number.isSafeInteger(page) &&
      page >= 0 && page <= 10000 && typeof filter === 'string' && filter.length <= 80,400,'INVALID_VIEW','Invalid graph selection.');
    const job = await ownedProject(req.params.id,ownerScope(req));
    assert(snapshotId === job.result.snapshotId,409,'SNAPSHOT_CHANGED','Reload the project to select the current snapshot.');
    assert(Array.isArray(job.result.featureFlows),422,'REANALYSIS_REQUIRED','This snapshot needs reanalysis.');
    const data = require('../services/Reasoning/visual').visual(job.result,{mode,feature,page,filter});
    assert(data,404,'FEATURE_UNAVAILABLE','This workflow is unavailable.');
    if (mode !== 'features') data.sourceAccess = await graphSourceAccess(job, data);
    res.set('Cache-Control','private, no-store').json(data);
  }));
  router.get('/projects/:id/explanation', evaluator, withErrorHandling(async (req, res) => {
    const job = await ownedProject(req.params.id, ownerScope(req));
    assert(Array.isArray(job.result.entities) && Array.isArray(job.result.featureFlows) &&
      Array.isArray(job.result.relationships) && Array.isArray(job.result.topology?.packages) && job.result.compatibility,
    422, 'REANALYSIS_REQUIRED', 'This historical snapshot needs source reanalysis to generate an explanation.');
    const row = await Assessment.findOne({ owner: job.owner, project: job._id, snapshotId: job.result.snapshotId,
      rubricVersion: rubric.version }).select('artifacts.project artifacts.understanding projectKnowledge evidencePolicyVersion').lean();
    const activeCfg = settings();
    const providerTarget = activeProvider || provider;
    const providerStatus = typeof providerTarget?.status === 'function'
      ? providerTarget.status()
      : { state: activeCfg.enabled ? 'CONFIGURED_UNVERIFIED' : 'DISABLED', ...activeCfg };
    const cached = currentProjectArtifact(row, job, activeCfg);
    const understanding = currentUnderstandingArtifact(row, job, activeCfg);
    const activeKnowledge = await resolveProjectKnowledge(Assessment, job, row, understanding);
    const activeProc = understanding?.processing || cached?.processing || null;
    res.set('Cache-Control', 'private, no-store');
    res.json({
      success: true,
      agent: { id: AGENT_ID, name: AGENT_NAME, version: AGENT_VERSION },
      projectKnowledge: publicKnowledgeSummary(activeKnowledge, job, understanding),
      explanation: explain(job, cached?.content, {
        understanding: understanding?.content,
        understandingProcessing: understanding?.processing || null,
        understandingProvenance: understanding?.provenance || null,
        projectProcessing: cached?.processing || null,
        projectProvenance: cached?.provenance || null,
        providerStatus,
        automation: job.automation
      }),
      preparing: ['PENDING', 'RUNNING'].includes(job.automation?.state),
      provider: understanding
        ? {
            state: 'CACHED',
            origin: understanding.content?.origin || null,
            requestedProvider: understanding.processing?.requestedProvider || null,
            actualProvider: understanding.processing?.actualProvider || understanding.processing?.provider || null,
            fallbackFrom: understanding.processing?.fallbackFrom || null,
            processing: understanding.processing || null,
            provenance: understanding.provenance || null,
            details: providerStatus
          }
        : cached
          ? {
              state: 'CACHED',
              origin: cached.content?.origin || null,
              requestedProvider: cached.processing?.requestedProvider || null,
              actualProvider: cached.processing?.actualProvider || cached.processing?.provider || null,
              fallbackFrom: cached.processing?.fallbackFrom || null,
              processing: cached.processing || null,
              provenance: cached.provenance || null,
              details: providerStatus
            }
          : { state: 'DETERMINISTIC', origin: 'DETERMINISTIC_SOURCE', processing: activeProc, details: providerStatus, automation: job.automation ? { state: job.automation.state, issues: job.automation.issues } : null }
    });
  }));
  router.get('/projects/:id/reasoning', evaluator, withErrorHandling(async (req, res) => {
    const job = await ownedProject(req.params.id, ownerScope(req));
    const row = await Assessment.findOne({ owner: job.owner, project: job._id, snapshotId: job.result.snapshotId,
      rubricVersion: rubric.version }).lean();
    const mode = settings();
    const disclosure = mode.provider === 'local-llm'
      ? 'If authorized, the local loopback LLM receives selected sanitized structural facts on localhost only. Source files stay in CodeDNA.'
      : mode.provider === 'groq'
        ? (mode.ordinaryPermitted
            ? 'If authorized under Groq ZDR / institutional agreement, Groq receives sanitized structural facts without raw source code, file paths, or credentials.'
            : 'Groq is on standard retention / free tier and restricted to synthetic demos or authorized public repositories. Private submissions stay deterministic unless ZDR/paid opt-in or a local model is enabled.')
        : mode.ordinaryPermitted
          ? 'If authorized on a paid/institutional Gemini tier, Gemini receives sanitized structural facts without raw source code, file paths, or credentials.'
          : 'Free-tier Gemini is limited to synthetic demos or authorized public repositories. Private/ordinary projects use deterministic analysis unless paid tier or a local model is enabled.';
    res.json({ success: true, assessment: publicRecord(row, job), automation:job.automation && {
      state:job.automation.state,step:job.automation.step,total:require('../services/Reasoning/automation').steps,
      authorized:job.automation.classification!=='UNKNOWN' && !job.automation.consentRevoked && !row?.consentRevokedAt,
      consentRevoked:Boolean(job.automation.consentRevoked || row?.consentRevokedAt),
      accessCandidates:accessCandidates(job),
      canRetry:(await retryStep(job,mode))!==null
    }, privacy: {
      version: VERSION, providerEnabled: mode.enabled, provider: mode.provider, tier: mode.tier, ordinaryPermitted: mode.ordinaryPermitted,
      consentRevoked: Boolean(job.automation?.consentRevoked || row?.consentRevokedAt),
      disclosure
    } });
  }));
  router.post('/projects/:id/revoke-ai', evaluator, writeRate, withErrorHandling(async (req, res) => {
    const body = req.body || {};
    assert(typeof body === 'object' && !Array.isArray(body) && Object.keys(body).every((k) => k === 'reason') &&
      (body.reason === undefined || (typeof body.reason === 'string' && body.reason.length <= 120)),
    400, 'INVALID_BODY', 'Optional revocation reason must be plain text up to 120 characters.');
    const job = await ownedProject(req.params.id, ownerScope(req));
    const result = await revokeArtifacts(job, body.reason || 'EVALUATOR_WITHDREW_AI_CONSENT');
    const updatedJob = await Job.findOne({ _id: job._id, owner: job.owner }).select('+result +quality +sourceEvidence').lean();
    const updatedRow = await Assessment.findOne({ owner: job.owner, project: job._id, snapshotId: job.result.snapshotId, rubricVersion: rubric.version }).lean();
    res.json({
      success: true,
      revokedAt: result.revokedAt,
      reason: result.reason,
      assessment: publicRecord(updatedRow, updatedJob || job)
    });
  }));
  router.post('/projects/:id/retry-assessment',evaluator,writeRate,withErrorHandling(async(req,res)=>{
    assert(fields(req.body,[]),400,'INVALID_BODY','Retry the current project assessment.');
    const job=await ownedProject(req.params.id,ownerScope(req));
    const step=await retryStep(job,settings());
    assert(step!==null,409,'RETRY_UNAVAILABLE','A retry is unavailable. Review the current source evidence.');
    const issues=job.automation.issues?.plan ? {plan:job.automation.issues.plan} : {};
    const saved=await Job.updateOne({_id:job._id,owner:job.owner,'automation.state':'LIMITED'},{$set:{
      'automation.state':'PENDING','automation.step':step,'automation.nextAt':new Date(),'automation.retries':0,
      'automation.issues':issues,'automation.externalBlocked':false
    }},{timestamps:false});
    assert(saved.modifiedCount,409,'ASSESSMENT_IN_PROGRESS','The assessment is already running.');
    res.status(202).json({success:true});
  }));
  router.post('/projects/:id/assessment', evaluator, writeRate, withErrorHandling(async (req, res) => {
    assert(!req.body || (fields(req.body, []) && !Array.isArray(req.body)),
      400, 'INVALID_BODY', 'This request does not accept rubric or scoring inputs.');
    const job = await ownedProject(req.params.id, ownerScope(req));
    publicRecord(null, job);
    res.status(201).json({ success: true, assessment: publicRecord(await findOrCreate(job), job) });
  }));
  router.post('/projects/:id/reasoning', evaluator, reasoningRate, withErrorHandling(async (req, res) => {
    const body = req.body;
    assert(fields(body, ['task', 'criterionId', 'classification', 'consent']) && TASKS.includes(body.task) &&
      CLASSIFICATIONS.includes(body.classification) && typeof body.consent === 'boolean' &&
      (body.task === 'criterion' ? byId[body.criterionId]?.pillar === 'PROJECT_QUALITY' : body.criterionId === undefined),
    400, 'INVALID_BODY', 'Choose a task and an authorized evidence classification.');
    const job = await ownedProject(req.params.id, ownerScope(req));
    assert(!job.automation,409,'AUTOMATIC_ASSESSMENT','This project already uses automatic interpretation.');
    const controller = new AbortController();
    const close = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', close);
    try {
      const result = await run({ job, task: body.task, criterionId: body.criterionId ?? null,
        classification: body.classification, consent: body.consent, signal: controller.signal });
      if (!res.destroyed) res.status(result.state === 'IN_PROGRESS' ? 202 : 200).json({ success: true, ...result });
    } finally { res.removeListener('close', close); }
  }));

  async function ownedAssessment(req) {
    assert(idPattern.test(req.params.id), 400, 'INVALID_ASSESSMENT_ID', 'Invalid assessment identifier.');
    const record = await Assessment.findOne({ _id: req.params.id, owner: ownerScope(req), rubricVersion: rubric.version }).lean();
    assert(record, 404, 'ASSESSMENT_NOT_FOUND', 'Assessment not found.');
    const job = await ownedProject(String(record.project), ownerScope(req));
    assert(job.result.snapshotId === record.snapshotId, 409, 'SNAPSHOT_CHANGED', 'This assessment refers to an earlier project snapshot.');
    return { record, job };
  }
  router.get('/assessments/:id', evaluator, withErrorHandling(async (req, res) => {
    const { record, job } = await ownedAssessment(req);
    res.json({ success: true, assessment: publicRecord(record, job) });
  }));
  router.get('/assessments/:id/criteria', evaluator, withErrorHandling(async (req, res) => {
    const { record, job } = await ownedAssessment(req);
    const { revision, criteria, marks } = publicRecord(record, job);
    res.json({ success: true, revision, criteria, marks });
  }));
  router.post('/assessments/:id/criteria/:criterionId/review', evaluator, writeRate, withErrorHandling(async (req, res) => {
    const body = req.body;
    const scoped = body?.action === 'ADD_SCOPED_OBSERVATION';
    const observation = scoped || body?.action === 'ADD_OBSERVATION';
    const valid = fields(body, ['action', 'revision', 'reason', 'level', 'evidenceIds', 'accessScope']) &&
      ['CONFIRM', 'CORRECT', 'UNRESOLVED', 'REANALYZE', 'ADD_OBSERVATION', 'ADD_SCOPED_OBSERVATION'].includes(body.action) &&
      Number.isSafeInteger(body.revision) && body.revision >= 0 &&
      (body.reason === undefined || typeof body.reason === 'string' && body.reason.length <= 500) &&
      (body.action === 'CORRECT' || observation ? SCALE.includes(body.level) : body.level === undefined) &&
      (scoped ? fields(body.accessScope, ['policy', 'endpointId']) && SECURITY_SCOPES.includes(body.accessScope.policy) &&
        typeof body.accessScope.endpointId === 'string' && /^ev_[a-f0-9]{24}$/.test(body.accessScope.endpointId) : body.accessScope === undefined) &&
      (observation ? Array.isArray(body.evidenceIds) && body.evidenceIds.length >= 2 &&
        body.evidenceIds.length <= 8 && new Set(body.evidenceIds).size === body.evidenceIds.length &&
        body.evidenceIds.every((id) => typeof id === 'string' && (scoped ? /^(qf|ev)_[a-f0-9]{24}$/ : /^qf_[a-f0-9]{24}$/).test(id))
        : body.evidenceIds === undefined);
    assert(valid, 400, 'INVALID_REVIEW', 'Check the review action, revision, level and evidence.');
    const { record, job } = await ownedAssessment(req);
    res.json({ success: true, assessment: await applyReview(job, record, req.params.criterionId, body) });
  }));
  return router;
}
module.exports = { assessmentRoutes };

