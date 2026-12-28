const Record=require('../../models/V3ParticipantAssessment.model');
const {owned,ownedJob}=require('../VivaV3/lifecycle');
const {requireViva,id,text,cleanLocal}=require('../VivaV3/policy');
const {inspect,assemble,validate}=require('./assessment');
const {sign,verify,hashObject}=require('./integrity');
async function readiness(owner,assessmentId){
  const row=await owned(owner,assessmentId);
  const job=await ownedJob(owner,String(row.project));
  return {row,job,ready:inspect(row,job)};
}
async function projectArtifact(row,job){
  const record=await require('../../models/V3Assessment.model').findOne({_id:row.projectAssessment,owner:row.owner,snapshotId:row.snapshotId}).lean();
  return require('../Reasoning/assessment').currentProjectArtifact(record,job,require('../providers/gemini').provider.config())?.content || null;
}
async function reportArtifacts(row,job){
  const [record, fullJob]=await Promise.all([
    require('../../models/V3Assessment.model').findOne({_id:row.projectAssessment,owner:row.owner,snapshotId:row.snapshotId}).lean(),
    job?.sourceEvidence ? Promise.resolve(job) : require('../../models/IntelligenceJob.model').findOne({_id:job._id,owner:row.owner}).select('+result +quality +sourceEvidence').lean()
  ]);
  const cfg=require('../providers/gemini').provider.config();
  const reasoning=require('../Reasoning/assessment');
  const hydrated = fullJob || job;
  return {
    projectArtifact: reasoning.currentProjectArtifact(record,hydrated,cfg)?.content || null,
    understandingArtifact: reasoning.currentUnderstandingArtifact(record,hydrated,cfg)?.content || null
  };
}
async function history(owner,reportId){
  requireViva(typeof reportId==='string' && reportId.startsWith('rpt_') && id(reportId.slice(4)),400,'INVALID_ID','Invalid report identifier.');
  const row=await Record.findOne({_id:reportId.slice(4),owner,issuedReportCount:{$gt:0}})
    .select('revision issuedReportCount +reportHistory +withdrawal').lean();
  requireViva(row,404,'REPORT_NOT_FOUND','Report unavailable.');
  return row;
}
function view(row,rev){
  const entries=row.reportHistory;
  const entry=entries[rev-1];
  requireViva(entry && entry.payload.revision===rev,404,'REVISION_NOT_FOUND','Report revision unavailable.');
  let verification=verify(entry.payload,entry.envelope,'REPORT');
  if(verification==='VALID') {
    try {validate(entry.payload);
      if((entries[rev-2]?.envelope.digest||null)!==entry.payload.previousDigest) verification='INVALID';
    } catch {verification='INVALID';}
  }
  return {payload:verification==='VALID'?entry.payload:null,envelope:entry.envelope,verification,
    withdrawal:row.withdrawal||null,status:row.withdrawal?'WITHDRAWN':rev===entries.length?'CURRENT':'SUPERSEDED',currentRevision:entries.length,assessmentRevision:row.revision,
    history:entries.map(e=>({revision:e.payload.revision,issuedAt:e.payload.issuedAt,digest:e.envelope.digest}))};
}
async function issue(owner,assessmentId,input){
  const {revision,requestId,amendment}=input;
  requireViva(Number.isSafeInteger(revision)&&revision>=0&&typeof requestId==='string'&&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestId),400,'INVALID_REQUEST','A revision and request identifier are required.');
  if(amendment!==undefined) requireViva(amendment && Object.keys(amendment).every(k=>['projectTitle','reason'].includes(k)) &&
    text(amendment.projectTitle,80) && text(amendment.reason,320,16),400,'INVALID_AMENDMENT','Supply a corrected project title and the reason.');
  const fingerprint=hashObject({revision,amendment:amendment||null});
  const reportId='rpt_'+assessmentId;
  const row=await owned(owner,assessmentId);
  let stored=row.issuedReportCount ? await history(owner,reportId) : null;
  function replay(record) {
    const existing=record?.reportHistory.find(e=>e.requestId===requestId);
    if(!existing) return null;
    requireViva(existing.fingerprint===fingerprint,409,'REQUEST_CONFLICT','The request identifier was used for a different revision.');
    return view(record,existing.payload.revision);
  }
  requireViva(!stored?.withdrawal,409,'WITHDRAWN','This report was withdrawn.');
  const prior=replay(stored);
  if(prior) return prior;
  requireViva(row.revision===revision,409,'STALE_REVISION','Reload the individual result before issuing.');
  requireViva(Boolean(stored)===Boolean(amendment),409,'REVISION_REQUIRED','An issued report requires an explicit amendment.');
  requireViva((row.issuedReportCount||0)<8,409,'REVISION_LIMIT','The revision limit for this assessment has been reached.');
  const issuedAt=new Date().toISOString();
  let payload;
  if(stored){
    const previous=view(stored,stored.issuedReportCount);
    requireViva(previous.verification==='VALID',409,'VERIFICATION_FAILED','The prior revision must verify before amendment.');
    payload={...previous.payload,revision:stored.issuedReportCount+1,issuedAt,previousDigest:previous.envelope.digest,
      project:cleanLocal(amendment.projectTitle),amendment:{reason:cleanLocal(amendment.reason),field:'project'}};
    requireViva(payload.project!==previous.payload.project,422,'NO_CHANGE','Enter a different project title.');
    validate(payload);
  } else {
    const job=await ownedJob(owner,String(row.project));
    const ready=inspect(row,job);
    requireViva(ready.status==='READY',422,'ASSESSMENT_INCOMPLETE','This individual assessment is missing verified approval evidence.');
    payload=assemble(row,job,ready,{revision:1,issuedAt,...(await reportArtifacts(row,job))});
  }
  const envelope=sign(payload,'REPORT');
  requireViva(verify(payload,envelope,'REPORT')==='VALID',503,'SIGNING_UNAVAILABLE','The issued artifact could not be verified.');
  const saved=await Record.findOneAndUpdate({_id:row._id,owner,revision},{$push:{reportHistory:{requestId,fingerprint,payload,envelope}},
    $inc:{revision:1,issuedReportCount:1}},{new:true}).select('revision issuedReportCount +reportHistory +withdrawal').lean();
  if(saved) return view(saved,payload.revision);
  stored=await history(owner,reportId);
  const retry=replay(stored);
  requireViva(retry,409,'STALE_REVISION','A concurrent decision changed this assessment.');
  return retry;
}
async function withdraw(owner,reportId,{revision,reason}){
  const row=await history(owner,reportId);
  requireViva(text(reason,320,16)&&Number.isSafeInteger(revision),400,'INVALID_WITHDRAWAL','Enter the reason and current assessment revision.');
  requireViva(!row.withdrawal && row.revision===revision,409,'STALE_REVISION','Reload the report history.');
  const event={actor:String(owner),reportId,scope:'ALL_REVISIONS',reason:cleanLocal(reason),at:new Date().toISOString(),from:'CURRENT',to:'WITHDRAWN'};
  const saved=await Record.findOneAndUpdate({_id:row._id,owner,revision,withdrawal:{$exists:false}},{$set:{withdrawal:event},$inc:{revision:1}},{new:true}).select('revision issuedReportCount +reportHistory +withdrawal').lean();
  requireViva(saved,409,'STALE_REVISION','The record changed during withdrawal.');
  return view(saved,saved.issuedReportCount);
}
async function list(owner,page){
  const filter={owner,issuedReportCount:{$gt:0}};
  const [rows,total]=await Promise.all([Record.aggregate([{$match:filter},{$sort:{updatedAt:-1,_id:-1}},
    {$skip:(page-1)*25},{$limit:25},{$project:{withdrawn:{$eq:["$withdrawal.to","WITHDRAWN"]},participantLabel:1,issuedReportCount:1,updatedAt:1,
      projectTitle:{$arrayElemAt:['$reportHistory.payload.project',-1]}}}]),Record.countDocuments(filter)]);
  return {page,total,items:rows.map(r=>({reportId:'rpt_'+r._id,participant:r.participantLabel,status:r.withdrawn?'WITHDRAWN':'CURRENT',projectTitle:r.projectTitle,revision:r.issuedReportCount,updatedAt:r.updatedAt}))};
}
module.exports={readiness,projectArtifact,reportArtifacts,history,view,issue,list,withdraw};
