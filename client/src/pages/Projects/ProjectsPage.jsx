import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search } from 'lucide-react'
import API from '../../api/axiosInstance'
import { ActionLink, PageTitle } from '../../components/Workspace'

const stateMeta = (state) => {
  if (state === 'INTELLIGENCE_READY') return ['Analyzed', 'paper-pill-good']
  if (state === 'INSUFFICIENT_EVIDENCE' || state === 'PARTIALLY_SUPPORTED') return ['Partial links', 'paper-pill-warn']
  if (state === 'QUEUED' || state === 'RUNNING' || state === 'RECOVERING') return ['Analyzing', 'paper-pill-indigo']
  if (state === 'FAILED' || state === 'CANCELLED') return ['Failed', 'paper-pill-bad']
  return [String(state || 'Unknown').replaceAll('_', ' '), '']
}

export default function ProjectsPage() {
  const [projects, setProjects] = useState([])
  const [cursor, setCursor] = useState(null)
  const [next, setNext] = useState(null)
  const [query, setQuery] = useState('')
  const [stackFilter, setStackFilter] = useState('ALL')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setBusy(true)
    setError('')
    const timer = setTimeout(() => {
      API.get('/v3/projects', { params: { before: cursor || undefined, search: query || undefined }, signal: controller.signal })
        .then(({ data }) => {
          if (controller.signal.aborted) return
          setProjects(prev => cursor ? [...prev, ...data.projects] : data.projects)
          setNext(data.nextCursor)
        })
        .catch(() => { if (!controller.signal.aborted) setError('Projects could not be loaded.') })
        .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    }, query ? 140 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [cursor, query, reload])

  const filtered = useMemo(() => {
    return projects.filter(p => {
      if (stackFilter === 'MERN' && p.stack !== 'MERN') return false
      if (stackFilter === 'MEAN' && p.stack !== 'MEAN') return false
      if (stackFilter === 'UNLINKED' && Boolean(p.stack)) return false
      if (statusFilter === 'READY' && p.state !== 'INTELLIGENCE_READY') return false
      if (statusFilter === 'PARTIAL' && !['INSUFFICIENT_EVIDENCE', 'PARTIALLY_SUPPORTED'].includes(p.state)) return false
      if (statusFilter === 'FAILED' && !['FAILED', 'CANCELLED'].includes(p.state)) return false
      return true
    })
  }, [projects, stackFilter, statusFilter])

  return (
    <div className="folio space-y-4">
      <PageTitle section="Evaluator workspace" title="Projects" action={<ActionLink to="/upload">New project</ActionLink>}>
        Browse analyzed MERN and MEAN repositories, inspect their architecture and Project DNA, or submit a new project.
      </PageTitle>

      <section className="sheet space-y-3" aria-label="Project library">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="search-field min-w-[240px] flex-1 max-w-md">
            Search projects
            <span className="relative block">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6b7894]" aria-hidden="true" />
              <input
                type="search"
                className="w-full pl-9"
                value={query}
                maxLength={120}
                placeholder="Filter by name or repository…"
                onChange={e => { setQuery(e.target.value); setCursor(null) }}
              />
            </span>
          </label>
          <div className="flex flex-wrap gap-2">
            <label className="search-field">
              Stack
              <select value={stackFilter} onChange={e => setStackFilter(e.target.value)}>
                <option value="ALL">All stacks</option>
                <option value="MERN">MERN</option>
                <option value="MEAN">MEAN</option>
                <option value="UNLINKED">Pending link</option>
              </select>
            </label>
            <label className="search-field">
              Analysis status
              <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                <option value="ALL">All statuses</option>
                <option value="READY">Analyzed</option>
                <option value="PARTIAL">Partial links</option>
                <option value="FAILED">Failed / Cancelled</option>
              </select>
            </label>
          </div>
        </div>

        {error && <p role="alert" className="paper-alert">{error} <button type="button" className="inline-link" onClick={() => setReload(v => v + 1)}>Retry</button></p>}
        {busy && !projects.length && <p role="status" className="paper-muted py-4">Loading projects…</p>}

        {filtered.length > 0 ? (
          <div className="ps-table-wrap">
            <table className="assessment-table">
              <thead>
                <tr>
                  <th scope="col">Project</th>
                  <th scope="col">Source</th>
                  <th scope="col">Stack</th>
                  <th scope="col">Status</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(project => {
                  const [label, tone] = stateMeta(project.state)
                  return (
                    <tr key={project.id}>
                      <th scope="row">
                        <Link className="text-[var(--ink)] hover:text-[var(--indigo)] hover:underline" to={'/upload?project=' + project.id}>
                          {project.title || 'Submitted project'}
                        </Link>
                      </th>
                      <td className="paper-muted">{project.sourceType === 'github' ? 'GitHub' : project.sourceType === 'zip' ? 'ZIP' : '—'}</td>
                      <td>{project.stack ? <span className="paper-pill">{project.stack}</span> : <span className="paper-muted">Pending</span>}</td>
                      <td><span className={'paper-pill ' + tone}>{label}</span></td>
                      <td>
                        <div className="flex flex-wrap gap-3 text-xs">
                          <Link className="inline-link" to={'/upload?project=' + project.id}>Open workspace</Link>
                          {['INTELLIGENCE_READY', 'INSUFFICIENT_EVIDENCE'].includes(project.state) && (
                            <Link className="inline-link" to={'/upload?project=' + project.id + '&view=Participants'}>Viva</Link>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : !busy && !error && (
          <div className="ps-empty">
            <h3>{query || stackFilter !== 'ALL' || statusFilter !== 'ALL' ? 'No matching projects' : 'No projects submitted yet'}</h3>
            <p className="paper-sub">{query || stackFilter !== 'ALL' || statusFilter !== 'ALL' ? 'Adjust your search or filters to see more projects.' : 'Analyze a MERN or MEAN ZIP archive or public GitHub repository to begin.'}</p>
          </div>
        )}

        {next && (
          <div className="flex justify-center pt-1">
            <button type="button" className="paper-btn" disabled={busy} onClick={() => setCursor(next)}>
              {busy ? 'Loading…' : 'Load more projects'}
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
