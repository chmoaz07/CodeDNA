const { level, answerPermission, answerUnavailabilityReason } = require('./policy');
const { byId: rubric } = require('../AssessmentRubric/policy');

const focus = {
  purpose:'Explain the user problem and the outcome the feature delivers.',usage:'Give a concrete situation in which someone would use it.',
  frontend:'Identify the interface role and how the user interacts with it.',backend:'Trace the server handler and its responsibility.',
  data:'Explain which records the operation reads or changes.',ui:'Describe the action that begins the workflow.',
  request:'Trace the request from the interface to the server.',result:'Describe what the user sees after the operation.',
  separation:'Explain a practical reason for the division of responsibility.',diagnostic:'Name a first diagnostic check and explain what it can rule out.',
  feedback:'Describe clear feedback for the failed action.',testchange:'Explain how to verify both the failure response and what the user sees.'
};
const topics = {
  purpose:'the user goal and expected outcome',usage:'a concrete situation for using the feature',
  frontend:'the role of the browser interface',backend:'the responsibility of the Express handler',
  data:'the MongoDB operation',ui:'the user action that starts the workflow',
  request:'how the browser reaches the API',result:'the expected visible result',
  separation:'why data access belongs behind the API',diagnostic:'a first check and what it would rule out',
  feedback:'helpful feedback after a failed action',testchange:'how to verify the failure behavior'
};
const list = new Intl.ListFormat('en');
const lower = text => text.charAt(0).toLowerCase()+text.slice(1);
function publicRationale(concepts, feature) {
  if (!concepts.length) return null;
  const name = /^(React|Angular)$/.test(feature?.facts?.frontendKind || '') ? feature.facts.frontendKind : null;
  const operation = /^[a-z][a-zA-Z]{1,30}$/.test(feature?.facts?.operationName || '') ? feature.facts.operationName : null;
  const fact = concept => concept.topic || ({
    ...topics, frontend:name ? 'the role of '+name+' in the browser' : topics.frontend,
    data:operation ? 'the MongoDB '+operation+' operation' : topics.data
  })[concept.id] || 'the workflow covered by this question';
  const sentence = (status, lead) => {
    const selected = concepts.filter(concept => concept.status === status);
    return selected.length ? lead+list.format([...new Set(selected.map(fact))])+'.' : '';
  };
  return [
    sentence('DEMONSTRATED','The response explained '),
    sentence('PARTIALLY_DEMONSTRATED','The response gave part of the explanation for '),
    sentence('CONTRADICTED','The response conflicted with the expected explanation of '),
    sentence('NOT_DEMONSTRATED','The response left out '),
    sentence('UNRESOLVED','The response did not establish ')
  ].filter(Boolean).join(' ');
}
function examplesByDomain(remarks, predicate) {
  const byDomain = new Map();
  for (const remark of remarks) {
    const concept = remark.concepts.find(predicate);
    if (concept && !byDomain.has(remark.criterionId)) byDomain.set(remark.criterionId,{remark,concept});
  }
  return [...byDomain.values()];
}
function summary(row, domains, provider, env) {
  if(!['SUBMITTED','APPROVED'].includes(row.phase)) return {};
  const byQuestion = new Map((row.plan?.questions || []).map(q=>[q.questionId,q]));
  const features = new Map((row.catalogue?.features || []).map(feature=>[feature.id,feature]));
  const remarks = row.answers.filter(answer=>answer.kind==='CORE').map(base=>{
    const clarification=row.answers.find(a=>a.kind==='FOLLOWUP'&&a.coreIndex===base.coreIndex);
    const effective=clarification?.disposition==='COMMITTED'?clarification.assessment:base.assessment;
    const question=byQuestion.get(base.questionId);
    if (!question) return null;
    const concepts=(effective?.concepts || []).map(concept=>{
      const description=question.concepts.find(item=>item.id===concept.id)?.description;
      if (question.intent==='input-check' && concept.id==='separation') return {...concept,description,
        topic:'why the server validates input',practice:'Explain why the server checks incoming data even when the browser checks it too.'};
      return {...concept,description,practice:focus[concept.id]?.trim() || 'Review the question and explain the relevant source flow.'};
    });
    return { questionId:base.questionId,criterionId:question.criterionId,sequence:question.sequence,
      state:base.disposition==='SKIPPED'?'SKIPPED':effective?.status || 'UNASSESSED',
      level:effective?.proposedLevel ?? null, origin:effective?.origin ?? null,
      rationale:effective?.assessmentExplanation ?? null,
      publicRationale:publicRationale(concepts,features.get(question.featureId)),
      anchor:effective?.anchorReference ?? null,
      clarification:clarification ? {disposition:clarification.disposition, before:base.assessment?.proposedLevel ?? null,
        after:clarification.assessment?.proposedLevel ?? null} : null, concepts };
  }).filter(Boolean);
  const demonstrated=remarks.flatMap(q=>q.concepts.filter(c=>c.status==='DEMONSTRATED').map(c=>({question:q.sequence,concept:c.description,topic:c.id})));
  const gaps=remarks.filter(q=>q.state!=='SKIPPED').flatMap(q=>q.concepts.filter(c=>c.status!=='DEMONSTRATED').map(c=>({
    question:q.sequence,kind:c.status,concept:c.description,practice:c.practice
  })));
  const approved=domains.filter(domain=>level(domain.approvedLevel));
  const clarificationCount=remarks.filter(item=>item.clarification?.disposition==='COMMITTED').length;
  const strengthExamples=examplesByDomain(remarks,c=>c.status==='DEMONSTRATED').slice(0,3);
  const gapExamples=examplesByDomain(remarks,c=>c.status!=='DEMONSTRATED').slice(0,3);
  const noRecommendation=remarks.filter(q=>q.state!=='SKIPPED' && !level(q.level));
  const pending=noRecommendation.length;
  const localOnly=row.privacy?.mode==='LOCAL';
  const awaitingApproval=domains.length-approved.length;
  const approvedIds=new Set(approved.map(domain=>domain.criterionId));
  const approvedWithoutRecommendation=noRecommendation.filter(q=>approvedIds.has(q.criterionId));
  const pendingWithoutRecommendation=noRecommendation.filter(q=>!approvedIds.has(q.criterionId));
  const manual=approved.filter(domain=>domain.latestReview?.action==='CORRECT').length;
  const confirmed=approved.filter(domain=>domain.latestReview?.action==='CONFIRM').length;
  const gemini=remarks.filter(q=>q.origin==='GEMINI' && level(q.level)).length;
  const groq=remarks.filter(q=>q.origin==='GROQ' && level(q.level)).length;
  const localModel=remarks.filter(q=>q.origin==='LOCAL_MODEL' && level(q.level)).length;
  const helium=remarks.filter(q=>q.origin==='ANTIGRAVITY_HELIUM' && level(q.level)).length;
  const agyCli=remarks.filter(q=>q.origin==='ANTIGRAVITY_CLI' && level(q.level)).length;
  const fixtures=remarks.filter(q=>q.origin==='SYNTHETIC_TRANSPORT' && level(q.level)).length;
  const declinedAi=Boolean(row.privacy?.participantAt && !row.privacy?.participantAllowed && !localOnly);
  const questionRefs=items=>list.format(items.map(q=>'Q'+q.sequence));
  const skipped=remarks.filter(q=>q.state==='SKIPPED').map(q=>q.sequence);
  const describe=items=>list.format(items.map(({remark,concept})=>{
    const fallback=concept.description ? lower(String(concept.description).replace(/\.$/,'').slice(0,96)) : 'the workflow topic';
    return (concept.topic||topics[concept.id]||fallback)+' (Q'+remark.sequence+')';
  }));
  const details=[
    strengthExamples.length ? 'Responses explained '+describe(strengthExamples)+'.' : null,
    gapExamples.length ? 'Topics to revisit in practice include '+describe(gapExamples)+'.' : null,
    clarificationCount ? clarificationCount+' follow-up responses contributed additional evidence.' : null,
    approved.length ? 'Approved levels (out of 4): '+list.format(approved.map(domain=>rubric[domain.criterionId].name+' '+domain.approvedLevel))+'.' : null,
    manual ? 'Evaluator-set levels cover '+manual+' '+(manual===1?'domain.':'domains.') : null,
    confirmed ? 'The evaluator confirmed recommendations for '+confirmed+' '+(confirmed===1?'domain.':'domains.') : null,
    gemini ? 'Gemini returned numeric recommendations for '+gemini+' of '+remarks.length+' core questions.' : null,
    groq ? 'Groq returned numeric recommendations for '+groq+' of '+remarks.length+' core questions.' : null,
    localModel ? 'The configured local model analyzed and returned numeric recommendations for '+localModel+' of '+remarks.length+' core questions.' : null,
    helium ? 'Helium returned numeric recommendations for '+helium+' of '+remarks.length+' core questions.' : null,
    agyCli ? 'Antigravity CLI returned numeric recommendations for '+agyCli+' of '+remarks.length+' core questions.' : null,
    fixtures ? 'The synthetic test provider returned numeric recommendations for '+fixtures+' of '+remarks.length+' core questions.' : null,
    localOnly ? 'No semantic recommendations were requested for this local viva.' : null,
    declinedAi ? 'The participant declined AI answer processing at session notice; review saved answers manually.' : null,
    !localOnly && !declinedAi && approvedWithoutRecommendation.length
      ? 'No semantic recommendation for '+questionRefs(approvedWithoutRecommendation)+'. The evaluator approved the corresponding domain decisions.' : null,
    !localOnly && !declinedAi && pendingWithoutRecommendation.length
      ? 'No semantic recommendation for '+questionRefs(pendingWithoutRecommendation)+'. The corresponding domains still need evaluator decisions.' : null,
    skipped.length ? 'Skipped questions '+list.format(skipped.map(sequence=>'Q'+sequence))+'.' : null
  ].filter(Boolean);
  const lowest=approved.reduce((minimum,domain)=>!minimum||domain.approvedLevel<minimum.approvedLevel?domain:minimum,null);
  const priorityGap=gapExamples.find(({remark})=>remark.criterionId===lowest?.criterionId) ||
    gapExamples.find(({concept})=>concept.status==='CONTRADICTED') || gapExamples[0];
  const narrative={details,
    overview: row.phase==='APPROVED' ? 'The evaluator approved all five viva domains.' :
      awaitingApproval ? (awaitingApproval===1 ? 'One viva domain needs an evaluator decision.' :
        awaitingApproval+' viva domains need evaluator decisions.') :
        'The evaluator recorded all domain levels. The viva is ready for final approval.',
    priority:awaitingApproval ? 'Review both committed answers and the linked source evidence for each open domain.' :
      priorityGap ? 'Practice next: '+lower(priorityGap.concept.practice) :
        'Ask the participant to demonstrate a related workflow and explain what changes when an API call fails.',
    clarificationCount,pending,approvedDomains:approved.length,
    limitations:'This assessment reflects the captured answers, source evidence and recorded review decisions.'
  };
  const evidenceLimited = Boolean(row.privacy?.evidenceLimited || row.plan?.mode === 'EVIDENCE_LIMITED');
  const proposed = !evidenceLimited && domains.every(d=>level(d.proposedLevel)) ? domains.reduce((total,d)=>total+d.proposedLevel*2.5,0) : null;
  const eligible=row.answers.filter(a=>a.externalAllowed && a.disposition==='COMMITTED' && a.state==='PENDING_REVIEW').length;
  const configured=provider.config().enabled && answerPermission(row,env);
  const evaluation=row.evaluation ? {status:row.evaluation.status,total:row.evaluation.total,
    remaining:row.evaluation.remaining.length,code:row.evaluation.code??null} : null;
  return { evaluation, competency:{schema:'codedna.competency-explanation/1',remarks,demonstrated,gaps,
    proposedSubtotal:proposed, pending,narrative,
    eligible, canEvaluate:row.phase==='SUBMITTED' && configured && eligible>0 && evaluation?.status!=='QUEUED',
    aiAvailabilityReason: row.privacy ? answerUnavailabilityReason(row, env) : null } };
}
module.exports={summary};
