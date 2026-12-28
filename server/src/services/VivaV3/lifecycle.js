const Participant = require('../../models/V3ParticipantAssessment.model');
const Job = require('../../models/IntelligenceJob.model');
const V3Assessment = require('../../models/V3Assessment.model');
const { findOrCreate, publicRecord } = require('../Reasoning/assessment');
const { score } = require('../AssessmentRubric/scoring');
const { ELIGIBLE, assertSnapshot } = require('../AssessmentRubric/evidence');
const { provider: sharedProvider } = require('../providers/gemini');
const { PLAN_VERSION, standardReady, limitedReady, catalogue, limitedCatalogue, buildLocalVariablePlan } = require('./questions');
const { projectPlan } = require('./planCache');
const { DYNAMIC_PLAN_VERSION, prepareDynamic, classifyTopicFamily } = require('../EvaluatorAgent/dynamicViva');
const { normalizeVivaConfig, MIN_QUESTIONS, MAX_QUESTIONS, DEFAULT_QUESTIONS, DEFAULT_PROFILE } = require('./vivaConfig');
const { resolveProjectKnowledge } = require('../EvaluatorAgent/knowledgeProfile');
const { generateHolisticReview } = require('../EvaluatorAgent/holisticReview');
const { classification } = require('../Reasoning/automationPolicy');
const dispatchGuard = require('../Reasoning/dispatchGuard');
const { assess, skipped, followup } = require('./answers');
const { VERSION, RESPONSE_POLICY, DOMAINS, CORE_COUNT, MAX_ANSWER, FOLLOWUPS, REQUEST_LIMIT, TOKEN_BUDGET,
  HANDOFF_MS, SESSION_MS, LEASE_MS, RUBRIC, requireViva, secret, hash, level, cleanLocal, id, text,
  answerPermission, answerUnavailabilityReason, syntheticEnabled, ordinaryAnswerEnabled } = require('./policy');

const { hashObject } = require('../Reports/integrity');
const { supports } = require('../Reports/versions');
const COOKIE = 'codedna_viva';
const PROVIDER_MODES = new Set(['SYNTHETIC_PROVIDER_AVAILABLE', 'AUTHORIZED_PROVIDER_AVAILABLE']);
const SECRET_PATTERN = /^[a-z0-9_-]{43}$/i;
const CODE_PATTERN = /^[a-z0-9_-]{16}$/i;
const REVIEW_LIMIT = 60;

async function ownedJob(owner, project) {
  requireViva(id(project), 400, 'INVALID_PROJECT', 'Invalid project identifier.');
  const job = await Job.findOne({ _id: project, owner }).select('+result +quality').lean();
  requireViva(job, 404, 'PROJECT_NOT_FOUND', 'Project not found.');
  requireViva(job.result && job.quality, 409, 'EVIDENCE_PENDING', 'Project evidence is unavailable or still processing.');
  return job;
}
async function owned(owner, participant) {
  requireViva(id(participant), 400, 'INVALID_PARTICIPANT', 'Invalid participant assessment identifier.');
  const row = await Participant.findOne({ _id: participant, owner }).lean();
  requireViva(row, 404, 'PARTICIPANT_NOT_FOUND', 'Participant assessment not found.');
  return row;
}
const safeLabel = (value) => cleanLocal(value).slice(0, 80);

function qualityPin(record, job) {
  const canonical = publicRecord(record, job);
  const criteria = canonical.criteria.filter(item => item.criterionId.startsWith('PQ'));
  const evidence = JSON.parse(JSON.stringify({
    schema:'codedna.quality-approval/1', projectId:String(job._id), owner:String(job.owner), snapshotId:job.result.snapshotId,
    revision:canonical.revision, assessmentId:String(record._id), rubricVersion:canonical.rubricVersion,
    evidencePolicy:canonical.evidencePolicyVersion, analyzer:job.result.analyzerVersion, engine:job.quality.engineVersion,
    rulePolicy:job.quality.rulePolicyVersion, criteria, reviews:record.reviews || [], rules:job.quality.ruleResults,
    findings:job.quality.findings.map(f=>({id:f.findingId,rule:f.ruleId,measurement:f.measurement,
      locations:f.sourceReferences,evidenceIds:f.intelligenceEvidenceIds,outcome:f.outcome})),
    findingsDigest:hashObject(JSON.parse(JSON.stringify(job.quality.findings))), limitations:job.quality.limitations
  }));
  requireViva(Buffer.byteLength(JSON.stringify(evidence)) <= 384*1024,422,'QUALITY_PIN_LIMIT','This reviewed evidence exceeds the immutable pin limit.');
  return { revision:canonical.revision, snapshotId:job.result.snapshotId, assessmentId:String(record._id),
    criteria:criteria.map(({criterionId,status,sufficiency,approvedLevel})=>({criterionId,status,sufficiency,approvedLevel})),
    pinnedAt:new Date(), evidence, digest:hashObject(evidence) };
}

async function retainQuality(pin,job) {
  const Revision=require('../../models/QualityApprovalRevision.model');
  await Revision.init();
  const query={owner:job.owner,project:job._id,digest:pin.digest};
  try {await Revision.updateOne(query,{$setOnInsert:{...query,evidence:pin.evidence}},{upsert:true});}
  catch(error){if(error.code!==11000)throw error;}
  return pin;
}
async function create(owner, project, { participantLabel, evidenceClass, processing, memberId, previousAttemptId, syntheticEvaluation, evidenceLimited = false, questionCount, difficultyProfile }, env = process.env) {
  const job = await ownedJob(owner, project);
  try { assertSnapshot(job.result, job.quality); }
  catch { requireViva(false, 422, 'REANALYSIS_REQUIRED', 'Submit the source again to prepare the viva.'); }
  const isStandard = standardReady(job.result, job.quality);
  const isLimited = !isStandard && evidenceLimited === true && limitedReady(job.result, job.quality);
  requireViva(isStandard || isLimited, 422,
    'INSUFFICIENT_EVIDENCE', 'The standard viva needs a source-linked workflow from interface through API to database. Review the Source explorer for missing links.');
  let vivaCfg;
  try { vivaCfg = normalizeVivaConfig({ questionCount, difficultyProfile }, { evidenceLimited: isLimited }); }
  catch (err) { requireViva(false, err.status || 400, err.code || 'INVALID_VIVA_CONFIG', err.message); }
  const assessment = await findOrCreate(job);
  const automatic = Boolean(job.automation);
  requireViva(!automatic || memberId,400,'ROSTER_REQUIRED','Select a registered participant for this project.');
  let member, attemptKey;
  if (memberId) {
    requireViva(id(memberId),400,'INVALID_PARTICIPANT','Select a registered participant.');
    const roster = await Job.findOne({_id:job._id,owner}).select('+roster').lean();
    member = roster?.roster?.find(row=>String(row._id)===memberId);
    requireViva(member,404,'PARTICIPANT_NOT_FOUND','This participant is unavailable.');
    const scope={owner,project:job._id,rosterMember:member._id};
    attemptKey=isLimited ? hash('limited:' + memberId).slice(0, 24) : member._id;
    if (previousAttemptId) {
      const latest=await Participant.findOne(scope).sort({createdAt:-1,_id:-1}).lean();
      attemptKey=hash((isLimited ? 'reassessment-limited:' : 'reassessment:')+memberId+':'+previousAttemptId).slice(0,24);
      const retry=await Participant.findOne({...scope,_id:attemptKey}).lean();
      if (retry) return retry;
      requireViva(String(latest?._id)===previousAttemptId && ['APPROVED','CANCELLED'].includes(latest.phase),
        409,'ACTIVE_ATTEMPT','Finish or cancel the current viva before opening another attempt.');
    }
    const previous = await Participant.findOne({...scope,_id:attemptKey}).lean();
    if (previous) return previous;
    participantLabel = member.name;
    const projectClass = classification(job, env);
    let authorizedEvaluation = false;
    if (automatic) {
      syntheticEvaluation = member.demo === true && projectClass === 'SYNTHETIC_TEST';
      authorizedEvaluation = !syntheticEvaluation && projectClass === 'AUTHORIZED_EVALUATION';
    }
    requireViva(!syntheticEvaluation || syntheticEnabled(env),403,'SYNTHETIC_DISABLED','Synthetic AI assessment is disabled.');
    processing = syntheticEvaluation ? 'SYNTHETIC_TEST' : authorizedEvaluation ? 'AUTHORIZED_EVALUATION' : 'LOCAL';
    evidenceClass = syntheticEvaluation ? 'SYNTHETIC_TEST' : authorizedEvaluation ? 'AUTHORIZED_EVALUATION' :
      projectClass === 'PUBLIC_AUTHORIZED' ? 'PUBLIC_AUTHORIZED' : 'UNKNOWN';
  }
  const display = safeLabel(participantLabel);
  const authorizedMode = processing === 'AUTHORIZED_EVALUATION';
  requireViva(!authorizedMode || (evidenceClass === 'AUTHORIZED_EVALUATION' && ordinaryAnswerEnabled(env)),
    422, 'ORDINARY_AI_UNAVAILABLE', 'Authorized ordinary AI processing requires either a local loopback LLM or paid/ZDR institutional opt-in.');
  requireViva(display.length && (processing !== 'SYNTHETIC_TEST' || (display === 'Synthetic participant' || member && syntheticEvaluation) && evidenceClass === 'SYNTHETIC_TEST'),
    400, 'INVALID_PRIVACY_MODE', 'Synthetic response processing requires a labeled synthetic participant and synthetic project.');
  const deferEvaluation = Boolean(syntheticEvaluation || (automatic && authorizedMode));
  try { return (await Participant.create({
    ...(member ? {_id:attemptKey,rosterMember:member._id,participantRegistration:member.registration} : {}),
    owner, project: job._id, projectAssessment: assessment._id, snapshotId: job.result.snapshotId, participantLabel: display,
    attemptId: secret(18), phase: 'PREPARING', pinnedQuality: await retainQuality(qualityPin(assessment, job),job),
    config: vivaCfg,
    privacy: { version: RESPONSE_POLICY, mode: processing, evidenceClass, evaluatorAt: new Date(), participantAllowed: false,
      ...(isLimited ? { evidenceLimited: true } : {}),
      ...(deferEvaluation ? {deferEvaluation:true} : {}), ...(automatic && {automatic:true}) }
  })).toObject(); }
  catch (error) {
    if (!member || error.code !== 11000) throw error;
    const previous = await Participant.findOne({_id:attemptKey,owner,project:job._id,rosterMember:member._id}).lean();
    if (!previous) throw error;
    return previous;
  }
}

