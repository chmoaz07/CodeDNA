import SourceExcerpt from './SourceExcerpt'
import { useEffect, useRef, useState } from 'react'
import API from '../../api/axiosInstance'

const card = 'paper-card space-y-5'
const note = 'paper-sub'
const field = 'paper-field'
const button = 'paper-btn'
const link = 'inline-link'
const labels = {
  ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION: 'Evidence available for review',
  REVIEW_REQUIRED: 'Evaluator evidence review required',
  INSUFFICIENT_EVIDENCE: 'Insufficient evidence',
  NOT_APPLICABLE: 'Outside assessment scope',
  FAILED: 'Quality analysis unavailable'
}
const sections = [
  ['project', 'Project interpretation'],
  ['quality', 'Quality interpretation'],
]
const recommendationOrigins = {
  GROQ_VALIDATED: 'Groq validated recommendation',
  GEMINI_VALIDATED: 'Gemini validated recommendation',
  LOCAL_MODEL_VALIDATED: 'Local model recommendation',
  ANTIGRAVITY_HELIUM_VALIDATED: 'Antigravity Helium validated recommendation (experimental)',
  ANTIGRAVITY_CLI_VALIDATED: 'Antigravity CLI validated recommendation (experimental)',
  SYNTHETIC_FIXTURE: 'Synthetic fixture recommendation',
  STATIC_SOURCE: 'Deterministic static source recommendation',
  AI_VALIDATED_UNSPECIFIED: 'AI-assisted recommendation'
}
function Evidence({ artifact,projectId,snapshotId }) {
  return (
    <details className="mt-2 rounded border border-[var(--line)] px-3 py-2">
      <summary className="cursor-pointer text-sm font-semibold">Supporting evidence ({artifact.evidence.length})</summary>
      <p className={note + ' mt-2'}>Inspect cited source locations and measurements.</p>
      <ul className="mt-2 space-y-3">
        {artifact.evidence.map((item) => <li key={item.id}>
          <p className="text-sm font-medium break-words">{item.label}</p>
          {item.guidance && <p className={note}>{item.guidance}</p>}
          {item.locations.map((ref, index) => <p className="break-all font-mono text-xs paper-muted" key={index}>
            {ref.path}:{ref.startLine}{ref.endLine === ref.startLine ? '' : '–' + ref.endLine}
          </p>)}
          {/^(ev|qf)_/.test(item.id) && <SourceExcerpt projectId={projectId} snapshotId={snapshotId} referenceId={item.id}/>}
          {item.metrics?.filter((metric) => metric.value != null).map((metric) => (
            <p className={note} key={metric.key}>{metric.key.replaceAll('_', ' ')} {' · '}{metric.value}
              {metric.denominator != null ? ' / ' + metric.denominator : ''}
            </p>
          ))}
        </li>)}
      </ul>
      {artifact.omitted.severe > 0 && <p className={note}>Additional material evidence is available in Project quality.</p>}
    </details>
  )
}

