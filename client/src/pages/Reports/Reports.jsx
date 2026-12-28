import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Download, Search } from 'lucide-react'
import API from '../../api/axiosInstance'
import { PageTitle } from '../../components/Workspace'
import './reports.css'
import { FrozenExplanation, PrivateReview } from './ExplainableReport'
import SourceExcerpt from '../Upload/SourceExcerpt'

const reasonText = {
  VIVA_PENDING: 'Complete and approve the five viva domains.',
  QUALITY_PENDING: 'Approve all five project quality criteria and adopt the assessed revision.',
  HISTORICAL_EVIDENCE_UNAVAILABLE: 'This historical pin contains marks only. A reviewed quality revision is required.',
  INTEGRITY_CONFLICT: 'The recorded evidence does not match the assessment. Inspect the source and review history.',
  UNSUPPORTED_POLICY: 'This assessment uses an unsupported historical policy.'
}
const nice = v => String(v || '').toLowerCase().replaceAll('_', ' ')
const evidenceLabels = {
  UNKNOWN: 'Local assessment', SYNTHETIC_TEST: 'Authorized synthetic test',
  PUBLIC_AUTHORIZED: 'Authorized public repository', AUTHORIZED_EVALUATION: 'Authorized AI evaluation',
  PRIVATE_CONFIDENTIAL: 'Private confidential assessment', PERSONAL_DATA: 'Personal data restricted assessment'
}
const evidenceText = v => evidenceLabels[v] || nice(v)
const originBadge = (origin) => {
  if (!origin || origin === 'DETERMINISTIC_SOURCE') return ['Static summary', '']
  if (origin.includes('GEMINI')) return ['Gemini AI', 'paper-pill-good']
  if (origin.includes('GROQ')) return ['Groq AI', 'paper-pill-good']
  return ['AI-assisted', 'paper-pill-good']
}
const qualityTitles = {
  'PQ-01': 'Architecture and integration', 'PQ-02': 'Maintainability',
  'PQ-03': 'Reliability', 'PQ-04': 'Security', 'PQ-05': 'Verification and readiness'
}
const when = v => v ? new Date(v).toLocaleString() : 'Awaiting issuance'