function revisionFilter(row, extra = {}) {
  return { _id: row._id, owner: row.owner, revision: row.revision, attemptId: row.attemptId, ...extra };
}
async function update(row, changes, { unset = {}, filter = {}, inc = {}, extra = {} } = {}) {
  const result = await Participant.findOneAndUpdate(revisionFilter(row, filter), {
    $set: changes, $inc: { revision: 1, ...inc }, ...extra,
    ...(Object.keys(unset).length ? { $unset: unset } : {})
  }, { new: true }).lean();
  requireViva(result, 409, 'REVISION_CONFLICT', 'The session changed. Reload and try again.');
  return result;
}

const leaseMsFor = () => LEASE_MS;

async function preparePlan(row, input, provider = sharedProvider, env = process.env) {
  requireViva(!row.planApprovedAt, 409, 'PLAN_FROZEN', 'The examination plan is already approved and frozen.');
  requireViva(['PREPARING', 'PREPARATION_FAILED'].includes(row.phase), 409, 'INVALID_STATE', 'Questions are already prepared or the attempt is closed.');
  requireViva(!row.preparation?.until || row.preparation.until <= new Date(), 409, 'PREPARATION_IN_PROGRESS', 'Question preparation is already running.');
  const lease = secret(16);
  const until = new Date(Date.now() + leaseMsFor(provider, true));
  const reserved = await update(row, { phase: 'PREPARING', preparation: { lease, until } });
  try {
    const job = await ownedJob(row.owner, String(row.project));
    requireViva(job.result.snapshotId === row.snapshotId, 409, 'SNAPSHOT_CHANGED', 'The source snapshot has changed.');
    const projectClass = classification(job, env);
    const authorized = row.privacy.automatic ? Boolean(projectClass && provider.config().enabled) :
      input.authorizeProject === true && (
        (row.privacy.evidenceClass === 'SYNTHETIC_TEST' && syntheticEnabled(env)) ||
        (['AUTHORIZED_EVALUATION', 'PUBLIC_AUTHORIZED'].includes(row.privacy.evidenceClass) && ordinaryAnswerEnabled(env))
      );
    const resolvedClass = row.privacy.automatic ? projectClass : row.privacy.evidenceClass;
    const planPrivacy = authorized && ['SYNTHETIC_TEST', 'PUBLIC_AUTHORIZED', 'AUTHORIZED_EVALUATION'].includes(resolvedClass)
      ? { classification: resolvedClass, consent: true, scope: 'PROJECT_FACTS' } : null;
    const cohort = !authorized ? 'local' :
      (row.privacy.mode === 'AUTHORIZED_EVALUATION' ||
       ['AUTHORIZED_EVALUATION', 'PUBLIC_AUTHORIZED'].includes(projectClass) ||
       row.privacy.evidenceClass === 'AUTHORIZED_EVALUATION') ? 'authorized' : 'synthetic';
    const evidenceLimited = row.privacy?.evidenceLimited === true;
    const rawCount = input.questionCount ?? row.config?.questionCount;
    const rawProfile = input.difficultyProfile ?? row.config?.difficultyProfile;
    let vivaCfg;
    try { vivaCfg = normalizeVivaConfig({ questionCount: rawCount, difficultyProfile: rawProfile }, { evidenceLimited }); }
    catch (err) { requireViva(false, err.status || 400, err.code || 'INVALID_VIVA_CONFIG', err.message); }
    const isCustomConfig = !evidenceLimited && (vivaCfg.questionCount !== DEFAULT_QUESTIONS || vivaCfg.difficultyProfile !== DEFAULT_PROFILE);
    const dynamicEnabled = env?.CODEDNA_DYNAMIC_VIVA !== 'disabled';
    const allowDynamic = Boolean(dynamicEnabled && authorized && (row.privacy.automatic || input.dynamic === true) && input.dynamic !== false);
    if (allowDynamic) {
      const assessmentRow = await V3Assessment.findOne({ owner: row.owner, project: job._id, snapshotId: row.snapshotId, rubricVersion: RUBRIC }).lean();
      const projectKnowledge = await resolveProjectKnowledge(V3Assessment, job, assessmentRow);
      const contextBound = evidenceLimited ? limitedCatalogue(job, input.context || {}) : catalogue(job, input.context || {});
      const siblings = await Participant.find({
        owner: row.owner, project: job._id, snapshotId: row.snapshotId, _id: { $ne: row._id },
        $or: [{ 'plan.questions.topicTag': { $exists: true } }, { 'plan.questions.topicFamily': { $exists: true } }]
      }).sort({ createdAt: -1 }).limit(5).select('plan.questions.topicTag plan.questions.topicFamily plan.questions.questionText plan.questions.criterionId').lean();
      const priorTopics = siblings.flatMap((s) => (s.plan?.questions || []).map((q) => q.topicTag).filter(Boolean));
      const priorFamilies = [...new Set(siblings.flatMap((s) => (s.plan?.questions || []).map((q) => q.topicFamily || classifyTopicFamily(q.questionText, q.criterionId)).filter(Boolean)))];
      const preAuthGen = job?.automation?.authGeneration || 0;
      const dispatch = dispatchGuard.register(job._id);
      let dynamicResult = null;
      try {
        dynamicResult = await prepareDynamic(contextBound, projectKnowledge, provider, {
          authorized: true,
          privacyContext: planPrivacy,
          signal: dispatch.signal,
          ownerId: String(row.owner),
          fixtureHash: job?.source?.requestHash || job?.result?.sourceIdentity?.archiveHash || null,
          participantInitiated: false,
          priorTopics,
          priorFamilies,
          attemptSeed: String(row.attemptId || row._id),
          questionCount: vivaCfg.questionCount,
          difficultyProfile: vivaCfg.difficultyProfile
        });
      } finally {
        dispatch.release();
      }
      const postJob = await Job.findOne({ _id: job._id, owner: row.owner }).select('automation.consentRevoked automation.authGeneration').lean();
      if (dispatch.wasAbortedByRevocation() || postJob?.automation?.consentRevoked || (postJob?.automation?.authGeneration || 0) !== preAuthGen) {
        requireViva(false, 403, 'AUTHORIZATION_REVOKED', 'AI processing consent was withdrawn for this project.');
      }
      if (dynamicResult && !dynamicResult.failed) {
        const planWithCfg = {
          ...dynamicResult,
          config: vivaCfg,
          limitations: [
            ...(dynamicResult.limitations || []),
            ...(vivaCfg.limitedScope && !evidenceLimited ? [vivaCfg.scopeNote] : [])
          ]
        };
        return await update(reserved, {
          phase: 'READY',
          config: vivaCfg,
          catalogue: contextBound,
          plan: planWithCfg,
          preparation: {
            origin: dynamicResult.origin,
            planOriginMode: 'DYNAMIC_INDEPENDENT',
            authorized,
            reused: false,
            dynamic: true,
            priorTopicsUsedCount: dynamicResult.priorTopicsUsedCount || 0,
            priorFamiliesUsedCount: dynamicResult.priorFamiliesUsedCount || 0,
            at: new Date()
          }
        }, { filter: { 'preparation.lease': lease, 'preparation.until': { $gt: new Date() } } });
      }
      const fallbackReason = dynamicResult?.validationReason || dynamicResult?.error || 'DYNAMIC_UNAVAILABLE';
      if (isCustomConfig) {
        const localVar = buildLocalVariablePlan(contextBound, vivaCfg);
        return await update(reserved, {
          phase: 'READY',
          config: vivaCfg,
          catalogue: contextBound,
          plan: {
            ...localVar,
            planOriginMode: 'DETERMINISTIC_LOCAL_FALLBACK',
            independentExam: false,
            dynamicFallbackReason: fallbackReason,
            limitations: [
              ...(localVar.limitations || []),
              `Independent dynamic question generation was unavailable (${fallbackReason}); this ${vivaCfg.questionCount}-question attempt uses deterministic local fallback questions (not AI-generated).`
            ]
          },
          preparation: {
            origin: localVar.origin,
            planOriginMode: 'DETERMINISTIC_LOCAL_FALLBACK',
            independentExam: false,
            authorized: false,
            reused: false,
            dynamicFallback: true,
            fallbackReason,
            at: new Date()
          }
        }, { filter: { 'preparation.lease': lease, 'preparation.until': { $gt: new Date() } } });
      }
      // Honest non-silent fallback: explicitly label reused cohort plans vs deterministic local fallbacks.
      const fallbackJob = await Job.findOne({ _id: job._id, owner: row.owner }).select('+vivaPlans').lean();
      const cachedKey = evidenceLimited ? 'limited_' + cohort : cohort;
      const hasVerifiedCohortPlan = Boolean(fallbackJob?.vivaPlans?.[cachedKey]?.plan?.version === PLAN_VERSION &&
        fallbackJob.vivaPlans[cachedKey].plan.origin !== 'LOCAL_EVIDENCE');
      const fallbackPrepared = await projectPlan(row, job, {
        context: input.context,
        authorized: false,
        cohort: hasVerifiedCohortPlan ? cohort : 'local',
        privacyContext: null,
        provider,
        assign: true,
        evidenceLimited
      });
      const planOriginMode = hasVerifiedCohortPlan ? 'REUSED_COHORT_PLAN' : 'DETERMINISTIC_LOCAL_FALLBACK';
      return await update(reserved, {
        phase: 'READY',
        config: vivaCfg,
        catalogue: fallbackPrepared.catalogue,
        plan: {
          ...fallbackPrepared.plan,
          planOriginMode,
          independentExam: false,
          dynamicFallbackReason: fallbackReason,
          limitations: [
            ...(fallbackPrepared.plan.limitations || []),
            hasVerifiedCohortPlan
              ? `Independent dynamic question generation was unavailable (${fallbackReason}); this attempt reuses the verified project cohort plan instead of an independently generated exam.`
              : `Independent dynamic question generation was unavailable (${fallbackReason}); this attempt uses deterministic local fallback questions (not AI-generated).`
          ]
        },
        preparation: {
          origin: fallbackPrepared.plan.origin,
          planOriginMode,
          independentExam: false,
          authorized: hasVerifiedCohortPlan,
          reused: fallbackPrepared.reused,
          dynamicFallback: true,
          fallbackReason,
          at: new Date()
        }
      }, { filter: { 'preparation.lease': lease, 'preparation.until': { $gt: new Date() } } });
    }
    if (isCustomConfig) {
      const contextBound = evidenceLimited ? limitedCatalogue(job, input.context || {}) : catalogue(job, input.context || {});
      const localVar = buildLocalVariablePlan(contextBound, vivaCfg);
      return await update(reserved, {
        phase: 'READY',
        config: vivaCfg,
        catalogue: contextBound,
        plan: { ...localVar, planOriginMode: 'DETERMINISTIC_LOCAL_FALLBACK' },
        preparation: { origin: localVar.origin, authorized: false, reused: false, at: new Date() }
      }, { filter: { 'preparation.lease': lease, 'preparation.until': { $gt: new Date() } } });
    }
    const prepared = await projectPlan(row, job, {context:input.context, authorized, cohort, privacyContext: planPrivacy, provider, assign:true, evidenceLimited});
    return await update(reserved, { phase: 'READY', config: vivaCfg, catalogue: prepared.catalogue, plan: prepared.plan,
      preparation: { origin: prepared.plan.origin, authorized, reused:prepared.reused, at: new Date() } },
    { filter: { 'preparation.lease': lease, 'preparation.until': { $gt: new Date() } } });
  } catch (error) {
    await Participant.updateOne(revisionFilter(reserved, { 'preparation.lease': lease }), {
      $set: { phase: 'PREPARATION_FAILED', preparation: { error: error.code || 'PLAN_UNAVAILABLE' } }, $inc: { revision: 1 }
    });
    throw error;
  }
}