function Criterion({ projectId,snapshotId,entry, criterion, controls, busy, automatic, onReview }) {
  const [action, setAction] = useState('CORRECT')
  const [level, setLevel] = useState('2')
  const [reason, setReason] = useState('')
  const [selected, setSelected] = useState([])
  const [accessPolicy, setAccessPolicy] = useState('PUBLIC_ENDPOINT')
  const [endpointId, setEndpointId] = useState('')
  const [accessEvidence, setAccessEvidence] = useState('')
  const [scopeIndex,setScopeIndex]=useState('0')
  const candidate=automatic?.accessCandidates?.[Number(scopeIndex)]
  const eligible = entry.sufficiency === 'ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION'
  const securityScope = criterion.id === 'PQ-04' && controls.some((row) => row.ruleId === 'SEC-02') &&
    controls.some((row) => row.ruleId === 'SEC-03')
  const choices = [
    ...(eligible ? [['CORRECT', entry.recommendation ? 'Correct the proposed level' : 'Record an evaluator level']] : []),
    ...(!automatic && securityScope ? [['ADD_OBSERVATION', 'Confirm the reviewed access scope']] : []),
    ...(criterion.id === 'PQ-04' && (!automatic || candidate) ? [['ADD_SCOPED_OBSERVATION', 'Review applicable access scope']] : []),
    ['UNRESOLVED', 'Mark unresolved'],
    ['REANALYZE', 'Record a reanalysis request']
  ]
  const currentAction = choices.some(([value]) => value === action) ? action : choices[0][0]
  const scoped = currentAction === 'ADD_SCOPED_OBSERVATION'
  const hasLevel = ['CORRECT', 'ADD_OBSERVATION', 'ADD_SCOPED_OBSERVATION'].includes(currentAction)
  const observationReady = currentAction !== 'ADD_OBSERVATION' ||
    ['SEC-02', 'SEC-03'].every((id) => controls.some((item) => item.ruleId === id && selected.includes(item.findingId)))
  const proposal = entry.recommendation?.result
  const markBadge = entry.approvedLevel != null
    ? <span className="paper-pill paper-pill-good">Approved {entry.approvedLevel * 2.5} / 10</span>
    : entry.proposedLevel != null
      ? <span className="paper-pill">Proposed {entry.proposedLevel * 2.5} / 10 (awaiting decision)</span>
      : <span className="paper-pill paper-pill-warn">Needs evaluator review</span>
  return (
    <li className="space-y-3 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h4 className="text-base font-semibold">{criterion.name}</h4><p className={note}>{labels[entry.sufficiency]}</p></div>
        {markBadge}
      </div>
      <p className={note}>{entry.reason}</p>
      {proposal && <div className="space-y-1.5 border-l-2 border-[var(--accent)] pl-3">
        {proposal.proposedLevel == null && <p className="text-sm font-semibold">Evidence needs review</p>}
        <p className="paper-muted">
          {recommendationOrigins[entry.recommendation.origin] || 'Saved recommendation'}
          {entry.recommendation.fallbackFrom ? ` (fallback from ${entry.recommendation.fallbackFrom})` : ''}
        </p>
        {proposal.anchor && <p className={note}>{proposal.anchor}</p>}
        <p className={note}>{proposal.rationale}</p>
        <Evidence projectId={projectId} snapshotId={snapshotId} artifact={entry.recommendation} />
      </div>}
      {entry.latestReview && <p className={note}>Latest evaluator decision {' · '}{entry.latestReview.action.toLowerCase().replaceAll('_', ' ')}
        {entry.latestReview.reason ? ' · ' + entry.latestReview.reason : ''}</p>}
      <details>
        <summary className="cursor-pointer text-sm font-medium">Review or adjust {criterion.name.toLowerCase()}</summary>
        <details className="mt-2"><summary className="cursor-pointer text-xs font-medium paper-muted">View level 0–4 rubric anchors</summary>
          <ol className="mt-1 space-y-1 text-sm paper-sub" start="0">
            {criterion.anchors.map((anchor, index) => <li key={anchor}>Level {index} · {anchor}</li>)}
          </ol>
        </details>
        <div className="mt-3 flex flex-wrap gap-2">
          {!automatic && entry.proposedLevel != null && <button className={button} disabled={busy} type="button"
            onClick={() => onReview(criterion.id, { action: 'CONFIRM' })}>Confirm proposed level</button>}
        </div>
        <form className="mt-3 grid gap-3" onSubmit={(event) => {
          event.preventDefault()
          onReview(criterion.id, { action: currentAction, reason, ...(hasLevel ? { level: Number(level) } : {}),
            ...(currentAction === 'ADD_OBSERVATION' ? { evidenceIds: selected } : {}),
            ...(scoped ? candidate ? {accessScope:candidate.accessScope,evidenceIds:candidate.evidenceIds} :
              { accessScope: { policy: accessPolicy, endpointId: endpointId.trim() },
                evidenceIds: [...new Set([endpointId.trim(), ...accessEvidence.split(/[\s,]+/).filter(Boolean)])] } : {}) })
        }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">Evaluator decision
              <select className={field} value={currentAction} onChange={(event) => setAction(event.target.value)}>
                {choices.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
            {hasLevel && <label className="grid gap-1 text-sm">Approved level
              <select className={field} value={level} onChange={(event) => setLevel(event.target.value)}>
                {criterion.anchors.map((anchor, index) => <option value={index} key={anchor}
                  disabled={index > (scoped && candidate ? candidate.maximum : entry.maximumSupportedLevel ?? 4)}>Level {index}</option>)}
              </select>
            </label>}
          </div>
          {currentAction === 'ADD_OBSERVATION' && <fieldset>
            <legend className="text-sm font-medium">Controls reviewed in the applicable access scope</legend>
            {controls.map((item) => <label className={note + ' mt-1 flex gap-2'} key={item.findingId}>
              <input type="checkbox" checked={selected.includes(item.findingId)} onChange={(event) => setSelected(
                (previous) => event.target.checked ? [...previous, item.findingId] : previous.filter((id) => id !== item.findingId)
              )} />
              <span>{item.title} · {item.sourceReferences?.[0]?.path}</span>
            </label>)}
          </fieldset>}
          {scoped && candidate && <label className="grid gap-1 text-sm">Reviewed access scope
            <select className={field} value={scopeIndex} onChange={event=>{
              setScopeIndex(event.target.value)
              setLevel(String(Math.min(Number(level),automatic.accessCandidates[Number(event.target.value)].maximum)))
            }}>
              {automatic.accessCandidates.map((item,index)=><option key={item.accessScope.endpointId+item.accessScope.policy} value={index}>
                {item.label} · {({PUBLIC_ENDPOINT:'Public by design',RESTRICTED_ENDPOINT:'Restricted with observed controls',
                  CONFIRMED_CONTROL_GAP:'Confirmed control gap'})[item.accessScope.policy]}
              </option>)}
            </select>
          </label>}
          {scoped && !candidate && <fieldset className="grid gap-3">
            <legend className="text-sm font-medium">Applicable access policy</legend>
            <label className="grid gap-1 text-sm">Reviewed endpoint policy
              <select className={field} value={accessPolicy} onChange={(event) => setAccessPolicy(event.target.value)}>
                <option value="PUBLIC_ENDPOINT">Public endpoint</option>
                <option value="RESTRICTED_ENDPOINT">Restricted endpoint with evidenced controls</option>
                <option value="CONFIRMED_CONTROL_GAP">Confirmed control gap</option>
              </select></label>
            <label className="grid gap-1 text-sm">Endpoint evidence ID
              <input className={field} value={endpointId} maxLength={27} pattern="ev_[a-f0-9]{24}" required
                onChange={(event) => setEndpointId(event.target.value)} /></label>
            <label className="grid gap-1 text-sm">Linked handler, middleware or finding IDs
              <textarea className={field} rows={2} value={accessEvidence} maxLength={224} required
                onChange={(event) => setAccessEvidence(event.target.value)} /></label>
            <p className={note}>Use evidence IDs from the workflow or source evidence. Explain the applicable public or restricted scope in the review reason.</p>
          </fieldset>}
          <label className="grid gap-1 text-sm">Reason for this decision
            <textarea className={field} rows={2} maxLength={500} minLength={scoped ? 24 : 12} required value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <button type="submit" disabled={busy || !observationReady} className={button + ' justify-self-start'}>Save evaluator decision</button>
        </form>
      </details>
    </li>
  )
}

export default function ProjectAssessmentPanel({ id }) {
  const [record,setRecord]=useState(null)
  const [rubric,setRubric]=useState(null)
  const [automation,setAutomation]=useState(null)
  const [controls,setControls]=useState([])
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [reload,setReload]=useState(0)
  const [revokeOpen, setRevokeOpen] = useState(false)
  const revokeDialogRef = useRef(null)
  const revokeTriggerRef = useRef(null)
  const root='/v3/projects/'+id

  useEffect(() => {
    const dialog = revokeDialogRef.current
    if (!dialog) return
    if (revokeOpen && !dialog.open) dialog.showModal()
    if (!revokeOpen && dialog.open) {
      dialog.close()
      revokeTriggerRef.current?.focus()
    }
  }, [revokeOpen])

  useEffect(()=>{
    const controller=new AbortController()
    const {signal}=controller
    let timer
    async function check() {
      const {data}=await API.get(root+'/reasoning',{signal})
      if(signal.aborted)return
      setRecord(current=>!current || current.revision<=data.assessment.revision ? data.assessment : current)
      setAutomation(data.automation || null)
      if(['PENDING','RUNNING'].includes(data.automation?.state))
        timer=setTimeout(()=>check().catch(failed),3500)
      return data
    }
    const failed=error=>{if(!signal.aborted)setError(error.response?.data?.message || 'Assessment could not be loaded.')}
    check().then(data=>{
      if(data && !data.automation && !signal.aborted)
        return API.get(root+'/quality/findings',{signal,params:{dimension:'security',outcome:'OBSERVED_CONTROL',limit:40}})
          .then(({data})=>{if(!signal.aborted)setControls(data.items.filter(item=>['SEC-02','SEC-03'].includes(item.ruleId)))})
    }).catch(failed)
    API.get('/v3/rubric',{signal}).then(({data})=>{if(!signal.aborted)setRubric(data.rubric)}).catch(failed)
    return ()=>{controller.abort();clearTimeout(timer)}
  },[root,reload])

  async function review(criterionId,input) {
    setBusy(true)
    setError('')
    try {
      const current=record.id ? record : (await API.post(root+'/assessment',{})).data.assessment
      const {data}=await API.post('/v3/assessments/'+current.id+'/criteria/'+criterionId+'/review',
        {...input,revision:current.revision})
      setRecord(data.assessment)
    } catch(error) {
      setError(error.response?.data?.message || 'The decision could not be saved.')
    } finally {
      setBusy(false)
    }
  }
  async function retry() {
    setBusy(true)
    setError('')
    try {
      await API.post(root+'/retry-assessment',{})
      setReload(n=>n+1)
    } catch(error) {
      setError(error.response?.data?.message || 'The assessment could not be retried.')
    } finally {setBusy(false)}
  }
  async function revokeAiConsent() {
    setBusy(true)
    setError('')
    try {
      await API.post(root+'/revoke-ai', { reason: 'EVALUATOR_WITHDREW_AI_CONSENT' })
      setRevokeOpen(false)
      setReload(n=>n+1)
    } catch(error) {
      setError(error.response?.data?.message || 'AI consent could not be withdrawn.')
    } finally { setBusy(false) }
  }

  const pending=['PENDING','RUNNING'].includes(automation?.state)
  const quality=record?.criteria.filter(item=>item.criterionId.startsWith('PQ-')) || []
  const unresolved=quality.filter(item=>item.approvedLevel==null && (item.proposedLevel==null || item.sufficiency!=='ELIGIBLE_FOR_PROVISIONAL_RECOMMENDATION'))
  return <section className={card} aria-label="Project assessment">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h2>Project assessment</h2>
        <p className={note}>Review proposed criteria and record explicit human approval before finalizing any individual report.</p></div>
      {automation?.authorized && !automation?.consentRevoked && (
        <button ref={revokeTriggerRef} type="button" className="paper-btn paper-btn-danger" disabled={busy} onClick={() => setRevokeOpen(true)}>
          Withdraw AI processing
        </button>
      )}
    </header>
    <dialog ref={revokeDialogRef} className="confirm-dialog" aria-labelledby="revoke-ai-title" onCancel={(e) => { e.preventDefault(); setRevokeOpen(false) }} onClick={(e) => { if (e.target === e.currentTarget) setRevokeOpen(false) }}>
      <h2 id="revoke-ai-title">Withdraw AI processing for this project?</h2>
      <p className={note}>Withdrawing consent stops pending AI tasks and blocks future external or local AI generation for this project snapshot. Data already transmitted to an external AI provider before withdrawal cannot be deleted by CodeDNA. Local static evidence, manual scoring, and existing signed reports remain intact.</p>
      <div className="confirm-dialog-actions">
        <button type="button" className="paper-btn" disabled={busy} onClick={() => setRevokeOpen(false)}>Keep current settings</button>
        <button type="button" className="paper-btn paper-btn-danger" disabled={busy} onClick={revokeAiConsent}>{busy ? 'Withdrawing…' : 'Confirm withdrawal'}</button>
      </div>
    </dialog>
    {automation?.consentRevoked && <p role="status" className="paper-note">AI processing consent was withdrawn for this project. Pending AI generation stopped; local static evidence, manual evaluation, and issued reports remain active (earlier external transmissions cannot be retracted).</p>}
    {error && <p role="alert" className="paper-alert">{error} <button type="button" className={link} onClick={()=>{setError('');setReload(n=>n+1)}}>Reload assessment</button></p>}
    {pending && <p role="status" className={note}>Preparing the project assessment. You can continue exploring the source.</p>}
    {automation?.state==='LIMITED' && <p className="paper-note">Some automatic checks could not finish. Available source evidence remains ready for review.
      {automation.canRetry && <> <button type="button" className={link} disabled={busy} onClick={retry}>Retry unavailable recommendations</button></>}
    </p>}
    {!record && !error && <p role="status">Loading assessment…</p>}
    {record && rubric && <>
      <div className="plan-context">
        <h3>Project quality standing (max 50 marks)</h3>
        <p>{record.marks.projectQuality.subtotal!=null ? <strong>Approved final pillar score: {record.marks.projectQuality.subtotal} / 50</strong> :
          record.proposal?.subtotal!=null ? <>Provisional recommendation: <strong>{record.proposal.subtotal} / 50</strong> (not approved until evaluator confirmation)</> :
            record.proposal?.assessedMaximum ? <>Partial provisional basis: <strong>{record.proposal.assessedMarks} / {record.proposal.assessedMaximum}</strong> supported marks so far (approval pending)</> : 'Human review needed before marks can be proposed'}</p>
        {unresolved.length>0 && <p>{unresolved.length===1 ? 'One criterion needs an evaluator decision.' : unresolved.length+' criteria need evaluator decisions.'}</p>}
      </div>
      {sections.some(([task])=>record.artifacts[task]?.content) && <details>
        <summary className="cursor-pointer font-medium">Interpretation evidence</summary>
        {sections.map(([task,title])=>{
          const content=record.artifacts[task]?.content
          const proc=record.artifacts[task]?.processing
          const prov=record.artifacts[task]?.provenance
          return content && <div key={task} className="mt-3"><h4>{title}</h4>
            <p className="paper-muted">{recommendationOrigins[content.origin] || 'Saved interpretation'}{proc?.fallbackFrom ? ` (fallback from ${proc.fallbackFrom})` : ''}{prov?.historicalCached ? ' · Historical cached artifact' : ''}</p>
            {content.result.observations.map((item,index)=><p key={index}>{item.description}</p>)}
            <Evidence projectId={id} snapshotId={record.snapshotId} artifact={content}/></div>
        })}
      </details>}
      <ul className="paper-list">
        {rubric.criteria.filter(item=>item.pillar==='PROJECT_QUALITY').map(criterion=><Criterion key={criterion.id}
          projectId={id} snapshotId={record.snapshotId} criterion={criterion}
          entry={quality.find(item=>item.criterionId===criterion.id)} automatic={automation}
          controls={controls} busy={busy} onReview={review}/>)}
      </ul>
    </>}
  </section>
}
