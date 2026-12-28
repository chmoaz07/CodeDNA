const express=require('express');
const limit=require('express-rate-limit');
const {protect,restrictTo}=require('../middleware/auth.middleware');
const {VivaError,requireViva,keys}=require('../services/VivaV3/policy');
const registry=require('../services/Reports/registry');
const consolidated=require('../services/Reports/consolidated');
const {assemble}=require('../services/Reports/assessment');
const {artifact}=require('../services/Reports/pdf');
const {buildProjectDna}=require('../services/Diagnostic/profile');
const {buildProjectDiagnosticReport,buildIndividualDiagnosticReport,renderDiagnosticPdf}=require('../services/Reports/diagnostic');
const Job=require('../models/IntelligenceJob.model');
const Assessment=require('../models/V3Assessment.model');
const Participant=require('../models/V3ParticipantAssessment.model');
const {rubric}=require('../services/AssessmentRubric/policy');
const {provider}=require('../services/providers/gemini');
const {currentProjectArtifact,currentUnderstandingArtifact}=require('../services/Reasoning/assessment');
const idRe=/^[a-f0-9]{24}$/i;
async function loadProjectForDiagnostic(owner,projectId){
  requireViva(idRe.test(projectId||''),400,'INVALID_PROJECT_ID','Invalid project identifier.');
  const job=await Job.findOne({_id:projectId,owner}).select('+result +quality +sourceEvidence').lean();
  requireViva(job,404,'PROJECT_NOT_FOUND','Project not found.');
  requireViva(job.result,409,'EVIDENCE_PENDING','Project analysis is still processing.');
  const row=await Assessment.findOne({owner,project:job._id,snapshotId:job.result.snapshotId,rubricVersion:rubric.version}).select('artifacts.project artifacts.understanding evidencePolicyVersion').lean();
  const cfg=provider.config();
  const cached=currentProjectArtifact(row,job,cfg);
  const understanding=currentUnderstandingArtifact(row,job,cfg);
  return {job,understandingOpts:{understanding:understanding?.content||null,understandingProcessing:understanding?.processing||null,understandingProvenance:understanding?.provenance||null,projectArtifact:cached?.content||null,projectProcessing:cached?.processing||null,projectProvenance:cached?.provenance||null,automation:job.automation||null}};
}
const router=express.Router();
const guard=[protect,restrictTo('evaluator'),(_req,res,next)=>{res.set('Cache-Control','private, no-store');next();}];
const reads=limit({windowMs:60000,limit:100});
const writes=limit({windowMs:60000,limit:16,keyGenerator:req=>String(req.user._id)});
const route=fn=>(req,res)=>Promise.resolve().then(()=>fn(req,res)).catch(e=>{
  const known=e instanceof VivaError || e instanceof require('../services/Reasoning/assessment').AssessmentError;
  res.status(known?e.status:503).json({code:known?e.code:'REPORT_UNAVAILABLE',message:known?e.message:'The report service is unavailable. Try again after checking the assessment and signing configuration.'});
});
const result='/participant-assessments/:id/result';
router.get(result,guard,reads,route(async(req,res)=>{
  const {ready,row,job}=await registry.readiness(req.user._id,req.params.id);
  const attempt=require('../services/VivaV3/lifecycle').evaluatorState(row,true);
  res.json({...ready,projectTitle:job.title,participantRegistration:row.participantRegistration || null,
    review:await consolidated.summary(row,job),
    individual:attempt.competency ? {competency:attempt.competency,domains:attempt.domains,marks:attempt.marks,snapshotId:row.snapshotId,
      automatic:attempt.automatic,
      evaluation:attempt.evaluation,privacy:{mode:attempt.privacy.mode,participantAllowed:attempt.privacy.participantAllowed},
      questions:attempt.plan?.questions.map(q=>({id:q.questionId,sequence:q.sequence,wording:q.questionText,evidenceIds:q.evidenceIds})),
      answers:attempt.answers.map(a=>({kind:a.kind,questionId:a.questionId,text:a.text,disposition:a.disposition,pendingReason:a.pendingReason}))} : null});

}));
router.post(result+'/approve',guard,writes,route(async(req,res)=>{
  const body=req.body;
  requireViva(keys(body,['revision','qualityRevision','requestId']) && Number.isSafeInteger(body.revision) &&
    Number.isSafeInteger(body.qualityRevision) && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.requestId || ''),
    400,'INVALID_REQUEST','Reload the individual result before approving.');
  res.json(await consolidated.approve(req.user._id,req.params.id,body));
}));
router.get(result+'/quality/:digest',guard,reads,route(async(req,res)=>{
  const row=await require('../services/VivaV3/lifecycle').owned(req.user._id,req.params.id);
  const digest=req.params.digest;
  requireViva(/^[a-f0-9]{64}$/.test(digest) && (row.pinnedQuality.digest===digest ||
    row.reviews.some(r=>r.action==='ADOPT_QUALITY'&&[r.fromDigest,r.toDigest].includes(digest))),404,'PIN_UNAVAILABLE','Quality approval revision unavailable.');
  const entry=await require('../models/QualityApprovalRevision.model').findOne({owner:req.user._id,project:row.project,digest}).lean();
  requireViva(entry && require('../services/Reports/integrity').hashObject(entry.evidence)===digest,409,'PIN_UNAVAILABLE','The historical witness cannot be verified.');
  res.json({digest,evidence:entry.evidence});
}));
router.get(result+'/preview',guard,reads,route(async(req,res)=>{
  const {row,job,ready}=await registry.readiness(req.user._id,req.params.id);
  requireViva(ready.status==='READY',422,'ASSESSMENT_INCOMPLETE','Assessment evidence is incomplete.');
  requireViva(!ready.issuedReportCount,409,'ALREADY_ISSUED','Open the issued revision in the register.');
  res.json({preview:true,assessmentRevision:row.revision,payload:assemble(row,job,ready,{revision:1,issuedAt:null,...(await registry.reportArtifacts(row,job))})});
}));
router.post(result+'/issue',guard,writes,route(async(req,res)=>{
  requireViva(keys(req.body,['revision','requestId','amendment']),400,'INVALID_REQUEST','Unrecognized issuance field.');
  res.json(await registry.issue(req.user._id,req.params.id,req.body));
}));
router.get('/snapshot-comparison',guard,reads,route(async(req,res)=>res.json(await require('../services/Reports/comparison').compare(req.user._id,req.query.left,req.query.right))));
router.get('/reports',guard,reads,route(async(req,res)=>{
  const page=req.query.page||'1';
  requireViva(typeof page==='string'&&/^[1-9][0-9]{0,3}$/.test(page),400,'INVALID_PAGE','Invalid page number.');
  res.json(await registry.list(req.user._id,Number(page)));
}));
async function get(req){
  const row=await registry.history(req.user._id,req.params.id);
  const rev=req.query.revision;
  requireViva(rev===undefined || typeof rev==='string'&&/^[1-8]$/.test(rev),400,'INVALID_REVISION','Invalid report revision.');
  return registry.view(row,rev?Number(rev):row.issuedReportCount);
}
router.post('/reports/:id/withdraw',guard,writes,route(async(req,res)=>res.json(await registry.withdraw(req.user._id,req.params.id,req.body))));
router.get('/reports/:id',guard,reads,route(async(req,res)=>res.json(await get(req))));
for(const type of ['pdf','manifest']){
  router.get('/reports/:id/'+type,guard,writes,route(async(req,res)=>{
    const record=await get(req);requireViva(!record.withdrawal,409,'WITHDRAWN','Historical inspection only. This report was withdrawn.');
    const item=await artifact(req.user._id,record);
    if(type==='manifest')return res.json({manifest:item.manifest,envelope:item.envelope});
    res.set('Content-Disposition','attachment; filename="'+item.reportId+'-r'+item.revision+'.pdf"').type('application/pdf').send(item.bytes);
  }));
}
router.get('/diagnostic-reports',guard,reads,route(async(req,res)=>{
  const owner=req.user._id;
  const jobs=await Job.find({owner,state:{$in:['INTELLIGENCE_READY','INSUFFICIENT_EVIDENCE']}}).sort({updatedAt:-1}).limit(50)
      .select('+result +quality +sourceEvidence title state automation.state updatedAt').lean();
  const attempts=await Participant.find({owner,phase:{$in:['SUBMITTED','APPROVED']}}).sort({updatedAt:-1}).limit(50)
      .select('project snapshotId participantLabel participantRegistration phase config evaluation.status plan.questions answers.disposition updatedAt issuedReportCount').lean();
  const titleById=new Map(jobs.map(j=>[String(j._id),j.title||'Submitted project']));
  const snapById=new Map(jobs.map(j=>[String(j._id),j.result?.snapshotId||null]));
  const projIds=jobs.map(j=>j._id);
  const assessments=await Assessment.find({owner,project:{$in:projIds}}).select('project snapshotId evidencePolicyVersion rubricVersion consentRevokedAt artifacts.understanding').lean();
  const assessByKey=new Map(assessments.map(a=>[String(a.project)+':'+a.snapshotId,a]));
  const cfg=provider.config();
  const originByProj=new Map(jobs.map(j=>{
    const a=assessByKey.get(String(j._id)+':'+j.result?.snapshotId);
    const u=a?currentUnderstandingArtifact(a,j,cfg):null;
    return [String(j._id),u?.content?.origin||'DETERMINISTIC_SOURCE'];
  }));
  res.json({
    projects:jobs.map(j=>({
      id:String(j._id),title:j.title||'Submitted project',stack:j.result?.compatibility?.stack||null,
      state:j.state,qualityStatus:j.quality?.analysisStatus||'UNKNOWN',
      explanationOrigin:originByProj.get(String(j._id))||'DETERMINISTIC_SOURCE',
      availability:'ON_DEMAND',
      updatedAt:j.updatedAt
    })),
    individuals:attempts.map(a=>{
      const qCount=a.plan?.questions?.length||0;
      const ans=Array.isArray(a.answers)?a.answers:[];
      const committed=ans.filter(x=>x.disposition==='COMMITTED').length;
      const skipped=ans.filter(x=>x.disposition==='SKIPPED').length;
      const activeSnap=snapById.get(String(a.project));
      const snapshotMatched=Boolean(!activeSnap||a.snapshotId===activeSnap);
      return {
        id:String(a._id),projectId:String(a.project),projectTitle:titleById.get(String(a.project))||'Submitted project',
        participantLabel:a.participantLabel,participantRegistration:a.participantRegistration||null,
        phase:a.phase,questionCount:qCount,committedCount:committed,skippedCount:skipped,
        snapshotMatched,
        partial:!snapshotMatched||qCount===0||committed+skipped<qCount||a.evaluation?.status==='QUEUED'||a.phase!=='APPROVED',
        evaluationStatus:!snapshotMatched?'SNAPSHOT_MISMATCH':(a.evaluation?.status||(committed===0&&skipped>0?'SKIPPED_ONLY':'PENDING_REVIEW')),
        hasHistoricalSignedReport:Boolean(a.issuedReportCount),
        availability:snapshotMatched?'ON_DEMAND':'SNAPSHOT_MISMATCH',
        updatedAt:a.updatedAt
      };
    })
  });
}));
router.get('/projects/:id/dna',guard,reads,route(async(req,res)=>{
  const {job,understandingOpts}=await loadProjectForDiagnostic(req.user._id,req.params.id);
  const {explain}=require('../services/Reasoning/explanation');
  const exp=explain(job,understandingOpts.projectArtifact,understandingOpts);
  res.json({
    success:true,
    explanationOrigin:exp.origin||'DETERMINISTIC_SOURCE',
    partial:job.quality?.analysisStatus!=='READY'||!understandingOpts.understanding,
    projectDna:buildProjectDna(job,understandingOpts.understanding)
  });
}));
router.get('/projects/:id/diagnostic-report',guard,reads,route(async(req,res)=>{
  const {job,understandingOpts}=await loadProjectForDiagnostic(req.user._id,req.params.id);
  res.json(buildProjectDiagnosticReport(job,understandingOpts));
}));
router.get('/projects/:id/diagnostic-report/pdf',guard,writes,route(async(req,res)=>{
  const {job,understandingOpts}=await loadProjectForDiagnostic(req.user._id,req.params.id);
  const report=buildProjectDiagnosticReport(job,understandingOpts);
  const bytes=await renderDiagnosticPdf(report);
  const safeId=String(job._id).replace(/[^a-f0-9]/gi,'');
  res.set('Content-Disposition','attachment; filename="codedna-project-dna-'+safeId+'.pdf"').type('application/pdf').send(bytes);
}));
router.get('/participant-assessments/:id/diagnostic-report',guard,reads,route(async(req,res)=>{
  const row=await require('../services/VivaV3/lifecycle').owned(req.user._id,req.params.id);
  const {job,understandingOpts}=await loadProjectForDiagnostic(req.user._id,String(row.project));
  requireViva(row.snapshotId===job.result.snapshotId,409,'SNAPSHOT_MISMATCH','This examination belongs to an earlier project snapshot that no longer matches the active analysis.');
  res.json(buildIndividualDiagnosticReport(row,job,understandingOpts));
}));
router.get('/participant-assessments/:id/diagnostic-report/pdf',guard,writes,route(async(req,res)=>{
  const row=await require('../services/VivaV3/lifecycle').owned(req.user._id,req.params.id);
  const {job,understandingOpts}=await loadProjectForDiagnostic(req.user._id,String(row.project));
  requireViva(row.snapshotId===job.result.snapshotId,409,'SNAPSHOT_MISMATCH','This examination belongs to an earlier project snapshot that no longer matches the active analysis.');
  const report=buildIndividualDiagnosticReport(row,job,understandingOpts);
  const bytes=await renderDiagnosticPdf(report);
  const safeId=String(row._id).replace(/[^a-f0-9]/gi,'');
  res.set('Content-Disposition','attachment; filename="codedna-developer-dna-'+safeId+'.pdf"').type('application/pdf').send(bytes);
}));
module.exports=router;