async function useLocalPlan(row, revision, provider = sharedProvider) {
  assertPlanEditable(row, revision);
  requireViva([PLAN_VERSION, DYNAMIC_PLAN_VERSION].includes(row.plan?.version) &&
    ['GEMINI_GENERATED','GROQ_GENERATED','SYNTHETIC_GENERATED','LOCAL_MODEL_GENERATED','ANTIGRAVITY_HELIUM_GENERATED','ANTIGRAVITY_CLI_GENERATED'].includes(row.plan.origin),
    409,'PLAN_FROZEN','Use local wording before approving or issuing the first handoff.');
  const job = await ownedJob(row.owner,String(row.project));
  requireViva(job.result.snapshotId === row.snapshotId,409,'SNAPSHOT_CHANGED','The source snapshot has changed.');
  const evidenceLimited = row.privacy?.evidenceLimited === true;
  const vivaCfg = normalizeVivaConfig(row.config || { questionCount: row.plan?.questions?.length }, { evidenceLimited });
  const isCustomConfig = !evidenceLimited && (vivaCfg.questionCount !== DEFAULT_QUESTIONS || vivaCfg.difficultyProfile !== DEFAULT_PROFILE);
  const context = {purpose:row.catalogue.purpose, users:row.catalogue.users};
  const lockFilter = { phase: 'READY', planApprovedAt: { $exists: false } };
  if (isCustomConfig) {
    const contextBound = evidenceLimited ? limitedCatalogue(job, context) : catalogue(job, context);
    const localVar = buildLocalVariablePlan(contextBound, vivaCfg);
    return update(row, {
      config: vivaCfg,
      catalogue: contextBound,
      plan: { ...localVar, planOriginMode: 'DETERMINISTIC_LOCAL_FALLBACK' },
      preparation: { origin: localVar.origin, authorized: false, reused: false, at: new Date() }
    }, { filter: lockFilter });
  }
  const prepared = await projectPlan(row,job,{context,provider,authorized:false,privacyContext:null,evidenceLimited});
  return update(row,{plan:prepared.plan,catalogue:prepared.catalogue,
    preparation:{origin:prepared.plan.origin, authorized:false, reused:prepared.reused, at:new Date()}}, { filter: lockFilter });
}

function preflight(row, provider = sharedProvider, env = process.env) {
  const { enabled, remaining, busy } = provider.capacity();
  const wanted = 2 * (questionTotal(row) + FOLLOWUPS);
  const candidatePrivacy = { ...row.privacy, participantAllowed: true, participantAt: null };
  const permitted = ['SYNTHETIC_TEST', 'AUTHORIZED_EVALUATION'].includes(row.privacy.mode) &&
    answerPermission({ ...row, privacy: candidatePrivacy }, env);
  const available = enabled && permitted && (row.privacy.deferEvaluation || !busy && remaining >= wanted);
  const mode = available
    ? (row.privacy.mode === 'SYNTHETIC_TEST' ? 'SYNTHETIC_PROVIDER_AVAILABLE' : 'AUTHORIZED_PROVIDER_AVAILABLE')
    : 'LOCAL_COLLECTION';
  return { mode, appRequestsRemaining: remaining,
    plannedProviderCalls: wanted, perAttemptRequestLimit: REQUEST_LIMIT, perAttemptTokenBudget: TOKEN_BUDGET };
}
async function issueHandoff(row, revision, capacity = 'LOCAL_COLLECTION', { approveAndFreeze = false } = {}) {
  requireViva(row.revision === revision && ['READY', 'HANDOFF_PENDING', 'PAUSED'].includes(row.phase), 409,
    'INVALID_STATE', 'Prepare, pause, or reload the session before creating a handoff.');
  requireViva(Array.isArray(row.plan?.questions) && row.plan.questions.length >= MIN_QUESTIONS, 409,
    'INVALID_STATE', 'Prepare the examination plan before issuing a handoff.');
  if (row.phase === 'READY') {
    if (row.planApprovedAt) {
      if (row.planApprovedDigest) {
        requireViva(row.planApprovedDigest === row.plan.digest, 409, 'PLAN_DIGEST_MISMATCH',
          'The examination plan changed after approval. Reload and review before issuing a handoff.');
      }
    } else {
      requireViva(approveAndFreeze === true, 409, 'PLAN_APPROVAL_REQUIRED',
        'Approve and freeze the examination plan before issuing a handoff code, or use explicit approve-and-handoff confirmation.');
    }
  }
  const code = secret(12);
  const approvalStamp = row.planApprovedAt ? {} : {
    planApprovedAt: new Date(),
    planApprovedBy: row.owner,
    planApprovedDigest: row.plan.digest,
    planApprovedRevision: row.revision
  };
  const saved = await update(row, { ...approvalStamp, phase: 'HANDOFF_PENDING', handoffHash: hash(code), handoffUntil: new Date(Date.now() + HANDOFF_MS),
    'privacy.handoffMode': capacity }, { unset: { sessionHash: '', sessionUntil: '' } });
  return { code, revision: saved.revision, expiresAt: saved.handoffUntil, planApprovedAt: saved.planApprovedAt, planApprovedDigest: saved.planApprovedDigest || row.plan.digest };
}

