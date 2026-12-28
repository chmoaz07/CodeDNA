import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import API from '../../api/axiosInstance'

const filters = {
  REGISTERED: 'Registered (no viva)',
  SUBMITTED: 'Needs review',
  READY: 'Ready to start',
  ACTIVE: 'In progress',
  APPROVED: 'Completed',
  PAUSED: 'Paused',
  PREPARING: 'Preparing'
}
const statusTone = (phase) => {
  if (phase === 'APPROVED') return 'paper-pill-good'
  if (['SUBMITTED', 'ACTIVE', 'PAUSED'].includes(phase)) return 'paper-pill-warn'
  if (['READY', 'HANDOFF_PENDING'].includes(phase)) return 'paper-pill-indigo'
  return ''
}
const quickFilters = [
  ['', 'All'],
  ['SUBMITTED', 'Needs review'],
  ['READY', 'Ready'],
  ['ACTIVE', 'In progress'],
  ['APPROVED', 'Completed'],
  ['REGISTERED', 'Registered'],
]

export default function IndividualRegister() {
  const [params, setParams] = useSearchParams()
  const requested = params.get('status')
  const status = Object.hasOwn(filters, requested) ? requested : ''
  function setStatus(value) {
    setParams(previous => {
      const next = new URLSearchParams(previous)
      if (value) next.set('status', value)
      else next.delete('status')
      return next
    }, { replace: true })
  }
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [reload, setReload] = useState(0)
  const [data, setData] = useState(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setData(null); setError(false)
    const timer = setTimeout(() => {
      API.get(status === 'REGISTERED' ? '/v3/registered-participants' : '/v3/participant-assessments', {
        params: { page, ...(status === 'REGISTERED' ? {} : { status }), search },
        signal: controller.signal
      })
        .then(({ data }) => { if (!controller.signal.aborted) setData(data) })
        .catch(() => { if (!controller.signal.aborted) setError(true) })
    }, 160)
    return () => { clearTimeout(timer); controller.abort() }
  }, [page, status, search, reload])

  return (
    <section className="sheet space-y-3" aria-label="Assessment history register">
      <div className="sheet-head">
        <h2>Participant assessments</h2>
        <div className="register-pills" role="group" aria-label="Quick status filters">
          {quickFilters.map(([key, label]) => (
            <button type="button" key={key || 'all'} className="paper-pill" aria-pressed={status === key} onClick={() => { setPage(1); setStatus(key) }}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="directory">
        <label>Participant name or ID
          <input type="search" value={search} maxLength={80} placeholder="Search…" onChange={e => { setPage(1); setSearch(e.target.value) }} />
        </label>
        <label>Status
          <select value={status} onChange={e => { setPage(1); setStatus(e.target.value) }}>
            <option value="">All statuses</option>
            {Object.entries(filters).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </div>

      {error ? (
        <p role="alert" className="paper-alert">Could not load assessments. <button type="button" className="inline-link" onClick={() => setReload(v => v + 1)}>Retry</button></p>
      ) : !data ? (
        <p role="status" className="paper-sub">Loading assessments…</p>
      ) : (
        <>
          <div className="ps-table-wrap">
            <table className="assessment-table">
              <thead>
                <tr>
                  <th scope="col">Participant</th>
                  <th scope="col">Project</th>
                  <th scope="col">Stack</th>
                  <th scope="col">Status</th>
                  <th scope="col">Updated</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map(item => (
                  <tr key={item.id}>
                    <th scope="row">
                      {item.participantLabel}
                      {item.participantRegistration && <div className="text-xs font-normal paper-muted">{item.participantRegistration}</div>}
                    </th>
                    <td>{item.projectTitle || 'Archived project'}</td>
                    <td>{item.stack ? <span className="paper-pill">{item.stack}</span> : <span className="paper-muted">Pending</span>}</td>
                    <td>
                      <span className={'paper-pill ' + statusTone(item.phase)}>
                        {filters[item.phase] || item.phase.toLowerCase().replaceAll('_', ' ')}
                      </span>
                      {item.issuedMarks != null && !item.withdrawn && <span className="paper-pill ml-1" title="Has historical signed report">Signed archive</span>}
                    </td>
                    <td className="paper-muted text-xs">{item.createdAt ? new Date(item.createdAt).toLocaleDateString() : '—'}</td>
                    <td>
                      <Link className="inline-link text-xs" to={item.phase === 'REGISTERED' ? '/upload?project=' + item.project + '&view=Participants' : '/upload?project=' + item.project + '&view=Participants&individual=' + item.id}>
                        {item.phase === 'REGISTERED' ? 'Open roster' : item.phase === 'APPROVED' ? 'Developer DNA' : item.phase === 'SUBMITTED' ? 'Review viva' : 'Open viva'}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.items.length && (
            <div className="ps-empty">
              <p>No assessments match this filter.</p>
              {(status || search) && <button type="button" className="inline-link mt-1" onClick={() => { setPage(1); setSearch(''); setStatus('') }}>Clear filters</button>}
            </div>
          )}
          <div className="pager">
            <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {page} · {data.total} records</span>
            <button type="button" disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </>
      )}
    </section>
  )
}
