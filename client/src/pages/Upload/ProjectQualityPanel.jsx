import { useCallback, useEffect, useId, useState } from 'react'
import { ArrowRight, CheckCircle2, ChevronDown, CircleAlert, FileCode2, ScanLine, TriangleAlert } from 'lucide-react'
import API from '../../api/axiosInstance'
import SourceExcerpt from './SourceExcerpt'
import './quality-workbench.css'

const outcomes = {
  ISSUE_DETECTED: ['Source-supported issue', 'issue'],
  POTENTIAL_ISSUE: ['Review suggested', 'review'],
  OBSERVED_CONTROL: ['Observed control', 'control'],
  PARTIAL_EVIDENCE: ['Partial evidence', 'partial'],
  PASS: ['Checked within scope', 'control'],
  NOT_APPLICABLE: ['Not applicable', 'neutral'],
  NOT_ASSESSED: ['Not assessed', 'neutral']
}
const statuses = {
  READY: 'Static analysis complete', PARTIAL: 'Limited quality evidence',
  NOT_APPLICABLE: 'Outside quality analysis scope', FAILED: 'Quality analysis could not finish',
  ANALYZING: 'Analyzing project quality', NOT_STARTED: 'Quality analysis has not started',
  REANALYSIS_REQUIRED: 'Reanalysis required'
}
const severities = { CRITICAL: 'Critical', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low', INFORMATIONAL: 'Informational' }
const endpoint = id => '/v3/projects/' + id + '/quality'
const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's')

function Outcome({ value }) {
  const [label, tone] = outcomes[value] || ['Unknown outcome', 'neutral']
  return <span className={'qw-badge qw-' + tone}>{label}</span>
}

function Scope({ quality, openMeasurements }) {
  const { coverage, dimensions } = quality
  return <section className="qw-card qw-scope" aria-label="Analysis coverage">
    <h3><ScanLine size={17} aria-hidden="true" /> Analysis coverage</h3>
    <p className="qw-muted">Applicable rules evaluated</p>
    <ul className="qw-dimensions">
      {dimensions.map(row => <li key={row.id}>
        <span>{row.label}</span>
        <strong>{row.evaluatedRules} / {row.applicableRules}</strong>
        <div className="qw-meter" aria-hidden="true"><span style={{ width: (row.applicableRules ?
          row.evaluatedRules / row.applicableRules * 100 : 0) + '%' }} /></div>
      </li>)}
    </ul>
    <div className="qw-scope-foot">
      <p><strong>{coverage.functions}</strong> application functions measured</p>
      <p><strong>{coverage.unknownConditions}</strong> unresolved rule conditions</p>
      <button type="button" className="qw-link" onClick={openMeasurements}>Rule measurements <ArrowRight size={15} aria-hidden="true" /></button>
    </div>
  </section>
}

function SourceLocation({ source }) {
  return <code>{source.path}:{source.startLine}{source.endLine !== source.startLine ? '–' + source.endLine : ''}</code>
}

function FindingDetails({ finding, sharedDescription, sharedRecommendation }) {
  return <div className="qw-finding-detail">
    {!sharedDescription && <p>{finding.description}</p>}
    {!sharedRecommendation && finding.recommendation && <p><strong>Suggested check</strong> {finding.recommendation}</p>}
    <p><strong>Evidence strength</strong> <span className="qw-muted">{finding.evidenceStrength.toLowerCase()}</span></p>
    {finding.measurement && <p><strong>Measured</strong> {finding.measurement.value} {finding.measurement.unit.replaceAll('_', ' ')}
      {finding.measurement.threshold != null && <> · threshold {finding.measurement.threshold}</>}</p>}
    {finding.sourceReferences.length > 1 && <><p><strong>Related source references</strong></p>
      <ul className="qw-sources">
        {finding.sourceReferences.slice(1).map(source => <li key={source.path + ':' + source.startLine + ':' + source.endLine + ':' + source.factKind}>
          <SourceLocation source={source} />
        </li>)}
      </ul></>}
    {finding.evidenceOmitted > 0 && <p className="qw-muted">{plural(finding.evidenceOmitted, 'additional reference')} omitted from this preview.</p>}
  </div>
}

