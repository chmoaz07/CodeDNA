import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Download } from 'lucide-react'
import API from '../../api/axiosInstance'
import ProjectAssessmentPanel from './ProjectAssessmentPanel'
import ProjectDnaPanel from './ProjectDnaPanel'
import ProjectQualityPanel from './ProjectQualityPanel'
import ProjectRoster, { ParticipantFields } from './ProjectRoster'
import SourceManifest from './SourceManifest'
import ProjectExplanation from './ProjectExplanation'
import ParticipantVivaPanel from './ParticipantVivaPanel'

import './visual-workspace.css'
const VisualExplorer = lazy(() => import('./VisualExplorer'))

const stages = {
  RECEIVED: 'Submission received', ACQUIRING: 'Acquiring source',
  VALIDATING: 'Checking archive and selecting files', INDEXING: 'Parsing source and indexing symbols',
  EXTRACTING: 'Identifying application components', RESOLVING: 'Tracing project workflows',
  QUALITY_ANALYZING: 'Running 19 static quality checks',
  CLASSIFYING: 'Verifying stack compatibility', WAITING_RETRY: 'Waiting to retry GitHub',
  RECOVERING: 'Recovering an interrupted job'
}
const decisions = {
  SUPPORTED: 'Supported full-stack project', PARTIALLY_SUPPORTED: 'Partial layer linkage',
  INSUFFICIENT_EVIDENCE: 'Integration partially verified', UNSUPPORTED: 'Outside supported scope'
}
const active = (job) => ['QUEUED', 'RUNNING'].includes(job?.state)
const preparing = (job) => ['PENDING', 'RUNNING'].includes(job?.automation?.state)
const automationStage = (job) => {
  if (job?.automation?.consentRevoked) return 'External AI consent withdrawn · local static evidence active'
  if (!preparing(job)) return null
  if (job?.automation?.externalBlocked) return 'Automatic AI preparation paused · static evidence ready'
  const localOnly = job?.automation?.classification === 'UNKNOWN' || !job?.automation?.classification
  if (localOnly) return 'Finalizing deterministic local project summary…'
  return 'Generating human-friendly AI project explanation…'
}
const errorText = (error, fallback) => error.response?.data?.message || fallback

const analysisPipeline = [
  ['RECEIVED', 'Submission check'],
  ['ACQUIRING', 'Source retrieval'],
  ['VALIDATING', 'Archive safety'],
  ['INDEXING', 'AST parsing'],
  ['EXTRACTING', 'Component extraction'],
  ['RESOLVING', 'Workflow linking'],
  ['QUALITY_ANALYZING', '19-rule quality scan'],
  ['CLASSIFYING', 'Stack verification']
]

function friendlyTitle(raw) {
  if (!raw) return 'Project workspace'
  const base = String(raw).replace(/\.zip$/i, '')
  if (/^[^/\s]+\/[^/\s]+$/.test(base)) {
    const repo = base.split('/')[1]
    return repo.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  }
  return base.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
}

