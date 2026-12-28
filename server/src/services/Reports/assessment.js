const { assertSnapshot, ELIGIBLE } = require('../AssessmentRubric/evidence');
const { byId } = require('../AssessmentRubric/policy');
const { domainStates } = require('../VivaV3/lifecycle');
const { hash, level } = require('../VivaV3/policy');
const { hashObject, canonical } = require('./integrity');
const { supports,resolve } = require('./versions');

const plain = v => JSON.parse(JSON.stringify(v));
const same = (a,b) => hashObject(plain(a)) === hashObject(plain(b));
function inspect(row, job) {
  const reasons = new Set();
  const pin = row.pinnedQuality;
  const ev = pin?.evidence;
  const result = job.result;
  let marks = null;
  const domains = domainStates(row);
  if (!ev) reasons.add('HISTORICAL_EVIDENCE_UNAVAILABLE');
  if (!supports('rubric',row.rubricVersion) || !supports('viva',row.policyVersion) ||
      (row.plan && !supports('plan',row.plan.version)) || (ev && !supports('evidence',ev.evidencePolicy)) ||
      row.answers.some(a=>a.assessment && !supports('answer',a.assessment.schemaVersion))) reasons.add('UNSUPPORTED_POLICY');
  if (row.phase !== 'APPROVED' || !row.approvedAt || !row.completedAt || domains.some(d=>!level(d.approvedLevel))) reasons.add('VIVA_PENDING');
  if (!pin?.criteria || pin.criteria.length !== 5 || !pin.criteria.every(c=>level(c.approvedLevel) && c.status==='APPROVED' && c.sufficiency===ELIGIBLE)) reasons.add('QUALITY_PENDING');
  try {
    assertSnapshot(result,job.quality);
    const ensure = ok => { if (!ok) throw Error('Evidence conflict'); };
    ensure(String(job.owner)===String(row.owner) && String(job._id)===String(row.project) && row.snapshotId===result.snapshotId);
    if (ev) {
      ensure(ev.schema==='codedna.quality-approval/1' && hashObject(ev)===pin.digest && ev.projectId===String(row.project) &&
        ev.owner===String(row.owner) && ev.snapshotId===row.snapshotId && ev.assessmentId===String(row.projectAssessment) &&
        pin.revision===ev.revision && ev.rubricVersion===row.rubricVersion && ev.analyzer===result.analyzerVersion &&
        ev.engine===job.quality.engineVersion && ev.rulePolicy===job.quality.rulePolicyVersion &&
        ev.findingsDigest===hashObject(plain(job.quality.findings)) && same(ev.rules,job.quality.ruleResults));
      ensure(same(ev.criteria.map(({criterionId,status,sufficiency,approvedLevel})=>({criterionId,status,sufficiency,approvedLevel})),pin.criteria));
      for (const c of ev.criteria) {
        ensure(byId[c.criterionId]?.pillar==='PROJECT_QUALITY');
        if (!level(c.approvedLevel)) continue;
        const review=ev.reviews.filter(r=>r.criterionId===c.criterionId).at(-1);
        ensure(review && String(review.actor)===String(row.owner) && review.approvedLevel===c.approvedLevel && c.latestReview?.action===review.action);
      }
    }
    if (row.plan) {
      const entities=new Set(result.entities.map(e=>e.id));
      const flows=new Map(result.featureFlows.map(f=>[f.id,f]));
      const questions=row.plan.questions;
      const isDynamic=row.plan.version==='codedna.viva-plan-dynamic/1';
      ensure(row.plan.snapshotId===row.snapshotId && row.plan.digest===hash(JSON.stringify(questions)) &&
        questions.length>=(isDynamic?5:10) && questions.length<=(isDynamic?20:10) &&
        new Set(questions.map(q=>q.questionId)).size===questions.length);
      const validDomainIds=new Set(domains.map(d=>d.criterionId));
      for (const [index,q] of questions.entries()) {
        const isTeacherManual=Boolean(q.teacherAuthored || q.manualGradingOnly);
        ensure(q.sequence===index+1 && validDomainIds.has(q.criterionId));
        if (!isDynamic) ensure(q.criterionId===domains[Math.floor(index/2)].criterionId);
        if (isTeacherManual) {
          ensure(Array.isArray(q.evidenceIds) && q.evidenceIds.every(id=>entities.has(id)));
        } else {
          const flow=flows.get(q.featureId);
          ensure(flow && q.evidenceIds.length && q.evidenceIds.every(id=>entities.has(id)&&flow.evidenceIds.includes(id)));
        }
        const answers=row.answers.filter(a=>a.coreIndex===index);
        ensure(answers.every(a=>!a.assessment || (a.assessment.questionId===q.questionId && a.assessment.criterionId===q.criterionId &&
          (!a.assessment.origin || a.assessment.origin!=='SYNTHETIC_TRANSPORT' || row.privacy.evidenceClass==='SYNTHETIC_TEST'))));
        ensure(answers.every(a=>!a.assessment?.binding || (
          a.assessment.binding.attemptId===row.attemptId && a.assessment.binding.snapshotId===row.snapshotId &&
          a.assessment.binding.planDigest===row.plan.digest && a.assessment.binding.rubricVersion===row.rubricVersion &&
          a.assessment.binding.responseDigest===a.requestDigest &&
          a.requestDigest===hash(JSON.stringify([a.questionId,a.disposition==='SKIPPED',a.text || ''])))));
        ensure(answers.every(a=>a.questionId===(a.kind==='CORE'?q.questionId:q.questionId+'_c')));
        if (row.phase==='APPROVED') ensure(answers.filter(a=>a.kind==='CORE').length===1 && answers.length<=2 &&
          answers.every(a=>['COMMITTED','SKIPPED'].includes(a.disposition)));
      }
      if (row.phase==='APPROVED') ensure(domains.every(d=>String(d.latestReview?.actor)===String(row.owner) &&
        same(d.questionIds,d.latestReview.questionIds)));
    } else if (row.phase==='APPROVED') ensure(false);
    if (!reasons.size) {
      marks=resolve(row.rubricVersion).score({rubricVersion:row.rubricVersion,participantState:'VIVA_APPROVED',criteria:[...pin.criteria,
        ...domains.map(d=>({criterionId:d.criterionId,status:'APPROVED',approvedLevel:d.approvedLevel,sufficiency:ELIGIBLE}))]});
      ensure(marks.total!==null);
    }
  } catch {reasons.add('INTEGRITY_CONFLICT');marks=null;}
  return {assessmentId:String(row._id),participantLabel:row.participantLabel,projectId:String(row.project),phase:row.phase,
    revision:row.revision,issuedReportCount:row.issuedReportCount||0,qualityRevision:pin?.revision??null,
    status:reasons.size?'BLOCKED':'READY',reasons:[...reasons],marks};
}