async function activate(code) {
  requireViva(typeof code === 'string' && CODE_PATTERN.test(code), 401, 'INVALID_HANDOFF', 'This handoff code is invalid or expired.');
  const token = secret();
  const row = await Participant.findOneAndUpdate({ handoffHash: hash(code), handoffUntil: { $gt: new Date() }, phase: 'HANDOFF_PENDING' },
    { $set: { phase: 'INTRO', sessionHash: hash(token), sessionUntil: new Date(Date.now() + SESSION_MS) },
      $unset: { handoffHash: 1, handoffUntil: 1 }, $inc: { revision: 1 } }, { new: true }).lean();
  requireViva(row, 401, 'INVALID_HANDOFF', 'This handoff code is invalid or expired.');
  return { row, token };
}
async function authenticate(token) {
  requireViva(typeof token === 'string' && SECRET_PATTERN.test(token), 401, 'INVALID_SESSION', 'This participant session is unavailable or expired.');
  const row = await Participant.findOne({ sessionHash: hash(token), sessionUntil: { $gt: new Date() },
    phase: { $in: ['INTRO', 'ACTIVE', 'ASSESSING', 'AWAITING_COMPLETION'] } }).select('+sessionHash').lean();
  requireViva(row, 401, 'INVALID_SESSION', 'This participant session is unavailable or expired.');
  return row;
}

const questionTotal = (row) => row?.plan?.questions?.length || (row?.privacy?.evidenceLimited ? 5 : CORE_COUNT);

function publicState(row, provider = sharedProvider) {
  const question = row.plan?.questions[row.cursor];
  const visible = row.phase === 'ACTIVE' && question;
  const providerConsentOffered = PROVIDER_MODES.has(row.privacy.handoffMode);
  const cfg = provider.config();
  const providerConsentMode = row.privacy.handoffMode === 'AUTHORIZED_PROVIDER_AVAILABLE'
    ? (cfg.provider === 'local-llm' ? 'LOCAL_MODEL' : cfg.provider === 'groq' ? 'AUTHORIZED_GROQ' : 'PAID_GEMINI')
    : row.privacy.handoffMode === 'SYNTHETIC_PROVIDER_AVAILABLE' ? 'SYNTHETIC_TEST' : 'LOCAL_ONLY';
  const total = questionTotal(row);
  return {
    phase: row.phase, progress: Math.min(row.cursor, total), total,
    evidenceLimited: Boolean(row.privacy?.evidenceLimited || row.plan?.mode === 'EVIDENCE_LIMITED'),
    draftScope: row.project && row._id ? hash('draft:' + String(row.project) + ':' + String(row._id)).slice(0, 24) : null,
    question: visible ? {
      id: row.followup?.publicId || question.questionId, wording: row.followup?.wording || question.questionText,
      sequence: question.sequence, domain: question.criterionId, clarification: Boolean(row.followup)
    } : null,
    providerConsentOffered,
    providerConsentMode,
    pendingReview: row.answers.some((item) => item.state === 'PENDING_REVIEW')
  };
}
async function start(row, consent) {
  requireViva(row.phase === 'INTRO', 409, 'INVALID_STATE', 'This session has already started.');
  const allow = consent === true && PROVIDER_MODES.has(row.privacy.handoffMode);
  const total = questionTotal(row);
  return update(row, { phase: row.cursor >= total ? 'AWAITING_COMPLETION' : 'ACTIVE',
    'privacy.participantAllowed': allow, 'privacy.participantAt': new Date() });
}
const advance = (cursor, total = CORE_COUNT) => ({ cursor: cursor + 1, phase: cursor + 1 >= total ? 'AWAITING_COMPLETION' : 'ACTIVE' });

function providerAllowed(row, provider, env) {
  return PROVIDER_MODES.has(row.privacy.handoffMode) &&
    answerPermission(row, env) && provider.config().enabled;
}
const costOf = (...answers) => 3500 + answers.reduce((total, value) => total + Buffer.byteLength(value || '', 'utf8'), 0);

async function settle(row, index, evaluation, pendingReason, adaptive = true, batch = null, unusedReservation = 0) {
  const answer = row.answers[index];
  const question = row.plan.questions[answer.coreIndex];
  if (evaluation) {
    requireViva(
      evaluation.questionId === question.questionId && evaluation.criterionId === question.criterionId,
      409,
      'EVALUATION_IDENTITY_MISMATCH',
      'Assessment identity does not match the target viva question.'
    );
  }
  const clarification = adaptive && answer.kind === 'CORE' ? followup(question, evaluation, row.followupCount) : null;
  const total = questionTotal(row);
  const phase = adaptive ? clarification ? { phase: 'ACTIVE', followup: clarification, followupCount: row.followupCount + 1 }
    : { ...advance(row.cursor, total), followup: null } : {};
  const actual = evaluation?.totalConsumedTokens || batch?.diagnostics?.totalConsumedTokens || 0;
  const queue = batch ? {
    'evaluation.remaining': unusedReservation ? row.evaluation.remaining : row.evaluation.remaining.filter(id=>id!==batch.questionId),
    'evaluation.lastOutcome': evaluation ? 'VALIDATED' : unusedReservation ? null : pendingReason
  } : {};
  const detail = !evaluation && batch?.diagnostics?.validationDetail
    ? cleanLocal(String(batch.diagnostics.validationDetail)).slice(0, 140)
    : null;
  return update(row, {
    ...phase, ...queue, ['answers.' + index + '.assessment']: evaluation || null,
    ['answers.' + index + '.state']: evaluation ? 'ASSESSED' : 'PENDING_REVIEW',
    ['answers.' + index + '.pendingReason']: pendingReason || null,
    ['answers.' + index + '.pendingDetail']: detail
  }, { unset: { processing: '' }, filter: { 'processing.lease': row.processing.lease, 'processing.until': { $gt: new Date() },
    phase: row.phase }, inc: { 'budget.measuredTokens': actual, ...(unusedReservation ?
      { 'budget.requests': -2, 'budget.reservedTokens': -unusedReservation } : {}) } });
}

async function recover(row) {
  if (!row.processing || row.processing.until > new Date() || !['ASSESSING', 'SUBMITTED'].includes(row.phase)) return row;
  const index = row.processing.answerIndex;
  const adaptive = row.phase === 'ASSESSING';
  const total = questionTotal(row);
  return update(row, { ...(adaptive ? { ...advance(row.cursor, total), followup: null } : {}),
    ['answers.' + index + '.state']: 'PENDING_REVIEW', ['answers.' + index + '.pendingReason']: 'LEASE_EXPIRED'
  }, { unset: { processing: '' }, filter: { 'processing.lease': row.processing.lease } });
}

