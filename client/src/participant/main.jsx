import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './participant.css'

const domainNames = {
  'DU-01': 'Project understanding',
  'DU-02': 'Architecture and technologies',
  'DU-03': 'Functional workflow',
  'DU-04': 'Implementation understanding',
  'DU-05': 'Problem-solving and modification'
}
const base = '/api/v3/viva/session'
async function request(path = '', body, signal) {
  const response = await fetch(base + path, {
    signal, credentials: 'same-origin', cache: 'no-store',
    ...(body === undefined ? {} : { method: 'POST', headers: {
      'Content-Type': 'application/json', 'X-CodeDNA-Viva': '1'
    }, body: JSON.stringify(body) })
  })
  const payload = await response.json()
  if (!response.ok) throw Object.assign(new Error(payload.message || 'The session request could not be completed.'), {
    code: payload.code, status: response.status
  })
  return payload.session
}
const DRAFT_PREFIX = 'codedna_viva_draft:'
function probeSessionStorage() {
  try {
    const testKey = `${DRAFT_PREFIX}__probe__`
    window.sessionStorage.setItem(testKey, '1')
    window.sessionStorage.removeItem(testKey)
    return true
  } catch { return false }
}
function draftKeyFor(session) {
  return session?.draftScope && session?.question?.id ? `${DRAFT_PREFIX}${session.draftScope}:${session.question.id}` : null
}
function readSessionDraft(key) {
  if (!key) return ''
  try { return window.sessionStorage.getItem(key) || '' } catch { return '' }
}
function writeSessionDraft(key, text) {
  if (!key) return true
  try {
    if (text) window.sessionStorage.setItem(key, text)
    else window.sessionStorage.removeItem(key)
    return true
  } catch { return false }
}
function removeDraftKey(key) {
  if (!key) return
  try { window.sessionStorage.removeItem(key) } catch {}
}
function purgeScopeDrafts(scope) {
  try {
    const targetPrefix = scope ? `${DRAFT_PREFIX}${scope}:` : DRAFT_PREFIX
    for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
      const k = window.sessionStorage.key(i)
      if (k && k.startsWith(targetPrefix)) window.sessionStorage.removeItem(k)
    }
  } catch {}
}

function unsafeContext() {
  try { return Boolean(window.opener || localStorage.getItem('codedna_token') || localStorage.getItem('codedna_user')) }
  catch { return true }
}

