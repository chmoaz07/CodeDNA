import { useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import API from '../../api/axiosInstance'

export function emptyParticipant() {
  return { rowId: crypto.randomUUID(), name: '', registration: '' }
}

export function ParticipantFields({ rows, onChange }) {
  return (
    <fieldset className="space-y-2">
      <legend className="sr-only">Participant registration</legend>
      {rows.map((row, index) => (
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] items-end" key={row.rowId}>
          <label className="grid gap-1 text-xs font-semibold">Full name
            <input required autoComplete="off" maxLength={80} value={row.name}
              onChange={e => onChange(rows.map(item => item === row ? { ...item, name: e.target.value } : item))} />
          </label>
          <label className="grid gap-1 text-xs font-semibold">Local registration ID
            <input required autoComplete="off" maxLength={48} value={row.registration}
              onChange={e => onChange(rows.map(item => item === row ? { ...item, registration: e.target.value } : item))} />
          </label>
          <button className="paper-btn text-xs" type="button" aria-label={'Remove participant ' + (index + 1)}
            onClick={() => onChange(rows.filter(item => item !== row))}>Remove</button>
        </div>
      ))}
      <button type="button" className="paper-btn text-xs" disabled={rows.length >= 25} onClick={() => onChange([...rows, emptyParticipant()])}>
        + Add participant
      </button>
    </fieldset>
  )
}

const statusMeta = {
  PREPARING: ['Preparing', ''],
  PREPARATION_FAILED: ['Prep failed', 'paper-pill-bad'],
  READY: ['Ready to start', 'paper-pill-indigo'],
  HANDOFF_PENDING: ['Code issued', 'paper-pill-indigo'],
  INTRO: ['Connected', 'paper-pill-warn'],
  ACTIVE: ['In progress', 'paper-pill-warn'],
  ASSESSING: ['Assessing', 'paper-pill-warn'],
  PAUSED: ['Paused', 'paper-pill-warn'],
  AWAITING_COMPLETION: ['Submitting', 'paper-pill-warn'],
  SUBMITTED: ['Needs review', 'paper-pill-warn'],
  APPROVED: ['Completed', 'paper-pill-good'],
  CANCELLED: ['Cancelled', '']
}