async function submit(row, { questionId, requestId, response, skip }, provider = sharedProvider, env = process.env) {
  const raw = skip ? '' : response.trim();
  requireViva(skip || text(raw, MAX_ANSWER), 400, 'INVALID_RESPONSE', 'Enter an answer or choose Skip.');
  const requestDigest = hash(JSON.stringify([questionId, skip, raw]));
  const prior = row.answers.find((item) => item.requestId === requestId);
  if (prior) {
    requireViva(prior.requestDigest === requestDigest, 409, 'REQUEST_REUSED', 'This submission key belongs to a different answer.');
    return row;
  }
  requireViva(row.phase === 'ACTIVE' && row.plan?.questions[row.cursor], 409, 'INVALID_STATE', 'Wait for the current question before submitting.');
  const question = row.plan.questions[row.cursor];
  const isFollow = Boolean(row.followup);
  requireViva((row.followup?.publicId || question.questionId) === questionId, 409, 'WRONG_QUESTION', 'Only the current question accepts an answer.');
  const previous = isFollow ? row.answers.find((item) => item.coreIndex === row.cursor && item.kind === 'CORE') : null;
  const reserveTokens = 2 * costOf(raw, previous?.text);
  const projectRevoked = await Job.exists({ _id: row.project, owner: row.owner, 'automation.consentRevoked': true });
  const externalAllowed = !skip && !projectRevoked && !question.manualGradingOnly && !question.teacherAuthored &&
    answerPermission(row, env) && (!isFollow || previous?.externalAllowed === true);
  const shouldAssess = externalAllowed && !row.privacy.deferEvaluation && providerAllowed(row, provider, env) &&
    row.budget.requests + 2 <= REQUEST_LIMIT && row.budget.reservedTokens + reserveTokens <= TOKEN_BUDGET;
  const immediate = skip && !isFollow ? skipped(question) : null;
  const manualOnly = !skip && (question.manualGradingOnly || question.teacherAuthored);
  const answer = { questionId, requestId, requestDigest, coreIndex: row.cursor, kind: isFollow ? 'FOLLOWUP' : 'CORE',
    text: raw, disposition: skip ? 'SKIPPED' : 'COMMITTED', at: new Date(), externalAllowed,
    state: shouldAssess ? 'PROCESSING' : immediate ? 'ASSESSED' : 'PENDING_REVIEW',
    assessment: immediate,
    pendingReason: shouldAssess || immediate ? null : skip ? 'CLARIFICATION_SKIPPED' : manualOnly ? (question.localExtension ? 'MANUAL_LOCAL_QUESTION' : 'MANUAL_TEACHER_QUESTION') : projectRevoked ? 'AUTHORIZATION_REVOKED' : row.privacy.deferEvaluation && externalAllowed ? 'SUBMITTED_EVALUATION_PENDING' : 'LOCAL_OR_BUDGET' };
  const lease = shouldAssess ? { lease: secret(16), until: new Date(Date.now() + leaseMsFor(provider, false)), answerIndex: row.answers.length } : null;
  let saved;
  const total = questionTotal(row);
  try {
    saved = await update(row, shouldAssess ? { phase: 'ASSESSING', processing: lease }
      : { ...advance(row.cursor, total), followup: null }, {
      filter: { sessionUntil: { $gt: new Date() }, phase: 'ACTIVE' }, extra: { $push: { answers: answer } },
      inc: shouldAssess ? { 'budget.requests': 2, 'budget.reservedTokens': reserveTokens } : {}
    });
  } catch (error) {
    const current = await Participant.findOne({ _id: row._id, sessionHash: row.sessionHash, sessionUntil: { $gt: new Date() } }).lean();
    if (current?.answers.some((item) => item.requestId === requestId && item.requestDigest === requestDigest) &&
        ['ACTIVE', 'ASSESSING', 'AWAITING_COMPLETION'].includes(current.phase)) return current;
    throw error;
  }
  if (!shouldAssess) return saved;
  let evaluation = null;
  let reason = null;
  const preJob = await Job.findOne({ _id: row.project, owner: row.owner }).select('automation').lean();
  const preAuthGen = preJob?.automation?.authGeneration || 0;
  const dispatch = dispatchGuard.register(row.project);
  try {
    if (preJob?.automation?.consentRevoked) {
      reason = 'AUTHORIZATION_REVOKED';
    } else {
      const assessmentRow = await V3Assessment.findOne({ _id: row.projectAssessment, owner: row.owner }).select('projectKnowledge artifacts.understanding').lean();
      const jobRow = await Job.findOne({ _id: row.project, owner: row.owner }).select('+result +quality').lean();
      const pk = jobRow ? await resolveProjectKnowledge(V3Assessment, jobRow, assessmentRow) : assessmentRow?.projectKnowledge || null;
      evaluation = await assess(provider, question, previous?.text || raw, isFollow ? raw : null, {
        ownerId: String(row.owner),
        signal: dispatch.signal,
        projectKnowledge: pk,
        privacyContext: { classification: row.privacy?.evidenceClass, consent: row.privacy?.participantAllowed === true, scope: 'VIVA_ANSWER' }
      });
      const postJob = await Job.findOne({ _id: row.project, owner: row.owner }).select('automation').lean();
      if (dispatch.wasAbortedByRevocation() || postJob?.automation?.consentRevoked || (postJob?.automation?.authGeneration || 0) !== preAuthGen) {
        evaluation = null;
        reason = 'AUTHORIZATION_REVOKED';
      }
    }
  } catch (error) {
    reason = dispatch.wasAbortedByRevocation()
      ? 'AUTHORIZATION_REVOKED'
      : (error.metadata?.validationReason || error.code || 'ASSESSMENT_UNAVAILABLE');
  } finally {
    dispatch.release();
  }
  return settle(saved, saved.answers.length - 1, evaluation, reason);
}

async function complete(row,provider = sharedProvider,env = process.env) {
  const total = questionTotal(row);
  requireViva(row.phase === 'AWAITING_COMPLETION' && row.cursor === total &&
    row.answers.filter((answer) => answer.kind === 'CORE').length === total, 409,
  'INCOMPLETE_ATTEMPT', 'Complete or explicitly skip all core questions before finishing.');
  const projectRevoked = await Job.exists({ _id: row.project, owner: row.owner, 'automation.consentRevoked': true });
  const evaluation = !projectRevoked && row.privacy.automatic && providerAllowed(row,provider,env)
    ? require('./evaluation').initialEvaluation(row) : null;
  return update(row, { phase:'SUBMITTED',completedAt:new Date(),...(evaluation && {evaluation}) },
    { unset:{sessionHash:'',sessionUntil:'',followup:'',processing:''} });
}
async function control(row, revision, action) {
  requireViva(row.revision === revision && !['APPROVED', 'CANCELLED', 'SUBMITTED'].includes(row.phase), 409,
    'INVALID_STATE', 'Reload this assessment before changing the session.');
  let cursor = row.cursor;
  const changes = { phase: action === 'CANCEL' ? 'CANCELLED' : 'PAUSED' };
  if (row.processing && row.phase === 'ASSESSING') {
    changes['answers.' + row.processing.answerIndex + '.state'] = 'PENDING_REVIEW';
    changes['answers.' + row.processing.answerIndex + '.pendingReason'] = 'EVALUATOR_INTERRUPTED';
    cursor++;
    changes.followup = null;
  }
  if (action === 'PAUSE') requireViva(['INTRO', 'ACTIVE', 'ASSESSING', 'AWAITING_COMPLETION', 'HANDOFF_PENDING'].includes(row.phase), 409,
    'INVALID_STATE', 'This phase does not support pausing.');
  return update(row, { ...changes, cursor }, { unset: { sessionHash: '', sessionUntil: '', handoffHash: '', handoffUntil: '', processing: '' } });
}

