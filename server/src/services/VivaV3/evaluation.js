const Participant = require('../../models/V3ParticipantAssessment.model');
const Job = require('../../models/IntelligenceJob.model');
const lifecycle = require('./lifecycle');
const { hash, requireViva, syntheticEnabled, ordinaryAnswerEnabled } = require('./policy');

const SCHEMA = 'codedna.viva-evaluation/1';
const eligible = answer => answer.state === 'PENDING_REVIEW' && answer.externalAllowed && answer.disposition === 'COMMITTED';
const closedProvider = new Set([
  'RATE_LIMITED','AUTHENTICATION','INVALID_MODEL_OR_CONFIGURATION','PROVIDER_UNAVAILABLE',
  'PROVIDER_BUSY','DAILY_BUDGET','PROVIDER_DISABLED','BUDGET_STOP_TRIGGERED',
  'BUDGET_REQUEST_LIMIT','BUDGET_RETRY_LIMIT','BUDGET_TOKEN_LIMIT','BUDGET_COST_LIMIT',
  'UNAPPROVED_PAID_FALLBACK','UNAPPROVED_MODEL_SUBSTITUTION'
]);

function verify(row) {
  const plan = row.plan;
  return plan?.snapshotId === row.snapshotId && plan.digest === hash(JSON.stringify(plan.questions)) &&
    row.answers.every(answer => {
      const question = plan.questions[answer.coreIndex];
      return question && answer.questionId === question.questionId + (answer.kind==='FOLLOWUP'?'_c':'') &&
        answer.requestDigest === hash(JSON.stringify([answer.questionId, answer.disposition==='SKIPPED', answer.text || '']));
    });
}
function initialEvaluation(row) {
  const remaining=row.answers.filter(eligible).map(answer=>answer.questionId);
  return remaining.length && verify(row) ? {schema:SCHEMA,status:'QUEUED',remaining,total:remaining.length,
    startedAt:new Date(),planDigest:row.plan.digest,snapshotId:row.snapshotId} : null;
}

async function queue(row,revision,provider,env) {
  const projectRevoked = await Job.exists({ _id: row.project, owner: row.owner, 'automation.consentRevoked': true });
  requireViva(!projectRevoked, 403, 'AUTHORIZATION_REVOKED', 'AI processing consent was withdrawn for this project. Manual review remains active.');
  if (row.evaluation?.status==='QUEUED') return row;
  requireViva(row.phase==='SUBMITTED' && row.revision===revision && !row.processing,409,'EVALUATION_NOT_READY','Reload the submitted attempt before evaluation.');
  const remaining = row.answers.filter(eligible).map(answer=>answer.questionId);
  if (!remaining.length && row.evaluation) return row;
  requireViva(remaining.length && lifecycle.providerAllowed(row,provider,env),422,'EVALUATION_UNAVAILABLE',
    'Automatic evaluation requires eligible committed responses, participant consent, and an available authorized AI provider. Manual review remains available.');
  requireViva(verify(row),422,'EVIDENCE_CONFLICT','The saved plan and responses could not be verified.');
  const evaluation={schema:SCHEMA,status:'QUEUED',remaining,total:remaining.length,startedAt:new Date(),
    planDigest:row.plan.digest, snapshotId:row.snapshotId};
  try {return await lifecycle.update(row,{evaluation});}
  catch (error) {
    const newer=await Participant.findOne({_id:row._id,owner:row.owner,attemptId:row.attemptId}).lean();
    if (newer?.evaluation?.status==='QUEUED') return newer;
    throw error;
  }
}

const estimateAnswerTokens = (row, questionId) => {
  const answer = row.answers.find((item) => item.questionId === questionId && eligible(item));
  const original = answer?.kind === 'FOLLOWUP'
    ? row.answers.find((item) => item.coreIndex === answer.coreIndex && item.kind === 'CORE')
    : null;
  const answerBytes = Buffer.byteLength(answer?.text || '', 'utf8') + Buffer.byteLength(original?.text || '', 'utf8');
  return Math.min(4800, 1400 + Math.ceil(answerBytes / 4));
};

async function runPendingHolistic(provider, env) {
  const now = new Date();
  const pending = await Participant.findOne({
    phase: { $in: ['SUBMITTED', 'APPROVED'] },
    'holisticReview.status': 'PENDING',
    'holisticReview.nextAttemptAt': { $lte: now },
    $or: [{ processing: { $exists: false } }, { 'processing.until': { $lte: now } }]
  }).sort({ updatedAt: 1 }).lean();
  if (!pending) return false;
  const attempts = pending.holisticReview?.attemptCount || 0;
  const expectedDigest = lifecycle.answerDigestFor(pending);
  if (pending.holisticReview?.answerDigest && pending.holisticReview.answerDigest !== expectedDigest) {
    await lifecycle.update(pending, { 'holisticReview.status': 'UNAVAILABLE', 'holisticReview.reason': 'ANSWERS_CHANGED' });
    return true;
  }
  const canExternal = lifecycle.providerAllowed(pending, provider, env);
  if (canExternal && provider.capacity(2800).busy && attempts < 2) {
    await lifecycle.update(pending, {
      'holisticReview.attemptCount': attempts + 1,
      'holisticReview.nextAttemptAt': new Date(Date.now() + 18_000)
    });
    return true;
  }
  const refreshed = await lifecycle.refreshHolisticReview(pending, provider, env, { scheduledAttempt: attempts + 1 });
  // One bounded retry if upstream hit a brief cooldown on the first automatic attempt.
  if (canExternal && refreshed.holisticReview?.status === 'DETERMINISTIC_FALLBACK' && attempts < 1) {
    await lifecycle.update(refreshed, {
      'holisticReview.status': 'PENDING',
      'holisticReview.attemptCount': attempts + 1,
      'holisticReview.nextAttemptAt': new Date(Date.now() + 20_000)
    });
  }
  return true;
}