function Viva() {
  const [blocked] = useState(unsafeContext)
  const [session, setSession] = useState(null)
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [answerPosting, setAnswerPosting] = useState(false)
  const [error, setError] = useState('')
  const [code, setCode] = useState('')
  const [consent, setConsent] = useState(false)
  const [answer, setAnswer] = useState('')
  const [draftRestored, setDraftRestored] = useState(false)
  const [storageAvailable, setStorageAvailable] = useState(probeSessionStorage)
  const [skipConfirm, setSkipConfirm] = useState(false)
  const generation = useRef(0)
  const submitted = useRef(null)
  const questionHeading = useRef(null)
  const lastScope = useRef(null)
  const question = session?.question
  const currentDraftKey = session?.phase === 'ACTIVE' ? draftKeyFor(session) : null

  useEffect(() => {
    if (!blocked) return
    purgeScopeDrafts()
  }, [blocked])
  useEffect(() => {
    if (blocked) return
    let active = true
    const check = () => request().then((next) => { if (active) setSession(next) })
      .catch((failure) => {
        if (!active) return
        if (failure.status === 401) purgeScopeDrafts()
        else setError(failure.message || 'Connection unavailable.')
      })
      .finally(() => { if (active) setChecked(true) })
    check()
    return () => { active = false }
  }, [blocked])
  useEffect(() => {
    if (session?.phase !== 'ASSESSING' && !answerPosting) return
    let active = true
    const currentGeneration = generation.current
    const controller = new AbortController()
    let timer
    let interval = 650
    async function check() {
      try {
        const next = await request('', undefined, controller.signal)
        if (active && generation.current === currentGeneration && (!answerPosting || next.phase === 'ASSESSING')) setSession(next)
      } catch (failure) {
        if (!active || generation.current !== currentGeneration) return
        if (failure.status === 401) setSession({ phase: 'INTERRUPTED' })
        else setError('Connection interrupted. Retry once the connection returns.')
      } finally {
        interval = Math.min(interval * 1.6, 5000)
        if (active) timer = setTimeout(check, interval)
      }
    }
    timer = setTimeout(check, interval)
    return () => { active = false; controller.abort(); clearTimeout(timer) }
  }, [session?.phase, answerPosting])
  useEffect(() => {
    if (session?.draftScope && lastScope.current && lastScope.current !== session.draftScope) {
      purgeScopeDrafts(lastScope.current)
    }
    if (session?.draftScope) lastScope.current = session.draftScope
    if (!session || ['SUBMITTED', 'INTERRUPTED', 'AWAITING_COMPLETION'].includes(session.phase)) {
      if (lastScope.current && session?.phase && session.phase !== 'INTRO') purgeScopeDrafts(lastScope.current)
      setDraftRestored(false)
      return
    }
    if (!question?.id || session.phase !== 'ACTIVE') return
    const key = draftKeyFor(session)
    const savedDraft = readSessionDraft(key)
    setAnswer(savedDraft)
    setDraftRestored(Boolean(savedDraft))
    setSkipConfirm(false)
    submitted.current = null
    questionHeading.current?.focus()
  }, [session?.phase, session?.draftScope, question?.id])

  function updateAnswer(value) {
    setAnswer(value)
    setDraftRestored(false)
    if (currentDraftKey && storageAvailable) {
      const ok = writeSessionDraft(currentDraftKey, value)
      if (!ok) setStorageAvailable(false)
    }
  }

  async function action(path, payload) {
    if (busy) return
    generation.current++
    setBusy(true)
    if (path === '/answer') setAnswerPosting(true)
    setError('')
    try {
      const next = await request(path, payload)
      if ((path === '/answer' || path === '/skip') && payload?.questionId) {
        removeDraftKey(session?.draftScope ? `${DRAFT_PREFIX}${session.draftScope}:${payload.questionId}` : null)
      }
      if (path === '/complete') purgeScopeDrafts(session?.draftScope || lastScope.current)
      generation.current++
      setSession(next)
      setCode('')
    } catch (failure) {
      if (failure.code === 'INVALID_SESSION' || failure.status === 401) {
        purgeScopeDrafts(session?.draftScope || lastScope.current)
        setSession({ phase: 'INTERRUPTED' })
      }
      setError((failure.message || 'Connection unavailable.') + (path === '/answer' && storageAvailable ? ' Your draft remains buffered on this tab so you can retry.' : ''))
      if ((!failure.status || failure.status === 409 || failure.status >= 500) && (path === '/answer' || path === '/skip')) {
        try {
          const next = await request()
          if (next.phase !== 'ACTIVE' || next.question?.id !== payload.questionId) {
            removeDraftKey(session?.draftScope ? `${DRAFT_PREFIX}${session.draftScope}:${payload.questionId}` : null)
            generation.current++
            setSession(next)
            setError('')
          }
        } catch { /* Keep the draft and submission key available for retry. */ }
      }
    } finally { setBusy(false); setAnswerPosting(false) }
  }
  function submit(skip) {
    const existing = submitted.current
    if (!existing || existing.questionId !== question.id || existing.response !== answer || existing.skip !== skip) {
      submitted.current = { requestId: crypto.randomUUID(), questionId: question.id, response: answer, skip }
    }
    const { requestId, questionId, response } = submitted.current
    action(skip ? '/skip' : '/answer', { requestId, questionId, ...(skip ? {} : { response }) })
  }
  const heading = blocked ? 'Open a private participant window'
    : !checked ? 'Connecting to the session'
      : session?.phase === 'INTRO' ? 'Before you begin'
        : session?.phase === 'SUBMITTED' ? 'Viva submitted'
          : session?.phase === 'AWAITING_COMPLETION' ? 'Ready to submit'
            : session?.phase === 'INTERRUPTED' ? 'Session interrupted'
              : session?.phase === 'ASSESSING' ? 'Processing your response'
                : session?.phase === 'ACTIVE' ? question?.clarification ? 'A brief clarification' : domainNames[question?.domain]
                  : 'Join your viva'
  return (
    <div className="viva-page">
      <a className="skip" href="#viva-main">Skip to question workspace</a>
      <main id="viva-main" tabIndex={-1} className="viva-shell">
        <header className="viva-header"><span className="viva-wordmark">Code<span>DNA</span></span><p>Supervised project viva</p></header>
        <section className="viva-card" data-phase={session?.phase || 'ENTRY'} aria-busy={busy} aria-labelledby="viva-heading">
          {question && <div className="viva-progress"><span>{question.clarification ? `Clarification on question ${question.sequence} of ${session.total}` : `Question ${question.sequence} of ${session.total}`}</span>
            <progress value={question.sequence - 1} max={session.total} aria-label="Core questions completed" /></div>}
          <h1 id="viva-heading">{heading}</h1>
          {error && <p className="viva-error" role="alert">{error}</p>}
        {blocked ? <p>Ask the evaluator to open this page in a separate private browser context. This window has access to the evaluator workspace.</p>
          : !checked ? <p role="status">Checking for an active participant session…</p>
            : !session ? <form onSubmit={(event) => { event.preventDefault(); action('/activate', { code: code.trim() }) }}>
              <p>Enter the one-time code provided by your evaluator.</p>
              <label htmlFor="handoff-code">Handoff code</label>
              <input id="handoff-code" type="password" autoComplete="off" spellCheck="false" value={code} onChange={(event) => setCode(event.target.value)}
                maxLength={16} required minLength={16} />
              <button type="submit" disabled={busy}>{busy ? 'Joining…' : 'Join session'}</button>
            </form> : session.phase === 'INTRO' ? <>
              <p>This viva has <strong>{session.total} {session.total === 1 ? 'question' : 'questions'}</strong>{session.evidenceLimited ? ' (short evidence-limited review)' : ''}{session.providerConsentOffered ? ' with up to three brief follow-up clarifications when helpful' : ''}. Explain how the project works in your own words. You can answer in English or Roman Urdu, and you can skip any question.</p>
              {session.evidenceLimited && <p className="viva-note">Note: Static links across some project layers were incomplete, so this session collects formative competency feedback for evaluator review.</p>}
              <p>{session.providerConsentOffered
                ? session.providerConsentMode === 'LOCAL_MODEL'
                  ? 'Your responses remain on this local machine. You may allow CodeDNA\'s local AI model on this device to draft a preliminary evaluation, or decline for manual evaluator review.'
                  : session.providerConsentMode === 'AUTHORIZED_GROQ'
                    ? 'Your evaluator reviews the outcome. Do not include contact information, passwords, or private details. You may authorize sending your answers (without personal identifiers) to CodeDNA\'s configured Zero Data Retention (ZDR) Groq API to draft a preliminary evaluation, or decline and keep answers local.'
                    : session.providerConsentMode === 'PAID_GEMINI'
                      ? 'Your evaluator reviews the outcome. Do not include contact information, passwords, or private details. You may authorize sending your answers (without personal identifiers) to CodeDNA\'s configured paid/institutional Gemini API to draft a preliminary evaluation, or decline and keep answers local.'
                      : 'This session supports synthetic demonstration evaluation. Do not include personal information or passwords.'
                : 'Responses stay local for manual evaluator review. Your evaluator reviews the outcome. Do not include contact information, passwords, or other private details.'}</p>
              {session.providerConsentOffered && <label className="viva-check"><input type="checkbox" checked={consent}
                onChange={(event) => setConsent(event.target.checked)} /> {session.providerConsentMode === 'LOCAL_MODEL'
                  ? 'I authorize the local AI model on this machine to assist with evaluating my viva answers. I can decline and continue manually.'
                  : session.providerConsentMode === 'AUTHORIZED_GROQ'
                    ? 'I authorize sending my viva responses (without personal identifiers) to the configured ZDR Groq evaluation provider. I can decline and continue with local review.'
                    : session.providerConsentMode === 'PAID_GEMINI'
                      ? 'I authorize sending my viva responses (without personal identifiers) to the configured Gemini evaluation provider. I can decline and continue with local review.'
                      : 'I authorize sending my synthetic demonstration responses to the configured AI test provider. I can continue with local collection.'}</label>}
              <button disabled={busy} onClick={() => action('/start', { consent })}>{busy ? 'Starting…' : 'Start viva'}</button>
            </> : session.phase === 'ACTIVE' && question ? <form onSubmit={(event) => { event.preventDefault(); submit(false) }}>
              {question.clarification && <p className="viva-clarification-badge" role="note">Short clarification on core question {question.sequence} · Does not increase total question count</p>}
              <h2 tabIndex={-1} ref={questionHeading}>{question.wording}</h2>
              {draftRestored && <p className="viva-note" role="status">Your unsubmitted draft on this tab was restored.</p>}
              {session.pendingReview && <p className="viva-note">Some saved responses will be reviewed by your evaluator.</p>}
              <label htmlFor="viva-response">Your answer</label>
              <textarea id="viva-response" rows={7} value={answer} maxLength={4000} disabled={busy}
                onChange={(event) => updateAnswer(event.target.value)} aria-describedby="response-length" />
              <span className="viva-count" id="response-length">{answer.length.toLocaleString()} / 4,000 characters · {storageAvailable
                ? 'Unsubmitted draft is kept in this tab’s temporary buffer until submitted or exited.'
                : 'Temporary browser buffer is unavailable; submit your answer directly.'}</span>
              <div className="viva-actions">
                <button type="submit" disabled={busy || !answer.trim()}>{busy ? 'Saving…' : 'Submit answer'}</button>
                {!skipConfirm ? <button className="viva-secondary" type="button" disabled={busy} onClick={() => setSkipConfirm(true)}>Skip question</button> :
                  <button type="button" className="viva-secondary" disabled={busy} onClick={() => submit(true)}>Confirm skip</button>}
              </div>
            </form> : session.phase === 'ASSESSING' ? <p role="status">Your response is saved. This page will continue when the next question is ready.</p>
              : session.phase === 'AWAITING_COMPLETION' ? <><p>Your responses are saved. Submit the session so your evaluator can review it.</p>
                <button disabled={busy} onClick={() => action('/complete', {})}>Submit viva</button></>
                : session.phase === 'SUBMITTED' ? <p role="status">Your answers have been saved for review. Close this private window and return the laptop to your evaluator.</p>
                  : <p>Your saved answers remain available. Ask the evaluator for a new one-time code to resume.</p>}
        {busy && <p className="viva-note" role="status">{answerPosting ? session?.phase === 'ASSESSING' ? 'Saved. Waiting for assessment…' : 'Submitting your answer…' : 'Working on your request…'}</p>}
        </section>
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<Viva />)

