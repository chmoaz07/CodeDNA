import SourceExcerpt from './SourceExcerpt'

import VivaEvaluationControls from './VivaEvaluationControls'

const meaning={DEMONSTRATED:'Demonstrated',PARTIALLY_DEMONSTRATED:'Partially demonstrated',NOT_DEMONSTRATED:'Missing',
  CONTRADICTED:'Technical conflict',UNRESOLVED:'Unclear'}
const badgeTone={DEMONSTRATED:'paper-pill-good',PARTIALLY_DEMONSTRATED:'paper-pill-warn',CONTRADICTED:'paper-pill-warn',UNRESOLVED:'paper-pill-warn',NOT_DEMONSTRATED:'paper-pill'}
export default function CompetencySummary({record,busy,evaluate}) {
  const {competency,evaluation}=record
  if(!competency)return null
  return <section className="visual-sheet space-y-3" aria-label="Individual competency">
    <h3>Individual competency</h3>
    <p>{record.participantLabel}{record.participantRegistration ? ' / '+record.participantRegistration : ''}</p>
    <VivaEvaluationControls phase={record.phase} privacy={record.privacy} competency={competency} evaluation={evaluation}
      automatic={record.automatic} busy={busy} evaluate={evaluate}/>
    {!record.evidenceLimited && <dl className="result-strip"><div><dt>Assessment approach</dt><dd>Qualitative Developer DNA</dd></div>
      <div><dt>Automatic marks</dt><dd>None required (evaluator retains final judgment)</dd></div></dl>}
    <h4>Assessment evidence</h4>
    <p>{competency.narrative?.overview}</p>
    {competency.narrative?.details?.length>0 && <ul className="list-disc space-y-1 pl-5">
      {competency.narrative.details.map(detail=><li key={detail}>{detail}</li>)}</ul>}
    <p><strong>Next step</strong> {competency.narrative?.priority}</p>
    <details><summary className="cursor-pointer font-medium text-sm">Detailed response diagnostics ({competency.remarks.length})</summary>
      {competency.remarks.map(row=>{
        const skipped = row.state === 'SKIPPED'
        const committed = record.answers?.find(a => a.questionId === row.questionId)
        return <article key={row.questionId} className="border-t border-[var(--line)] py-3 space-y-2">
          <h4>Question {row.sequence} &middot; {row.state==='SKIPPED'?'Skipped (not attempted)':row.level==null?'Needs manual evaluator review':'Diagnostic outcome recorded'}</h4>
          {row.origin && row.state!=='SKIPPED' && <p className="paper-muted">{row.origin==='GROQ'?'Groq assessment':row.origin==='GEMINI'?'Gemini assessment':row.origin==='ANTIGRAVITY_HELIUM'?'Helium assessment':row.origin==='LOCAL_MODEL'?'Local model assessment':row.origin==='SYNTHETIC_TRANSPORT'?'Synthetic fixture assessment':'Recorded assessment'}</p>}
          {committed?.text && <div><span className="paper-muted">Original participant response (preserved verbatim):</span><blockquote className="quote-excerpt">{committed.text}</blockquote></div>}
          {skipped && <p>Explicit skip recorded. There is no submitted answer to interpret.</p>}
          {!skipped && row.publicRationale && <p>{row.publicRationale}</p>}
          {!skipped && row.rationale && <p><strong>{['GROQ','GEMINI','ANTIGRAVITY_HELIUM','LOCAL_MODEL'].includes(row.origin) ? 'AI assessment rationale' : 'Assessment rationale'}</strong> {row.rationale}</p>}
          {!skipped && row.anchor && <details><summary>Anchored rubric criterion</summary><p>{row.anchor}</p></details>}
          {row.clarification && <p>Clarification {row.clarification.disposition.toLowerCase()} &middot; {row.clarification.before ?? 'unresolved'} to {row.clarification.after ?? 'unresolved'}</p>}
          <ul className="space-y-2">{!skipped && row.concepts.map(concept=><li key={concept.id}><span className={'paper-pill '+(badgeTone[concept.status]||'paper-pill')}>{meaning[concept.status]}</span> <span>{concept.description}</span>
            {concept.quote && <blockquote className="quote-excerpt">&ldquo;{concept.quote}&rdquo;</blockquote>}
            {concept.status!=='DEMONSTRATED' && <p className="paper-muted">{concept.practice}</p>}
            <details><summary>Source evidence</summary>{concept.evidenceIds.map(id=><div key={id}>
              <code className="break-all">{id}</code><SourceExcerpt projectId={record.projectId} snapshotId={record.snapshotId} referenceId={id}/>
            </div>)}</details>
          </li>)}</ul>
        </article>
      })}
    </details>
  </section>
}
