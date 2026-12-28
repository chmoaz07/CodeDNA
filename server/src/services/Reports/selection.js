const severity={HIGH:3,MEDIUM:2,LOW:1};
const outcome={ISSUE_DETECTED:4,POTENTIAL_ISSUE:3,PARTIAL_EVIDENCE:2,OBSERVED_CONTROL:1};
function prioritize(findings,cited){
  return [...findings].sort((a,b)=>(outcome[b.outcome]||0)-(outcome[a.outcome]||0) ||
    (severity[b.severity]||0)-(severity[a.severity]||0) || Number(cited.has(b.findingId))-Number(cited.has(a.findingId)) ||
    Number(b.evidenceStrength==='DIRECT')-Number(a.evidenceStrength==='DIRECT') || a.findingId.localeCompare(b.findingId));
}
const topics={purpose:'project purpose',usage:'user workflow',frontend:'frontend responsibility',backend:'server responsibility',data:'data handling',ui:'user interaction',request:'request flow',result:'observable result',separation:'separation of responsibilities',diagnostic:'diagnosis',feedback:'user feedback',testchange:'verification of the proposed change'};
function explanations(row,domains){
  return domains.map(d=>{
    const observations=[];
    for(const id of d.questionIds){
      const answers=row.answers.filter(a=>a.questionId===id||a.questionId===id+'_c');
      const latest=answers.at(-1);
      for(const concept of latest?.assessment?.concepts||[]){
        if(topics[concept.id]) {
          const validation = concept.id==='separation' && row.plan?.questions.find(question=>question.questionId===id)?.intent==='input-check';
          observations.push({topic:validation?'server input validation':topics[concept.id],status:concept.status,origin:latest.assessment.origin,questionId:id});
        }
      }
    }
    return {criterionId:d.criterionId,approvedLevel:d.approvedLevel,proposedLevel:d.proposedLevel,decision:d.latestReview.action,observations};
  });
}
module.exports={prioritize,explanations};
