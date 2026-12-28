const {explain}=require('../Reasoning/explanation');
const {visual}=require('../Reasoning/visual');
const {summary}=require('../VivaV3/synthesis');
const {provider}=require('../providers/gemini');
const {minimizedAnswer}=require('../VivaV3/policy');

const clean=(value,max=160)=>minimizedAnswer(String(value??'')).slice(0,max);
function trimToSentence(value,max=360){
  const text=minimizedAnswer(String(value??'')).replace(/\s+/g,' ').trim();
  if(!text)return null;
  if(text.length<=max)return text;
  const slice=text.slice(0,max);
  const boundary=Math.max(slice.lastIndexOf('. '),slice.lastIndexOf('! '),slice.lastIndexOf('? '),slice.endsWith('.')?slice.length-1:-1);
  if(boundary>=Math.floor(max*0.45))return slice.slice(0,boundary+1).trim();
  const wordEnd=slice.lastIndexOf(' ');
  return (wordEnd>=Math.floor(max*0.5)?slice.slice(0,wordEnd):slice).trim()+'…';
}
const kinds={ui_component:'Interface',frontend_handler:'Interface logic',http_request:'Request',express_endpoint:'Endpoint',
  express_route:'Route',route_handler:'Handler',mongo_operation:'Database call',mongoose_model:'Model',mongo_collection:'Collection'};