function domainStates(row) {
  return DOMAINS.map((criterionId) => {
    const questions = row.plan?.questions.filter((q) => q.criterionId === criterionId) || [];
    const grouped = questions.map((question) => row.answers.filter((answer) => answer.coreIndex === question.sequence - 1));
    const effective = grouped.map((responses) => {
      const [base, follow] = responses;
      if (!base || (follow && follow.state !== 'ASSESSED' && follow.disposition !== 'SKIPPED')) return null;
      return follow?.assessment || base.assessment || null;
    });
    const levels = effective.map((answer) => answer?.proposedLevel);
    const available = questions.length > 0 && levels.length === questions.length && levels.every(level);
    const allEqual = available && levels.every((lv) => lv === levels[0]);
    const proposedLevel = allEqual ? levels[0] : null;
    const discrepancy = available && levels.length >= 2 && (Math.max(...levels) - Math.min(...levels)) >= 2;
    const latest = row.reviews.filter((review) => review.criterionId === criterionId).at(-1);
    return { criterionId, questionIds: questions.map((q) => q.questionId), levels, proposedLevel, discrepancy,
      status: level(latest?.level) ? 'APPROVED' : proposedLevel !== null ? 'PROVISIONAL' : available ? 'REVIEW_REQUIRED' : 'PENDING',
      approvedLevel: latest?.level ?? null, latestReview: latest || null };
  });
}
function approvedState(row, domains) {
  if (row.privacy?.evidenceLimited || row.plan?.mode === 'EVIDENCE_LIMITED') return 'VIVA_PENDING';
  const expectedCount = questionTotal(row);
  const validCount = row.plan?.version === DYNAMIC_PLAN_VERSION
    ? (expectedCount >= MIN_QUESTIONS && expectedCount <= MAX_QUESTIONS)
    : expectedCount === CORE_COUNT;
  const valid = row.phase === 'APPROVED' && Boolean(row.approvedAt && row.completedAt) &&
    supports('rubric',row.rubricVersion) && supports('viva',row.policyVersion) && row.plan?.snapshotId === row.snapshotId &&
    validCount && row.answers.filter((answer) => answer.kind === 'CORE').length === expectedCount &&
    domains.every((item) => item.status === 'APPROVED');
  return valid ? 'VIVA_APPROVED' : 'VIVA_PENDING';
}
function evaluatorState(row, includeReview = false, provider = sharedProvider, env = process.env) {
  const evidenceLimited = Boolean(row.privacy?.evidenceLimited || row.plan?.mode === 'EVIDENCE_LIMITED');
  const domains = domainStates(row);
  const participantState = approvedState(row, domains);
  const du = participantState === 'VIVA_APPROVED' ? domains.map((item) => ({
    criterionId: item.criterionId, status: 'APPROVED', approvedLevel: item.approvedLevel, sufficiency: ELIGIBLE
  })) : [];
  const rawMarks = score({ rubricVersion: RUBRIC, criteria: [...row.pinnedQuality.criteria, ...du], participantState });
  const marks = evidenceLimited
    ? { ...rawMarks, standardizedEligible: false, projectQuality: { ...rawMarks.projectQuality, subtotal: null }, developerUnderstanding: { ...rawMarks.developerUnderstanding, subtotal: null }, total: null }
    : { ...rawMarks, standardizedEligible: true };
  return {
    id: row._id, projectId: row.project, participantRegistration:row.participantRegistration, snapshotId: row.snapshotId, revision: row.revision, participantLabel: row.participantLabel,
    phase: row.phase, progress: row.cursor, totalQuestions: questionTotal(row), evidenceLimited, standardizedEligible: !evidenceLimited,
    config: row.config || { questionCount: questionTotal(row), difficultyProfile: DEFAULT_PROFILE, limitedScope: evidenceLimited || questionTotal(row) < DEFAULT_QUESTIONS, evidenceLimited },
    planApprovedAt: row.planApprovedAt || null,
    planApprovedDigest: row.planApprovedDigest || null,
    planApprovedRevision: row.planApprovedRevision ?? null,
    planFrozen: Boolean(row.planApprovedAt || row.phase !== 'READY'),
    supplementaryQuestions: row.supplementaryQuestions || [],
    planOrigin: row.plan?.origin ?? null, participantState,
    qualityRevision: row.pinnedQuality.revision, marks,
    domains, automatic:row.privacy.automatic===true, ...(includeReview ? require('./synthesis').summary(row,domains,provider,env) : {}), preflight: preflight(row, provider, env), privacy: { mode: row.privacy.mode, evidenceClass: row.privacy.evidenceClass,
      participantAllowed: row.privacy.participantAllowed, handoffMode: row.privacy.handoffMode, evidenceLimited,
      answerUnavailabilityReason: answerUnavailabilityReason(row, env) },
    ...(includeReview ? { plan: row.plan, catalogue: row.catalogue, answers: row.answers.map(({ requestId, requestDigest, ...answer }) => answer),
      reviews: row.reviews, budget: row.budget, preparation: row.preparation?.error || null,
      planReused: row.preparation?.reused === true,
      dynamicPlan: row.plan?.version === DYNAMIC_PLAN_VERSION,
      planOriginMode: row.plan?.planOriginMode || row.preparation?.planOriginMode || (row.plan?.version === DYNAMIC_PLAN_VERSION ? 'DYNAMIC_INDEPENDENT' : row.plan?.origin === 'LOCAL_EVIDENCE' ? 'DETERMINISTIC_LOCAL_FALLBACK' : 'REUSED_COHORT_PLAN'),
      planFallbackReason: row.plan?.dynamicFallbackReason || row.preparation?.fallbackReason || null,
      holisticReview: row.holisticReview || null } : {})
  };
}
async function review(row, revision, criterionId, decision) {
  requireViva(row.phase === 'SUBMITTED' && row.revision === revision && row.reviews.length < REVIEW_LIMIT && !row.processing,
    409, 'REVIEW_CONFLICT', 'Reload the submitted attempt before reviewing it.');
  const domain = domainStates(row).find((entry) => entry.criterionId === criterionId);
  requireViva(domain, 404, 'DOMAIN_NOT_FOUND', 'Developer-understanding domain not found.');
  const { action, reason, questionIds } = decision;
  let approved = null;
  if (action === 'CONFIRM') {
    requireViva(level(domain.proposedLevel), 422, 'NO_RECOMMENDATION', 'An unresolved domain needs evaluator adjudication.');
    approved = domain.proposedLevel;
  } else if (action === 'CORRECT') {
    const involved = new Set(questionIds);
    const complete = domain.questionIds.every((qid) => involved.has(qid) && row.answers.some((answer) => answer.kind === 'CORE' &&
      answer.questionId === qid && ['COMMITTED', 'SKIPPED'].includes(answer.disposition)));
    requireViva(complete && involved.size === domain.questionIds.length && domain.questionIds.length > 0 && text(reason, 500, 16) && level(decision.level), 422,
      'REVIEW_EVIDENCE_REQUIRED', 'Review every core answer for this domain and record why the selected anchor applies.');
    const allSkipped = domain.questionIds.every((qid) => row.answers.find((answer) => answer.questionId === qid && answer.kind === 'CORE')?.disposition === 'SKIPPED');
    requireViva(!allSkipped || decision.level === 0, 422, 'REVIEW_EVIDENCE_REQUIRED', 'Skipped answers do not support a positive level.');
    approved = decision.level;
  } else requireViva(action === 'UNRESOLVED' && text(reason, 500, 16), 400, 'REVIEW_REASON_REQUIRED', 'Explain why the domain remains unresolved.');
  const entry = { criterionId, level: approved, action, reason: reason ? cleanLocal(reason) : null,
    evidenceType: action === 'CORRECT' ? 'HUMAN_REVIEW' : null, questionIds: domain.questionIds, actor: row.owner, at: new Date() };
  return update(row, {}, { extra: { $push: { reviews: entry } } });
}

async function adopt(row, revision) {
  requireViva(['SUBMITTED','APPROVED'].includes(row.phase) && !row.issuedReportCount && row.revision === revision && row.reviews.length < REVIEW_LIMIT, 409, 'INVALID_STATE', 'Reload this assessment. Quality can be adopted before report issuance.');
  const [job, current] = await Promise.all([
    ownedJob(row.owner, String(row.project)),
    V3Assessment.findOne({ _id: row.projectAssessment, owner: row.owner, snapshotId: row.snapshotId, rubricVersion: RUBRIC }).lean()
  ]);
  requireViva(current && job.result.snapshotId === row.snapshotId, 422, 'SNAPSHOT_CHANGED', 'No compatible quality revision is available.');
  const pin = qualityPin(current, job);
  requireViva(pin.digest !== row.pinnedQuality.digest,409,'QUALITY_UNCHANGED','This exact quality revision is already pinned.');
  requireViva(row.phase !== 'APPROVED' || pin.criteria.every(c=>level(c.approvedLevel)),422,'QUALITY_PENDING','Approve all five quality criteria before adoption.');
  await retainQuality(pin,job);
  return update(row, { pinnedQuality:pin }, {extra:{$push:{reviews:{action:'ADOPT_QUALITY',actor:row.owner,at:new Date(),
    fromRevision:row.pinnedQuality.revision,fromDigest:row.pinnedQuality.digest || null,toRevision:pin.revision,toDigest:pin.digest}}} });
}
async function finalize(row, revision) {
  const expectedCount = questionTotal(row);
  const validCount = row.plan?.version === DYNAMIC_PLAN_VERSION
    ? (expectedCount >= MIN_QUESTIONS && expectedCount <= MAX_QUESTIONS)
    : expectedCount === CORE_COUNT;
  requireViva(row.phase === 'SUBMITTED' && row.revision === revision && row.completedAt && !row.processing &&
    row.plan?.snapshotId === row.snapshotId && validCount &&
    row.answers.filter((item) => item.kind === 'CORE').length === expectedCount &&
    domainStates(row).every((item) => item.status === 'APPROVED'), 422, 'APPROVAL_PENDING',
  'Every domain must be reviewed before approving the viva.');
  requireViva(row.evaluation?.status !== 'QUEUED',409,'EVALUATION_RUNNING','Wait for semantic evaluation to finish.');
  return update(row, { phase: 'APPROVED', approvedAt: new Date() });
}

function vivaConfirmations(row) {
  requireViva(['SUBMITTED','APPROVED'].includes(row.phase) && row.completedAt && !row.processing &&
    row.evaluation?.status!=='QUEUED',409,'VIVA_PENDING','Wait until the viva and its assessment have finished.');
  return domainStates(row).filter(item=>item.status!=='APPROVED').map(item=>{
    requireViva(level(item.proposedLevel) && item.latestReview?.action!=='UNRESOLVED',422,'VIVA_REVIEW_REQUIRED',
      'Review the viva domains that need an evaluator decision.');
    return {criterionId:item.criterionId,level:item.proposedLevel,action:'CONFIRM',reason:null,
      evidenceType:null,questionIds:item.questionIds,actor:row.owner,at:new Date()};
  });
}

