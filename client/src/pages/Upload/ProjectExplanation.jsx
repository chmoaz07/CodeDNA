import { useState } from 'react'
import { ArrowRight, CheckCircle2, Sparkles } from 'lucide-react'
import SourceExcerpt from './SourceExcerpt'

const outcomes = { RESOLVED: 'Source linked', PARTIALLY_RESOLVED: 'Partially linked', UNRESOLVED: 'Unresolved' }
const originLabels = {
  GROQ_VALIDATED: 'AI explanation (Groq)',
  GEMINI_VALIDATED: 'AI explanation (Gemini)',
  LOCAL_MODEL_VALIDATED: 'AI explanation (Local model)',
  ANTIGRAVITY_HELIUM_VALIDATED: 'Historical AI (Helium)',
  ANTIGRAVITY_CLI_VALIDATED: 'Historical AI (CLI)',
  AI_VALIDATED_UNSPECIFIED: 'AI-assisted explanation',
  SYNTHETIC_FIXTURE: 'Synthetic demo explanation',
  DETERMINISTIC_SOURCE: 'Static source summary'
}
const providerReasonText = {
  API_KEY_MISSING: 'Configure Gemini, Groq, or a local model to generate AI narratives.',
  PROVIDER_FLAG_DISABLED: 'Automatic AI reasoning is disabled in server configuration.',
  FREE_TIER_SYNTHETIC_OR_PUBLIC_ONLY: 'Free-tier cloud models cannot process private student submissions.',
  SOURCE_EVIDENCE: 'End-to-end workflows were only partially linked statically; deterministic evidence remains active.',
  EVALUATOR_WITHDREW_AI_CONSENT: 'External AI consent was withdrawn for this project.',
  DAILY_BUDGET: 'Daily provider budget reached. Static evidence remains active.',
  BUDGET_STOP_TRIGGERED: 'Verification job allowance reached. Static evidence remains active.',
  TIMEOUT: 'AI provider request timed out. Retry when ready.',
  AUTHENTICATION: 'Provider authentication failed. Verify the API key.',
  RATE_LIMITED: 'Provider rate limit active. Static evidence remains active.'
}