export default function ProjectRoster({ id, canPrepare, canLimited = false, planPreparing, openAttempt, activeAttempt, refreshVersion }) {
  const base = '/v3/projects/' + id
  const [automatic, setAutomatic] = useState(false)
  const [items, setItems] = useState(null)
  const [editing, setEditing] = useState(null)
  const [draft, setDraft] = useState({ name: '', registration: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, refresh] = useState(0)
  const [questionCount, setQuestionCount] = useState(10)
  const [difficultyProfile, setDifficultyProfile] = useState('balanced')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('ALL')

  useEffect(() => {
    const controller = new AbortController()
    API.get(base + '/roster', { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) { setItems(data.items); setAutomatic(data.automatic) }
    }).catch(() => { if (!controller.signal.aborted) setError('The roster could not be loaded.') })
    return () => controller.abort()
  }, [base, reload, activeAttempt, refreshVersion])

  async function perform(fn) {
    setBusy(true); setError('')
    try { await fn(); refresh(v => v + 1) }
    catch (failure) { setError(failure.response?.data?.message || 'The roster could not be updated. Retry.') }
    finally { setBusy(false) }
  }

  const edit = item => { setEditing(item?.id || 'new'); setDraft({ name: item?.name || '', registration: item?.registration || '' }) }
  function save(event) {
    event.preventDefault()
    perform(async () => {
      if (editing === 'new') await API.post(base + '/roster', draft)
      else await API.patch(base + '/roster/' + editing, draft)
      setEditing(null)
    })
  }

  const filtered = useMemo(() => {
    if (!items) return []
    const q = search.trim().toLowerCase()
    return items.filter(item => {
      const phase = item.attempt?.phase
      if (q && !`${item.name} ${item.registration}`.toLowerCase().includes(q)) return false
      if (filter === 'READY' && !['READY', 'HANDOFF_PENDING'].includes(phase)) return false
      if (filter === 'ACTIVE' && !['INTRO', 'ACTIVE', 'ASSESSING', 'PAUSED', 'AWAITING_COMPLETION'].includes(phase)) return false
      if (filter === 'SUBMITTED' && phase !== 'SUBMITTED') return false
      if (filter === 'APPROVED' && phase !== 'APPROVED') return false
      return true
    })
  }, [items, search, filter])

  return (
    <section className="paper-card space-y-4" aria-label="Participants and viva roster">
      <header className="sheet-head">
        <div>
          <p className="section-name">Supervised vivas</p>
          <h2>Participants &amp; Viva</h2>
          <p className="paper-sub">Each participant completes an independent diagnostic viva against this project snapshot.</p>
        </div>
        <button type="button" className="paper-btn paper-btn-primary" onClick={() => edit()}>Add participant</button>
      </header>

      {error && <p role="alert" className="paper-alert">{error} <button type="button" className="inline-link" onClick={() => { setError(''); refresh(v => v + 1) }}>Refresh</button></p>}
      {!canPrepare && canLimited && (
        <p className="paper-note">End-to-end static links are incomplete — you can run a 5-question evidence-limited formative review for qualitative feedback.</p>
      )}
      {!canPrepare && !canLimited && (
        <p className="paper-note">Registration is open. Resolve missing links in Architecture to prepare a full project viva.</p>
      )}

      {canPrepare && (
        <div className="rounded-md border border-[var(--line)] bg-[var(--surface-alt)] p-3 flex flex-wrap items-end gap-3" role="group" aria-label="Default viva configuration">
          <label className="grid gap-1 text-xs font-semibold">
            Viva length (5–20 questions)
            <select value={[5, 10, 15, 20].includes(Number(questionCount)) ? String(questionCount) : 'custom'}
              onChange={e => { if (e.target.value !== 'custom') setQuestionCount(Number(e.target.value)) }}>
              <option value="5">Quick · 5 questions</option>
              <option value="10">Standard · 10 questions (recommended)</option>
              <option value="15">Detailed · 15 questions</option>
              <option value="20">Extended · 20 questions</option>
              <option value="custom">Custom ({questionCount})</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs font-semibold">
            Custom count
            <input type="number" className="w-20" min={5} max={20} value={questionCount}
              onChange={e => setQuestionCount(Math.max(5, Math.min(20, Number(e.target.value) || 10)))} />
          </label>
          <label className="grid gap-1 text-xs font-semibold">
            Difficulty profile
            <select value={difficultyProfile} onChange={e => setDifficultyProfile(e.target.value)}>
              <option value="balanced">Balanced undergraduate</option>
              <option value="fundamentals">Fundamentals-focused</option>
              <option value="technical">Deeper technical</option>
            </select>
          </label>
        </div>
      )}

      {editing && (
        <form className="rounded-md border border-[var(--indigo-border)] bg-[var(--indigo-soft)] p-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto_auto] items-end" onSubmit={save}>
          <label className="grid gap-1 text-xs font-semibold">Full name<input required autoFocus maxLength={80} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
          <label className="grid gap-1 text-xs font-semibold">Local ID<input required maxLength={48} value={draft.registration} onChange={e => setDraft({ ...draft, registration: e.target.value })} /></label>
          <button type="submit" className="paper-btn paper-btn-primary" disabled={busy}>Save</button>
          <button type="button" className="paper-btn" onClick={() => setEditing(null)}>Cancel</button>
        </form>
      )}

      {items && items.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="register-pills" role="group" aria-label="Filter by status">
            {[['ALL', 'All'], ['READY', 'Ready'], ['ACTIVE', 'In progress'], ['SUBMITTED', 'Needs review'], ['APPROVED', 'Completed']].map(([k, lbl]) => (
              <button key={k} type="button" className="paper-pill" aria-pressed={filter === k} onClick={() => setFilter(k)}>{lbl}</button>
            ))}
          </div>
          <label className="relative block min-w-[200px]">
            <span className="sr-only">Search participants</span>
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6b7894]" aria-hidden="true" />
            <input type="search" className="w-full pl-9 text-xs" placeholder="Search participant…" value={search} onChange={e => setSearch(e.target.value)} />
          </label>
        </div>
      )}

      {planPreparing && <p role="status" className="paper-sub">Preparing shared viva questions…</p>}

      {items === null ? (
        <p role="status" className="paper-sub">Loading roster…</p>
      ) : !items.length ? (
        <div className="ps-empty"><h3>No participants registered</h3><p className="paper-sub">Add a participant above to prepare a supervised viva.</p></div>
      ) : !filtered.length ? (
        <div className="ps-empty"><h3>No matching participants</h3><p className="paper-sub">Try clearing your search or status filter.</p></div>
      ) : (
        <div className="ps-table-wrap">
          <table className="assessment-table">
            <thead>
              <tr>
                <th scope="col">Participant</th>
                <th scope="col">Local ID</th>
                <th scope="col">Status</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(item => {
                const phase = item.attempt?.phase
                const [statusLabel, statusTone] = statusMeta[phase] || ['Registered', '']
                return (
                  <tr key={item.id}>
                    <th scope="row">{item.name}</th>
                    <td className="paper-muted">{item.registration}</td>
                    <td><span className={'paper-pill ' + statusTone}>{statusLabel}</span></td>
                    <td>
                      <div className="flex flex-wrap gap-3 text-xs">
                        {(item.attempt || canPrepare || canLimited) && (
                          <button type="button" className="inline-link" disabled={busy || (planPreparing && !item.attempt)}
                            onClick={() => perform(async () => {
                              const attempt = item.attempt?._id || (await API.post(base + '/participants', {
                                memberId: item.id,
                                ...(!canPrepare && canLimited ? { evidenceLimited: true } : { questionCount: Number(questionCount), difficultyProfile })
                              })).data.assessment.id
                              openAttempt(attempt)
                            })}>
                            {phase === 'SUBMITTED' ? 'Review Developer DNA' : phase === 'APPROVED' ? 'Open Developer DNA' : phase ? 'Open viva' : (!canPrepare && canLimited) ? 'Prepare 5Q review' : automatic ? 'Select' : 'Prepare viva'}
                          </button>
                        )}
                        {canPrepare && ['APPROVED', 'CANCELLED'].includes(phase) && (
                          <button type="button" className="inline-link" disabled={busy}
                            onClick={() => perform(async () => {
                              const { data } = await API.post(base + '/participants', { memberId: item.id, previousAttemptId: item.attempt._id, questionCount: Number(questionCount), difficultyProfile })
                              openAttempt(data.assessment.id)
                            })}>
                            New attempt
                          </button>
                        )}
                        {!item.demo && <button type="button" className="inline-link" aria-label={'Edit ' + item.name} onClick={() => edit(item)}>Edit</button>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