async function approveCombined(row,job,current,confirmations) {
  const pin=qualityPin(current,job);
  const reviews=[...confirmations];
  if (pin.digest!==row.pinnedQuality.digest) reviews.push({action:'ADOPT_QUALITY',actor:row.owner,at:new Date(),
    fromRevision:row.pinnedQuality.revision,fromDigest:row.pinnedQuality.digest || null,toRevision:pin.revision,toDigest:pin.digest});
  requireViva(row.reviews.length+reviews.length<=REVIEW_LIMIT,409,'REVIEW_LIMIT','This assessment reached its review limit.');
  const fields={phase:'APPROVED',approvedAt:row.approvedAt || new Date(),pinnedQuality:pin};
  const candidate={...row,...fields,reviews:[...row.reviews,...reviews]};
  requireViva(require('../Reports/assessment').inspect(candidate,job).status==='READY',422,'EVIDENCE_CONFLICT',
    'The required assessment evidence could not be verified.');
  if (row.phase==='APPROVED' && !reviews.length) return row;
  await retainQuality(pin,job);
  return update(row,fields,{extra:{$push:{reviews:{$each:reviews}}}});
}

async function retry(row, revision, questionId, provider = sharedProvider, env = process.env, batch = false) {
  const projectRevoked = await Job.exists({ _id: row.project, owner: row.owner, 'automation.consentRevoked': true });
  requireViva(!projectRevoked, 403, 'AUTHORIZATION_REVOKED', 'AI processing consent was withdrawn for this project. Manual review remains active.');
  requireViva(row.phase === 'SUBMITTED' && row.revision === revision && !row.processing && (batch || row.evaluation?.status !== 'QUEUED') && providerAllowed(row, provider, env) &&
    row.reviews.length < REVIEW_LIMIT,
    409, 'RETRY_UNAVAILABLE', 'Automatic evaluation requires authorized or synthetic processing consent and an available AI provider.');
  const index = row.answers.findIndex((answer) => answer.questionId === questionId && answer.state === 'PENDING_REVIEW' &&
    answer.disposition === 'COMMITTED' && answer.externalAllowed === true);
  requireViva(index >= 0, 422, 'ANSWER_NOT_PENDING', 'There is no eligible pending answer.');
  const answer = row.answers[index];
  const original = answer.kind === 'FOLLOWUP' ? row.answers.find((item) => item.coreIndex === answer.coreIndex && item.kind === 'CORE') : null;
  const reserveTokens = 2 * costOf(answer.text, original?.text);
  requireViva(row.budget.requests + 2 <= REQUEST_LIMIT && row.budget.reservedTokens + reserveTokens <= TOKEN_BUDGET, 429,
    'SESSION_BUDGET_EXCEEDED', 'This session has reached its provider budget. Evaluator review remains available.');
  const binding = batch ? { attemptId:row.attemptId,snapshotId:row.snapshotId,planDigest:row.plan.digest,
    responseDigest:answer.requestDigest,originalDigest:original?.requestDigest || null,
    rubricVersion:row.rubricVersion,answerContract:'codedna.semantic-evaluation/1' } : null;
  const preRetryJob = await Job.findOne({ _id: row.project, owner: row.owner }).select('automation').lean();
  const preRetryGen = preRetryJob?.automation?.authGeneration || 0;
  const reserved = await update(row, { processing: { lease: secret(16), until: new Date(Date.now() + leaseMsFor(provider, false)), answerIndex: index },
    ['answers.' + index + '.state']: 'PROCESSING' },
  { inc: { 'budget.requests': 2, 'budget.reservedTokens': reserveTokens }, extra: batch ? {} : { $push: { reviews: {
    criterionId: row.plan.questions[answer.coreIndex].criterionId, level: null, action: 'REASSESSMENT_REQUESTED',
    questionIds: [answer.questionId], actor: row.owner, at: new Date()
  } } } });
  let evaluation = null;
  let reason = null;
  let diagnostics = null;
  const dispatch = dispatchGuard.register(row.project);
  try {
    const dispatchCheck = await Job.findOne({ _id: row.project, owner: row.owner }).select('automation').lean();
    if (dispatchCheck?.automation?.consentRevoked || (dispatchCheck?.automation?.authGeneration || 0) !== preRetryGen) {
      reason = 'AUTHORIZATION_REVOKED';
    } else {
      const assessmentRow = await V3Assessment.findOne({ _id: row.projectAssessment, owner: row.owner }).select('projectKnowledge artifacts.understanding').lean();
      const jobRow = await Job.findOne({ _id: row.project, owner: row.owner }).select('+result +quality').lean();
      const pk = jobRow ? await resolveProjectKnowledge(V3Assessment, jobRow, assessmentRow) : assessmentRow?.projectKnowledge || null;
      evaluation = await assess(provider, row.plan.questions[answer.coreIndex], original?.text || answer.text, original ? answer.text : null, {
        ownerId: String(row.owner),
        postSubmission: true,
        signal: dispatch.signal,
        projectKnowledge: pk,
        privacyContext: { classification: row.privacy?.evidenceClass, consent: row.privacy?.participantAllowed === true, scope: 'VIVA_ANSWER' }
      });
      const postRetryJob = await Job.findOne({ _id: row.project, owner: row.owner }).select('automation').lean();
      if (dispatch.wasAbortedByRevocation() || postRetryJob?.automation?.consentRevoked || (postRetryJob?.automation?.authGeneration || 0) !== preRetryGen) {
        evaluation = null;
        reason = 'AUTHORIZATION_REVOKED';
      }
    }
  } catch (error) {
    reason = dispatch.wasAbortedByRevocation()
      ? 'AUTHORIZATION_REVOKED'
      : (error.metadata?.validationReason || error.code || 'ASSESSMENT_UNAVAILABLE');
    diagnostics = error.metadata;
  } finally {
    dispatch.release();
  }
  return settle(reserved, index, evaluation && binding ? {...evaluation,binding} : evaluation, reason, false,
    batch ? {questionId,diagnostics} : null,
    reason==='PROVIDER_BUSY' && !diagnostics?.attempts ? reserveTokens : 0);
}

function answerDigestFor(row) {
  const core = (row?.answers || []).map((a) => [a.questionId, a.kind, a.disposition, a.requestDigest || '', a.assessment?.proposedLevel ?? null]);
  return hash(JSON.stringify([row?.attemptId || '', row?.plan?.digest || '', core]));
}

async function refreshHolisticReview(row, provider = sharedProvider, env = process.env, { scheduledAttempt = null } = {}) {
  requireViva(['SUBMITTED', 'APPROVED'].includes(row.phase), 409, 'INVALID_STATE', 'Holistic review is available once the viva is submitted.');
  const expectedDigest = answerDigestFor(row);
  const [job, assessmentRow] = await Promise.all([
    ownedJob(row.owner, String(row.project)),
    V3Assessment.findOne({ _id: row.projectAssessment, owner: row.owner }).select('projectKnowledge artifacts.understanding').lean()
  ]);
  const pk = await resolveProjectKnowledge(V3Assessment, job, assessmentRow);
  const domains = domainStates(row);
  const allowExternal = Boolean(providerAllowed(row, provider, env) && !job?.automation?.consentRevoked);
  const holistic = await generateHolisticReview(row, domains, pk, provider, {
    allowExternal,
    privacyContext: allowExternal ? { classification: row.privacy?.evidenceClass, consent: row.privacy?.participantAllowed === true, scope: 'VIVA_ANSWER' } : null,
    ownerId: String(row.owner),
    fixtureHash: job?.source?.requestHash || job?.result?.sourceIdentity?.archiveHash || null
  });
  const origin = holistic?.provenance?.origin || 'DETERMINISTIC_SOURCE';
  const status = !allowExternal
    ? 'UNAVAILABLE'
    : ['GEMINI_VALIDATED', 'GROQ_VALIDATED', 'LOCAL_MODEL_VALIDATED', 'ANTIGRAVITY_HELIUM_VALIDATED', 'SYNTHETIC_FIXTURE'].includes(origin)
      ? 'VALIDATED_AI'
      : 'DETERMINISTIC_FALLBACK';
  const enriched = {
    ...holistic,
    status,
    answerDigest: expectedDigest,
    boundRevision: row.revision,
    attemptCount: scheduledAttempt ?? ((row.holisticReview?.attemptCount || 0) + 1),
    provenance: { ...(holistic.provenance || {}), scoreMutated: false }
  };
  // Optimistic binding: refuse to overwrite if answers changed concurrently while synthesis was running.
  const latest = await Participant.findOne({ _id: row._id, owner: row.owner, attemptId: row.attemptId }).lean();
  requireViva(latest && answerDigestFor(latest) === expectedDigest, 409, 'STALE_HOLISTIC_REVIEW', 'Answers changed while holistic review was running.');
  return update(latest, { holisticReview: enriched });
}

function resequencePlan(plan, questions, extras = {}) {
  const reseq = questions.map((q, idx) => ({ ...q, sequence: idx + 1 }));
  return {
    ...plan,
    ...extras,
    version: reseq.length !== CORE_COUNT || reseq.some((q) => q.teacherAuthored || q.manualGradingOnly) ? DYNAMIC_PLAN_VERSION : plan.version,
    questions: reseq,
    digest: hash(JSON.stringify(reseq))
  };
}