function FindingGroup({ items, total, dimension, explanation, aiConcern, projectId, snapshotId }) {
  const [open, setOpen] = useState(false)
  const detailId = useId()
  const first = items[0]
  const sharedDescription = items.every(item => item.description === first.description)
  const sharedRecommendation = items.every(item => item.recommendation === first.recommendation)
  return <li className="qw-finding">
    <button className="qw-finding-toggle" type="button" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen(!open)}>
      <span className="qw-finding-name"><strong>{first.title}</strong>
        <span className="qw-muted">{sharedDescription ? first.description : dimension}</span>
      </span>
      <span className="qw-finding-meta"><Outcome value={first.outcome} /><span>
        {items.length === total ? plural(total, 'finding') : items.length + ' of ' + total + ' loaded'}
      </span></span>
      <ChevronDown className="qw-chevron" size={17} aria-hidden="true" />
    </button>
    <div id={detailId} hidden={!open}>
      {open && <div className="qw-expanded">
        {aiConcern ? <div className="qw-next space-y-1">
          <p><strong>AI-assisted quality interpretation</strong></p>
          <p><strong>Why it matters:</strong> {aiConcern.whyItMatters}</p>
          <p className="qw-muted"><strong>Practical impact:</strong> {aiConcern.practicalImpact}</p>
          <p><strong>What to inspect:</strong> {aiConcern.whatToInspect}</p>
          <p><strong>Recommendation:</strong> {aiConcern.recommendation}</p>
          <p className="qw-muted qw-limit"><strong>Scope limit:</strong> {aiConcern.scopeLimit}</p>
        </div> : <>
          {explanation?.impact && <p className="qw-muted">{explanation.impact}</p>}
          {sharedRecommendation && first.recommendation && <div className="qw-next"><strong>Suggested check</strong><p>{first.recommendation}</p></div>}
        </>}
        <ul className="qw-locations">{items.map(item => <li key={item.findingId}>
          <details>
            <summary><span>{item.sourceReferences[0] ? <SourceLocation source={item.sourceReferences[0]} /> : item.title}
              <small>{severities[item.severity]}</small></span><ChevronDown className="qw-chevron" size={15} aria-hidden="true" /></summary>
            <FindingDetails finding={item} sharedDescription={sharedDescription} sharedRecommendation={sharedRecommendation} />
          </details>
          <SourceExcerpt projectId={projectId} snapshotId={snapshotId} referenceId={item.findingId} />
        </li>)}</ul>
        {!aiConcern && explanation?.limitation && <p className="qw-muted qw-limit">{explanation.limitation}</p>}
      </div>}
    </div>
  </li>
}

const snapshotChanged = 'The source snapshot changed. Reload the project to review its current evidence.'

function FindingResults({ id, snapshotId, dimensions, coverage, incompleteCoverage, review, dimension, severity, guidance, aiHighlights, openAll, onStale }) {
  const [result, setResult] = useState(null)
  const [request, setRequest] = useState({ offset: 0 })
  const [settled, setSettled] = useState(null)
  const pending = settled?.request !== request
  const error = pending ? null : settled?.error

  useEffect(() => {
    const controller = new AbortController()
    const { offset } = request
    API.get(endpoint(id) + '/findings', { signal: controller.signal, params: {
      snapshotId, view: review ? 'review' : undefined, dimension: dimension || undefined, severity: severity || undefined,
      offset, limit: 12
    } }).then(({ data }) => {
      if (controller.signal.aborted) return
      if (data.snapshotId !== snapshotId) {
        onStale()
        return
      }
      setResult(previous => ({ ...data, items: offset ? [...previous.items, ...data.items] : data.items }))
      setSettled({ request })
    }).catch(failure => {
      if (controller.signal.aborted) return
      if (failure.response?.data?.code === 'QUALITY_SNAPSHOT_CHANGED') {
        onStale()
        return
      }
      setSettled({ request, error: offset ? 'The next page could not be loaded.' : 'Findings could not be loaded.' })
    })
    return () => controller.abort()
  }, [id, snapshotId, review, dimension, severity, request, onStale])

  const groups = new Map()
  const items = result?.items || []
  for (const item of items) {
    const groupId = item.ruleId + ':' + item.outcome
    if (!groups.has(groupId)) groups.set(groupId, [])
    groups.get(groupId).push(item)
  }
  return <>
    {error && <p role="alert" className="qw-message">{error}
      {!result && <> <button type="button" className="qw-link" onClick={() => setRequest({ offset: 0 })}>Retry</button></>}
    </p>}
    {!result && pending && <p role="status" className="qw-message">Loading findings…</p>}
    {result && !items.length && <div className="qw-empty">
      {review && incompleteCoverage ? <TriangleAlert size={22} aria-hidden="true" /> : <CheckCircle2 size={22} aria-hidden="true" />}
      <h4>{review ? (incompleteCoverage ? 'No priority issues detected in covered checks' : 'No priority findings in this scan') : 'No findings match these filters'}</h4>
      <p>{review
        ? (incompleteCoverage
          ? 'Coverage is incomplete (' + plural(coverage?.unknownConditions || 0, 'unresolved rule condition') + ' or unevaluated rules). Review All findings and Measurements before drawing conclusions.'
          : 'Browse observed controls and partial evidence in All findings.')
        : 'Change a dimension or severity filter to broaden the results.'}</p>
      {review && <button type="button" className="qw-link" onClick={openAll}>Browse all findings <ArrowRight size={15} aria-hidden="true" /></button>}
    </div>}
    {groups.size > 0 && <ul className="qw-findings">
      {[...groups].map(([groupId, group]) => {
        const aiConcern = aiHighlights?.reviewConcerns?.find(c => group.some(item => item.findingId === c.findingId && item.ruleId === c.ruleId)) || null
        return <FindingGroup key={groupId} items={group} total={result.groupTotals[groupId]} projectId={id} snapshotId={snapshotId}
          dimension={dimensions.find(row => row.id === group[0].dimension)?.label}
          explanation={guidance[group[0].ruleId]} aiConcern={aiConcern} />
      })}
    </ul>}
    {items.length > 0 && <footer className="qw-findings-foot">
      <span className="qw-muted" role="status">{items.length} of {result.total} {review ? 'priority' : 'matching'} findings loaded</span>
      {result.nextOffset !== null && <button type="button" className="qw-button" disabled={pending}
        onClick={() => setRequest({ offset: result.nextOffset })}>
        {pending ? 'Loading…' : error ? 'Retry loading more' : 'Load more findings'}
      </button>}
    </footer>}
  </>
}