export default function ProjectExplanation({
  id,
  snapshotId,
  data,
  knowledge,
  failed,
  onRetry,
  preparing = false,
  canPrepare,
  openQuality,
  explore
}) {
  const [showAllFeatures, setShowAllFeatures] = useState(false)
  const aiGenerating = Boolean(
    data?.origin === 'DETERMINISTIC_SOURCE' &&
    data?.providerInfo?.classification && data.providerInfo.classification !== 'UNKNOWN' &&
    !data?.providerInfo?.consentRevoked &&
    (preparing || ['PENDING', 'RUNNING'].includes(data?.providerInfo?.automationState))
  )
  const baseOriginLabel = data ? (aiGenerating ? 'Generating AI explanation…' : (originLabels[data.origin] || 'Static source summary')) : ''
  const originLabel = data?.providerInfo?.fallbackFrom && !aiGenerating ? `${baseOriginLabel} · fallback` : baseOriginLabel
  const hideFreePrivateNote = ['PUBLIC_AUTHORIZED', 'SYNTHETIC_TEST'].includes(data?.providerInfo?.classification) &&
    data?.providerInfo?.reason === 'FREE_TIER_SYNTHETIC_OR_PUBLIC_ONLY' && !data?.providerInfo?.lastErrorCode
  const unavailableHint = data?.origin === 'DETERMINISTIC_SOURCE' && !hideFreePrivateNote && !aiGenerating
    ? (providerReasonText[data?.providerInfo?.lastErrorCode] || providerReasonText[data?.providerInfo?.reason] || null)
    : null

  const features = data?.project?.features || []
  const shownFeatures = showAllFeatures ? features : features.slice(0, 6)

  return (
    <div className="space-y-4">
      <section className="paper-card space-y-3" aria-label="What this project does">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="section-name">Project DNA</p>
            <h2>What this project does</h2>
          </div>
          {data && (
            <div className="flex flex-wrap items-center gap-2">
              <span className={'paper-pill ' + (aiGenerating ? 'paper-pill-warn' : data.origin === 'DETERMINISTIC_SOURCE' ? '' : 'paper-pill-good')}>
                {data.origin !== 'DETERMINISTIC_SOURCE' && !aiGenerating && <Sparkles size={12} aria-hidden="true" />}
                {originLabel}
              </span>
              {data.providerInfo?.historicalCached && <span className="paper-pill paper-pill-warn">Cached</span>}
              {data.providerInfo?.consentRevoked && <span className="paper-pill paper-pill-warn">Consent withdrawn</span>}
            </div>
          )}
        </div>

        {failed ? (
          <p role="status" className="paper-sub">Explanation could not be loaded. <button className="inline-link" type="button" onClick={onRetry}>Retry</button></p>
        ) : !data ? (
          <p role="status" className="paper-sub">Loading project summary…</p>
        ) : (
          <>
            {aiGenerating && <p role="status" className="paper-note">Static AST analysis is complete. Generating your source-grounded explanation…</p>}
            <p className="text-[0.98rem] leading-relaxed text-[var(--ink)] max-w-4xl">{data.project.summary}</p>
            {unavailableHint && <p className="paper-note">{unavailableHint}</p>}

            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
              {data.project.targetUsers?.length > 0 && (
                <span><strong className="text-[var(--ink)]">Intended users:</strong> <span className="paper-sub">{data.project.targetUsers.map(u => u.role).join(' · ')}</span></span>
              )}
              <span className="paper-muted">Static source analysis only — uploaded code is never executed.</span>
            </div>
          </>
        )}
      </section>

      {data && (
        <div className="ps-dash-grid">
          <section className="paper-card space-y-3" aria-label="Main features">
            <div className="sheet-head">
              <h2>Main features ({features.length})</h2>
              <button type="button" className="inline-link text-xs" onClick={() => explore()}>Explore architecture →</button>
            </div>
            {features.length > 0 ? (
              <ul className="space-y-2">
                {shownFeatures.map(f => (
                  <li key={f.id} className="rounded-md border border-[var(--line)] bg-[var(--surface-alt)] px-3 py-2">
                    <details>
                      <summary className="cursor-pointer flex items-center justify-between gap-2 text-sm font-semibold text-[var(--ink)]">
                        <span>{f.displayTitle || f.plainTitle || f.title}</span>
                        <span className={'paper-pill ' + (f.status === 'RESOLVED' ? 'paper-pill-good' : 'paper-pill-warn')}>{outcomes[f.status] || f.status}</span>
                      </summary>
                      <p className="paper-sub text-xs mt-1.5">{f.explanation}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
                        <code className="text-[11px] paper-muted">{f.title}</code>
                        <button type="button" className="inline-link text-xs" onClick={() => explore(f.id)}>Inspect linked source</button>
                      </div>
                      {f.steps?.length > 0 && (
                        <details className="mt-2 text-xs">
                          <summary className="cursor-pointer text-[var(--muted)]">Source lines ({f.steps.length})</summary>
                          <ul className="mt-1 space-y-1">
                            {f.steps.slice(0, 4).map(step => (
                              <li key={step.id}>
                                <span>{step.label} <code>{step.location.path}:{step.location.startLine}</code></span>
                                <SourceExcerpt projectId={id} snapshotId={snapshotId} referenceId={step.id} />
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </details>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="paper-muted">No clear user workflows were linked from static source.</p>
            )}
            {features.length > 6 && (
              <button type="button" className="inline-link text-xs" onClick={() => setShowAllFeatures(v => !v)}>
                {showAllFeatures ? 'Show fewer features' : `Show all ${features.length} features`}
              </button>
            )}
          </section>

          <div className="space-y-4">
            {data.project.technology?.length > 0 && (
              <section className="paper-card space-y-2.5" aria-label="Technology stack roles">
                <h2>Technology stack</h2>
                <dl className="space-y-2">
                  {data.project.technology.map(tech => (
                    <div key={tech.name} className="border-b border-[var(--line)] pb-2 last:border-0 last:pb-0">
                      <dt className="text-sm font-semibold text-[var(--ink)]">{tech.name}</dt>
                      <dd className="paper-sub text-xs mt-0.5">{tech.role}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            <section className="paper-card space-y-2.5" aria-label="Evaluator focus points">
              <h2>Suggested next checks</h2>
              <ul className="space-y-1.5 text-sm">
                {(data.project.nextActions || []).slice(0, 3).map(({ text }, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-xs text-[var(--sub)]">
                    <CheckCircle2 size={14} className="text-[var(--indigo)] shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
              <div className="pt-1">
                <button type="button" className="paper-btn text-xs" onClick={openQuality}>
                  Inspect Project Quality <ArrowRight size={14} aria-hidden="true" />
                </button>
              </div>
              {knowledge && (
                <p className="text-[11px] paper-muted pt-1 border-t border-[var(--line)]">
                  Project knowledge: {knowledge.knowledgeState === 'AI_ENRICHED' ? 'AI-enriched' : 'Static source'} · {knowledge.fresh ? 'current' : 'needs refresh'} · {knowledge.observedSummary?.models?.length || 0} models
                </p>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  )
}
