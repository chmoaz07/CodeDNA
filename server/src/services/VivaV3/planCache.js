const Job = require('../../models/IntelligenceJob.model');
const Participant = require('../../models/V3ParticipantAssessment.model');
const { LEASE_MS, hash, requireViva, secret } = require('./policy');
const { EXTERNAL_PERMITTED } = require('../Reasoning/privacyPolicy');
const { PLAN_VERSION, PLAN_CONTEXT_VERSION, PLAN_PROMPT_VERSION, catalogue, limitedCatalogue, prepare } = require('./questions');
const dispatchGuard = require('../Reasoning/dispatchGuard');

const TEMPORARY=new Set(['TRANSIENT','TIMEOUT','RATE_LIMITED','PROVIDER_BUSY','PROVIDER_UNAVAILABLE']);
const CONFIG_RECOVERABLE=new Set([...TEMPORARY,'PROVIDER_DISABLED','AUTHENTICATION','INVALID_MODEL_OR_CONFIGURATION','DAILY_BUDGET','INVALID_OUTPUT']);
const recoverable=(slot,includeConfig=false)=>slot?.plan?.origin==='LOCAL_EVIDENCE' && !slot.pinnedAt &&
  (includeConfig ? (CONFIG_RECOVERABLE.has(slot.plan.processing?.unavailable) || !slot.plan.processing?.unavailable) : TEMPORARY.has(slot.plan.processing?.unavailable));
const assigned=(job,slot)=>Participant.exists({owner:job.owner,project:job._id,snapshotId:slot.plan.snapshotId,'plan.digest':slot.plan.digest});

async function canRecoverPlan(job,providerEnabled=false) {
  const row=await Job.findOne({_id:job._id,owner:job.owner}).select('+vivaPlans').lean();
  const cached=row?.vivaPlans?.authorized || row?.vivaPlans?.synthetic;
  return Boolean(recoverable(cached,providerEnabled) && !await assigned(job,cached));
}