function Findings({ id, snapshotId, dimensions, coverage, incompleteCoverage, mode, guidance, aiHighlights, openAll, onStale }) {
  const [dimension, setDimension] = useState('')
  const [severity, setSeverity] = useState('')
  return <>
    {mode === 'all' && <div className="qw-filters">
      <label>Dimension<select value={dimension} onChange={e => setDimension(e.target.value)}>
        <option value="">All dimensions</option>
        {dimensions.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
      </select></label>
      <label>Severity<select value={severity} onChange={e => setSeverity(e.target.value)}>
        <option value="">All severities</option>
        {Object.entries(severities).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
    </div>}
    <FindingResults key={JSON.stringify([id, snapshotId, mode, dimension, severity])} id={id} snapshotId={snapshotId}
      dimensions={dimensions} coverage={coverage} incompleteCoverage={incompleteCoverage} review={mode === 'review'} dimension={dimension} severity={severity} guidance={guidance} aiHighlights={aiHighlights} openAll={openAll} onStale={onStale} />
  </>
}

function Measurements({ quality, guidance }) {
  const [dimension, setDimension] = useState(quality.dimensions[0]?.id)
  const rules = quality.ruleResults.filter(rule => rule.dimension === dimension)
  return <>
    <div className="qw-filters">
      <label>Dimension<select value={dimension} onChange={e => setDimension(e.target.value)}>
        {quality.dimensions.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
      </select></label>
    </div>
    <ul className="qw-rules">
      {rules.map(rule => <li key={rule.ruleId}><details>
        <summary><span><small>{rule.ruleId}</small><strong>{guidance[rule.ruleId]?.title || 'Rule ' + rule.ruleId}</strong></span>
          <Outcome value={rule.outcome} /><ChevronDown className="qw-chevron" size={16} aria-hidden="true" /></summary>
        <div className="qw-rule-detail">
          {rule.metrics.length > 0 ? <dl>{rule.metrics.map(metric => <div key={metric.key}>
            <dt>{metric.title}</dt><dd>{metric.value ?? 'Not measured'}{metric.denominator > 0 ? ' / ' + metric.denominator : ''}</dd>
          </div>)}</dl> : <p className="qw-muted">No measurements recorded for this rule.</p>}
          {rule.unknown > 0 && <p className="qw-muted">{plural(rule.unknown, 'unresolved rule condition')}</p>}
        </div>
      </details></li>)}
    </ul>
    <details className="qw-limits"><summary>Analysis limitations <ChevronDown className="qw-chevron" size={16} aria-hidden="true" /></summary>
      <ul>{quality.limitations.map(item => <li key={item}>{item}</li>)}</ul>
    </details>
  </>
}

const aiBadgeOriginLabels = {
  GROQ_VALIDATED: 'Groq validated',
  GEMINI_VALIDATED: 'Gemini validated',
  LOCAL_MODEL_VALIDATED: 'Local model',
  ANTIGRAVITY_HELIUM_VALIDATED: 'Helium validated (exp)',
  ANTIGRAVITY_CLI_VALIDATED: 'CLI validated (exp)',
  SYNTHETIC_FIXTURE: 'Test fixture',
  CACHED_GROQ_EVIDENCE_SELECTION: 'Groq validated',
  CACHED_GEMINI_EVIDENCE_SELECTION: 'Gemini validated',
  LOCAL_MODEL_INTERPRETATION: 'Local model',
  AI_VALIDATED_UNSPECIFIED: 'AI-assisted'
}

function QualityBrief({ brief, aiHighlights, incompleteCoverage, coverage, projectId, snapshotId }) {
  const { strength, priority } = brief
  const priorityAi = priority && (aiHighlights?.reviewConcerns?.find(c => c.findingId === priority.findingId && c.ruleId === priority.ruleId) || null)
  const originText = aiHighlights ? (aiBadgeOriginLabels[aiHighlights.origin] || 'AI-assisted') : ''
  const fallbackNote = aiHighlights?.fallbackFrom ? ' · fallback from ' + aiHighlights.fallbackFrom : ''
  return <section className="qw-card qw-brief" aria-label="Quality at a glance">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3>Quality at a glance</h3>
      {aiHighlights && <span className="qw-badge qw-control">AI-assisted interpretation ({originText}{fallbackNote})</span>}
    </div>
    <div className="qw-brief-grid">
      <div>
        <h4>{strength?.outcome === 'PASS' ? 'Checked within scope' : 'Observed strength'}</h4>
        {strength ? <>
          <p><strong>{strength.title}</strong>{strength.description && <> · {strength.description}</>}</p>
          <p className="qw-muted">{strength.impact || 'This rule met its static check in the analyzed source.'}</p>
        </> : <p className="qw-muted">The selected source did not establish a control or a passed static check.</p>}
      </div>
      <div>
        <h4>Review priority</h4>
        {priority ? <>
          <p><strong>{priority.title}</strong> · {priority.description}</p>
          <p className="qw-muted">{priorityAi ? priorityAi.whyItMatters : priority.impact}</p>
          {priorityAi?.practicalImpact && <p className="qw-muted"><strong>Practical impact:</strong> {priorityAi.practicalImpact}</p>}
          <p><strong>Start here</strong> {priorityAi ? priorityAi.recommendation : priority.action}</p>
          <SourceExcerpt projectId={projectId} snapshotId={snapshotId} referenceId={priority.findingId} />
        </> : <p className="qw-muted">{incompleteCoverage
          ? 'No confirmed priority issues were found in the evaluated scope, but ' + plural(coverage?.unknownConditions || 0, 'unresolved rule condition') + ' or unevaluated rules require manual verification.'
          : 'The scan recorded no issues or review suggestions. Use coverage limits to choose what to verify in the demonstration.'}</p>}
      </div>
    </div>
  </section>
}

function QualityWorkbench({ id, snapshotId, quality, review, aiHighlights, onStale }) {
  const [mode, setMode] = useState('review')
  const { dimensions, coverage, analysisStatus } = quality
  const incompleteCoverage = dimensions.some(row => row.applicableRules > 0 && row.evaluatedRules < row.applicableRules) ||
    (coverage?.unknownConditions || 0) > 0 || analysisStatus === 'PARTIAL' || Boolean(coverage?.truncated)
  const stats = [
    { label: 'Review suggestions', value: dimensions.reduce((sum, row) => sum + row.potentialCount, 0), Icon: TriangleAlert, tone: 'review' },
    { label: 'Source-supported issues', value: dimensions.reduce((sum, row) => sum + row.issueCount, 0), Icon: CircleAlert, tone: 'issue' },
    { label: 'Observed controls', value: dimensions.reduce((sum, row) => sum + row.observedControls, 0), Icon: CheckCircle2, tone: 'control' },
    { label: 'Eligible source files parsed', value: coverage.parsedFiles + ' / ' + coverage.parseEligible, Icon: FileCode2, tone: 'partial' }
  ]
  const tabs = [['review', 'Review first'], ['all', 'All findings'], ['measure', 'Measurements']]
  function selectMode(next, moveFocus = false) {
    if (moveFocus) document.getElementById('qw-mode-' + next)?.focus()
    setMode(next)
  }
  const badgeTone = analysisStatus === 'READY' && !incompleteCoverage ? 'control' : 'review'
  const badgeLabel = analysisStatus === 'READY' && incompleteCoverage ? 'Static analysis complete · partial coverage requires review' : statuses[analysisStatus]
  return <>
    <header className="qw-head">
      <div><h2>Engineering quality</h2><p>Summary indicators cover the 19 deterministic static analysis rules{aiHighlights ? ', enriched with AI-assisted risk explanations.' : '.'}</p></div>
      <span className={'qw-badge qw-' + badgeTone}>
        <span aria-hidden="true" className="qw-dot" />{badgeLabel}
      </span>
    </header>
    <dl className="qw-stats">{stats.map(({ label, value, Icon, tone }) => <div key={label}>
      <dt>{label}</dt><dd>{value}</dd><span className={'qw-stat-icon qw-' + tone}><Icon size={18} aria-hidden="true" /></span>
    </div>)}</dl>
    {coverage.truncated && <p className="qw-message">The scan reached a processing limit. Some findings may be missing.</p>}
    {review?.brief && <QualityBrief brief={review.brief} aiHighlights={aiHighlights} incompleteCoverage={incompleteCoverage} coverage={coverage} projectId={id} snapshotId={snapshotId} />}
    <div className="qw-grid">
      <section className="qw-card qw-queue" aria-label="Quality review">
        <div className="qw-tabs" role="group" aria-label="Quality review views">{tabs.map(([value, label]) =>
          <button type="button" id={'qw-mode-' + value} key={value} aria-pressed={mode === value} onClick={() => selectMode(value)}>{label}</button>)}</div>
        {mode === 'measure' ? <Measurements quality={quality} guidance={review?.guidance || {}} /> :
          <Findings key={mode} mode={mode} id={id} snapshotId={snapshotId} dimensions={dimensions} coverage={coverage} incompleteCoverage={incompleteCoverage}
            guidance={review?.guidance || {}} aiHighlights={aiHighlights} openAll={() => selectMode('all', true)} onStale={onStale} />}
      </section>
      <Scope quality={quality} openMeasurements={() => selectMode('measure', true)} />
    </div>
  </>
}

export default function ProjectQualityPanel({ id, snapshotId }) {
  const [result, setResult] = useState(null)
  const [aiHighlights, setAiHighlights] = useState(null)
  const [retry, setRetry] = useState(0)
  const key = JSON.stringify([id, snapshotId, retry])
  const current = result?.key === key ? result : null
  const onStale = useCallback(() => setResult({ key, error: snapshotChanged, stale: true }), [key])

  useEffect(() => {
    const controller = new AbortController()
    API.get(endpoint(id), { signal: controller.signal, params: { snapshotId } }).then(({ data }) => {
      if (controller.signal.aborted) return
      if (data.quality?.snapshotId && data.quality.snapshotId !== snapshotId) {
        onStale()
      } else {
        setResult({ key, summary: data })
      }
    }).catch(failure => {
      if (controller.signal.aborted) return
      const stale = failure.response?.data?.code === 'QUALITY_SNAPSHOT_CHANGED'
      setResult({ key, error: stale ? snapshotChanged : 'Quality evidence could not be loaded.', stale })
    })
    API.get('/v3/projects/' + id + '/explanation', { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted && data.explanation?.snapshotId === snapshotId) {
        setAiHighlights(data.explanation?.quality?.aiHighlights || null)
      }
    }).catch(() => {})
    return () => controller.abort()
  }, [id, snapshotId, key, onStale])

  const { analysisStatus, quality, message, review } = current?.summary || {}
  return <div className="quality-workbench">
    {quality && ['READY', 'PARTIAL'].includes(analysisStatus) ?
      <QualityWorkbench key={key} id={id} snapshotId={snapshotId} quality={quality} review={review} aiHighlights={aiHighlights} onStale={onStale} /> :
      <section className="qw-card qw-unavailable">
        <h2>Engineering quality</h2>
        {current?.error ? <p role="alert" className="qw-message">{current.error}{!current.stale && <> <button type="button" className="qw-link"
          onClick={() => setRetry(retry + 1)}>Retry</button></>}</p> :
          <><p role="status">{statuses[analysisStatus] || 'Loading quality evidence…'}</p>
            {(message || quality?.failure) && <p className="qw-muted">{message || quality.failure}</p>}</>}
      </section>}
  </div>
}
