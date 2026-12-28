import '../Upload/visual-workspace.css'
import { useEffect, useState } from 'react'
import { ArrowUpRight, FolderInput } from 'lucide-react'
import { Link } from 'react-router-dom'
import API from '../../api/axiosInstance'
import SnapshotComparison from '../Reports/SnapshotComparison'
import IndividualRegister from './IndividualRegister'
import { PageTitle, ActionLink } from '../../components/Workspace'

const stateBadge = (state) => {
  if (state === 'INTELLIGENCE_READY') return ['Analyzed', 'paper-pill-good']
  if (state === 'INSUFFICIENT_EVIDENCE' || state === 'PARTIALLY_SUPPORTED') return ['Partial', 'paper-pill-warn']
  if (['QUEUED', 'RUNNING', 'RECOVERING'].includes(state)) return ['Running', 'paper-pill-indigo']
  if (['FAILED', 'CANCELLED'].includes(state)) return ['Failed', 'paper-pill-bad']
  return [String(state || '').replaceAll('_', ' ').toLowerCase(), '']
}

export default function Overview({ history = false }) {
  const [projects, setProjects] = useState([])
  const [lastProject, setLastProject] = useState(null)
  const [projectsSettled, setProjectsSettled] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [summary, setSummary] = useState(null)
  const [summaryError, setSummaryError] = useState(false)

  useEffect(() => {
    if (history) return
    const controller = new AbortController()
    setSummaryError(false)
    API.get('/v3/workspace-summary', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setSummary(data) })
      .catch(() => { if (!controller.signal.aborted) setSummaryError(true) })
    return () => controller.abort()
  }, [history, retry])

  useEffect(() => {
    const controller = new AbortController()
    setError('')
    API.get('/v3/projects', { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return
        setProjects(data.projects || [])
        setLastProject(data.projects?.[0] || null)
        setProjectsSettled(true)
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError('Projects could not be loaded.')
          setProjectsSettled(true)
        }
      })
    return () => controller.abort()
  }, [retry])

  // Separated Assessments History view (/history) — NO duplication of dashboard or full project table
  if (history) {
    return (
      <div className="folio space-y-4">
        <PageTitle section="Evaluator workspace" title="Assessments" action={<ActionLink to="/upload">Analyze new project</ActionLink>}>
          Search and filter participant viva records across your analyzed projects.
        </PageTitle>
        <IndividualRegister history />
        <details className="sheet">
          <summary className="cursor-pointer text-sm font-semibold">Compare two project snapshots</summary>
          <div className="mt-3"><SnapshotComparison projects={projects} /></div>
        </details>
        <p className="text-xs paper-muted">
          <Link className="inline-link" to="/history?edition=legacy">Open historical v2 assessments →</Link>
        </p>
      </div>
    )
  }

  const firstUse = !summaryError && summary?.projects === 0 && !summary.inProgress && !summary.readyNotStarted && !summary.awaitingReview && !summary.approved && projectsSettled && !error && !projects.length
  const ready = !summaryError && summary && projectsSettled && !firstUse

  const readyNotStarted = summary?.readyNotStarted ?? 0
  const activeVivas = summary?.inProgress ?? 0
  const awaitingReview = summary?.awaitingReview ?? 0
  const completedVivas = summary?.approved ?? 0
  const totalLifecycle = readyNotStarted + activeVivas + awaitingReview + completedVivas

  const statusSegments = [
    ['Ready to start', readyNotStarted, '#8b9dff'],
    ['In progress', activeVivas, '#3f46b8'],
    ['Submitted for review', awaitingReview, '#c48a1a'],
    ['Completed', completedVivas, '#16794e'],
  ]

  return (
    <div className="folio space-y-4">
      <PageTitle section="Evaluator workspace" title="Overview" action={!firstUse && <ActionLink to="/upload">Analyze new project</ActionLink>}>
        Understand projects. Assess competencies. Empower evaluators.
      </PageTitle>

      {summaryError && <p className="paper-alert" role="alert">Workspace metrics unavailable. <button type="button" className="inline-link" onClick={() => setRetry(v => v + 1)}>Retry</button></p>}
      {!summary && !summaryError && <p className="paper-muted" role="status">Loading workspace overview…</p>}

      {firstUse && (
        <section className="desk-intro">
          <FolderInput aria-hidden="true" size={28} />
          <h2>No projects analyzed yet</h2>
          <p>Submit a MERN or MEAN ZIP archive or public GitHub repository to generate Project DNA, interactive workflows, and participant vivas.</p>
          <div className="flex flex-wrap items-center gap-4">
            <ActionLink to="/upload">Analyze your first project</ActionLink>
            <Link className="inline-link" to="/history?edition=legacy">Historical v2 assessments →</Link>
          </div>
        </section>
      )}

      {ready && (
        <>
          <section className="desk-lead" aria-label="Next recommended action">
            <div>
              <p className="section-name">Next action</p>
              <h2>
                {awaitingReview > 0
                  ? `${awaitingReview} submitted viva${awaitingReview === 1 ? '' : 's'} awaiting review`
                  : lastProject?.title || 'Analyze your next project'}
              </h2>
              <p>
                {awaitingReview > 0
                  ? 'Open the submitted Developer DNA profile to inspect answers and download the report.'
                  : lastProject
                    ? `Resume architecture, quality findings, or viva preparation for ${lastProject.title}.`
                    : 'Open Projects to browse analyzed repositories.'}
              </p>
            </div>
            <div className="desk-lead-actions">
              {awaitingReview > 0
                ? <ActionLink to="/history?status=SUBMITTED">Review submissions</ActionLink>
                : lastProject
                  ? <ActionLink to={'/upload?project=' + lastProject.id}>Resume project</ActionLink>
                  : <ActionLink to="/projects">Open projects</ActionLink>}
              {awaitingReview > 0 && lastProject && (
                <Link className="desk-secondary-link" to={'/upload?project=' + lastProject.id}>
                  Latest project <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              )}
            </div>
          </section>

          <dl className="summary-strip" aria-label="Workspace metrics">
            <div>
              <dt>Analyzed projects</dt>
              <dd>{summary.analyzed ?? 0}</dd>
              <small>{summary.projects ?? 0} total submitted</small>
            </div>
            <div>
              <dt>Viva records</dt>
              <dd>{summary.assessmentRecords ?? 0}</dd>
              <small>{summary.participants ?? 0} distinct labels · non-cancelled</small>
            </div>
            <div>
              <dt>Ready to start</dt>
              <dd>{readyNotStarted}</dd>
              <small>Questions prepared, not started</small>
            </div>
            <div>
              <dt>Vivas in progress</dt>
              <dd>{activeVivas}</dd>
              <small>{awaitingReview} awaiting review</small>
            </div>
            <div>
              <dt>Reports available</dt>
              <dd>{summary.projectReportsEligible ?? summary.analyzed ?? 0}</dd>
              <small>{summary.individualReportsEligible ?? (awaitingReview + completedVivas)} individual · {summary.reports ?? 0} signed</small>
            </div>
          </dl>

          <div className="ps-dash-grid">
            <section className="sheet space-y-3" aria-label="Recent projects">
              <div className="sheet-head">
                <h2>Recent projects</h2>
                <Link className="inline-link text-xs" to="/projects">All projects →</Link>
              </div>
              {error && <p className="paper-alert">{error}</p>}
              {projects.length > 0 ? (
                <ul className="ledger">
                  {projects.slice(0, 5).map(project => {
                    const [lbl, tone] = stateBadge(project.state)
                    return (
                      <li key={project.id}>
                        <Link to={'/upload?project=' + project.id}>
                          <span className="flex flex-col min-w-0">
                            <strong className="text-sm text-[var(--ink)] truncate">{project.title || 'Submitted project'}</strong>
                            <small className="paper-muted">{project.sourceType === 'github' ? 'GitHub' : project.sourceType === 'zip' ? 'ZIP' : 'Source'}{project.stack ? ` · ${project.stack}` : ''}</small>
                          </span>
                          <span className={'paper-pill ' + tone}>{lbl}</span>
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="paper-muted">No recent projects found.</p>
              )}

              {totalLifecycle > 0 && (
                <div className="pt-3 border-t border-[var(--line)]">
                  <div className="flex justify-between items-baseline mb-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">Viva lifecycle ({totalLifecycle} records)</h3>
                    <Link className="inline-link text-xs" to="/history">Assessments →</Link>
                  </div>
                  <div className="status-mix-bar" role="img" aria-label={statusSegments.filter(([, n]) => n > 0).map(([l, n]) => `${l}: ${n}`).join(', ')}>
                    {statusSegments.filter(([, n]) => n > 0).map(([label, n, color]) => (
                      <span key={label} style={{ flexGrow: n, backgroundColor: color }} title={`${label}: ${n}`} />
                    ))}
                  </div>
                  <ul className="status-mix-legend">
                    {statusSegments.map(([label, n, color]) => (
                      <li key={label}><span className="mix-swatch" style={{ backgroundColor: color }} aria-hidden="true" /><span>{label}</span><strong>{n}</strong></li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <section className="sheet space-y-3" aria-label="Recent activity and reports">
              <div className="sheet-head">
                <h2>Recent activity</h2>
                <Link className="inline-link text-xs" to="/reports">Report library →</Link>
              </div>
              {Array.isArray(summary.recentActivity) && summary.recentActivity.length > 0 ? (
                <ul className="ledger">
                  {summary.recentActivity.slice(0, 6).map(item => (
                    <li key={item.kind + ':' + item.id}>
                      <Link to={item.to}>
                        <span className="flex items-center gap-2 min-w-0">
                          <span className={'paper-pill ' + (item.kind === 'PROJECT' ? 'paper-pill-indigo' : '')}>
                            {item.kind === 'PROJECT' ? 'Project' : 'Viva'}
                          </span>
                          <strong className="text-sm font-medium text-[var(--ink)] truncate">{item.title}</strong>
                        </span>
                        <span className="whitespace-nowrap">{String(item.status || '').toLowerCase().replaceAll('_', ' ')} · {new Date(item.at).toLocaleDateString()}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="paper-muted">No recent workspace activity yet.</p>
              )}

              <div className="pt-3 border-t border-[var(--line)] grid grid-cols-3 gap-2 text-center">
                <div className="rounded-md bg-[var(--surface-alt)] border border-[var(--line)] p-2">
                  <div className="text-base font-bold text-[var(--ink)]">{summary.projectReportsEligible ?? summary.analyzed ?? 0}</div>
                  <div className="text-[11px] text-[var(--muted)]">Project DNA eligible</div>
                </div>
                <div className="rounded-md bg-[var(--surface-alt)] border border-[var(--line)] p-2">
                  <div className="text-base font-bold text-[var(--ink)]">{summary.individualReportsEligible ?? (awaitingReview + completedVivas)}</div>
                  <div className="text-[11px] text-[var(--muted)]">Developer DNA eligible</div>
                </div>
                <div className="rounded-md bg-[var(--surface-alt)] border border-[var(--line)] p-2">
                  <div className="text-base font-bold text-[var(--ink)]">{summary.reports ?? 0}</div>
                  <div className="text-[11px] text-[var(--muted)]">Signed historical</div>
                </div>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  )
}
