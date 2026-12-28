const label=value=>String(value||'').toLowerCase().replaceAll('_',' ');
const originDisplayNames={GEMINI:'Gemini',GROQ:'Groq',LOCAL_MODEL:'Local model',ANTIGRAVITY_HELIUM:'Helium',ANTIGRAVITY_CLI:'Antigravity CLI',SYNTHETIC_TRANSPORT:'Synthetic test provider',EXPLICIT_SKIP:'Explicit skip'};
const originLabel=value=>originDisplayNames[value]||label(value);
const evidenceLabels={UNKNOWN:'Local assessment',SYNTHETIC_TEST:'Authorized synthetic test',
  PUBLIC_AUTHORIZED:'Authorized public repository',AUTHORIZED_EVALUATION:'Authorized AI evaluation',
  PRIVATE_CONFIDENTIAL:'Private confidential assessment',
  PERSONAL_DATA:'Personal data restricted assessment'};
const evidenceLabel=value=>evidenceLabels[value]||label(value);
const css='body{font:10pt/1.4 Arial;color:#20382e;margin:0}header{border-bottom:2px solid #386c54;padding-bottom:4mm}h1,h2,h3{font-family:Georgia;color:#164632;break-after:avoid}h1{font-size:27pt;margin:2mm 0}h2{font-size:17pt;margin:0 0 2mm}h3{font-size:11pt;margin:2mm 0 1mm}section{margin-top:6mm}p{margin:2mm 0;orphans:2;widows:2}p,small,td{overflow-wrap:anywhere}table{border-collapse:collapse;width:100%;margin:2mm 0}thead{display:table-header-group}th,td{padding:1.5mm 2mm;text-align:left;vertical-align:top;border-bottom:1px solid #d3ded3}th{background:#eaf1e9}tr{break-inside:avoid}.nowrap{white-space:nowrap}.scores,.link{display:table;border-spacing:2mm;width:100%;table-layout:fixed}.score,.link>*{display:table-cell;padding:2mm 3mm;background:#eef4e9;vertical-align:middle}.score b{display:block;font:25pt Georgia}.score span{font-size:12pt}.item{break-inside:avoid;border-bottom:1px solid #d2dfd3;padding:1mm 0 2mm}.link{border-spacing:1mm;font-size:8pt;break-inside:avoid}.link span{background:white;text-align:center}.link b{overflow-wrap:anywhere}.holistic-box{background:#f4f8f4;border:1px solid #b9ccb9;border-left:4px solid #386c54;padding:3mm 4mm;margin:2mm 0;break-inside:avoid}.flag-box{background:#fdf7ea;border:1px solid #e0c482;border-left:4px solid #b8821f;padding:2.5mm 3.5mm;margin:2mm 0;break-inside:avoid}.pill{display:inline-block;padding:0.5mm 2mm;font-size:8pt;border-radius:2px;background:#e4ede4;color:#1b4633;font-weight:bold;margin-left:1.5mm}.pill-warn{background:#f6e8c3;color:#6e4c0e}.keep-table{break-inside:avoid}.ref-line{color:#4d655a;font-size:8pt}ul.compact{margin:1.5mm 0 2mm;padding-left:5mm}ul.compact li{margin:0.8mm 0}';
function diagram(flow,nodes,esc){
  const outgoing=new Map([...nodes.keys()].map(id=>[id,[]]));
  for(const edge of flow.edges) outgoing.get(edge.from).push(edge);
  const roots=[...nodes.keys()].filter(id=>!flow.edges.some(edge=>edge.to===id));
  const best=(id,seen=[])=>{
    if(seen.includes(id)||seen.length===6)return [];
    const tails=outgoing.get(id).map(edge=>best(edge.to,[...seen,id]));
    return [id,...(tails.sort((a,b)=>b.length-a.length)[0]||[])];
  };
  const path=roots.map(id=>best(id)).sort((a,b)=>b.length-a.length)[0]||[];
  if(path.length<2)return '';
  const nodesMarkup=path.map((id,i)=>{
    const y=5+i*50;
    const [kind,...parts]=nodes.get(id).split(' / ');
    const edge=i>0 ? flow.edges.find(item=>item.from===path[i-1]&&item.to===id) : null;
    const link=edge ? '<path d="M24 '+(y-20)+' V'+(y-4)+' m-3 -4 l3 4 l3 -4" fill="none" stroke="#35634c"/>'+
      '<text x="35" y="'+(y-7)+'" fill="#365648" font-size="9">'+esc(label(edge.type)+' / '+label(edge.status))+'</text>' : '';
    return link+'<rect x="10" y="'+y+'" width="500" height="30" rx="4" fill="#eef4eb" stroke="#9db7a5"/>'+
      '<text x="20" y="'+(y+19)+'" fill="#164632" font-size="11"><tspan font-weight="bold">'+esc(kind)+'</tspan>'+
      '<tspan dx="12">'+esc(parts.join(' / ').slice(0,65))+'</tspan></text>';
  }).join('');
  return '<svg role="img" aria-label="Directed source path" viewBox="0 0 520 '+(path.length*50-10)+
    '" xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto">'+nodesMarkup+'</svg>';
}
function competencyBars(criteria,esc){
  return criteria.filter(item=>item.id.startsWith('DU')).map(item=>
    '<div class="bar"><span>'+esc(item.name)+'</span><div aria-hidden="true"><i style="width:'+(item.level*25)+'%"></i></div><b>'+
    esc(item.level)+' / 4</b></div>').join('');
}
function render(r,envelope,{esc,table,section,p},template){
  const compact=template==='codedna.print/6'||template==='codedna.print/7';
  const current=r.schema==='codedna.assessment-report/6';
  const {project,competency,identity}=r.explanation;
  const holistic=competency.narrative?.holisticSummary||null;
  const locationByEvidenceId=new Map();
  for(const f of (r.quality?.findings||[])){
    for(const eid of (f.evidenceIds||[])){
      const loc=f.locations?.[0];
      if(loc?.path&&!locationByEvidenceId.has(eid))locationByEvidenceId.set(eid,loc.path+(loc.startLine?':L'+loc.startLine:''));
    }
  }
  const readableRefs=(ids=[])=>{
    const paths=[...new Set(ids.map(id=>locationByEvidenceId.get(id)).filter(Boolean))];
    return paths.length?paths.slice(0,3).join(' · '):null;
  };
  const score=(title,value,max)=>'<div class="score"><small>'+esc(title)+'</small><b>'+esc(value)+' <span>/ '+max+'</span></b></div>';
  const holisticBlock=holistic?(()=>{
    const originTxt=holistic.origin==='GEMINI_VALIDATED'?'AI recommendation (Gemini validated)'
      :holistic.origin==='GROQ_VALIDATED'?'AI recommendation (Groq validated)'
      :holistic.origin==='ANTIGRAVITY_HELIUM_VALIDATED'?'AI recommendation (Helium validated)'
      :holistic.origin==='LOCAL_MODEL_VALIDATED'?'AI recommendation (Local model validated)'
      :'Deterministic summary fallback';
    const isAi=['GEMINI_VALIDATED','GROQ_VALIDATED','ANTIGRAVITY_HELIUM_VALIDATED','LOCAL_MODEL_VALIDATED','SYNTHETIC_FIXTURE'].includes(holistic.origin);
    const listHtml=(title,items)=>items?.length?'<h3>'+esc(title)+'</h3><ul class="compact">'+items.map(s=>'<li>'+esc(s)+'</li>').join('')+'</ul>':'';
    const flagsHtml=holistic.flaggedInconsistencies?.length?
      '<div class="flag-box"><strong>Cross-question inconsistencies (for evaluator review only — approved rubric marks unchanged)</strong><ul class="compact">'+
      holistic.flaggedInconsistencies.map(f=>'<li><strong>Q'+esc((f.questionNumbers||[]).join(', Q'))+':</strong> '+esc(f.description)+'</li>').join('')+'</ul></div>':'';
    return '<div class="holistic-box"><p><strong>Source:</strong><span class="pill'+(isAi?'':' pill-warn')+'">'+esc(originTxt)+'</span><span class="pill">Final marks human-approved</span></p>'+
      p(holistic.summary)+
      (holistic.architectureVsImplementation?'<h3>Architecture vs implementation</h3>'+p(holistic.architectureVsImplementation):'')+
      listHtml('Demonstrated competencies',holistic.domainStrengths)+
      listHtml('Significant knowledge gaps',holistic.knowledgeGaps)+
      flagsHtml+
      listHtml('Specific educational recommendations',holistic.recommendations)+'</div>';
  })():'';
  const ruleTable='<table><thead><tr><th class="nowrap" style="width:16%">Rule</th><th style="width:24%">Outcome</th><th>Measured evidence</th></tr></thead><tbody>'+
    project.qualityRules.map(rule=>'<tr><td class="nowrap"><strong>'+esc(rule.id)+'</strong></td><td>'+esc(label(rule.outcome))+'</td><td>'+
    esc(rule.metrics.filter(m=>m.value!==null).slice(0,2).map(m=>m.title+' '+m.value).join(' / '))+'</td></tr>').join('')+'</tbody></table>';
  const criteriaTable='<div class="keep-table"><table><thead><tr><th style="width:42%">Criterion</th><th class="nowrap" style="width:15%">Level / 4</th><th class="nowrap" style="width:15%">Marks / 10</th><th style="width:28%">Evaluator decision</th></tr></thead><tbody>'+
    r.snapshot.criteria.map(c=>'<tr><td>'+esc(c.name)+'</td><td class="nowrap">'+esc(c.level)+'</td><td class="nowrap">'+esc(c.marks)+'</td><td>'+esc(label(c.decision))+'</td></tr>').join('')+'</tbody></table></div>';
  const graph=project.workflows.map(flow=>{
    const nodes=new Map(flow.nodes.map(node=>[node.id,node.label]));
    const sourcePath=current ? diagram(flow,nodes,esc) : '';
    const entry='<h3>'+esc(flow.title)+'</h3>'+p(flow.explanation)+sourcePath;
    const content=compact ? '<div class="flow-diagram">'+entry+'</div>' : entry;
    return '<div class="item'+(compact?' workflow':'')+'">'+content+flow.edges.map(edge=>
      '<div class="link"><b>'+esc(nodes.get(edge.from))+'</b><span>'+esc(label(edge.type)+' / '+label(edge.status))+' &#8594;</span><b>'+
      esc(nodes.get(edge.to))+'</b></div>').join('')+flow.limitations.map(p).join('')+'</div>';
  }).join('');
  const remarks=r.viva.questions.map((q,i)=>{
    const remark=competency.questionRemarks[i];
    const locText=readableRefs(q.evidenceIds);
    return '<div class="item"><h3>'+esc((i+1)+'. '+q.question)+'</h3>'+
      p(compact ? (remark.state==='SKIPPED'?'Skipped':remark.level===null?'No semantic recommendation — evaluator decision recorded':
        originLabel(remark.origin)+' suggested level '+remark.level+' of 4 (recommendation)') :
        (remark.origin?originLabel(remark.origin)+' / '+(remark.level===null?'Review required':'Suggested level '+remark.level+' of 4'):'Local evaluator review'))+
      (remark.rationale?'<p><strong>Rationale:</strong> '+esc(remark.rationale)+'</p>':'')+remark.observations.map(c=>p(label(c.topic)+' - '+label(c.status)+(c.action?' / '+c.action:''))).join('')+
      (remark.clarification?p('Clarification '+label(remark.clarification.disposition)+'. Suggested level before '+(remark.clarification.before??'unresolved')+
       ' and after '+(remark.clarification.after??'unresolved')+'.'):'')+
      (locText?'<small class="ref-line"><strong>Source:</strong> '+esc(locText)+'</small><br>':'')+
      '<small class="ref-line">Evidence IDs: '+esc(q.evidenceIds.join(' / '))+'</small></div>';
  }).join('');
  const qCount=r.viva.questions.length;
  const examScopeLabel=qCount<10
    ? 'Short-scope examination ('+qCount+' questions — narrower coverage than recommended 10Q)'
    : qCount>10
      ? 'Extended examination ('+qCount+' questions — max 50 DU marks unchanged)'
      : 'Standard examination (10 questions across 5 domains)';
  const suppList=Array.isArray(r.viva.supplementaryQuestions)?r.viva.supplementaryQuestions:[];
  const suppMarkup=suppList.length
    ? '<h3>Teacher supplementary questions (manual only · max 50 marks unchanged)</h3>'+
      suppList.map((sq,idx)=>'<div class="item"><h3>S'+(idx+1)+'. '+esc(sq.questionText)+' <small>('+esc(sq.criterionId)+')</small></h3>'+
        (sq.responseText?p('Response: '+sq.responseText):'')+
        (sq.note?p('Evaluator note: '+sq.note):'')+'</div>').join('')
    : '';
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src '+ "'none'; style-src 'unsafe-inline'" +'"><style>'+css+(current?'.bar{display:grid;grid-template-columns:1.5fr 2fr 35px;gap:3mm;align-items:center;padding:1mm 0;break-inside:avoid}.bar div{background:#e2ebe0;height:4mm}.bar i{display:block;background:#3f7557;height:100%}':'')+
    (compact?'.workflow{break-inside:auto}.flow-diagram{break-inside:avoid}.flow-diagram svg{display:block}':'')+'</style>'+
    '<header><small>CODEDNA / APPROVED INDIVIDUAL ASSESSMENT</small><h1>'+esc(r.project)+'</h1>'+
    p([r.participant,identity.registration,r.projectIntelligence.stack,'Revision '+r.revision,evidenceLabel(r.evidenceClass)].filter(Boolean).join(' / '))+
    p(examScopeLabel)+
    p('Assessment approved '+r.snapshot.approvedAt.slice(0,10)+' / Issued '+(r.issuedAt||'Preview'))+'</header>'+
    '<div class="scores">'+score('Final assessment',r.marks.total,100)+score('Project quality',r.marks.projectQuality.subtotal,50)+
    score('Developer understanding',r.marks.developerUnderstanding.subtotal,50)+'</div>'+
    section('Executive assessment',p(r.overview.purpose||project.summary)+(current&&r.overview.purpose&&r.overview.purpose!==project.summary?p(project.summary):'')+p(competency.narrative.overview)+p(competency.narrative.priority)+(competency.narrative.details||[]).map(p).join(''))+
    (holistic?section('Holistic developer-understanding review',holisticBlock):'')+
    (current?section('Approved developer understanding',competencyBars(r.snapshot.criteria,esc)):'')+
    section('Approved criteria',criteriaTable)+
    section('Technologies and architecture',table(['Technology','Role'],project.technology.map(t=>[t.name,t.role]))+
      p(current?'The diagram highlights one directed source path per workflow. The rows list the recorded links and their evidence status.':'Each row below shows a static source relationship and its evidence status.')+graph+p(project.unresolved+' workflows remain incomplete.'))+
    section('Engineering quality',p(project.qualitySummary)+ruleTable+
      r.quality.findings.slice(0,12).map(f=>'<div class="item"><h3>'+esc(f.rule+' · '+f.title)+'</h3>'+p(f.recommendation)+p(f.locations.map(l=>l.path+':L'+l.startLine).join(' / '))+'</div>').join('')+
      p('Showing '+Math.min(12,r.quality.findings.length)+' of '+r.quality.totalFindings+' findings in this PDF.'))+
    section('Question evidence and recommendations',p('The evaluator workspace retains the committed responses. AI recommendations are distinct from evaluator-approved rubric levels.')+remarks+suppMarkup)+
    section('Methodology and verification',r.limitations.map(p).join('')+p('The signature binds the issued record to the signing key. The PDF has a separate signed manifest.')+
      table(['Record','Value'],[['Report',r.reportId],['Canonical SHA-256',envelope.digest],['Verification key',envelope.keyId],['Analyzed source',r.snapshot.snapshotId],
      ['Quality revision',r.snapshot.qualityRevision],['Examination scope',examScopeLabel],['Question plan',r.snapshot.policies.plan]]))+'</html>';
}
module.exports={render};