function aiContextStatus(automation, intelligence, explainedOrigin = null, expLoaded = false) {
  if (automation?.consentRevoked) return ['Withdrawn (local)', 'warn', 'External AI consent was withdrawn; static evidence remains active.']
  const cls = automation?.classification || 'UNKNOWN'
  const issueVals = Object.values(automation?.issues || {})
  const budgetStop = issueVals.some((v) => ['BUDGET_STOP_TRIGGERED', 'DAILY_BUDGET', 'BUDGET_REQUEST_LIMIT'].includes(v)) || ['BUDGET_STOP_TRIGGERED', 'DAILY_BUDGET'].includes(automation?.reason)
  const providerDown = issueVals.some((v) => ['PROVIDER_DISABLED', 'PROVIDER_UNAVAILABLE', 'TRANSIENT', 'TIMEOUT', 'AUTHENTICATION', 'RATE_LIMITED', 'UNSUPPORTED_TASK', 'SECURITY_VIOLATION'].includes(v))
  const autoState = automation?.state
  const hasValidatedAiOrigin = Boolean(explainedOrigin && !['DETERMINISTIC_SOURCE', 'UNKNOWN'].includes(explainedOrigin))
  if (cls === 'UNKNOWN' || !cls) return ['Local only', 'neutral', 'External AI processing was not authorized for this submission.']
  if (budgetStop) return ['Allowance reached', 'warn', 'Verification allowance reached. Static evidence remains available.']
  if (autoState === 'RUNNING') return ['AI running', 'warn', 'Generating source-grounded explanation.']
  if (autoState === 'PENDING') return ['AI queued', 'warn', 'Queued for evaluator intelligence.']
  if (hasValidatedAiOrigin) return ['AI validated', 'good', 'Validated AI explanation attached to this snapshot.']
  if (providerDown || automation?.externalBlocked) return ['Static fallback', 'warn', 'AI provider did not complete this run; static evidence remains active.']
  if (expLoaded && explainedOrigin === 'DETERMINISTIC_SOURCE') return ['Static summary', 'neutral', 'Using deterministic static source explanation.']
  if (!expLoaded) return ['Loading status…', 'neutral', 'Checking snapshot explanation provenance.']
  if (intelligence?.compatibility?.status === 'INSUFFICIENT_EVIDENCE') return ['Partial links', 'warn', 'Static workflows are partially linked.']
  return ['Static summary', 'neutral', 'Deterministic static source explanation active.']
}

function ProjectProgressStrip({ job, canPrepare, canLimited, explainedOrigin, expLoaded }) {
  const { intelligence, automation } = job
  const cov = intelligence.coverage || {}
  const [aiLabel, aiTone, aiTitle] = aiContextStatus(automation, intelligence, explainedOrigin, expLoaded)
  const items = [
    ['Files parsed', `${cov.parsed || 0}/${cov.parseEligible || 0}`, (cov.parsed || 0) === (cov.parseEligible || 0) && (cov.parseEligible || 0) > 0 ? 'good' : 'warn', 'Eligible source files parsed by Babel AST.'],
    ['Architecture', (cov.flows?.RESOLVED || 0) > 0 ? `${cov.flows.RESOLVED} linked` : 'Partial links', (cov.flows?.RESOLVED || 0) > 0 ? 'good' : 'warn', intelligence.compatibility?.reason || 'Static links connecting UI, API, and database layers.'],
    ['AI explanation', aiLabel, aiTone, aiTitle],
    ['Quality scan', intelligence.qualityStatus === 'READY' ? '19 checks done' : 'Partial coverage', intelligence.qualityStatus === 'READY' ? 'good' : 'warn', '19 deterministic static checks completed (not grades).'],
    ['Viva path', canPrepare ? '5–20Q ready' : canLimited ? 'Formative 5Q' : 'Link needed', canPrepare ? 'good' : 'warn', canPrepare ? 'Configurable 5–20 question viva.' : canLimited ? 'Evidence-limited 5-question formative review.' : 'End-to-end links needed for a full viva.'],
    ['Report', 'Ready on demand', 'good', 'Project DNA PDF is ready to download anytime.']
  ]
  return (
    <dl className="stage-strip" aria-label="Project analysis status">
      {items.map(([k, v, tone, title]) => (
        <div className="stage-chip" data-tone={tone} key={k} title={title}>
          <dt><span>{k}</span></dt>
          <dd><strong>{v}</strong></dd>
        </div>
      ))}
    </dl>
  )
}

