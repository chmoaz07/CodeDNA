import { useEffect, useRef, useState } from 'react'
import CompetencySummary from './CompetencySummary'
import SourceExcerpt from './SourceExcerpt'
import API from '../../api/axiosInstance'

const copy = 'paper-sub'
const field = 'paper-field'
const button = 'paper-btn'
const domains = {
  'DU-01': 'Project understanding', 'DU-02': 'Architecture and technologies', 'DU-03': 'Functional workflow',
  'DU-04': 'Implementation understanding', 'DU-05': 'Problem-solving and modification'
}
const phaseNames = {
  PREPARING: 'Needs question preparation', PREPARATION_FAILED: 'Preparation could not finish', READY: 'Questions ready',
  HANDOFF_PENDING: 'One-time handoff issued', INTRO: 'Participant connected', ACTIVE: 'Viva in progress',
  ASSESSING: 'A saved answer is being assessed', PAUSED: 'Paused', AWAITING_COMPLETION: 'Participant can submit',
  SUBMITTED: 'Submitted for evaluator review', APPROVED: 'Viva approved', CANCELLED: 'Cancelled'
}
const assessmentEndpoint = (id) => '/v3/participant-assessments/' + id

function DomainReview({ domain, record, disabled, save, retry }) {
  const [decision, setDecision] = useState('CORRECT')
  const [reason, setReason] = useState('')
  const [level, setLevel] = useState('2')
  const questions = record.plan.questions.filter((item) => item.criterionId === domain.criterionId)
  const suppForDomain = (record.supplementaryQuestions || []).filter((sq) => sq.criterionId === domain.criterionId)
  const canReview = record.phase === 'SUBMITTED'
  return <li className="space-y-3 py-4">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h5 className="font-medium">{domains[domain.criterionId]}</h5>
        <p className={copy}>{domain.proposedLevel == null ? (domain.approvedLevel == null ? 'Evaluator decision needed' : 'No domain recommendation') :
          'Proposed level ' + domain.proposedLevel + ' / 4'}
          {domain.discrepancy ? ' · Core responses differ materially' : ''}</p></div>
      <span className={copy}>{domain.approvedLevel == null ? 'Approval pending' : 'Approved level ' + domain.approvedLevel + ' / 4' +
      (domain.latestReview?.action === 'CORRECT' ? ' (evaluator-set)' : domain.latestReview?.action === 'CONFIRM' ? ' (recommendation confirmed)' : '')}</span>
    </div>
    <details>
      <summary className="cursor-pointer text-sm font-medium review-disclosure">Inspect both answers and assessment evidence</summary>
      {questions.map((question) => <article className="answer-record" key={question.questionId}>
        <p className="font-medium break-words">{question.sequence}. {question.questionText}</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm paper-sub">{question.concepts.map((concept) =>
          <li key={concept.id}>{concept.description}
            {concept.alternatives.length > 0 && <p className={copy}>Alternatives · {concept.alternatives.join(', ')}</p>}
            <p className="break-all font-mono text-xs">{concept.evidenceIds.join(', ')}</p>
          </li>)}</ul>
        <details className="answer-source"><summary>Source references</summary>{question.evidenceIds.map(id=><div key={id}><code>{id}</code>
          <SourceExcerpt projectId={record.projectId} snapshotId={record.snapshotId} referenceId={id}/>
        </div>)}</details>
        {record.answers.filter((item) => item.coreIndex === question.sequence - 1).map((answer) => <div className="answer-response" key={answer.questionId}>
          <p className={copy}><strong>{answer.kind === 'CORE' ? 'Core response' : 'Clarification response'}</strong> · {answer.disposition.toLowerCase()}</p>
          {answer.text && <blockquote className="quote-excerpt">{answer.text}</blockquote>}
          {answer.disposition === 'SKIPPED' ? <p className="paper-note">Explicit skip recorded. There is no submitted answer to interpret.</p> : answer.assessment ? <div className="mt-2 text-sm">
            <p><strong>Assessment origin:</strong> {answer.assessment.origin === 'SYNTHETIC_TRANSPORT' ? 'Synthetic fixture interpretation' :
              answer.assessment.origin === 'GROQ' ? 'Groq evaluation' :
              answer.assessment.origin === 'GEMINI' ? 'Gemini evaluation' :
              answer.assessment.origin === 'ANTIGRAVITY_HELIUM' ? 'Helium evaluation' :
              answer.assessment.origin === 'LOCAL_MODEL' ? 'Local model evaluation' : 'Explicit skip'}</p>
            <p className={copy}>{answer.assessment.assessmentExplanation}</p>
            {answer.assessment.anchorReference && <p className={copy}>{answer.assessment.anchorReference}</p>}
            <ul className="mt-1 space-y-1">{answer.assessment.concepts.map((concept) => <li className={copy} key={concept.id}>
              <strong>{concept.id.replaceAll('_', ' ')}</strong> · {concept.status.toLowerCase().replaceAll('_', ' ')}
              {concept.quote ? <> · quoted snippet: <span className="italic">“{concept.quote}”</span></> : ''}</li>)}</ul>
          </div> : <p className="paper-note mt-2">Requires manual evaluator review{answer.pendingReason ? ` (${answer.pendingReason.toLowerCase().replaceAll('_', ' ')})` : ''}.</p>}
          {!record.automatic && canReview && answer.state === 'PENDING_REVIEW' && answer.disposition === 'COMMITTED' &&
            record.privacy.participantAllowed && <button className={button + ' mt-2'} type="button" disabled={disabled}
              onClick={() => retry(answer.questionId)}>Retry semantic assessment</button>}
        </div>)}
      </article>)}
      {suppForDomain.length > 0 && <div className="mt-2 rounded border border-[var(--line)] p-2 text-sm space-y-1">
        <p className="font-medium">Teacher supplementary evidence for {domains[domain.criterionId]} (manual only · max 50 marks unchanged)</p>
        {suppForDomain.map((sq) => <div key={sq.id}>
          <p className="font-medium">{sq.questionText}</p>
          {sq.responseText && <p className={copy}>Response: {sq.responseText}</p>}
          {sq.note && <p className={copy}>Note: {sq.note}</p>}
        </div>)}
      </div>}
    </details>
    {canReview && <div className="space-y-2">
      {domain.proposedLevel != null && <button type="button" className={button} disabled={disabled}
        onClick={() => save(domain.criterionId, { action: 'CONFIRM' })}>Confirm domain recommendation</button>}
      <form className="grid gap-2" onSubmit={(event) => {
        event.preventDefault()
        save(domain.criterionId, { action: decision, reason, ...(decision === 'CORRECT' ? { level: Number(level), questionIds: domain.questionIds } : {}) })
      }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">Evaluator decision<select className={field} value={decision}
            onChange={(event) => setDecision(event.target.value)}>
            <option value="CORRECT">Record evaluator level using all domain answers</option><option value="UNRESOLVED">Mark unresolved</option>
          </select></label>
          {decision === 'CORRECT' && <label className="grid gap-1 text-sm">Level<select className={field} value={level}
            onChange={(event) => setLevel(event.target.value)}>{[0, 1, 2, 3, 4].map((value) =>
            <option key={value} value={value}>Level {value}</option>)}</select></label>}
        </div>
        <label className="grid gap-1 text-sm">Evidence and reason for this decision
          <textarea className={field} value={reason} rows={2} maxLength={500} minLength={16} required
            onChange={(event) => setReason(event.target.value)} /></label>
        <button className={button + ' justify-self-start'} type="submit" disabled={disabled}>Save domain decision</button>
      </form>
    </div>}
  </li>
}