function Table({ headers, rows }) {
  return (
    <div className="ps-table-wrap">
      <table className="assessment-table">
        <thead><tr>{headers.map(h => <th scope="col" key={h}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

function Document({ report: r }) {
  const s = r.snapshot, j = r.projectIntelligence
  return (
    <article className="report-paper">
      <header className="report-cover">
        <p className="section-name">{j.stack} · Historical signed report · Revision {r.revision}</p>
        <h2>{r.project}</h2>
        <p>{r.participant}{r.explanation?.identity.registration && <> / {r.explanation.identity.registration}</>} · {evidenceText(r.evidenceClass)}</p>
        <div className="report-score"><strong>{r.marks.total}</strong><span> / 100 evaluator-approved marks</span></div>
        <div className="report-pillars">
          <div>Project quality <b>{r.marks.projectQuality.subtotal} / 50</b></div>
          <div>Developer understanding <b>{r.marks.developerUnderstanding.subtotal} / 50</b></div>
        </div>
        <p className="paper-muted">Historical signed 50:50 record preserved unchanged for cryptographic verification.</p>
      </header>
      <section><h2>Executive overview</h2><p>{r.overview.purpose || r.explanation?.project.summary || 'The source-linked workflows cover ' + r.overview.features.join(', ') + '.'}</p>
        {['controls', 'concerns'].map(k => <div key={k}><h3>{k === 'controls' ? 'Observed controls' : 'Engineering concerns'}</h3><p>{r.overview[k].map(id => r.quality.findings.find(f => f.id === id)?.title || id).join(' · ') || 'None in the selected evidence.'}</p></div>)}
      </section>
      <nav className="report-sections" aria-label="Report sections">{['Score breakdown', 'Architecture', 'Quality findings', 'Developer understanding', 'Viva evidence', 'Decisions', 'Provenance'].map((n, i) => <a key={n} href={'#report-section-' + i}>{n}</a>)}</nav>
      <section id="report-section-0"><h2>Score breakdown</h2><Table headers={['Criterion', 'Level / 4', 'Marks / 10', 'Decision']} rows={s.criteria.map(c => [c.id + ' · ' + c.name, c.level, c.marks, nice(c.decision)])} /></section>
      <section id="report-section-1"><h2>Project intelligence and architecture</h2><p>{j.parsed} of {j.eligible} eligible files parsed · {j.files} manifest entries · {j.unresolvedFlows} unresolved workflows</p>
        <FrozenExplanation report={r} /><Table headers={['Workflow', 'Evidence origin', 'Flow reference']} rows={j.flows.map(f => [f.method + ' · ' + f.label, nice(f.status), f.id])} /></section>
      <section id="report-section-2"><h2>Quality findings</h2><p>Showing {r.quality.findings.length} of {r.quality.totalFindings} source-linked observations.</p>
        {r.quality.findings.map(f => <details key={f.id}><summary>{f.rule} · {f.title}</summary><p>{nice(f.outcome)} · {nice(f.strength)}</p><p>{f.recommendation}</p><p>{f.locations.map(l => l.path + ' L' + l.startLine).join(' · ')}</p><code>{f.id}</code><SourceExcerpt projectId={s.projectId} snapshotId={s.snapshotId} referenceId={f.id} /></details>)}</section>
      <section id="report-section-3"><h2>Developer understanding</h2><Table headers={['Domain', 'Approved level', 'Evaluator decision']} rows={s.criteria.filter(c => c.id.startsWith('DU')).map(c => [c.name, c.level + ' / 4', nice(c.decision)])} />{r.viva.domains?.map(d => <details key={d.criterionId}><summary>{d.criterionId} · Competency evidence</summary>{d.observations.map((o, i) => <p key={i}>{o.topic} · {nice(o.status)} · {nice(o.origin)}</p>)}{!d.observations.length && <p>Detailed concept evidence unavailable.</p>}</details>)}<p>{r.limitations[1]}</p></section>
      <section id="report-section-4"><h2>Viva evidence</h2><p>Question selection · {nice(r.viva.origin)}</p>
        {r.viva.questions.map(q => <details key={q.questionId}><summary>{q.criterionId} · {q.question}</summary><p>{q.responses.map(a => nice(a.kind) + ' · ' + nice(a.disposition) + ' · ' + nice(a.origin)).join(' / ')}</p><code>{q.questionId} · {q.evidenceIds.join(', ')}</code></details>)}</section>
      <section id="report-section-5"><h2>Evaluator decisions</h2><Table headers={['Criterion', 'Decision', 'Level', 'Recorded']} rows={r.decisions.map(d => [d.criterion || 'Assessment', nice(d.action), d.level ?? '—', when(d.at)])} /></section>
      <section id="report-section-6"><h2>Provenance and limitations</h2><dl>{Object.entries({ 'Individual snapshot': r.snapshotDigest, 'Source snapshot': s.snapshotId, 'Analyzed content': j.contentHash, 'Source archive': j.archiveHash, 'Quality revision': s.qualityRevision, ...s.policies }).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>{r.limitations.map(l => <p key={l}>{l}</p>)}</section>
    </article>
  )
}

export default function Reports() {
  const { id } = useParams(), location = useLocation(), navigate = useNavigate()
  const result = location.pathname.startsWith('/results/'), preview = location.pathname.endsWith('/preview'), register = !id
  const verify = location.pathname.endsWith('/verify'), history = location.pathname.endsWith('/revisions')
  const [data, setData] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [refresh, setRefresh] = useState(0)
  const [title, setTitle] = useState(''), [reason, setReason] = useState('')
  const [diag, setDiag] = useState(null)
  const [libTab, setLibTab] = useState('projects')
  const [search, setSearch] = useState('')

  useEffect(() => {
    if (!register) return
    const c = new AbortController()
    API.get('/v3/diagnostic-reports', { signal: c.signal }).then(({ data }) => { if (!c.signal.aborted) setDiag(data) }).catch(() => {})
    return () => c.abort()
  }, [register, refresh])

  const downloadDiag = (urlPath, fileName) => act(async () => {
    const res = await API.get(urlPath, { responseType: 'blob' })
    const url = URL.createObjectURL(res.data), link = document.createElement('a')
    link.href = url; link.download = fileName; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1500)
  })

  const base = result ? '/v3/participant-assessments/' + id + '/result' : '/v3/reports' + (id ? '/' + id : '')
  const endpoint = base + (preview ? '/preview' : '') + location.search
  useEffect(() => {
    const c = new AbortController(); setData(null); setError('')
    API.get(endpoint, { signal: c.signal }).then(r => { if (!c.signal.aborted) setData(r.data) }).catch(e => { if (!c.signal.aborted) setError(e.response?.data?.message || 'Could not load this record.') })
    return () => c.abort()
  }, [endpoint, refresh])

  const evaluationRunning = result && !preview && data?.assessmentId === id &&
    (data.review?.processing || data.individual?.evaluation?.status === 'QUEUED')
  useEffect(() => {
    if (!evaluationRunning) return
    const controller = new AbortController()
    let timer
    async function poll() {
      try {
        const next = (await API.get(endpoint, { signal: controller.signal })).data
        if (controller.signal.aborted) return
        setData(current => current?.assessmentId === next.assessmentId && current.revision <= next.revision ? next : current)
        if (next.review?.processing || next.individual?.evaluation?.status === 'QUEUED') timer = setTimeout(poll, 4500)
      } catch { if (!controller.signal.aborted) timer = setTimeout(poll, 4500) }
    }
    timer = setTimeout(poll, 4500)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [endpoint, evaluationRunning])

  async function act(fn) {
    setBusy(true); setError('')
    try { await fn() } catch (e) { setError(e.response?.data?.message || 'The operation could not be completed. Reload and try again.') }
    finally { setBusy(false) }
  }
  const evaluate = () => act(async () => {
    const { data: reply } = await API.post('/v3/participant-assessments/' + id + '/evaluate', { revision: data.revision })
    const assessed = reply.assessment
    setData(current => current?.assessmentId === id && current.revision <= assessed.revision ? { ...current, revision: assessed.revision, individual: { ...current.individual, evaluation: assessed.evaluation, competency: assessed.competency } } : current)
  })
  const issue = (amendment) => act(async () => {
    const aid = result ? id : id.slice(4), path = '/v3/participant-assessments/' + aid + '/result'
    const r = (await API.post(path + '/issue', { revision: data.assessmentRevision, requestId: crypto.randomUUID(), ...(amendment ? { amendment } : {}) })).data
    navigate('/reports/' + r.envelope.reportId + '?revision=' + r.envelope.revision); setRefresh(n => n + 1)
  })
  const approve = () => act(async () => {
    const { data: report } = await API.post(base + '/approve', { revision: data.revision, qualityRevision: data.review.qualityRevision, requestId: crypto.randomUUID() })
    navigate('/reports/' + report.envelope.reportId + '?revision=' + report.envelope.revision)
  })
  const download = type => act(async () => {
    const res = await API.get('/v3/reports/' + id + '/' + type + '?revision=' + data.envelope.revision, { responseType: 'blob' })
    const url = URL.createObjectURL(res.data), link = document.createElement('a')
    link.href = url; link.download = id + '-r' + data.envelope.revision + (type === 'pdf' ? '.pdf' : '-manifest.json')
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1500)
  })

  const q = search.trim().toLowerCase()
  const projectRows = (diag?.projects || []).filter(pj => !q || `${pj.title} ${pj.stack || ''}`.toLowerCase().includes(q))
  const indRows = (diag?.individuals || []).filter(ind => !q || `${ind.participantLabel} ${ind.projectTitle}`.toLowerCase().includes(q))
  const signedRows = (data?.items || []).filter(i => !q || `${i.participant} ${i.projectTitle}`.toLowerCase().includes(q))

  return (
    <div className="folio space-y-4">
      <PageTitle
        section="Evaluator workspace"
        title={register ? 'Reports' : result ? (preview ? 'Report preview' : 'Individual result') : verify ? 'Verify signature' : history ? 'Revision history' : 'Historical report'}
        action={!register && <Link className="paper-btn" to="/reports">All reports</Link>}
      >
        {register ? 'Export on-demand Project DNA and Developer DNA PDFs, or verify preserved historical Ed25519 signed records.' : undefined}
      </PageTitle>

      {error && <p role="alert" className="paper-alert">{error} <button type="button" className="inline-link" onClick={() => setRefresh(n => n + 1)}>Reload</button></p>}
      {!data && !error && <p role="status" className="paper-sub">Loading reports…</p>}

      {data && register && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="work-tabs" role="tablist" aria-label="Report categories">
              <button type="button" role="tab" aria-selected={libTab === 'projects'} onClick={() => setLibTab('projects')}>
                Project DNA ({diag?.projects?.length ?? '…'})
              </button>
              <button type="button" role="tab" aria-selected={libTab === 'individuals'} onClick={() => setLibTab('individuals')}>
                Developer DNA ({diag?.individuals?.length ?? '…'})
              </button>
              <button type="button" role="tab" aria-selected={libTab === 'signed'} onClick={() => setLibTab('signed')}>
                Historical signed ({data.total})
              </button>
            </div>
            <label className="relative block min-w-[230px]">
              <span className="sr-only">Search reports</span>
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#6b7894]" aria-hidden="true" />
              <input type="search" className="w-full pl-9 text-xs" placeholder="Filter by project or participant…" value={search} onChange={e => setSearch(e.target.value)} />
            </label>
          </div>

          {libTab === 'projects' && (
            <section className="sheet space-y-3" aria-label="Project DNA reports">
              <div className="sheet-head">
                <div><h2>Project DNA reports</h2><p className="paper-muted">Generated on demand — no viva or manual marks required.</p></div>
                <span className="paper-pill">On demand</span>
              </div>
              {projectRows.length ? (
                <Table
                  headers={['Project', 'Stack', 'Narrative origin', 'Quality scan', 'Report']}
                  rows={projectRows.map(pj => {
                    const [lbl, tone] = originBadge(pj.explanationOrigin)
                    return [
                      <Link className="font-semibold text-[var(--ink)] hover:text-[var(--indigo)] hover:underline" to={'/upload?project=' + pj.id}>{pj.title}</Link>,
                      pj.stack ? <span className="paper-pill">{pj.stack}</span> : <span className="paper-muted">Pending</span>,
                      <span className={'paper-pill ' + tone}>{lbl}</span>,
                      <span className={'paper-pill ' + (pj.qualityStatus === 'READY' ? 'paper-pill-good' : 'paper-pill-warn')}>{pj.qualityStatus === 'READY' ? '19 checks' : 'Partial'}</span>,
                      <button type="button" className="paper-btn text-xs" disabled={busy} onClick={() => downloadDiag('/v3/projects/' + pj.id + '/diagnostic-report/pdf', 'codedna-project-dna-' + pj.id + '.pdf')}>
                        <Download size={13} aria-hidden="true" /> PDF
                      </button>
                    ]
                  })}
                />
              ) : <div className="ps-empty"><p>No matching Project DNA reports.</p></div>}
            </section>
          )}

          {libTab === 'individuals' && (
            <section className="sheet space-y-3" aria-label="Developer DNA reports">
              <div className="sheet-head">
                <div><h2>Developer DNA reports</h2><p className="paper-muted">Available on demand once a participant viva is submitted.</p></div>
                <span className="paper-pill">On demand</span>
              </div>
              {indRows.length ? (
                <Table
                  headers={['Participant & project', 'Scope', 'Coverage status', 'Report']}
                  rows={indRows.map(ind => [
                    <div><Link className="font-semibold text-[var(--ink)] hover:text-[var(--indigo)] hover:underline" to={'/upload?project=' + ind.projectId + '&view=Participants&individual=' + ind.id}>{ind.participantLabel}</Link><div className="paper-muted text-xs">{ind.projectTitle}</div></div>,
                    `${ind.questionCount} Q`,
                    <span className={'paper-pill ' + (ind.partial ? 'paper-pill-warn' : 'paper-pill-good')}>{ind.evaluationStatus === 'SKIPPED_ONLY' ? 'Skipped only' : ind.partial ? 'Partial / review' : 'Complete'}</span>,
                    <button type="button" className="paper-btn text-xs" disabled={busy} onClick={() => downloadDiag('/v3/participant-assessments/' + ind.id + '/diagnostic-report/pdf', 'codedna-developer-dna-' + ind.id + '.pdf')}>
                      <Download size={13} aria-hidden="true" /> PDF
                    </button>
                  ])}
                />
              ) : <div className="ps-empty"><p>No submitted Developer DNA reports yet.</p></div>}
            </section>
          )}

          {libTab === 'signed' && (
            <section className="sheet space-y-3" aria-label="Historical signed numerical reports">
              <div className="sheet-head">
                <div><h2>Historical signed numerical reports (Ed25519)</h2><p className="paper-muted">Previously issued cryptographically signed 50:50 records preserved read-only.</p></div>
                <span className="paper-pill paper-pill-good">Signed archive</span>
              </div>
              {signedRows.length ? (
                <Table
                  headers={['Participant & project', 'Revision', 'Issued', 'Record']}
                  rows={signedRows.map(i => [
                    <div><strong className="text-[var(--ink)]">{i.participant}</strong><div className="paper-muted text-xs">{i.projectTitle}{i.status === 'WITHDRAWN' ? ' · Withdrawn' : ''}</div></div>,
                    `r${i.revision}`,
                    new Date(i.updatedAt).toLocaleDateString(),
                    <Link className="paper-btn text-xs" to={'/reports/' + i.reportId}>Open report</Link>
                  ])}
                />
              ) : <div className="ps-empty"><p>No historical signed numerical reports match.</p></div>}
              <div className="pager">
                {data.page > 1 && <Link className="inline-link" to={'?page=' + (data.page - 1)}>Previous</Link>}
                <span>Page {data.page} · {data.total} reports</span>
                {data.page * 25 < data.total && <Link className="inline-link" to={'?page=' + (data.page + 1)}>Next</Link>}
              </div>
            </section>
          )}
        </>
      )}

      {data && result && !preview && (
        <section className="sheet space-y-3">
          <p className="section-name">{nice(data.phase)} · Legacy numerical compatibility record</p>
          <h2>{data.participantLabel}</h2>
          <p className="paper-sub">{[data.projectTitle, data.participantRegistration].filter(Boolean).join(' / ')}</p>
          {data.marks && <p className="text-lg font-bold">{data.marks.total} / 100</p>}
          <div className="flex flex-wrap gap-2">
            <Link className="paper-btn paper-btn-primary" to={'/upload?project=' + data.projectId + '&view=Participants&individual=' + id}>Open Developer DNA</Link>
            {data.issuedReportCount > 0 && <Link className="paper-btn" to={'/reports/rpt_' + id}>Open signed archive</Link>}
          </div>
          {data.individual && <PrivateReview individual={data.individual} projectId={data.projectId} phase={data.phase} busy={busy} evaluate={evaluate} />}
        </section>
      )}

      {data && preview && (
        <div className="report-work">
          <div className="sheet flex flex-wrap items-center justify-between gap-2">
            <span>Unsigned preview · Historical numerical report.</span>
            <button type="button" className="paper-btn paper-btn-primary" disabled={busy} onClick={() => issue()}>Issue signed report</button>
          </div>
          <Document report={data.payload} />
        </div>
      )}

      {data && !result && !register && (
        <div className="report-work space-y-4">
          <div className="sheet flex flex-wrap items-center justify-between gap-2">
            <div className="work-tabs">
              <Link aria-current={!verify && !history ? 'page' : undefined} to={'/reports/' + id + location.search}>Read report</Link>
              <Link aria-current={history ? 'page' : undefined} to={'/reports/' + id + '/revisions'}>Revisions</Link>
              <Link aria-current={verify ? 'page' : undefined} to={'/reports/' + id + '/verify' + location.search}>Verify signature</Link>
            </div>
            {data.verification === 'VALID' && !data.withdrawal && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className="paper-btn paper-btn-primary" disabled={busy} onClick={() => download('pdf')}>Download A4 PDF</button>
                <button type="button" className="paper-btn" disabled={busy} onClick={() => download('manifest')}>Manifest</button>
              </div>
            )}
          </div>
          {verify || !data.payload ? (
            <section className="sheet space-y-2">
              <h2>Signature verification</h2>
              <p role="status" className="paper-pill paper-pill-good">{data.verification === 'VALID' ? 'Valid Ed25519 signature — payload matches digest' : nice(data.verification)}</p>
              <dl className="text-xs space-y-1 pt-2">
                <div><dt className="font-semibold">Canonical SHA-256</dt><dd className="font-mono break-all">{data.envelope.digest}</dd></div>
                <div><dt className="font-semibold">Verification key</dt><dd className="font-mono">{data.envelope.keyId}</dd></div>
              </dl>
            </section>
          ) : history ? (
            <section className="sheet space-y-3">
              <h2>Issued revisions</h2>
              <Table headers={['Revision', 'Status', 'Issued', 'Open']} rows={data.history.map(h => [
                `r${h.revision}`,
                data.withdrawal ? 'Withdrawn' : h.revision === data.currentRevision ? 'Current' : 'Superseded',
                when(h.issuedAt),
                <Link className="inline-link" to={'/reports/' + id + '?revision=' + h.revision}>View r{h.revision}</Link>
              ])} />
              {data.withdrawal ? <p role="status" className="paper-note">Withdrawn · {data.withdrawal.reason}</p> : (
                <div className="flex flex-wrap gap-4 pt-2 border-t border-[var(--line)]">
                  <details><summary className="cursor-pointer text-xs font-semibold">Withdraw report revisions</summary>
                    <form className="mt-2 space-y-2" onSubmit={e => { e.preventDefault(); const r = new FormData(e.currentTarget).get('reason'); act(async () => { await API.post('/v3/reports/' + id + '/withdraw', { revision: data.assessmentRevision, reason: r }); setRefresh(n => n + 1) }) }}>
                      <textarea name="reason" required minLength={16} maxLength={320} placeholder="Reason for withdrawal…" />
                      <button type="submit" className="paper-btn paper-btn-danger" disabled={busy}>Confirm withdrawal</button>
                    </form>
                  </details>
                  <details><summary className="cursor-pointer text-xs font-semibold">Correct project title</summary>
                    <form className="mt-2 space-y-2" onSubmit={e => { e.preventDefault(); issue({ projectTitle: title, reason }) }}>
                      <input required maxLength={80} value={title} onChange={e => setTitle(e.target.value)} placeholder="Corrected title" />
                      <textarea required minLength={16} maxLength={320} value={reason} onChange={e => setReason(e.target.value)} placeholder="Reason for amendment…" />
                      <button type="submit" className="paper-btn" disabled={busy}>Issue amended revision</button>
                    </form>
                  </details>
                </div>
              )}
            </section>
          ) : (
            <Document report={data.payload} />
          )}
        </div>
      )}
    </div>
  )
}
