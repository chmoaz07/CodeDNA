import SourceExcerpt from '../Upload/SourceExcerpt'
import VivaEvaluationControls from '../Upload/VivaEvaluationControls'

const readable=value=>String(value||'').toLowerCase().replaceAll('_',' ')
const originDisplay={
  GEMINI:'Gemini',GROQ:'Groq',LOCAL_MODEL:'Local model',SYNTHETIC_TRANSPORT:'Synthetic test provider',
  EXPLICIT_SKIP:'Explicit skip',GEMINI_VALIDATED:'Gemini validated',GROQ_VALIDATED:'Groq validated',
  LOCAL_MODEL_VALIDATED:'Local model',ANTIGRAVITY_HELIUM_VALIDATED:'Antigravity Helium (exp)',ANTIGRAVITY_CLI_VALIDATED:'Antigravity CLI (exp)',SYNTHETIC_FIXTURE:'Synthetic fixture',STATIC_SOURCE:'Static source'
}
const formatOrigin=value=>originDisplay[value]||'Saved assessment'
const domainLabels = {'DU-01':'Project understanding','DU-02':'Architecture and technologies','DU-03':'Functional workflow',
  'DU-04':'Implementation understanding','DU-05':'Problem-solving and modification'}
const Bar=({label,value,max})=><div className="report-bar"><span>{label}</span><progress aria-label={label} value={value} max={max}/><strong>{value} / {max}</strong></div>

export function FrozenExplanation({report}) {
  const data=report.explanation
  if(!data)return null
  const {project,competency}=data
  return <div className="explanation-sheet">
    <h3>Technology roles</h3>
    <dl>{project.technology.map(tech=><div key={tech.name}><dt>{tech.name}</dt><dd>{tech.role}</dd></div>)}</dl>
    <h3>Representative source workflows</h3>
    {project.workflows.map((flow,index)=>{
      const labels=new Map(flow.nodes.map(node=>[node.id,node.label]))
      return <details key={flow.id} open={index===0}><summary>{flow.title} / {flow.route}</summary>
        <p>{flow.explanation}</p><ol className="report-graph">{flow.edges.map((edge,i)=><li key={i}>
          <b>{labels.get(edge.from)}</b><span>{readable(edge.type)} / {edge.status} &rarr;</span><b>{labels.get(edge.to)}</b></li>)}</ol>
        {flow.limitations.map(text=><p key={text}>{text}</p>)}</details>
    })}
    <p>{project.unresolved} incomplete source workflows.</p>
    <h3>Approved developer understanding</h3>
    {report.snapshot.criteria.filter(c=>c.id.startsWith('DU')).map(c=><Bar key={c.id} label={c.name} value={c.level} max={4}/>)}
    <p>{competency.narrative.overview}</p><p>{competency.narrative.priority}</p>{competency.narrative.details?.map(text=><p key={text}>{text}</p>)}
    {competency.narrative.details?.some(text=>text.startsWith('Questions awaiting semantic or local review:')) &&
      <p>The archived note identifies question numbers without a semantic recommendation. The domain decisions in this issued report are approved.</p>}
    <details><summary>Question-level assessment</summary>{competency.questionRemarks.map((r,i)=><section key={r.questionId}>
      <h4>{r.sequence}. {report.viva.questions[i].question}</h4>
      <p>{r.state==='SKIPPED'?'Skipped':r.level==null?'No semantic recommendation':
        (formatOrigin(r.origin))+
        ' suggested level '+r.level+' / 4'}</p>
      {r.state!=='SKIPPED'&&r.rationale&&<p>{r.rationale}</p>}
      {r.state!=='SKIPPED'&&r.observations.map(o=><p key={o.topic}>{readable(o.topic)} / {readable(o.status)} {o.action}</p>)}
      {r.clarification && <p>Clarification {readable(r.clarification.disposition)} / {r.clarification.before??'unresolved'} to {r.clarification.after??'unresolved'}</p>}
    </section>)}</details>
    <details><summary>Measured engineering evidence</summary>{project.qualityRules.map(rule=><div key={rule.id}>
      <p><b>{rule.title}</b> / {readable(rule.outcome)}</p>
      {rule.metrics.filter(m=>m.value!=null).map(m=><p key={m.key}>{m.title} {m.value} {m.unit}</p>)}
    </div>)}</details>
  </div>
}

export function PrivateReview({individual,projectId,phase,busy,evaluate}) {
  const {competency,questions,answers,domains,marks}=individual
  return <section className="sheet individual-review" aria-label="Private evaluator evidence">
    <h2>Individual competency</h2>
    {phase==='SUBMITTED' && <div className="individual-evaluation">
      <h3>Automatic viva assessment</h3>
      <VivaEvaluationControls phase={phase} privacy={individual.privacy} competency={competency} evaluation={individual.evaluation}
        automatic={individual.automatic} busy={busy} evaluate={evaluate} actionLabel="Run automatic assessment"/>
    </div>}
    <p>Proposed recommendation subtotal: {competency.proposedSubtotal==null?'Manual review required':competency.proposedSubtotal+' / 50'}</p>
    <p>Approved understanding: {marks.developerUnderstanding.subtotal==null?'Awaits evaluator approval':marks.developerUnderstanding.subtotal+' / 50'}</p>
    {domains.map(domain=><div key={domain.criterionId}>
      {domain.approvedLevel==null?<p>{domainLabels[domain.criterionId]} / {readable(domain.status)}</p>:<Bar label={domainLabels[domain.criterionId]+(domain.latestReview?.action==='CORRECT'?' (evaluator-set)':'')} value={domain.approvedLevel} max={4}/>}
    </div>)}
    <h3>Evaluator remarks</h3>
    <p>{competency.narrative?.overview}</p>
    {competency.narrative?.details?.map(text=><p key={text}>{text}</p>)}
    <p><strong>Next step</strong> {competency.narrative?.priority}</p>
    <h3>Question and response evidence</h3>
    {questions.map(question=>{
      const remark=competency.remarks.find(row=>row.questionId===question.id)
      return <details key={question.id}><summary>{question.sequence}. {question.wording}</summary>
        {answers.filter(a=>a.questionId===question.id || a.questionId===question.id+'_c').map(a=><div key={a.questionId}>
          <strong>{a.kind==='CORE'?'Committed response':'Clarification response'}</strong>
          <blockquote className="committed-response">{a.text || readable(a.disposition)}</blockquote>
          {a.pendingReason && <p>Requires manual review ({readable(a.pendingReason)}).</p>}
        </div>)}
        {remark?.state === 'SKIPPED' && <p>Explicit skip recorded. There is no submitted answer to interpret.</p>}
        {remark?.state !== 'SKIPPED' && remark?.publicRationale && <p>{remark.publicRationale}</p>}
        {remark?.state !== 'SKIPPED' && remark?.rationale && <p>{originDisplay[remark.origin] || readable(remark.origin)} recommendation / {remark.rationale}</p>}
        {remark?.state !== 'SKIPPED' && remark?.anchor && <p>{remark.anchor}</p>}
        {(question.evidenceIds || []).map(id=><div key={id}><code>{id}</code>
          <SourceExcerpt projectId={projectId} snapshotId={individual.snapshotId} referenceId={id}/>
        </div>)}
        {remark?.state !== 'SKIPPED' && remark?.concepts.map(c=><p key={c.id}>{c.description} / {readable(c.status)} <code>{c.evidenceIds.join(', ')}</code></p>)}
      </details>
    })}
  </section>
}