function assertPlanEditable(row, revision) {
  requireViva(row.revision === revision, 409, 'REVISION_CONFLICT', 'Reload before modifying the examination plan.');
  requireViva(row.phase === 'READY' && !row.planApprovedAt && Array.isArray(row.plan?.questions), 409, 'PLAN_FROZEN',
    'The examination plan is frozen once approved or after a handoff is issued.');
}

async function editPlanQuestion(row, revision, questionId, { questionText, gradingGuidance, difficulty } = {}) {
  assertPlanEditable(row, revision);
  const idx = row.plan.questions.findIndex((q) => q.questionId === questionId);
  requireViva(idx >= 0, 404, 'QUESTION_NOT_FOUND', 'Question not found in this examination plan.');
  const cleanText = cleanLocal(String(questionText || '')).trim();
  requireViva(text(cleanText, 250, 12), 400, 'INVALID_QUESTION', 'Enter a clear question (12 to 250 characters).');
  const prev = row.plan.questions[idx];
  const guidance = gradingGuidance !== undefined ? cleanLocal(String(gradingGuidance || '')).trim().slice(0, 240) : '';
  // Substantial edits clear unrelated AI grading criteria & source citations so manual review stays honest.
  const updated = {
    ...prev,
    questionText: cleanText,
    difficulty: ['FOUNDATIONAL', 'APPLIED', 'ANALYTICAL', 'BASIC', 'PRACTICAL'].includes(difficulty) ? difficulty : prev.difficulty,
    originalQuestionText: prev.originalQuestionText || prev.questionText,
    editedAt: new Date().toISOString(),
    manualGradingOnly: true,
    evidenceIds: [],
    featureId: prev.teacherAuthored ? null : prev.featureId,
    concepts: [{
      id: 'teacher_criterion',
      description: guidance || 'Assessed manually by the evaluator against the revised question.',
      alternatives: [],
      evidenceIds: [],
      essential: true
    }],
    anchors: [
      'Shows no relevant understanding of the question.',
      'Identifies an isolated point related to the question.',
      'Explains a relevant part with an important gap.',
      'Explains the main idea with a limited omission.',
      guidance || 'Demonstrates clear, accurate understanding matching the evaluator question.'
    ]
  };
  const nextQs = [...row.plan.questions];
  nextQs[idx] = updated;
  return update(row, { plan: resequencePlan(row.plan, nextQs, { teacherEdited: true }) }, { filter: { phase: 'READY', planApprovedAt: { $exists: false } } });
}

async function addTeacherQuestion(row, revision, { criterionId, questionText, difficulty = 'FOUNDATIONAL', gradingGuidance = '' } = {}) {
  assertPlanEditable(row, revision);
  requireViva(DOMAINS.includes(criterionId), 400, 'INVALID_DOMAIN', 'Choose a supported competency domain (DU-01..DU-05).');
  requireViva(row.plan.questions.length < MAX_QUESTIONS, 409, 'MAX_QUESTIONS_REACHED', `A viva plan can contain at most ${MAX_QUESTIONS} questions.`);
  const cleanText = cleanLocal(String(questionText || '')).trim();
  requireViva(text(cleanText, 250, 12), 400, 'INVALID_QUESTION', 'Enter a clear question (12 to 250 characters).');
  const guidance = cleanLocal(String(gradingGuidance || '')).trim().slice(0, 240);
  const qid = 'vq_' + hash(['teacher', row.attemptId, Date.now(), criterionId, cleanText].join(':')).slice(0, 24);
  const entry = {
    questionId: qid,
    sequence: row.plan.questions.length + 1,
    criterionId,
    difficulty: ['FOUNDATIONAL', 'APPLIED', 'ANALYTICAL'].includes(difficulty) ? difficulty : 'FOUNDATIONAL',
    intent: 'teacher-authored-' + criterionId.toLowerCase(),
    objective: 'Teacher-authored competency check',
    questionText: cleanText,
    featureId: null,
    evidenceIds: [], // Never invent source evidence for teacher-authored questions.
    teacherAuthored: true,
    manualGradingOnly: true,
    followUpEligible: false,
    concepts: [{
      id: 'teacher_criterion',
      description: guidance || 'Assessed manually by the evaluator.',
      alternatives: [],
      evidenceIds: [],
      essential: true
    }],
    anchors: [
      'Shows no relevant understanding of the question.',
      'Identifies an isolated point related to the question.',
      'Explains a relevant part with an important gap.',
      'Explains the main idea with a limited omission.',
      guidance || 'Demonstrates clear, accurate understanding matching the teacher question.'
    ]
  };
  const nextQs = [...row.plan.questions, entry];
  const nextCfg = normalizeVivaConfig({ questionCount: nextQs.length, difficultyProfile: row.config?.difficultyProfile || DEFAULT_PROFILE }, { evidenceLimited: Boolean(row.privacy?.evidenceLimited) });
  return update(row, { config: nextCfg, plan: resequencePlan(row.plan, nextQs, { teacherEdited: true }) }, { filter: { phase: 'READY', planApprovedAt: { $exists: false } } });
}

async function removePlanQuestion(row, revision, questionId) {
  assertPlanEditable(row, revision);
  requireViva(row.plan.questions.length > MIN_QUESTIONS, 409, 'MIN_QUESTIONS_REQUIRED', `A viva plan needs at least ${MIN_QUESTIONS} questions.`);
  const target = row.plan.questions.find((q) => q.questionId === questionId);
  requireViva(target, 404, 'QUESTION_NOT_FOUND', 'Question not found in this examination plan.');
  const sameDomainCount = row.plan.questions.filter((q) => q.criterionId === target.criterionId).length;
  requireViva(sameDomainCount > 1, 409, 'DOMAIN_COVERAGE_REQUIRED', `Keep at least one question in ${target.criterionId}.`);
  const nextQs = row.plan.questions.filter((q) => q.questionId !== questionId);
  const nextCfg = normalizeVivaConfig({ questionCount: nextQs.length, difficultyProfile: row.config?.difficultyProfile || DEFAULT_PROFILE }, { evidenceLimited: Boolean(row.privacy?.evidenceLimited) });
  return update(row, { config: nextCfg, plan: resequencePlan(row.plan, nextQs, { teacherEdited: true }) }, { filter: { phase: 'READY', planApprovedAt: { $exists: false } } });
}

async function approvePlan(row, revision) {
  requireViva(row.revision === revision, 409, 'REVISION_CONFLICT', 'Reload before approving the examination plan.');
  requireViva(row.phase === 'READY' && Array.isArray(row.plan?.questions) && row.plan.questions.length >= MIN_QUESTIONS, 409, 'INVALID_STATE', 'Prepare the examination plan before approving it.');
  if (row.planApprovedAt) return row;
  return update(
    row,
    {
      planApprovedAt: new Date(),
      planApprovedBy: row.owner,
      planApprovedDigest: row.plan.digest,
      planApprovedRevision: row.revision
    },
    { filter: { phase: 'READY', planApprovedAt: { $exists: false } } }
  );
}

async function addSupplementaryQuestion(row, revision, { criterionId, questionText, responseText = '', note = '' } = {}) {
  requireViva(row.revision === revision, 409, 'REVISION_CONFLICT', 'Reload before adding a supplementary question.');
  requireViva(['ACTIVE', 'PAUSED', 'AWAITING_COMPLETION', 'SUBMITTED'].includes(row.phase), 409, 'INVALID_STATE',
    'Supplementary questions can be recorded during or after the viva before final approval.');
  requireViva(DOMAINS.includes(criterionId), 400, 'INVALID_DOMAIN', 'Choose a supported competency domain (DU-01..DU-05).');
  requireViva((row.supplementaryQuestions || []).length < 20, 409, 'SUPPLEMENTARY_LIMIT', 'Maximum of 20 supplementary questions recorded per attempt.');
  const qText = cleanLocal(String(questionText || '')).trim();
  requireViva(text(qText, 300, 8), 400, 'INVALID_QUESTION', 'Enter the supplementary question (8 to 300 characters).');
  const rText = cleanLocal(String(responseText || '')).trim().slice(0, MAX_ANSWER);
  const nText = cleanLocal(String(note || '')).trim().slice(0, 400);
  const entry = {
    id: 'sq_' + hash(['supp', row.attemptId, Date.now(), criterionId, qText].join(':')).slice(0, 16),
    criterionId,
    questionText: qText,
    responseText: rText,
    note: nText,
    manualOnly: true,
    increasesMaxMarks: false,
    actor: row.owner,
    at: new Date()
  };
  return update(row, {}, { extra: { $push: { supplementaryQuestions: entry } } });
}

module.exports = { COOKIE, owned, ownedJob, create, preparePlan, useLocalPlan, issueHandoff, activate, authenticate, publicState, start, submit, settle, recover,
  complete, control, preflight, evaluatorState, review, adopt, finalize, vivaConfirmations, approveCombined, retry, domainStates, update, providerAllowed, refreshHolisticReview, answerDigestFor,
  editPlanQuestion, addTeacherQuestion, removePlanQuestion, approvePlan, addSupplementaryQuestion };