function ProjectResult({ job, onRetry }) {
  const [params, setParams] = useSearchParams()
  const [rosterVersion, setRosterVersion] = useState(0)
  const [retrying, setRetrying] = useState(false)
  const [retryNote, setRetryNote] = useState('')
  const [downloadingPdf, setDownloadingPdf] = useState(false)

  // Shared workspace-level provenance & explanation fetch (solves UX-02 — zero stuck "Checking provenance" on any tab!)
  const snapshotId = job.intelligence.snapshotId
  const [expState, setExpState] = useState({ data: null, knowledge: null, loaded: false, failed: false })
  const [expAttempt, setExpAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let timer
    async function load() {
      try {
        const { data } = await API.get('/v3/projects/' + job.id + '/explanation', { signal: controller.signal })
        if (controller.signal.aborted) return
        if (data.explanation.snapshotId !== snapshotId) {
          setExpState({ data: null, knowledge: null, loaded: true, failed: true })
          return
        }
        setExpState({
          data: data.explanation,
          knowledge: data.projectKnowledge ? { ...data.projectKnowledge, agent: data.agent || data.projectKnowledge.agent } : null,
          loaded: true,
          failed: false
        })
        if (data.preparing) timer = setTimeout(load, 2200)
      } catch {
        if (!controller.signal.aborted) setExpState(prev => ({ ...prev, loaded: true, failed: true }))
      }
    }
    load()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [job.id, snapshotId, expAttempt, job.automation?.state, job.automation?.step])

  const explainedOrigin = expState.data?.origin || null
  const view = params.get('view') || 'Architecture'
  const tabs = ['Architecture', 'Explore', 'Quality', 'Technical', 'Participants', 'Reports']
  const tabLabel = {
    Architecture: 'Overview',
    Explore: 'Architecture',
    Quality: 'Project Quality',
    Technical: 'Technical Analysis',
    Participants: 'Participants & Viva',
    Reports: 'Reports'
  }
  const canPrepare = job.intelligence.readiness
    ? job.intelligence.readiness.standardizedViva === 'SOURCE_ELIGIBLE'
    : job.intelligence.compatibility.status === 'SUPPORTED' &&
      job.intelligence.coverage.parseEligible === job.intelligence.coverage.parsed &&
      (!job.intelligence.qualityStatus || job.intelligence.qualityStatus === 'READY')
  const canLimited = job.intelligence.readiness?.limitedViva === 'EVIDENCE_LIMITED_AVAILABLE'
  const currentView = view === 'Rubric' ? 'Rubric' : (tabs.includes(view) ? view : 'Architecture')
  const intelligence = job.intelligence
  const liveStage = automationStage(job)
  const [aiLabel, , aiTitle] = aiContextStatus(job.automation, intelligence, explainedOrigin, expState.loaded)
  const showRetry = job.automation?.state === 'LIMITED' && !job.automation?.consentRevoked && job.automation?.classification !== 'UNKNOWN'
  const individualId = params.get('individual')

  const retryAssessment = async () => {
    setRetrying(true); setRetryNote('')
    try {
      await API.post('/v3/projects/' + job.id + '/retry-assessment', {})
      setRetryNote('AI analysis queued — refreshing status.')
      onRetry?.()
    } catch (err) {
      setRetryNote(errorText(err, 'Retry is currently unavailable. Check provider readiness or job allowance.'))
    } finally { setRetrying(false) }
  }

  const downloadProjectPdf = async () => {
    setDownloadingPdf(true)
    try {
      const res = await API.get(`/v3/projects/${job.id}/diagnostic-report/pdf`, { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url; a.download = `codedna-project-dna-${job.id}.pdf`; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1500)
    } finally { setDownloadingPdf(false) }
  }

  const navigateTab = (tab, extraDelete = []) => {
    const next = new URLSearchParams(params)
    next.set('view', tab)
    extraDelete.forEach(k => next.delete(k))
    setParams(next)
  }

  return (
    <>
      <ProjectProgressStrip job={job} canPrepare={canPrepare} canLimited={canLimited} explainedOrigin={explainedOrigin} expLoaded={expState.loaded} />
      {(liveStage || showRetry) && (
        <div role="status" className="paper-note flex flex-wrap items-center justify-between gap-2">
          <span>{liveStage || `${aiLabel}: ${aiTitle}`}</span>
          {showRetry && <button type="button" className="paper-btn" disabled={retrying} onClick={retryAssessment}>{retrying ? 'Retrying…' : 'Retry AI analysis'}</button>}
        </div>
      )}
      {retryNote && <p role="status" className="paper-sub">{retryNote}</p>}

      <nav className="work-tabs" aria-label="Project sections">
        {tabs.map(tab => (
          <button key={tab} type="button" aria-pressed={currentView === tab} onClick={() => navigateTab(tab, tab === 'Participants' ? ['individual'] : [])}>
            {tabLabel[tab]}
          </button>
        ))}
      </nav>

      {currentView === 'Architecture' && (
        <ProjectExplanation
          id={job.id}
          snapshotId={snapshotId}
          data={expState.data}
          knowledge={expState.knowledge}
          failed={expState.failed}
          onRetry={() => setExpAttempt(n => n + 1)}
          preparing={preparing(job)}
          canPrepare={canPrepare}
          openQuality={() => navigateTab('Quality')}
          explore={fid => setParams(prev => {
            const next = new URLSearchParams(prev)
            next.set('view', 'Explore')
            if (fid) next.set('feature', fid); else next.delete('feature')
            return next
          })}
        />
      )}

      {currentView === 'Explore' && (
        <div className="space-y-4">
          <Suspense fallback={<p role="status" className="paper-sub">Loading architecture explorer…</p>}>
            <VisualExplorer id={job.id} snapshotId={snapshotId} />
          </Suspense>
          <SourceManifest id={job.id} snapshotId={snapshotId} />
        </div>
      )}

      {currentView === 'Quality' && (
        <ProjectDnaPanel id={job.id} snapshotId={snapshotId} onOpenTechnical={() => navigateTab('Technical')} />
      )}

      {currentView === 'Technical' && (
        <section className="paper-card space-y-3" aria-label="Technical static rule explorer">
          <ProjectQualityPanel id={job.id} snapshotId={snapshotId} />
        </section>
      )}

      {currentView === 'Rubric' && (
        <div className="space-y-3">
          <p className="paper-note text-xs">Legacy numerical grading view (preserved for historical compatibility). New assessments use Project DNA and Developer DNA without compulsory marks.</p>
          <ProjectAssessmentPanel id={job.id} />
        </div>
      )}

      {/* Owner's explicit requirement (§28): simple Project Reports tab with ONE clear download action */}
      {currentView === 'Reports' && (
        <section className="paper-card space-y-3 max-w-2xl" aria-label="Project DNA report download">
          <div>
            <p className="section-name">Project report</p>
            <h2>Project DNA Report</h2>
            <p className="paper-sub mt-1">
              Download the descriptive Project DNA PDF covering project purpose, main features, technology roles, source coverage, and 5 engineering areas — no viva or manual marks required.
            </p>
          </div>
          <p className="text-xs paper-muted">
            Coverage: {intelligence.coverage.parsed} of {intelligence.coverage.parseEligible} files parsed · {intelligence.coverage.flows?.RESOLVED || 0} linked workflows · Narrative: {aiLabel}.
          </p>
          <div>
            <button type="button" className="paper-btn paper-btn-primary" disabled={downloadingPdf} onClick={downloadProjectPdf}>
              <Download size={15} aria-hidden="true" />
              {downloadingPdf ? 'Preparing PDF…' : 'Download Project DNA PDF'}
            </button>
          </div>
        </section>
      )}

      {/* Separated Roster vs Focused Individual Developer DNA Detail (§22, §25) */}
      {currentView === 'Participants' && (
        individualId ? (
          <div className="space-y-3">
            <button type="button" className="paper-btn text-xs" onClick={() => navigateTab('Participants', ['individual'])}>
              <ArrowLeft size={14} aria-hidden="true" /> Back to participant roster
            </button>
            <ParticipantVivaPanel projectId={job.id} initialId={individualId} onUpdate={() => setRosterVersion(v => v + 1)} />
          </div>
        ) : (
          <ProjectRoster
            id={job.id}
            canPrepare={canPrepare}
            canLimited={canLimited}
            planPreparing={Boolean(job.automation && job.automation.step <= 1 && preparing(job))}
            activeAttempt={null}
            refreshVersion={rosterVersion}
            openAttempt={aid => setParams(prev => {
              const next = new URLSearchParams(prev)
              next.set('individual', aid)
              return next
            })}
          />
        )
      )}
    </>
  )
}

function resolveProcessing(sourceType, aiEnabled, options) {
  if (!aiEnabled) return 'local'
  if (options?.ordinary) return 'authorized'
  if (sourceType === 'GitHub') return options?.publicFacts ? 'public' : 'local'
  return options?.demoMode && options?.demo ? 'demo' : (options?.demo ? 'demo' : 'local')
}

export default function ProjectIntelligencePage() {
  const [search, setSearch] = useSearchParams()
  const projectId = search.get('project')
  const [participants, setParticipants] = useState([])
  const [file, setFile] = useState(null)
  const [displayName, setDisplayName] = useState('')
  const [source, setSource] = useState('ZIP')
  const [github, setGithub] = useState('')
  const [job, setJob] = useState(null)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [reload, setReload] = useState(0)
  const [requestKey, setRequestKey] = useState(null)
  const [aiOptIn, setAiOptIn] = useState(null)
  const [options, setOptions] = useState({})

  useEffect(() => {
    const controller = new AbortController()
    API.get('/v3/projects/processing-options', { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setOptions(data)
    }).catch(() => {})
    return () => controller.abort()
  }, [])

  const sourceCanUseAi = source === 'GitHub'
    ? Boolean(options.ordinary || options.publicFacts)
    : Boolean(options.ordinary || options.demo)
  const aiChecked = aiOptIn === null
    ? Boolean(options.ordinary || (source === 'GitHub' ? options.publicFacts : (options.demoMode && options.demo)))
    : (aiOptIn && sourceCanUseAi)
  const processing = resolveProcessing(source, aiChecked, options)

  useEffect(() => {
    let live = true
    let timer
    if (!projectId) return () => { live = false }
    async function update() {
      try {
        const { data } = await API.get('/v3/projects/' + projectId)
        if (!live) return
        setJob(data.job)
        if (active(data.job) || preparing(data.job)) timer = setTimeout(update, active(data.job) ? 900 : 1500)
      } catch (err) {
        if (live) setError(errorText(err, 'Project status could not be loaded.'))
      }
    }
    update()
    return () => { live = false; clearTimeout(timer) }
  }, [projectId, reload])

  async function submit(event) {
    event.preventDefault()
    setError('')
    if (source === 'ZIP' && !file) return setError('Choose a MERN or MEAN ZIP archive.')
    if (source === 'GitHub' && !github.trim()) return setError('Enter a public GitHub repository URL.')
    if (source === 'GitHub' && !/^https:\/\/github\.com\/[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_][a-z0-9_.-]{0,99}\/?$/i.test(github.trim())) return setError('Enter a public repository URL in the form https://github.com/owner/repository.')
    if (source === 'ZIP' && file && !/\.zip$/i.test(file.name)) return setError('Choose a ZIP archive.')
    if (source === 'ZIP' && file?.size > 50 * 1024 * 1024) return setError('The ZIP exceeds the 50 MiB upload limit.')
    setSubmitting(true)
    const key = requestKey || globalThis.crypto.randomUUID()
    setRequestKey(key)
    try {
      const submittedType = file ? 'ZIP' : 'GitHub'
      const effectiveProcessing = resolveProcessing(submittedType, aiChecked, options)
      const input = new FormData()
      if (effectiveProcessing !== 'local') input.append('processing', effectiveProcessing)
      if (participants.length && (effectiveProcessing !== 'demo' || options.demoMode)) input.append('participants', JSON.stringify(participants.map(({ name, registration }) => ({ name, registration }))))
      if (displayName.trim()) input.append('displayName', displayName.trim())
      if (file) input.append('codebase', file)
      else input.append('gitUrl', github.trim())
      const { data } = await API.post('/v3/projects', input, { headers: { 'Idempotency-Key': key } })
      setJob(data.job)
      setSearch({ project: data.job.id })
    } catch (err) {
      setError(errorText(err, 'The project could not be submitted.'))
    } finally { setSubmitting(false) }
  }

  function chooseFile(selected) { setFile(selected || null); setGithub(''); setRequestKey(null) }
  function reset() {
    setJob(null); setAiOptIn(null); setParticipants([]); setDisplayName(''); setError(''); setFile(null); setGithub(''); setRequestKey(null); setSearch({})
  }
  async function cancel() {
    try { await API.post('/v3/projects/' + projectId + '/cancel'); setReload(v => v + 1) }
    catch (err) { setError(errorText(err, 'The job could not be cancelled.')) }
  }

  const current = job?.id === projectId ? job : null
  const displayTitle = projectId ? friendlyTitle(current?.title) : 'Analyze a new project'
  const showRawSource = projectId && current?.title && current.title !== displayTitle

  return (
    <div className="project-paper mx-auto space-y-4">
      <header className={projectId ? 'project-head' : 'page-title'}>
        <div className="min-w-0">
          <p className="section-name">{projectId ? 'Project workspace' : 'New project'}</p>
          <h1>{displayTitle}</h1>
          {!projectId && <p className="paper-sub mt-1">Inspect a MERN or MEAN project’s structure, quality findings, and workflows without executing submitted code.</p>}
          {projectId && (
            <p className="paper-muted mt-0.5 flex flex-wrap gap-x-2">
              {showRawSource && <code className="text-[11px]">{current.title}</code>}
              {current?.intelligence?.compatibility?.stack && <span>{current.intelligence.compatibility.stack}</span>}
              {current?.intelligence?.compatibility?.status && <span>· {decisions[current.intelligence.compatibility.status] || 'Static evidence'}</span>}
            </p>
          )}
        </div>
        {projectId ? (
          <div className="flex items-center gap-2">
            <Link to="/projects" className="paper-btn">All projects</Link>
            <button type="button" onClick={reset} className="paper-btn paper-btn-primary">New project</button>
          </div>
        ) : (
          <Link to="/projects" className="paper-btn">Browse projects</Link>
        )}
      </header>

      {error && <p className="paper-alert" role="alert">{error} {projectId && <button type="button" className="ml-2 underline" onClick={() => { setError(''); setReload(v => v + 1) }}>Reload</button>}</p>}

      {!projectId ? (
        <form className="paper-card intake-form space-y-4" onSubmit={submit}>
          <div>
            <p className="section-name">Step 1 · Source</p>
            <fieldset className="work-tabs mt-1.5" style={{ width: 'fit-content' }}>
              <legend className="sr-only">Project source</legend>
              {['ZIP', 'GitHub'].map(method => (
                <button type="button" key={method} aria-pressed={source === method} onClick={() => { setSource(method); setFile(null); setGithub(''); setError(''); setRequestKey(null); setAiOptIn(null) }}>
                  {method === 'ZIP' ? 'ZIP archive' : 'Public GitHub URL'}
                </button>
              ))}
            </fieldset>
          </div>

          {source === 'ZIP' ? (
            <div className="archive-field" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); chooseFile(e.dataTransfer.files[0]) }}>
              <label htmlFor="project-zip" className="mb-2 block text-sm font-semibold">Project ZIP archive (max 50 MiB)</label>
              <input id="project-zip" className="paper-field" type="file" accept=".zip" onChange={e => chooseFile(e.target.files[0])} />
              <p className="paper-muted mt-1.5">{file ? <>{file.name} · {(file.size / 1024).toFixed(1)} KiB <button type="button" className="underline ml-2" onClick={() => { setFile(null); setRequestKey(null); document.getElementById('project-zip').value = '' }}>Remove</button></> : 'Drop a MERN or MEAN archive here. Code is parsed statically and never executed.'}</p>
            </div>
          ) : (
            <label className="grid gap-1 text-sm font-semibold">
              Public GitHub repository URL
              <input id="project-github" className="paper-field" type="url" placeholder="https://github.com/owner/repository" value={github} onChange={e => { setGithub(e.target.value); setRequestKey(null) }} />
            </label>
          )}

          <label className="grid gap-1 text-sm font-semibold">
            Display name (optional)
            <input className="paper-field" maxLength={100} value={displayName} onChange={e => { setDisplayName(e.target.value); setRequestKey(null) }} placeholder="Defaults to archive or repository name" />
          </label>

          <div className="plan-context space-y-2">
            <h2 className="text-sm font-semibold">AI-assisted analysis</h2>
            {sourceCanUseAi ? (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={aiChecked} onChange={e => { setAiOptIn(e.target.checked); setRequestKey(null) }} />
                <span>
                  {options.ordinary
                    ? `Enable authorized AI (${options.provider?.model || options.provider?.provider}) for project understanding and viva generation.`
                    : source === 'GitHub'
                      ? 'Enable AI project understanding and tailored viva generation for this public GitHub repository.'
                      : 'Enable AI project understanding and viva generation for this demonstration ZIP.'}
                </span>
              </label>
            ) : (
              <p className="paper-sub text-xs">
                {options.provider?.reason === 'FREE_TIER_SYNTHETIC_OR_PUBLIC_ONLY'
                  ? 'External AI is restricted to public GitHub repositories and demonstration ZIPs on the free tier. Static AST analysis remains active.'
                  : 'Automatic AI analysis is inactive. Full 19-rule static analysis and local viva remain available.'}
              </p>
            )}
            <details className="text-xs">
              <summary className="cursor-pointer font-medium">Privacy &amp; provider boundary</summary>
              <p className="paper-muted mt-1">
                Active provider: {options.provider?.provider || 'offline'} ({options.provider?.tier || 'local'} tier). Private student submissions and private human viva answers remain local on free tiers.
              </p>
            </details>
          </div>

          <details className="rounded-md border border-[var(--line)] p-3 text-sm">
            <summary className="cursor-pointer font-semibold">Optional: register participants now ({participants.length})</summary>
            <div className="mt-2">
              {processing === 'demo' && !options.demoMode
                ? <p className="paper-sub text-xs">A fictional demonstration participant is registered automatically.</p>
                : <ParticipantFields rows={participants} onChange={v => { setParticipants(v); setRequestKey(null) }} />}
            </div>
          </details>

          <button className="paper-btn paper-btn-primary" type="submit" disabled={submitting}>
            {submitting ? 'Submitting project…' : 'Analyze project'}
          </button>
        </form>
      ) : !current ? (
        <p role="status" className="paper-sub">Loading project…</p>
      ) : active(current) ? (
        <section className="paper-card space-y-3" aria-live="polite">
          <h2 role="status">{stages[current.phase] || 'Analyzing submitted project'}</h2>
          <ol className="space-y-1.5 text-sm">
            {(() => {
              const activeIdx = analysisPipeline.findIndex(([key]) => key === current.phase)
              return analysisPipeline.map(([key, label], idx) => {
                const done = activeIdx > idx
                const curr = activeIdx === idx
                return (
                  <li key={key} className="flex items-center gap-2">
                    <span aria-hidden="true">{done ? '✓' : curr ? '●' : '○'}</span>
                    <span className={curr ? 'font-semibold' : done ? '' : 'paper-muted'}>{label}{curr ? ' (in progress)' : done ? ' (done)' : ''}</span>
                  </li>
                )
              })
            })()}
          </ol>
          <button type="button" className="paper-btn" onClick={cancel}>Cancel processing</button>
        </section>
      ) : current.intelligence ? (
        <ProjectResult key={current.id} job={current} onRetry={() => setReload(v => v + 1)} />
      ) : (
        <section className="paper-card space-y-2">
          <h2>{current.state === 'CANCELLED' ? 'Processing cancelled' : 'The project could not be analyzed'}</h2>
          {current.error?.message && <p className="paper-sub">{current.error.message}</p>}
        </section>
      )}
    </div>
  )
}