async function projectPlan(row, job, {context = {}, authorized = false, cohort: requestedCohort = null, privacyContext = null, provider, assign = false, recover = false, evidenceLimited = false}) {
  const latestJob = await Job.findOne({ _id: job._id, owner: row.owner }).select('automation.consentRevoked automation.authGeneration').lean();
  const consentRevoked = Boolean(job?.automation?.consentRevoked || latestJob?.automation?.consentRevoked);
  const preAuthGen = latestJob?.automation?.authGeneration || 0;
  const effectiveAuthorized = Boolean(
    authorized &&
    !consentRevoked &&
    privacyContext &&
    !privacyContext.revoked &&
    privacyContext.consent === true &&
    EXTERNAL_PERMITTED.includes(privacyContext.classification)
  );
  // Local, synthetic demo, and authorized ordinary cohorts remain isolated (with limited plans isolated under limited_ prefix).
  const baseCohort = requestedCohort || (effectiveAuthorized ? 'synthetic' : 'local');
  const cohort = evidenceLimited ? 'limited_' + baseCohort : baseCohort;
  const path = 'vivaPlans.' + cohort;
  const scope = {_id:job._id, owner:row.owner, 'result.snapshotId':row.snapshotId};
  const load = async () => (await Job.findOne(scope).select('+vivaPlans').lean())?.vivaPlans?.[cohort];
  const valid = cached => cached?.plan?.version === PLAN_VERSION && cached.plan.snapshotId === row.snapshotId &&
    cached.plan.digest === hash(JSON.stringify(cached.plan.questions));
  const reused = ({catalogue,plan}) => ({catalogue,plan,reused:true});
  async function use(cached){
    if(assign && effectiveAuthorized && !cached.pinnedAt){
      const locked=await Job.updateOne({...scope,[path+'.plan.digest']:cached.plan.digest,
        $or:[{[path+'.lease']:{$exists:false}},{[path+'.until']:{$lte:new Date()}}]},
        {$set:{[path+'.pinnedAt']:new Date()},$unset:{[path+'.lease']:1,[path+'.until']:1}},{timestamps:false});
      requireViva(locked.matchedCount,409,'PROJECT_PLAN_BUSY','The shared viva plan is being updated. Retry shortly.');
    }
    return reused(cached);
  }
  const existing = await load();
  const upgrade=effectiveAuthorized && recover && valid(existing) && recoverable(existing, Boolean(provider?.config?.().enabled));
  if (valid(existing) && !upgrade) return use(existing);
  const lease = secret(16);
  const now = new Date();
  const until=new Date(Date.now()+LEASE_MS);
  const availability=upgrade ? {[path+'.plan.digest']:existing.plan.digest,[path+'.pinnedAt']:{$exists:false},
    $or:[{[path+'.lease']:{$exists:false}},{[path+'.until']:{$lte:now}}]} : {$or:[
    {[path]:{$exists:false}}, {[path+'.plan.version']:{$exists:false},[path+'.until']:{$lte:now}},
    {[path+'.plan.version']:{$exists:true,$ne:PLAN_VERSION}}
  ]};
  const claimed=await Job.updateOne({...scope,...availability},{$set:upgrade?
    {[path+'.lease']:lease,[path+'.until']:until}:{[path]:{lease,until}}},{timestamps:false});
  if (!claimed.modifiedCount) {
    const current = await load();
    if (valid(current)) return use(current);
    requireViva(false,409,'PROJECT_PLAN_BUSY','Another attempt is preparing this project plan. Retry after it finishes.');
  }
  const dispatch = effectiveAuthorized ? dispatchGuard.register(job._id) : null;
  try {
    const leaseScope = {
      ...scope,
      [path + '.lease']: lease,
      ...(effectiveAuthorized ? {
        'automation.consentRevoked': { $ne: true },
        $or: [{ 'automation.authGeneration': { $exists: false } }, { 'automation.authGeneration': preAuthGen }]
      } : {})
    };
    if (upgrade && await assigned(job, existing)) {
      await Job.updateOne(leaseScope, { $set: { [path + '.pinnedAt']: new Date() }, $unset: { [path + '.lease']: 1, [path + '.until']: 1 } }, { timestamps: false });
      return reused(existing);
    }
    if (effectiveAuthorized) {
      const dispatchCheck = await Job.findOne({ _id: job._id, owner: row.owner }).select('automation.consentRevoked automation.authGeneration').lean();
      if (dispatchCheck?.automation?.consentRevoked || (dispatchCheck?.automation?.authGeneration || 0) !== preAuthGen) {
        await Job.updateOne({ ...scope, [path + '.lease']: lease }, { $unset: upgrade ? { [path + '.lease']: 1, [path + '.until']: 1 } : { [path]: 1 } }, { timestamps: false });
        requireViva(false, 403, 'AUTHORIZATION_REVOKED', 'AI processing consent was withdrawn for this project.');
      }
    }
    const contextBound = upgrade ? existing.catalogue : (evidenceLimited ? limitedCatalogue(job, context) : catalogue(job, context));
    const plan = await prepare(contextBound, provider, effectiveAuthorized, effectiveAuthorized ? privacyContext : null, {
      signal: dispatch?.signal,
      ownerId: String(job.owner),
      fixtureHash: job?.source?.requestHash || job?.result?.sourceIdentity?.archiveHash || null,
      participantInitiated: false
    });
    if (effectiveAuthorized && dispatch?.wasAbortedByRevocation()) {
      requireViva(false, 409, 'PROJECT_PLAN_CONFLICT', 'The project plan changed during preparation. Reload and retry.');
    }
    const planProvenance = {
      contextVersion: plan.processing?.contextVersion || PLAN_CONTEXT_VERSION,
      promptVersion: plan.processing?.promptVersion || PLAN_PROMPT_VERSION,
      schemaVersion: plan.version,
      historicalCached: false
    };
    const committed = await Job.updateOne(leaseScope,
      { $set: { [path]: { catalogue: contextBound, plan: { ...plan, provenance: planProvenance }, ...(assign && effectiveAuthorized && { pinnedAt: new Date() }) } } }, { timestamps: false });
    requireViva(committed.modifiedCount, 409, 'PROJECT_PLAN_CONFLICT', 'The project plan changed during preparation. Reload and retry.');
    return { catalogue: contextBound, plan: { ...plan, provenance: planProvenance }, reused: false };
  } catch (error) {
    await Job.updateOne({ ...scope, [path + '.lease']: lease }, { $unset: upgrade ? { [path + '.lease']: 1, [path + '.until']: 1 } : { [path]: 1 } }, { timestamps: false });
    throw error;
  } finally {
    dispatch?.release();
  }
}

module.exports = { projectPlan, canRecoverPlan, TEMPORARY };
