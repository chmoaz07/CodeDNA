import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, HelpCircle, ShieldAlert } from 'lucide-react'
import API from '../../api/axiosInstance'

const pillMeta = (state) => {
  if (state === 'SUPPORTED_OBSERVATION') return ['paper-pill paper-pill-good', CheckCircle2]
  if (state === 'POTENTIAL_CONCERN') return ['paper-pill paper-pill-warn', ShieldAlert]
  return ['paper-pill', HelpCircle]
}

export default function ProjectDnaPanel({ id, snapshotId, onOpenTechnical }) {
  const [dna, setDna] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setDna(null)
    setError('')
    API.get(`/v3/projects/${id}/dna`, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setDna(data.projectDna) })
      .catch(() => { if (!controller.signal.aborted) setError('Project DNA quality findings could not be loaded.') })
    return () => controller.abort()
  }, [id, snapshotId])

  if (error) return <p role="alert" className="paper-alert">{error}</p>
  if (!dna) return <p role="status" className="paper-sub">Loading descriptive Project DNA findings…</p>

  const cov = dna.coverage
  const wfTotal = Math.max(1, cov.resolvedWorkflows + cov.partialWorkflows + cov.unresolvedWorkflows)
  const concernCount = dna.areas.reduce((sum, a) => sum + a.concerns.length, 0)
  const supportedAreas = dna.areas.filter(a => a.evidenceState === 'SUPPORTED_OBSERVATION').length

  return (
    <section className="space-y-4" aria-label="Project DNA engineering quality">
      <div className="paper-card flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <p className="section-name">Project DNA · Five engineering areas</p>
          <h2>Descriptive engineering summary</h2>
          <p className="paper-sub">Concise conclusions from inert static source inspection — no marks, grades, or hidden scores. Missing evidence is reported as insufficient rather than a defect.</p>
        </div>
        {onOpenTechnical && (
          <button type="button" className="paper-btn" onClick={onOpenTechnical}>
            Technical Analysis (19 rules) <ArrowRight size={15} aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Compact measured coverage visual */}
      <div className="paper-card grid gap-4 md:grid-cols-3">
        <div>
          <p className="paper-muted text-xs font-semibold uppercase tracking-wide">Eligible files parsed</p>
          <p className="text-lg font-bold mt-0.5">{cov.parsedFiles} / {cov.eligibleFiles}</p>
          <div className="status-mix-bar mt-1.5" aria-hidden="true">
            <span style={{ flexGrow: Math.max(1, cov.parsedFiles), backgroundColor: '#3f46b8' }} />
            {cov.eligibleFiles > cov.parsedFiles && <span style={{ flexGrow: cov.eligibleFiles - cov.parsedFiles, backgroundColor: '#e2e8f0' }} />}
          </div>
        </div>
        <div>
          <p className="paper-muted text-xs font-semibold uppercase tracking-wide">Workflow linking</p>
          <p className="text-sm font-semibold mt-1">{cov.resolvedWorkflows} linked · {cov.partialWorkflows} partial · {cov.unresolvedWorkflows} unresolved</p>
          <div className="status-mix-bar mt-1.5" role="img" aria-label={`${cov.resolvedWorkflows} linked, ${cov.partialWorkflows} partial, ${cov.unresolvedWorkflows} unresolved workflows`}>
            {cov.resolvedWorkflows > 0 && <span style={{ flexGrow: cov.resolvedWorkflows, backgroundColor: '#16794e' }} />}
            {cov.partialWorkflows > 0 && <span style={{ flexGrow: cov.partialWorkflows, backgroundColor: '#c48a1a' }} />}
            {cov.unresolvedWorkflows > 0 && <span style={{ flexGrow: cov.unresolvedWorkflows, backgroundColor: '#94a3b8' }} />}
            {wfTotal === 1 && (cov.resolvedWorkflows + cov.partialWorkflows + cov.unresolvedWorkflows) === 0 && <span style={{ flexGrow: 1, backgroundColor: '#e2e8f0' }} />}
          </div>
        </div>
        <div>
          <p className="paper-muted text-xs font-semibold uppercase tracking-wide">Summary counts</p>
          <p className="text-sm font-semibold mt-1">{supportedAreas} supported areas · {concernCount} flagged concern{concernCount === 1 ? '' : 's'} · {cov.functionsMeasured} functions</p>
          <p className="paper-muted text-xs mt-1">Static checks only — tests &amp; runtime are not executed.</p>
        </div>
      </div>

      {/* 5 Concise Area Cards */}
      <div className="grid gap-3 md:grid-cols-2">
        {dna.areas.map(area => {
          const [cls, Icon] = pillMeta(area.evidenceState)
          return (
            <article key={area.id} className="paper-card flex flex-col gap-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h3>{area.label}</h3>
                <span className={cls}><Icon size={12} aria-hidden="true" />{area.evidenceStateLabel}</span>
              </div>
              <p className="text-sm text-[var(--ink)] leading-snug">{area.observed}</p>
              {area.concerns.length > 0 && (
                <p className="text-xs text-[var(--warn-ink)]"><strong>Concern:</strong> {area.concerns[0]}</p>
              )}
              {area.improvements.length > 0 && (
                <p className="text-xs text-[var(--sub)]"><strong>Next step:</strong> {area.improvements[0]}</p>
              )}
              {area.limitations.length > 0 && (
                <p className="text-[11px] text-[var(--muted)] mt-auto pt-1">{area.limitations[0]}</p>
              )}
              {(area.strengths.length > 0 || area.concerns.length > 1 || area.references.length > 0) && (
                <details className="pt-1.5 border-t border-[var(--line)] text-xs">
                  <summary className="cursor-pointer font-medium text-[var(--indigo)]">More details &amp; source references</summary>
                  <div className="mt-2 space-y-1.5">
                    {area.strengths.length > 0 && <p><strong>Observed controls:</strong> {area.strengths.join(' · ')}</p>}
                    {area.concerns.length > 1 && <p><strong>Other concerns:</strong> {area.concerns.slice(1).join(' · ')}</p>}
                    {area.references.length > 0 && (
                      <p className="font-mono text-[11px] text-[var(--muted)]">
                        {area.references.slice(0, 4).map(r => `${r.ruleId} @ ${r.location}`).join(' · ')}
                      </p>
                    )}
                    {onOpenTechnical && (
                      <button type="button" className="inline-link text-xs" onClick={onOpenTechnical}>
                        Inspect {area.technicalRules.length} rules in Technical Analysis →
                      </button>
                    )}
                  </div>
                </details>
              )}
            </article>
          )
        })}
      </div>

      <p className="text-xs paper-muted" role="note">{dna.disclaimer}</p>
    </section>
  )
}