function freeze(row,job,domains,projectArtifact,understandingArtifact=null){
  const local=explain(job,projectArtifact,{understanding:understandingArtifact}), project=local.project;
  const competence=summary(row,domains,provider,process.env).competency;
  const known=new Set(row.catalogue.features.map(f=>f.id));
  const workflows=project.features.filter(flow=>flow.status==='RESOLVED' && known.has(flow.id)).slice(0,3).map(flow=>{
    const detail=visual(job.result,{mode:'feature',feature:flow.id,page:0});
    const nodes=new Map(detail.nodes.map(node=>[node.id,node]));
    const edges=detail.edges.filter(e=>kinds[nodes.get(e.from)?.kind]&&kinds[nodes.get(e.to)?.kind]).slice(0,10)
      .map(({from,to,status,type})=>({from,to,status,type}));
    const ids=new Set(edges.flatMap(edge=>[edge.from,edge.to]));
    return {id:flow.id,title:clean(flow.activity||flow.title),route:clean(flow.title),explanation:clean(flow.explanation,300),
      nodes:[...ids].map(id=>{const node=nodes.get(id);return {id,label:kinds[node.kind]+' / '+clean(node.label,60)};}),
      edges,limitations:flow.limitations.map(item=>clean(item,200))};
  });
  const questionRemarks=competence.remarks.map(item=>{
    const observations=item.concepts.map(c=>({topic:c.id,status:c.status,evidenceIds:c.evidenceIds,action:c.status==='DEMONSTRATED'?null:clean(c.practice)}));
    const bestRationale=item.rationale||item.publicRationale||null;
    const rationale=bestRationale ? trimToSentence(bestRationale,500) : null;
    return {questionId:item.questionId,sequence:item.sequence,origin:item.origin,state:item.state,level:item.level,
      clarification:item.clarification,observations,rationale};
  });
  const holisticSummary = row.holisticReview?.summary ? {
    status: row.holisticReview.status || (row.holisticReview.provenance?.origin && row.holisticReview.provenance.origin !== 'DETERMINISTIC_SOURCE' ? 'VALIDATED_AI' : 'DETERMINISTIC_FALLBACK'),
    summary: trimToSentence(row.holisticReview.summary, 520),
    domainStrengths: (row.holisticReview.domainStrengths || []).slice(0, 5).map(s => trimToSentence(s, 220)).filter(Boolean),
    knowledgeGaps: (row.holisticReview.knowledgeGaps || []).slice(0, 5).map(s => trimToSentence(s, 220)).filter(Boolean),
    architectureVsImplementation: trimToSentence(row.holisticReview.architectureVsImplementation, 380),
    flaggedInconsistencies: (row.holisticReview.flaggedInconsistencies || []).slice(0, 5).map(f => ({
      questionNumbers: (f.questionNumbers || []).slice(0, 4),
      description: trimToSentence(f.description, 260)
    })),
    recommendations: (row.holisticReview.recommendations || []).slice(0, 5).map(r => trimToSentence(r, 220)).filter(Boolean),
    origin: row.holisticReview.provenance?.origin || null,
    model: row.holisticReview.provenance?.model || null,
    scoreMutated: false
  } : null;
  const narrativeWithHolistic = holisticSummary ? { ...competence.narrative, holisticSummary } : competence.narrative;
  return {schema:'codedna.report-explanation/3',identity:{registration:row.participantRegistration||null},
    project:{summary:clean(project.summary,420),
      origin:local.prioritization==='GEMINI_VALIDATED'?'CACHED_GEMINI_EVIDENCE_SELECTION':
        local.prioritization==='GROQ_VALIDATED'?'CACHED_GROQ_EVIDENCE_SELECTION':
        local.prioritization==='LOCAL_MODEL_VALIDATED'?'LOCAL_MODEL_INTERPRETATION':
        local.prioritization==='ANTIGRAVITY_HELIUM_VALIDATED'?'ANTIGRAVITY_HELIUM_VALIDATED':
        local.prioritization==='ANTIGRAVITY_CLI_VALIDATED'?'ANTIGRAVITY_CLI_VALIDATED':
        local.prioritization==='SYNTHETIC_FIXTURE'?'SYNTHETIC_FIXTURE':'STATIC_SOURCE',
      technology:project.technology,workflows,unresolved:job.result.coverage.flows.UNRESOLVED+job.result.coverage.flows.PARTIALLY_RESOLVED,
      qualityRules:local.quality.rules.map(({ruleId,...rule})=>({id:ruleId,...rule})),qualitySummary:clean(local.quality.summary,260)},
    competency:{narrative:narrativeWithHolistic,questionRemarks,demonstrated:competence.demonstrated.slice(0,5).map(i=>({question:i.question,concept:clean(i.concept,240)})),
      gaps:competence.gaps.slice(0,5).map(({question,kind,practice})=>({question,kind,practice:clean(practice)}))}};
}
function validateExtension(payload){
  const x=payload.explanation;
  const shape=(entry,keys)=>entry && Object.keys(entry).length===keys.length && keys.every(key=>Object.hasOwn(entry,key));
  const revision=payload.schema.split('/').at(-1);
  const extensionVersion=Number(revision)-3;
  const isDynamicPlan=payload.snapshot?.policies?.plan==='codedna.viva-plan-dynamic/1';
  const remarkCount=x.competency?.questionRemarks?.length;
  if(!shape(x,['schema','identity','project','competency'])||x.schema!==('codedna.report-explanation/'+extensionVersion)||
    !shape(x.identity,['registration'])||(x.identity.registration!==null&&(typeof x.identity.registration!=='string'||x.identity.registration.length>48))||
    !Array.isArray(x.project?.workflows)||x.project.workflows.length>3||
    !Array.isArray(x.competency?.questionRemarks)||remarkCount!==payload.viva.questions.length||
    (isDynamicPlan?(remarkCount<5||remarkCount>20):remarkCount!==10)) throw Error('Invalid report explanation');
  const flows = new Set(payload.projectIntelligence.flows.map(flow=>flow.id));
  for(const flow of x.project.workflows){
    const ids=new Set(flow.nodes.map(node=>node.id));
    if(!flows.has(flow.id)||flow.edges.length>10||!flow.edges.every(edge=>ids.has(edge.from)&&ids.has(edge.to)))
      throw Error('Invalid frozen architecture');
  }
  for(const [i,item] of x.competency.questionRemarks.entries()){
    const question=payload.viva.questions[i];
    const matching=question.responses.find(response=>response.kind===(item.clarification?.disposition==='COMMITTED'?'FOLLOWUP':'CORE'));
    if(!shape(item,['questionId','sequence','origin','state','level','clarification','observations',...(extensionVersion>=2?['rationale']:[])]) ||
      (extensionVersion>=2 && item.rationale!==null && (typeof item.rationale!=='string' || item.rationale.length>(extensionVersion===3?500:360)))||
      item.questionId!==question.questionId||item.sequence!==i+1||item.level!==(matching?.proposedLevel??null)||
      !item.observations.every(observation=>shape(observation,['topic','status','evidenceIds','action'])&&
        observation.evidenceIds.every(id=>question.evidenceIds.includes(id)))) throw Error('Invalid frozen competency');
  }
}
module.exports={freeze,validateExtension};