async function tick(provider, env=process.env) {
  const row = await Participant.findOne({ phase:'SUBMITTED', 'evaluation.status':'QUEUED',
    $or:[{processing:{$exists:false}},{'processing.until':{$lte:new Date()}}] }).sort({updatedAt:1}).lean();
  if (!row) {
    if (env?.CODEDNA_DYNAMIC_VIVA !== 'disabled' && env?.CODEDNA_HOLISTIC_REVIEW !== 'disabled') {
      return runPendingHolistic(provider, env);
    }
    return false;
  }
  const current=await lifecycle.recover(row);
  const stop = async (status,code) => lifecycle.update(current,
    {'evaluation.status':status,'evaluation.code':code,'evaluation.finishedAt':new Date()});
  if (!verify(current) || current.evaluation.planDigest!==current.plan.digest || current.evaluation.snapshotId!==current.snapshotId) {
    await stop('PARTIAL','EVIDENCE_CONFLICT');
    return true;
  }
  if (closedProvider.has(current.evaluation.lastOutcome) ||
      (typeof provider.experimentalBudget === 'function' && provider.experimentalBudget()?.stopped) ||
      !lifecycle.providerAllowed(current,provider,env)) {
    const budgetStop = typeof provider.experimentalBudget === 'function' ? provider.experimentalBudget()?.stopReason : null;
    await stop('PARTIAL', current.evaluation.lastOutcome || budgetStop || 'PROVIDER_DISABLED');
    return true;
  }
  const parentJob = await Job.findOne({ _id: current.project, owner: current.owner }).select('automation.consentRevoked').lean();
  if (parentJob?.automation?.consentRevoked) {
    await stop('PARTIAL', 'AUTHORIZATION_REVOKED');
    return true;
  }
  const next=current.evaluation.remaining.find(id=>current.answers.some(answer=>answer.questionId===id && eligible(answer)));
  if (!next) {
    const finalStatus = current.answers.some(eligible) ? 'PARTIAL' : 'COMPLETE';
    const finished = await stop(finalStatus, null);
    if (finalStatus === 'COMPLETE' && !finished.holisticReview && env?.CODEDNA_DYNAMIC_VIVA !== 'disabled' && env?.CODEDNA_HOLISTIC_REVIEW !== 'disabled') {
      const delayMs = provider.config?.()?.tier === 'free' ? 12_000 : 0;
      await lifecycle.update(finished, {
        holisticReview: {
          status: 'PENDING',
          attemptCount: 0,
          nextAttemptAt: new Date(Date.now() + delayMs),
          answerDigest: lifecycle.answerDigestFor(finished),
          boundRevision: finished.revision + 1,
          provenance: { agentId: 'codedna-evaluator', origin: 'PENDING', scoreMutated: false }
        }
      });
    }
    return true;
  }
  const estTokens = estimateAnswerTokens(current, next);
  // Delay dispatch while the shared provider is cooling down, saturated by TPM/RPM, or at concurrency capacity.
  if (provider.capacity(estTokens).busy) return false;
  try {await lifecycle.retry(current,current.revision,next,provider,env,true);}
  catch(error) {
    if (['SESSION_BUDGET_EXCEEDED','RETRY_UNAVAILABLE'].includes(error.code)) await stop('PARTIAL',error.code);
    else throw error;
  }
  return true;
}

let evalTimer = null;
function start(provider,env=process.env) {
  if (evalTimer) return;
  let running=false;
  let lastFreeDispatchAt=0;
  evalTimer=setInterval(async()=>{
    if (running || Participant.db.readyState!==1) return;
    if (!syntheticEnabled(env) && !ordinaryAnswerEnabled(env)) return;
    const cfg = provider.config();
    if (!cfg.enabled) return;
    if (cfg.tier==='free' && Date.now()-lastFreeDispatchAt<3500) return;
    running=true;
    try {
      const processed = await tick(provider,env);
      if (processed && provider.config().tier==='free') lastFreeDispatchAt=Date.now();
    }
    catch(error) {
      if(error.code!=='REVISION_CONFLICT') require('../../utils/logger').warn('Viva evaluation will retry its queue check.');
    } finally {running=false;}
  },1000);
  evalTimer.unref();
}

function stop() {
  if (evalTimer) {
    clearInterval(evalTimer);
    evalTimer = null;
  }
}

module.exports={queue,tick,start,stop,initialEvaluation,estimateAnswerTokens};
