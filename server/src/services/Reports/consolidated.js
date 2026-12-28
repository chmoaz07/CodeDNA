const Assessment = require('../../models/V3Assessment.model');
const {byId} = require('../AssessmentRubric/policy');
const {proposedScore} = require('../AssessmentRubric/scoring');
const {publicRecord,qualityConfirmations,saveReviews} = require('../Reasoning/assessment');
const lifecycle = require('../VivaV3/lifecycle');
const {level,requireViva} = require('../VivaV3/policy');
const registry = require('./registry');

const settled = job => ['READY','LIMITED'].includes(job.automation?.state);
async function current(row) {
  return Assessment.findOne({_id:row.projectAssessment,owner:row.owner,snapshotId:row.snapshotId,rubricVersion:row.rubricVersion}).lean();
}
async function summary(row,job) {
  if (!row.privacy.automatic || !['SUBMITTED','APPROVED'].includes(row.phase) || row.issuedReportCount) return null;
  const record=await current(row);
  if (!record) return null;
  const quality=publicRecord(record,job).criteria.filter(item=>byId[item.criterionId].pillar==='PROJECT_QUALITY');
  const domains=lifecycle.domainStates(row);
  const qualityPending=quality.filter(item=>!level(item.approvedLevel) &&
    (!level(item.proposedLevel) || item.sufficiency!=='ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION' ||
      ['UNRESOLVED','REANALYZE'].includes(item.latestReview?.action)));
  const vivaPending=domains.filter(item=>!level(item.approvedLevel) && (!level(item.proposedLevel) || item.latestReview?.action==='UNRESOLVED'));
  const ready=settled(job) && row.evaluation?.status!=='QUEUED' && !row.processing && !qualityPending.length && !vivaPending.length;
  const omitPending = (items,pending) => items.map(item=>pending.includes(item)?{...item,proposedLevel:null}:item);
  return {ready,processing:!settled(job) || row.evaluation?.status==='QUEUED',qualityRevision:record.revision,
    marks:proposedScore(omitPending(quality,qualityPending),omitPending(domains,vivaPending)),
    quality:quality.map(item=>({criterionId:item.criterionId,level:item.approvedLevel ?? item.proposedLevel,
      approved:level(item.approvedLevel),needsReview:qualityPending.includes(item),reason:item.recommendation?.result?.rationale || item.reason})),
    vivaPending:vivaPending.map(item=>item.criterionId)};
}

async function approve(owner,id,{revision,qualityRevision,requestId}) {
  const {row,job}=await registry.readiness(owner,id);
  requireViva(!row.privacy?.evidenceLimited && row.plan?.mode !== 'EVIDENCE_LIMITED', 422, 'EVIDENCE_LIMITED_NOT_STANDARDIZED', 'Evidence-limited reviews cannot issue a standardized 50:50 assessment certificate.');
  requireViva(row.privacy.automatic && settled(job),409,'ASSESSMENT_IN_PROGRESS','Wait for this assessment to finish.');
  if (row.issuedReportCount) {
    const history=await registry.history(owner,'rpt_'+id);
    const issued=history.reportHistory.find(item=>item.requestId===requestId);
    requireViva(issued,409,'ALREADY_ISSUED','The report is already available in the register.');
    return registry.view(history,issued.payload.revision);
  }
  requireViva(row.revision===revision,409,'STALE_REVISION','Reload the individual result before approving.');
  const record=await current(row);
  requireViva(record?.revision===qualityRevision,409,'STALE_QUALITY','The project recommendations changed. Review the latest assessment.');
  const viva=lifecycle.vivaConfirmations(row);
  const quality=qualityConfirmations(job,record);
  const reviewed=await saveReviews(job,record,qualityRevision,quality);
  const approved=await lifecycle.approveCombined(row,job,reviewed,viva);
  return registry.issue(owner,id,{revision:approved.revision,requestId});
}
module.exports={summary,approve};
