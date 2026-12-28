const Job = require('../../models/IntelligenceJob.model');
const { randomUUID } = require('node:crypto');
const { provider: sharedProvider } = require('../providers/gemini');
const { findOrCreate, makeReasoningService, publicRecord } = require('./assessment');
const { classification } = require('./automationPolicy');
const { ELIGIBLE } = require('../AssessmentRubric/evidence');

// Consolidated upload-time pipeline: deterministic AST + 19 quality rules run locally,
// followed by ONE comprehensive project-understanding call. Cohort viva plan generation,
// duplicate project/quality summaries, and per-criterion PQ calls are deferred so uploads
// avoid unnecessary external AI requests; individual viva questions generate on demand.
const work = [
  { task: 'understanding' }
];
const retryable = new Set(['PROVIDER_BUSY', 'RATE_LIMITED', 'TRANSIENT', 'TIMEOUT', 'ATTEMPT_EXPIRED', 'IN_PROGRESS']);
const terminalProviderErrors = new Set([
  'AUTHENTICATION', 'INVALID_MODEL_OR_CONFIGURATION', 'DAILY_BUDGET', 'SAFETY_BLOCK',
  'BUDGET_STOP_TRIGGERED', 'BUDGET_REQUEST_LIMIT', 'BUDGET_RETRY_LIMIT', 'BUDGET_TOKEN_LIMIT',
  'BUDGET_COST_LIMIT', 'UNAPPROVED_PAID_FALLBACK', 'UNAPPROVED_MODEL_SUBSTITUTION',
  'SECURITY_VIOLATION', 'PROVIDER_RETIRED', 'UNSUPPORTED_TASK'
]);

async function tick(provider = sharedProvider, env = process.env) {
  const now = new Date();
  const lease = randomUUID();
  const job = await Job.findOneAndUpdate({
    state: { $in: ['INTELLIGENCE_READY', 'PARTIALLY_SUPPORTED', 'INSUFFICIENT_EVIDENCE', 'UNSUPPORTED'] },
    'automation.consentRevoked': { $ne: true },
    'automation.nextAt': { $lte: now },
    'automation.state': { $in: ['PENDING', 'RUNNING'] }
  }, { $set: { 'automation.state': 'RUNNING', 'automation.nextAt': new Date(Date.now() + 55_000), 'automation.lease': lease } },
  { new: true, sort: { 'automation.nextAt': 1 }, timestamps: false }).select('+result +quality +sourceEvidence').lean();
  if (!job) return false;

  const scope = { _id: job._id, owner: job.owner, 'automation.lease': lease };
  const update = (changes) => Job.updateOne(scope, { $set: changes, $unset: { 'automation.lease': 1 } }, { timestamps: false });
  const step = job.automation.step || 0;
  const item = work[step] || null;
  if (!item) {
    // Gracefully finalize legacy queued jobs whose step pointer was already past the consolidated pipeline.
    await update({
      'automation.state': Object.keys(job.automation.issues || {}).length ? 'LIMITED' : 'READY',
      'automation.retries': 0
    });
    return true;
  }

  const { task, criterionId } = item;
  const sourceClass = classification(job, env);
  const externalBudgetStopped = typeof provider.experimentalBudget === 'function' && Boolean(provider.experimentalBudget()?.stopped);
  const external = sourceClass && provider.config().enabled && !job.automation.externalBlocked && !externalBudgetStopped;
  if (sourceClass && provider.config().enabled && !job.automation.externalBlocked && externalBudgetStopped) {
    await update({ 'automation.externalBlocked': true, 'automation.state': 'LIMITED', 'automation.reason': provider.experimentalBudget()?.stopReason || 'BUDGET_STOP_TRIGGERED' });
    return true;
  }

  const estTokens = task === 'understanding' ? 6500 : 1400;
  if (external && typeof provider.capacity === 'function' && provider.capacity(estTokens).busy) {
    await update({ 'automation.state': 'PENDING', 'automation.nextAt': new Date(Date.now() + 2500) });
    return false;
  }

  let outcome = 'SKIPPED';
  const partialReady = job.result?.compatibility?.status !== 'UNSUPPORTED' &&
    ['READY', 'PARTIAL'].includes(job.quality?.analysisStatus);
  try {
    if (!partialReady) {
      await update({ 'automation.state': 'LIMITED', 'automation.reason': 'SOURCE_EVIDENCE' });
      return true;
    }
    const record = await findOrCreate(job);
    if (external && task && (task !== 'criterion' ||
        publicRecord(record, job).criteria.some((row) => row.criterionId === criterionId && row.sufficiency === ELIGIBLE))) {
      const result = await makeReasoningService(provider)({ job, task, criterionId, classification: sourceClass, consent: true });
      outcome = result.state === 'UNAVAILABLE' ? result.assessment?.artifacts[criterionId || task]?.code || result.code || 'UNAVAILABLE' : result.state;
    }
  } catch (error) {
    outcome = error.code || 'UNAVAILABLE';
  }

  const retries = job.automation.retries || 0;
  const retry = retryable.has(outcome);
  const maxRetries = outcome === 'PROVIDER_BUSY' || outcome === 'RATE_LIMITED' ? 3 : 1;
  if (retry && retries < maxRetries) {
    const backoffMs = outcome === 'RATE_LIMITED' ? 16000 : outcome === 'PROVIDER_BUSY' ? 8000 : 2500;
    await update({ 'automation.state': 'PENDING', 'automation.retries': retries + 1, 'automation.nextAt': new Date(Date.now() + backoffMs) });
  } else {
    const failed = !['READY', 'SKIPPED'].includes(outcome);
    const issues = { ...job.automation.issues, ...(failed && { [criterionId || task]: outcome }) };
    if (!failed) delete issues[criterionId || task];
    const done = step + 1 >= work.length;
    await update({
      'automation.step': step + 1,
      'automation.issues': issues,
      'automation.retries': 0,
      'automation.state': done ? (Object.keys(issues).length ? 'LIMITED' : 'READY') : 'PENDING',
      ...(terminalProviderErrors.has(outcome) && { 'automation.externalBlocked': true }),
      'automation.nextAt': new Date()
    });
  }
  return true;
}

let timer;
let running;
function start() {
  if (timer) return;
  timer = setInterval(() => {
    if (running || Job.db.readyState !== 1) return;
    running = tick().catch(() => require('../../utils/logger').warn('Automatic project assessment will retry its queue check.'))
      .finally(() => { running = null; });
  }, 850);
  timer.unref();
}
function stop() {
  clearInterval(timer);
  timer = null;
}

module.exports = { tick, start, stop, steps: work.length };