function assemble(row,job,ready,{revision,issuedAt,previousDigest=null,amendment=null,projectArtifact=null,understandingArtifact=null}) {
  if (ready.status!=='READY') throw Error('Evidence incomplete');
  const {rubric,mapping}=resolve(row.rubricVersion);
  const {result,quality}=job;
  const {evidence:ev,digest:qualityDigest}=row.pinnedQuality;
  const domains=domainStates(row);
  const core=row.plan.questions.map((q,i)=>({questionId:q.questionId,criterionId:q.criterionId,question:q.questionText,
    featureId:q.featureId,evidenceIds:q.evidenceIds,responses:row.answers.filter(a=>a.coreIndex===i).map(a=>({
      kind:a.kind,disposition:a.disposition,state:a.state,origin:a.assessment?.origin||'LOCAL_REVIEW',
      assessmentVersion:a.assessment?.schemaVersion||null,proposedLevel:a.assessment?.proposedLevel??null
    }))}));
  const criteria=rubric.criteria.map(({id,name,pillar})=>{
    const item=ev.criteria.find(c=>c.criterionId===id)||domains.find(d=>d.criterionId===id);
    return {id,name,pillar,level:item.approvedLevel,marks:item.approvedLevel*2.5,maximum:10,
      decision:item.latestReview.action,evidenceIds:item.questionIds||item.latestReview.evidenceIds||[],
      ruleIds:ev.rules.filter(r=>mapping[r.ruleId]?.criterionId===id).map(r=>r.ruleId),
      recommendationOrigin:item.recommendation ? 'RECORDED_PROJECT_INTERPRETATION' : null,
      proposedLevel:item.proposedLevel??null,reviewedAt:new Date(item.latestReview.at).toISOString()};
  });
  const policies={rubric:row.rubricVersion,viva:row.policyVersion,plan:row.plan.version,evidence:ev.evidencePolicy,
    scoring:'codedna.half-unit/1',analyzer:result.analyzerVersion,rules:quality.rulePolicyVersion};
  const supp = Array.isArray(row.supplementaryQuestions) && row.supplementaryQuestions.length
    ? row.supplementaryQuestions.map(({ id, criterionId, questionText, responseText, note }) => ({
        id, criterionId, questionText, responseText: responseText || '', note: note || '',
        manualOnly: true, increasesMaxMarks: false
      }))
    : [];
  const reviewedEvidencePayload = supp.length
    ? { plan: row.plan, answers: row.answers.map(({ requestId, requestDigest, ...a }) => a), reviews: row.reviews, supplementaryQuestions: supp }
    : { plan: row.plan, answers: row.answers.map(({ requestId, requestDigest, ...a }) => a), reviews: row.reviews };
  const snapshot={schema:'codedna.individual-snapshot/1',assessmentId:String(row._id),projectId:String(row.project),
    projectAssessmentId:String(row.projectAssessment),snapshotId:row.snapshotId,approvedAt:new Date(row.approvedAt).toISOString(),
    qualityRevision:ev.revision,qualityDigest,planDigest:row.plan.digest,policies,criteria,
    reviewedEvidenceDigest:hashObject(plain(reviewedEvidencePayload))};
  const {prioritize,explanations}=require('./selection');
  const ranked=prioritize(quality.findings,new Set(ev.reviews.flatMap(r=>r.evidenceIds||[])));
  const scopeLimitation = core.length < 10
    ? [`Short-scope examination: ${core.length} questions were assessed across the five domains rather than the recommended 10-question undergraduate viva. Narrower coverage does not carry equal reliability to a full 10-question examination.`]
    : core.length > 10
      ? [`Extended examination: ${core.length} questions were assessed across the five domains. Maximum developer-understanding marks remain 50.`]
      : [];
  const payload=plain({schema:'codedna.assessment-report/6',explanation:require('./explainable').freeze(row,job,domains,projectArtifact,understandingArtifact),reportId:'rpt_'+row._id,revision,issuedAt,previousDigest,amendment,
    participant:row.participantLabel,project:job.title||'Submitted project',evidenceClass:row.privacy.evidenceClass,
    snapshot,snapshotDigest:hashObject(snapshot),marks:ready.marks,projectIntelligence:{stack:result.compatibility.stack,
      intake:result.sourceIdentity.type,commit:result.sourceIdentity.commit||null,archiveHash:result.sourceIdentity.archiveHash,
      contentHash:result.sourceIdentity.analyzedContentHash,files:result.manifest.files.length,parsed:result.coverage.parsed,
      eligible:result.coverage.parseEligible,flows:row.catalogue.features.map(f=>({id:f.id,label:f.label,method:f.method,status:f.status,evidenceIds:f.evidenceIds})),
      unresolvedFlows:row.catalogue.unresolved},quality:{totalFindings:quality.findings.length,
      omittedFindings:Math.max(0,ranked.length-40),selectionPolicy:'materiality/1',findings:ranked.slice(0,40).map(f=>({id:f.findingId,rule:f.ruleId,title:f.title,outcome:f.outcome,strength:f.evidenceStrength,
        recommendation:f.recommendation,locations:f.sourceReferences.slice(0,3),evidenceIds:f.intelligenceEvidenceIds.slice(0,6)})),
      rules:ev.rules.map(r=>({id:r.ruleId,outcome:r.outcome})),limitations:quality.limitations},
    overview:{purpose:row.catalogue.purpose||null,contextOrigin:row.catalogue.verification,
      features:row.catalogue.features.map(f=>f.label),controls:quality.findings.filter(f=>f.outcome==='OBSERVED_CONTROL').slice(0,3).map(f=>f.findingId),
      concerns:quality.findings.filter(f=>['ISSUE_DETECTED','POTENTIAL_ISSUE'].includes(f.outcome)).slice(0,3).map(f=>f.findingId)},
    viva:{origin:row.plan.origin,questions:core,domains:explanations(row,domains),...(supp.length ? { supplementaryQuestions: supp } : {})},decisions:[...ev.reviews,...row.reviews].map(r=>({action:r.action,
      criterion:r.criterionId||null,level:r.approvedLevel??r.level??null,at:new Date(r.at).toISOString()})),
    limitations:['Static analysis covers the submitted source and supported patterns. Runtime behavior requires separate observation.',
      'Viva evidence records an individual explanation. A proposed modification was discussed; execution was not observed.',
      'Source hashes identify captured content. They cannot establish who authored it. Rubric calibration awaits independent review.',
      ...scopeLimitation]});
  validate(payload);
  return payload;
}
function validate(p) {
  if (!supports('report',p.schema) || !/^rpt_[a-f0-9]{24}$/.test(p.reportId) || !Number.isSafeInteger(p.revision) || p.revision<1 ||
      p.snapshotDigest!==hashObject(p.snapshot) || p.reportId!=='rpt_'+p.snapshot.assessmentId || p.snapshot.criteria.length!==10 ||
      canonical(p).length>256*1024) throw Error('Invalid report contract');
  const {byId,score}=resolve(p.snapshot.policies.rubric,p.snapshot.policies.scoring);
  const criteria=p.snapshot.criteria.map(c=>{
    if (!level(c.level)||c.marks!==c.level*2.5 || c.maximum!==10 || byId[c.id]?.name!==c.name || byId[c.id]?.pillar!==c.pillar) throw Error('Invalid criterion');
    return {criterionId:c.id,status:'APPROVED',sufficiency:ELIGIBLE,approvedLevel:c.level};
  });
  const s=p.snapshot, policies=s.policies;
  const validPolicies=['rubric','viva','plan','evidence','scoring'].every(kind=>supports(kind,policies[kind]));
  const hex=v=>typeof v==='string' && /^[0-9a-f]{64}$/.test(v);
  const date=v=>typeof v==='string' && Number.isFinite(Date.parse(v));
  const ids=new Set(p.viva.questions.map(q=>q.questionId));
  const isDynamicPlan=policies.plan==='codedna.viva-plan-dynamic/1';
  if(!validPolicies||s.schema!=='codedna.individual-snapshot/1'||!/^snap_[0-9a-f]{64}$/.test(s.snapshotId)||
    ![s.qualityDigest,s.planDigest,s.reviewedEvidenceDigest,p.projectIntelligence.contentHash,p.projectIntelligence.archiveHash].every(hex)||
    (p.previousDigest!==null&&!hex(p.previousDigest))||!date(s.approvedAt)||(p.issuedAt!==null&&!date(p.issuedAt))||
    !['MERN','MEAN'].includes(p.projectIntelligence.stack)||p.projectIntelligence.flows.length>30||
    p.viva.questions.length<(isDynamicPlan?5:10)||p.viva.questions.length>(isDynamicPlan?20:10)||ids.size!==p.viva.questions.length||
    p.quality.findings.length>40||p.quality.findings.length>p.quality.totalFindings||
    !p.snapshot.criteria.every(c=>date(c.reviewedAt)&&Array.isArray(c.evidenceIds)&&
      (!c.id.startsWith('DU')||(c.evidenceIds.length>=1&&c.evidenceIds.length<=(isDynamicPlan?20:2)&&c.evidenceIds.every(id=>ids.has(id))))))throw Error('Invalid evidence contract');
  if(p.schema!=='codedna.assessment-report/1'){
    if(p.viva.domains?.length!==5 || p.quality.omittedFindings!==p.quality.totalFindings-p.quality.findings.length ||
      !p.viva.questions.every((q,i)=>(isDynamicPlan ? /^DU-0[1-5]$/.test(q.criterionId) : q.criterionId==='DU-0'+(Math.floor(i/2)+1)) &&
        q.responses.filter(a=>a.kind==='CORE').length===1 &&
        q.responses.every(a=>['COMMITTED','SKIPPED'].includes(a.disposition))) ||
      !p.viva.domains.every((d,i)=>d.criterionId==='DU-0'+(i+1)&&s.criteria.find(c=>c.id===d.criterionId)?.level===d.approvedLevel &&
        d.observations.every(o=>p.viva.questions.some(q=>q.questionId===o.questionId&&q.criterionId===d.criterionId))))throw Error('Invalid competency evidence');
  }
  if (p.viva.supplementaryQuestions !== undefined) {
    if (!Array.isArray(p.viva.supplementaryQuestions) || p.viva.supplementaryQuestions.length > 20 ||
        !p.viva.supplementaryQuestions.every((sq) => sq && /^DU-0[1-5]$/.test(sq.criterionId) && typeof sq.questionText === 'string' && sq.manualOnly === true && sq.increasesMaxMarks === false)) {
      throw Error('Invalid supplementary questions');
    }
  }
  if(['codedna.assessment-report/4','codedna.assessment-report/5','codedna.assessment-report/6'].includes(p.schema)) require('./explainable').validateExtension(p);
  if (!same(p.marks,score({rubricVersion:p.snapshot.policies.rubric,criteria,participantState:'VIVA_APPROVED'}))) throw Error('Inconsistent marks');
}
module.exports={inspect,assemble,validate};