export default function ParticipantVivaPanel({ projectId, initialId, onUpdate }) {
  const generation=useRef(0)
  const [record, setRecord] = useState(null)
  const [purpose, setPurpose] = useState('')
  const [users, setUsers] = useState('')
  const [questionCount, setQuestionCount] = useState(10)
  const [difficultyProfile, setDifficultyProfile] = useState('balanced')
  const [editingQ, setEditingQ] = useState(null)
  const [editText, setEditText] = useState('')
  const [editGuide, setEditGuide] = useState('')
  const [addDomain, setAddDomain] = useState('DU-01')
  const [addText, setAddText] = useState('')
  const [addDiff, setAddDiff] = useState('FOUNDATIONAL')
  const [addGuide, setAddGuide] = useState('')
  const [suppDomain, setSuppDomain] = useState('DU-01')
  const [suppQuestion, setSuppQuestion] = useState('')
  const [suppResponse, setSuppResponse] = useState('')
  const [suppNote, setSuppNote] = useState('')
  const [code, setCode] = useState(null)
  useEffect(() => {
    if (!code) return
    const timer = setTimeout(() => setCode(null), Math.max(0, new Date(code.expiresAt).getTime() - Date.now()))
    return () => clearTimeout(timer)
  }, [code])
  const [busy, setBusy] = useState(false)
  const [confirmControl, setConfirmControl] = useState(null)
  const [error, setError] = useState('')
  const [devDna, setDevDna] = useState(null)
  const [resultTab, setResultTab] = useState('summary')
  useEffect(() => {
    if (!record?.id || !['SUBMITTED', 'APPROVED'].includes(record?.phase)) { setDevDna(null); return }
    const controller = new AbortController()
    API.get(assessmentEndpoint(record.id) + '/diagnostic-report', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setDevDna(data?.developerDna || null) })
      .catch(() => { if (!controller.signal.aborted) setDevDna(null) })
    return () => controller.abort()
  }, [record?.id, record?.phase, record?.revision])
  async function downloadDiagnosticPdf() {
    setBusy(true); setError('')
    try {
      const res = await API.get(assessmentEndpoint(record.id) + '/diagnostic-report/pdf', { responseType: 'blob' })
      const url = URL.createObjectURL(res.data), a = document.createElement('a')
      a.href = url; a.download = `codedna-developer-dna-${record.id}.pdf`; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    } catch (err) {
      setError(err.response?.data?.message || 'Could not export the Developer DNA PDF.')
    } finally { setBusy(false) }
  }
  useEffect(() => {
    generation.current++
    setBusy(false)
    if (!initialId) return
    setCode(null)
    setRecord(previous=>previous?.id===initialId ? previous : null)
    const controller = new AbortController()
    API.get(assessmentEndpoint(initialId), { signal: controller.signal }).then(({data}) => {
      if (!controller.signal.aborted && String(data.assessment.projectId) === projectId) setRecord(data.assessment)
    }).catch(() => { if (!controller.signal.aborted) setError('Individual assessment could not be loaded.') })
    return () => controller.abort()
  }, [initialId, projectId])
  useEffect(() => {
    if (busy || (!['INTRO','HANDOFF_PENDING','ACTIVE','ASSESSING','AWAITING_COMPLETION'].includes(record?.phase) &&
      record?.evaluation?.status!=='QUEUED' && record?.holisticReview?.status!=='PENDING' && !(record?.automatic && record?.phase==='PREPARING'))) return
    const controller = new AbortController()
    let timer
    let inFlight = false
    async function check() {
      if (inFlight || document.hidden || controller.signal.aborted) return
      inFlight = true
      try {
        const status = await API.get(assessmentEndpoint(record.id) + '/status', { signal: controller.signal })
        if (status.data.revision <= record.revision) return
        const { data } = await API.get(assessmentEndpoint(record.id), { signal: controller.signal })
        if (!controller.signal.aborted) setRecord(old => old?.id === data.assessment.id && old.revision <= data.assessment.revision ? data.assessment : old)
      } catch { if (!controller.signal.aborted) setError('Status update interrupted. Refresh to reconnect.') }
      finally { inFlight = false; clearTimeout(timer); if (!controller.signal.aborted && !document.hidden) timer = setTimeout(check, 4500) }
    }
    function schedule() { clearTimeout(timer); if (!document.hidden) timer = setTimeout(check, 4500) }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => { clearTimeout(timer); controller.abort(); document.removeEventListener('visibilitychange', schedule) }
  }, [record?.id, record?.phase, record?.revision, record?.evaluation?.status, busy])
  async function run(callback) {
    setBusy(true)
    setError('')
    const request=++generation.current
    try { return await callback(request) }
    catch (failure) { if(request===generation.current) setError(failure.response?.data?.message || 'The request could not be completed. Refresh the assessment and retry.') }
    finally { if(request===generation.current) setBusy(false) }
  }
  function persist(next, request) {
    if(request !== generation.current) return
    setRecord(next)
    onUpdate?.()
  }
  const refresh = (id) => run(async (request) => persist((await API.get(assessmentEndpoint(id))).data.assessment,request))
  const mutate = (path, input = {}) => run(async (request) => {
    const { data } = await API.post(assessmentEndpoint(record.id) + path, { revision: record.revision, ...input }, { timeout: 45_000 })
    if (request!==generation.current) return
    if (data.assessment) { setCode(null); persist(data.assessment,request) }
    else {
      setCode(data)
      const next = await API.get(assessmentEndpoint(record.id))
      persist(next.data.assessment,request)
    }
  })
  const mutateMethod = (method, path, input = {}) => run(async (request) => {
    const res = method === 'delete'
      ? await API.delete(assessmentEndpoint(record.id) + path, { data: { revision: record.revision, ...input }, timeout: 45_000 })
      : await API[method](assessmentEndpoint(record.id) + path, { revision: record.revision, ...input }, { timeout: 45_000 })
    if (request !== generation.current) return
    if (res.data?.assessment) { persist(res.data.assessment, request) }
  })
  return <section className="paper-card space-y-4" aria-label="Participant viva">
    <header><h2>Participant viva</h2>
      <p className={copy}>Individual qualitative diagnostic assessment for this project snapshot. Final judgment always remains with the evaluator.</p></header>
    {error && <p role="alert" className="paper-alert">{error}</p>}
    {busy && <p className={copy} role="status">Working on the viva assessment…</p>}
    {!record && !error && <p role="status">Loading the participant’s viva…</p>}
    {record && <div className="space-y-4">
      <h3 className="record-heading">{record.participantLabel}</h3>
      <div className="rounded border border-[var(--line)] p-3">
        <p className="font-medium">{phaseNames[record.phase]} · {record.progress}/{record.totalQuestions || 10} core questions{record.config?.limitedScope && !record.evidenceLimited ? ' · Short formative scope' : ''}{record.evidenceLimited ? ' · Evidence-limited (non-standardized)' : ''}</p>
        <p className={copy}>Pinned project quality revision {record.qualityRevision} · {record.preflight.mode === 'LOCAL_COLLECTION'
          ? 'Local collection available'
          : record.preflight.mode === 'AUTHORIZED_PROVIDER_AVAILABLE' ? 'Authorized AI evaluation available'
          : 'Synthetic provider capacity available'}</p>
        {record.evidenceLimited && <p className="mt-1 text-xs font-medium text-amber-900" role="note">Evidence-limited competency review: end-to-end static workflows are incomplete, so this session provides structured qualitative feedback for evaluator review.</p>}
        {!record.evidenceLimited && <p className="paper-sub text-xs mt-1">Diagnostic pathway active — no compulsory numerical marks or criterion approvals required. Final institutional academic judgment stays with the evaluator.</p>}
      </div>
      {record.automatic && record.phase==='PREPARING' && <p role="status">Preparing the participant’s questions.</p>}
      {(!record.automatic && record.phase==='PREPARING' || record.phase==='PREPARATION_FAILED') && <form className="grid gap-3" onSubmit={(event) => {
        event.preventDefault()
        mutate('/prepare', {
          authorizeProject: false,
          ...(record.evidenceLimited ? {} : { questionCount: Number(questionCount), difficultyProfile }),
          context: { ...(purpose.trim() ? { purpose } : {}), ...(users.trim() ? { users } : {}) }
        })
      }}>
        {!record.evidenceLimited && <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">Examination length (5–20 questions)
            <select className={field} value={[5,10,15,20].includes(Number(questionCount)) ? String(questionCount) : 'custom'}
              onChange={(e) => { if (e.target.value !== 'custom') setQuestionCount(Number(e.target.value)) }}>
              <option value="5">Quick review · 5 questions (short scope)</option>
              <option value="10">Standard viva · 10 questions (recommended)</option>
              <option value="15">Detailed viva · 15 questions</option>
              <option value="20">Extended viva · 20 questions</option>
              <option value="custom">Custom count ({questionCount})</option>
            </select>
            <input type="number" min={5} max={20} className={field} value={questionCount}
              onChange={(e) => setQuestionCount(Math.max(5, Math.min(20, Number(e.target.value) || 10)))} />
          </label>
          <label className="grid gap-1 text-sm">Difficulty profile
            <select className={field} value={difficultyProfile} onChange={(e) => setDifficultyProfile(e.target.value)}>
              <option value="balanced">Balanced undergraduate (default)</option>
              <option value="fundamentals">Fundamentals-focused</option>
              <option value="technical">Deeper technical</option>
            </select>
          </label>
        </div>}
        {!record.evidenceLimited && Number(questionCount) < 10 && <p className="paper-note text-xs">Short-scope note: fewer than 10 questions offers narrower coverage than the recommended 10-question undergraduate viva.</p>}
        <label className="grid gap-1 text-sm">Confirmed project purpose (optional)
          <input className={field} value={purpose} onChange={(event) => setPurpose(event.target.value)} maxLength={220} /></label>
        <label className="grid gap-1 text-sm">Confirmed user group (optional)
          <input className={field} value={users} onChange={(event) => setUsers(event.target.value)} maxLength={120} /></label>
        <button className={button + ' justify-self-start'} type="submit" disabled={busy}>{record.automatic?'Retry question preparation':'Prepare viva questions'}</button>
      </form>}
      {record.plan && <div className="plan-context"><h4>Question coverage</h4><p>{record.plan.questions.length} core questions across five domains{record.config?.difficultyProfile ? ` · profile: ${record.config.difficultyProfile}` : ''}{record.preflight?.mode !== 'LOCAL_COLLECTION' && record.privacy?.mode !== 'LOCAL' ? ' · up to three clarifications when supported.' : ' · local collection (manual evaluator review).'}</p>
        <p className="text-xs">{Object.keys(domains).map((d) => `${d}: ${record.plan.questions.filter((q) => q.criterionId === d).length}`).join(' · ')} — {['FOUNDATIONAL','APPLIED','ANALYTICAL'].map((tier) => `${tier.toLowerCase()}: ${record.plan.questions.filter((q) => q.difficulty === tier).length}`).join(', ')}</p>
        <p>{record.catalogue?.purpose ? 'Evaluator-confirmed purpose · ' + record.catalogue.purpose :
          'Project-wide purpose unconfirmed. Introductory questions use source-linked workflows.'}</p>
        {record.catalogue?.users && <p>Evaluator-confirmed users · {record.catalogue.users}</p>}
        <p>Source-linked workflows · {(record.catalogue?.groups || record.catalogue?.features)?.map(item=>item.label).join(', ')}</p>
        {record.catalogue?.frontendKind && <p>{record.catalogue.frontendKind} in the browser · Express API · MongoDB storage</p>}
        {record.catalogue?.documentationAvailable && <p>Documentation is available for evaluator review.</p>}
        {record.catalogue?.unresolved > 0 && <p>Workflows with incomplete links were excluded from the question plan.</p>}
        <p>{record.plan.limitations?.join(' ')}</p></div>}
      {record.plan && <details open={record.phase === 'READY' ? true : undefined}>
        <summary className="cursor-pointer text-sm font-semibold">Private evaluator question preview</summary>
        <p className={copy + ' mt-2'}>{({
          GROQ_GENERATED:'Questions written by Groq and checked against source evidence',
          GEMINI_GENERATED:'Questions written by Gemini and checked against source evidence',
          LOCAL_MODEL_GENERATED:'Questions written by local AI model and checked against source evidence',
          ANTIGRAVITY_HELIUM_GENERATED:'Questions written by CodeDNA Evaluator (Helium) and checked against source evidence',
          ANTIGRAVITY_CLI_GENERATED:'Questions written by Antigravity CLI (experimental) and checked against source evidence',
          SYNTHETIC_GENERATED:'Questions generated by an isolated test provider',
          LOCAL_EVIDENCE:'Questions composed locally from source-linked workflows',
          SOURCE_TEMPLATES:'Historical source-grounded question templates',
          SYNTHETIC_SELECTION:'Historical test-provider feature selection',
          GEMINI_SELECTION:'Historical Gemini feature selection',
        })[record.planOrigin] || 'Historical assessment plan'}</p>
        {record.planOriginMode === 'DYNAMIC_INDEPENDENT' || record.dynamicPlan ? (
          <p className="paper-pill paper-pill-good inline-block mt-1">Independent dynamic exam · {record.plan?.agent?.name || 'CodeDNA Evaluator'}</p>
        ) : record.planOriginMode === 'REUSED_COHORT_PLAN' || record.planReused ? (
          <p className="paper-pill paper-pill-warn inline-block mt-1">Reused cohort plan (not independently generated){record.planFallbackReason ? ` · ${record.planFallbackReason.toLowerCase().replaceAll('_', ' ')}` : ''}</p>
        ) : record.planOriginMode === 'DETERMINISTIC_LOCAL_FALLBACK' ? (
          <p className="paper-pill inline-block mt-1">Deterministic local fallback (not AI-generated){record.planFallbackReason ? ` · ${record.planFallbackReason.toLowerCase().replaceAll('_', ' ')}` : ''}</p>
        ) : null}
        {record.plan.processing?.unavailable && record.planOrigin === 'LOCAL_EVIDENCE' &&
          <p>AI question generation was unavailable ({record.plan.processing.unavailable.toLowerCase().replaceAll('_', ' ')}). Review the deterministic questions below.</p>}
        <ol className="mt-2 list-decimal space-y-3 pl-5 text-sm">{record.plan.questions.map(item =>
          <li key={item.questionId}>
            <span className="font-medium">{item.questionText}</span>
            <small className="block">{domains[item.criterionId]} · {item.difficulty.toLowerCase()}{item.teacherAuthored ? ' · teacher-authored (manual grading)' : item.manualGradingOnly ? ' · edited (manual grading)' : ''}</small>
            {record.phase === 'READY' && !record.planFrozen && <div className="mt-1 flex flex-wrap gap-2 text-xs">
              <button type="button" className="underline" disabled={busy} onClick={() => {
                setEditingQ(item.questionId)
                setEditText(item.questionText)
                setEditGuide(item.teacherAuthored || item.manualGradingOnly ? (item.concepts?.[0]?.description || '') : '')
              }}>Edit</button>
              {record.plan.questions.length > 5 && record.plan.questions.filter(q => q.criterionId === item.criterionId).length > 1 &&
                <button type="button" className="underline text-rose-700" disabled={busy}
                  onClick={() => mutateMethod('delete', '/plan/questions/' + item.questionId)}>Remove</button>}
            </div>}
            {editingQ === item.questionId && record.phase === 'READY' && !record.planFrozen && <form className="mt-2 grid gap-2 rounded border border-[var(--line)] p-2" onSubmit={(e) => {
              e.preventDefault()
              mutateMethod('patch', '/plan/questions/' + item.questionId, { questionText: editText, gradingGuidance: editGuide }).then(() => setEditingQ(null))
            }}>
              <input className={field} value={editText} maxLength={250} minLength={12} required onChange={(e) => setEditText(e.target.value)} />
              <input className={field} value={editGuide} maxLength={240} placeholder="Manual grading note (optional; clears unrelated AI criteria)" onChange={(e) => setEditGuide(e.target.value)} />
              <div className="flex gap-2">
                <button type="submit" className={button} disabled={busy}>Save question</button>
                <button type="button" className="underline text-xs" onClick={() => setEditingQ(null)}>Cancel</button>
              </div>
            </form>}
            {item.objective && <details className="mt-1">
              <summary>Grading guidance</summary>
              <p>{item.objective}</p>
              <ul className="list-disc pl-5">{item.concepts.map(concept=><li key={concept.id}>
                {concept.description}
                {concept.alternatives?.length > 0 && <small className="block">Accept equivalent explanations, for example {concept.alternatives.join(' or ')}.</small>}
              </li>)}</ul>
              {item.evidenceIds?.[0] && <SourceExcerpt projectId={record.projectId} snapshotId={record.snapshotId} referenceId={item.evidenceIds[0]}/>}
            </details>}
          </li>)}</ol>
        {record.phase === 'READY' && !record.planFrozen && record.plan.questions.length < 20 && <details className="mt-3 rounded border border-[var(--line)] p-3">
          <summary className="cursor-pointer text-sm font-medium">+ Add teacher-authored question (manual grading · no invented source evidence)</summary>
          <form className="mt-2 grid gap-2" onSubmit={(e) => {
            e.preventDefault()
            mutateMethod('post', '/plan/questions', { criterionId: addDomain, questionText: addText, difficulty: addDiff, gradingGuidance: addGuide })
              .then(() => { setAddText(''); setAddGuide('') })
          }}>
            <div className="grid gap-2 sm:grid-cols-2">
              <select className={field} value={addDomain} onChange={(e) => setAddDomain(e.target.value)}>
                {Object.entries(domains).map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}
              </select>
              <select className={field} value={addDiff} onChange={(e) => setAddDiff(e.target.value)}>
                <option value="FOUNDATIONAL">Foundational</option>
                <option value="APPLIED">Applied</option>
                <option value="ANALYTICAL">Analytical</option>
              </select>
            </div>
            <input className={field} value={addText} minLength={12} maxLength={250} required placeholder="Write a clear undergraduate viva question…" onChange={(e) => setAddText(e.target.value)} />
            <input className={field} value={addGuide} maxLength={240} placeholder="Manual grading guidance (optional)" onChange={(e) => setAddGuide(e.target.value)} />
            <button type="submit" className={button + ' justify-self-start'} disabled={busy}>Add question to plan</button>
          </form>
        </details>}
        {record.phase === 'READY' && <div className="mt-3 flex flex-wrap items-center gap-3">
          {!record.planFrozen
            ? <button className={button} type="button" disabled={busy} onClick={() => mutate('/plan/approve')}>Approve &amp; freeze exam plan</button>
            : <span className="paper-pill paper-pill-good">Plan approved &amp; frozen</span>}
          {!record.planFrozen && ['GROQ_GENERATED','GEMINI_GENERATED','LOCAL_MODEL_GENERATED','ANTIGRAVITY_HELIUM_GENERATED','ANTIGRAVITY_CLI_GENERATED','SYNTHETIC_GENERATED'].includes(record.planOrigin) && !record.evidenceLimited &&
            <button className={button} type="button" disabled={busy} onClick={()=>mutate('/use-local-plan')}>Use local question plan</button>}
        </div>}
      </details>}
      {['ACTIVE', 'PAUSED', 'AWAITING_COMPLETION'].includes(record.phase) && <details className="rounded border border-[var(--line)] p-3">
        <summary className="cursor-pointer text-sm font-medium">Teacher supplementary questions ({(record.supplementaryQuestions || []).length}) · qualitative evidence</summary>
        {(record.supplementaryQuestions || []).length > 0 && <ul className="mt-2 space-y-2 text-sm">
          {record.supplementaryQuestions.map((sq) => <li key={sq.id} className="rounded border border-[var(--line)] p-2">
            <p className="font-medium">{sq.questionText} <span className={copy}>({sq.criterionId})</span></p>
            {sq.responseText && <p className={copy}>Response: {sq.responseText}</p>}
            {sq.note && <p className={copy}>Evaluator note: {sq.note}</p>}
          </li>)}
        </ul>}
        {record.phase !== 'APPROVED' && <form className="mt-3 grid gap-2" onSubmit={(e) => {
          e.preventDefault()
          mutate('/supplementary', { criterionId: suppDomain, questionText: suppQuestion, responseText: suppResponse, note: suppNote })
            .then(() => { setSuppQuestion(''); setSuppResponse(''); setSuppNote('') })
        }}>
          <select className={field} value={suppDomain} onChange={(e) => setSuppDomain(e.target.value)}>
            {Object.entries(domains).map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}
          </select>
          <input className={field} value={suppQuestion} minLength={8} maxLength={300} required placeholder="Additional teacher question…" onChange={(e) => setSuppQuestion(e.target.value)} />
          <textarea className={field} rows={2} value={suppResponse} maxLength={4000} placeholder="Student response summary (optional)" onChange={(e) => setSuppResponse(e.target.value)} />
          <input className={field} value={suppNote} maxLength={400} placeholder="Evaluator observation (optional)" onChange={(e) => setSuppNote(e.target.value)} />
          <button type="submit" className={button + ' justify-self-start'} disabled={busy}>Record supplementary question</button>
        </form>}
      </details>}
      {record.phase === 'READY' && !record.planFrozen && <div className="flex flex-wrap items-center gap-2">
        <button className={button} type="button" disabled={busy}
          onClick={() => mutate('/handoff', { approveAndFreeze: true })}>Approve, freeze &amp; start handoff</button>
        <small className={copy}>Or approve the plan above first to unlock standard handoff.</small>
      </div>}
      {((record.phase === 'READY' && record.planFrozen) || ['HANDOFF_PENDING', 'PAUSED'].includes(record.phase)) && <button className={button} type="button" disabled={busy}
        onClick={() => mutate('/handoff')}>{record.phase === 'PAUSED' ? 'Resume viva with a new code' : 'Start secure handoff'}</button>}
      {code && <div className="space-y-2 rounded border border-[var(--green-border)] bg-[var(--green-soft)] p-3">
        <p className={copy}>Type this address in a separate private browser profile or private window. An ordinary new tab shares your credentials. Supervise the participant there. The workbench remains in your evaluator profile.</p>
        <p className="break-all font-mono text-sm">{code.participantUrl}</p>
        <details><summary className="cursor-pointer text-sm">Reveal the one-time code</summary>
          <output className="font-mono text-lg tracking-wide">{code.code}</output></details>
        <p className={copy}>Code expires at {new Date(code.expiresAt).toLocaleTimeString()}.</p>
      </div>}
      <div className="flex flex-wrap gap-2">
        <button className={button} type="button" disabled={busy} onClick={() => { setCode(null); refresh(record.id) }}>Refresh viva status</button>
        {['INTRO', 'ACTIVE', 'ASSESSING', 'AWAITING_COMPLETION', 'HANDOFF_PENDING'].includes(record.phase) &&
          <button className={button} type="button" disabled={busy} onClick={() => setConfirmControl({id:record.id, action:'PAUSE'})}>Pause and revoke session</button>}
        {!['CANCELLED', 'SUBMITTED', 'APPROVED'].includes(record.phase) &&
          <button className={button} type="button" disabled={busy} onClick={() => setConfirmControl({id:record.id, action:'CANCEL'})}>Cancel attempt</button>}
      </div>
      {confirmControl?.id === record.id && <div role="group" aria-label="Confirm session interruption"><p>{confirmControl.action === 'CANCEL' ? 'Cancel this attempt permanently? Saved responses will remain with the record.' : 'Pause the session and revoke the current participant credential?'}</p>
        <button className={button} disabled={busy} onClick={() => { mutate('/control', {action:confirmControl.action}); setConfirmControl(null) }}>Confirm {confirmControl.action.toLowerCase()}</button>
        <button className={button} onClick={()=>setConfirmControl(null)}>Keep session</button></div>}
      {['SUBMITTED', 'APPROVED'].includes(record.phase) && <div className="space-y-4">
        <div className="work-tabs" role="tablist" aria-label="Developer DNA sections">
          {[['summary', 'Competency summary'], ['qa', `Questions & answers (${devDna?.questions?.length ?? record.plan?.questions?.length ?? 0})`], ['supplementary', `Supplementary (${(record.supplementaryQuestions || []).length})`], ['report', 'Report']].map(([k, lbl]) => (
            <button key={k} type="button" role="tab" aria-selected={resultTab === k} onClick={() => setResultTab(k)}>{lbl}</button>
          ))}
        </div>

        {resultTab === 'summary' && (
          <div className="space-y-4">
            {devDna && (
              <section className="space-y-3" aria-label="Developer DNA competency profile">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-semibold">Developer DNA competency profile</h4>
                  <span className={'paper-pill ' + (devDna.partial ? 'paper-pill-warn' : 'paper-pill-good')}>{devDna.partial ? 'Partial diagnostic profile' : 'Diagnostic complete'}</span>
                </div>
                <p className="paper-sub text-xs">{devDna.examinationConfig.scopeLabel} · {devDna.coverageNote}</p>
                {devDna.accounting?.total > 0 && (
                  <div className="status-mix-bar" role="img" aria-label={devDna.coverageNote}>
                    {devDna.accounting.demonstrated > 0 && <span style={{ flexGrow: devDna.accounting.demonstrated, backgroundColor: '#16794e' }} title={`Demonstrated: ${devDna.accounting.demonstrated}`} />}
                    {devDna.accounting.partial > 0 && <span style={{ flexGrow: devDna.accounting.partial, backgroundColor: '#c48a1a' }} title={`Partial: ${devDna.accounting.partial}`} />}
                    {(devDna.accounting.misconception + devDna.accounting.mixed) > 0 && <span style={{ flexGrow: devDna.accounting.misconception + devDna.accounting.mixed, backgroundColor: '#b42335' }} title={`Misconception/mixed: ${devDna.accounting.misconception + devDna.accounting.mixed}`} />}
                    {devDna.accounting.notEstablished > 0 && <span style={{ flexGrow: devDna.accounting.notEstablished, backgroundColor: '#7b879e' }} title={`Not established: ${devDna.accounting.notEstablished}`} />}
                    {devDna.accounting.pendingReview > 0 && <span style={{ flexGrow: devDna.accounting.pendingReview, backgroundColor: '#3f46b8' }} title={`Awaiting review: ${devDna.accounting.pendingReview}`} />}
                    {(devDna.accounting.skipped + devDna.accounting.unanswered) > 0 && <span style={{ flexGrow: devDna.accounting.skipped + devDna.accounting.unanswered, backgroundColor: '#cbd5e1' }} title={`Skipped/unanswered: ${devDna.accounting.skipped + devDna.accounting.unanswered}`} />}
                  </div>
                )}
                <div className="grid gap-3 md:grid-cols-2">
                  {devDna.domains.map((d) => (
                    <div key={d.id} className="rounded-md border border-[var(--line)] bg-[var(--surface-alt)] p-3 text-sm space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong>{d.label}</strong>
                        <span className={'paper-pill ' + (d.outcome === 'UNDERSTANDING_DEMONSTRATED' ? 'paper-pill-good' : ['MISCONCEPTION_IDENTIFIED', 'MIXED_WITH_MISCONCEPTION'].includes(d.outcome) ? 'paper-pill-bad' : d.outcome === 'PARTIAL_UNDERSTANDING' ? 'paper-pill-warn' : '')}>{d.outcomeLabel}</span>
                      </div>
                      {d.demonstrated.length > 0 && <p className={copy}><strong>Demonstrated:</strong> {d.demonstrated.join(' ')}</p>}
                      {d.partialKnowledge.length > 0 && <p className={copy}><strong>Partial:</strong> {d.partialKnowledge.join(' ')}</p>}
                      {d.misconceptions.length > 0 && <p className="text-xs text-[var(--danger-ink)]"><strong>Misconceptions:</strong> {d.misconceptions.join(' ')}</p>}
                      {d.uncertainties.length > 0 && <p className="text-xs paper-muted">{d.uncertainties.join(' ')}</p>}
                      {d.recommendations.length > 0 && <p className="text-xs"><strong>Learning focus:</strong> {d.recommendations.join(' · ')}</p>}
                    </div>
                  ))}
                </div>
                <p className="text-xs paper-muted">{devDna.nonAuthorshipNotice}</p>
              </section>
            )}
            <CompetencySummary record={record} busy={busy} evaluate={() => mutate('/evaluate')} />
            <section className="rounded-md border border-[var(--line)] p-3 space-y-2" aria-label="Holistic developer understanding review">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-semibold">Holistic synthesis</h4>
                <button type="button" className={button} disabled={busy || record.evaluation?.status === 'QUEUED'} onClick={() => mutate('/holistic-review')}>
                  {record.holisticReview ? 'Refresh holistic review' : 'Generate holistic review'}
                </button>
              </div>
              {!record.holisticReview ? (
                <p className={copy}>Cross-question synthesis highlights strengths, gaps, and flagged inconsistencies.</p>
              ) : record.holisticReview.status === 'PENDING' ? (
                <p className="paper-note" role="status">Holistic assessment pending — updates automatically once evaluation completes.</p>
              ) : (
                <div className="space-y-2 text-sm">
                  <p><span className={'paper-pill ' + (record.holisticReview.status === 'VALIDATED_AI' || ['GEMINI_VALIDATED', 'GROQ_VALIDATED', 'ANTIGRAVITY_HELIUM_VALIDATED', 'LOCAL_MODEL_VALIDATED'].includes(record.holisticReview.provenance?.origin) ? 'paper-pill-good' : 'paper-pill-warn')}>
                    {record.holisticReview.status === 'VALIDATED_AI' ? 'AI-validated synthesis' : record.holisticReview.status === 'UNAVAILABLE' ? 'Review unavailable' : 'Deterministic summary'}
                  </span></p>
                  <p>{record.holisticReview.summary}</p>
                  {record.holisticReview.architectureVsImplementation && <p className={copy}><strong>Architecture vs implementation:</strong> {record.holisticReview.architectureVsImplementation}</p>}
                  {record.holisticReview.flaggedInconsistencies?.length > 0 && <div className="paper-note"><strong>Flagged inconsistencies:</strong><ul className="list-disc pl-5 mt-1">{record.holisticReview.flaggedInconsistencies.map((f, i) => <li key={i}>Q{(f.questionNumbers || []).join(', Q')}: {f.description}</li>)}</ul></div>}
                  {record.holisticReview.recommendations?.length > 0 && <p className="text-xs"><strong>Learning recommendations:</strong> {record.holisticReview.recommendations.join(' · ')}</p>}
                </div>
              )}
            </section>
          </div>
        )}

        {resultTab === 'qa' && (
          <div className="space-y-3" aria-label="Question-by-question evidence">
            {(devDna?.questions || []).map(q => (
              <article key={q.questionId} className="rounded-md border border-[var(--line)] p-3 space-y-1.5 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="font-semibold">Q{q.sequence}. {q.questionText}</p>
                  <span className={'paper-pill ' + (q.outcome === 'UNDERSTANDING_DEMONSTRATED' ? 'paper-pill-good' : ['MISCONCEPTION_IDENTIFIED', 'MIXED_WITH_MISCONCEPTION'].includes(q.outcome) ? 'paper-pill-bad' : q.outcome === 'PARTIAL_UNDERSTANDING' ? 'paper-pill-warn' : '')}>{q.outcomeLabel}</span>
                </div>
                <p className="text-xs paper-muted">{domains[q.criterionId]} · {q.difficultyLabel || q.difficulty.toLowerCase()} · {q.dispositionLabel || q.disposition.toLowerCase()}</p>
                {q.responseText ? <blockquote className="quote-excerpt">{q.responseText}</blockquote> : <p className="text-xs paper-muted">{q.disposition === 'SKIPPED' ? 'Question skipped by the participant.' : 'No response recorded.'}</p>}
                {q.clarification?.text && <p className="text-xs paper-sub"><strong>Clarification:</strong> {q.clarification.text}</p>}
                {q.assessmentExplanation && <p className="text-xs paper-sub">{q.assessmentExplanation}</p>}
              </article>
            ))}
          </div>
        )}

        {resultTab === 'supplementary' && (
          <div className="space-y-3" aria-label="Supplementary teacher questions">
            {(record.supplementaryQuestions || []).length > 0 ? (
              <ul className="space-y-2 text-sm">
                {record.supplementaryQuestions.map(sq => (
                  <li key={sq.id} className="rounded-md border border-[var(--line)] p-3 space-y-1">
                    <p className="font-semibold">{sq.questionText} <span className="paper-pill ml-1">{domains[sq.criterionId] || sq.criterionId}</span></p>
                    {sq.responseText && <p className={copy}><strong>Response:</strong> {sq.responseText}</p>}
                    {sq.note && <p className="text-xs paper-muted"><strong>Evaluator note:</strong> {sq.note}</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="paper-sub">No supplementary teacher questions recorded for this participant.</p>
            )}
            {record.phase !== 'APPROVED' && (
              <form className="rounded-md border border-[var(--line)] bg-[var(--surface-alt)] p-3 grid gap-2" onSubmit={(e) => {
                e.preventDefault()
                mutate('/supplementary', { criterionId: suppDomain, questionText: suppQuestion, responseText: suppResponse, note: suppNote })
                  .then(() => { setSuppQuestion(''); setSuppResponse(''); setSuppNote('') })
              }}>
                <h4 className="text-sm font-semibold">Add supplementary question</h4>
                <select className={field} value={suppDomain} onChange={(e) => setSuppDomain(e.target.value)}>
                  {Object.entries(domains).map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}
                </select>
                <input className={field} value={suppQuestion} minLength={8} maxLength={300} required placeholder="Additional teacher question…" onChange={(e) => setSuppQuestion(e.target.value)} />
                <textarea className={field} rows={2} value={suppResponse} maxLength={4000} placeholder="Student response summary (optional)" onChange={(e) => setSuppResponse(e.target.value)} />
                <input className={field} value={suppNote} maxLength={400} placeholder="Evaluator observation (optional)" onChange={(e) => setSuppNote(e.target.value)} />
                <button type="submit" className="paper-btn paper-btn-primary justify-self-start" disabled={busy}>Record supplementary question</button>
              </form>
            )}
          </div>
        )}

        {resultTab === 'report' && (
          <div className="space-y-4">
            <div className="rounded-md border border-[var(--line)] p-4 space-y-2 max-w-xl">
              <h4 className="font-semibold">Individual Developer DNA Report</h4>
              <p className="paper-sub text-xs">Exports Part A (Project DNA), Part B (Developer DNA, Q&amp;A evidence, supplementary questions), and Part C (provenance &amp; limitations).</p>
              <button type="button" className="paper-btn paper-btn-primary" disabled={busy} onClick={downloadDiagnosticPdf}>Download Developer DNA PDF</button>
            </div>
            <details className="rounded border border-[var(--line)] p-3">
              <summary className="cursor-pointer text-xs text-[var(--muted)]">Optional legacy numerical compatibility (historical records only — not required)</summary>
              <div className="mt-2 space-y-2">
                <a className="inline-link text-xs" href={"/results/" + record.id}>Open legacy result page →</a>
                <ul className="paper-list">{record.domains.map((domain) => <DomainReview key={domain.criterionId}
                  domain={domain} record={record} disabled={busy || record.evaluation?.status === 'QUEUED'} save={(criterion, data) => mutate('/competencies/' + criterion + '/review', data)}
                  retry={(questionId) => mutate('/reassess', { questionId })} />)}</ul>
                {!record.automatic && record.phase === 'SUBMITTED' && !record.evidenceLimited && <div className="flex flex-wrap gap-2 mt-2">
                  <button className={button} disabled={busy} type="button" onClick={() => mutate('/adopt-quality')}>Adopt current project quality revision</button>
                  <button className={button} disabled={busy || record.domains.some((domain) => domain.approvedLevel == null)}
                    type="button" onClick={() => mutate('/finalize')}>Approve individual viva (legacy)</button>
                </div>}
              </div>
            </details>
          </div>
        )}
      </div>}
    </div>}
  </section>
}

