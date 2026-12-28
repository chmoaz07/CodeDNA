/**
 * src/components/Dashboard/AuditComparisonModal.jsx
 * Side-by-Side Comparison Drawer for Mid-Defense vs. Final-Defense Reports
 */
import { useEffect } from 'react'
import { X, GitCompare, ArrowRight } from 'lucide-react'

function DeltaBadge({ val, inverse = false }) {
  if (val === null || val === undefined) {
    return <span className="font-mono text-xs text-[#71717a]">N/A</span>
  }
  const num = Number(val)
  if (num === 0) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded bg-[#27272a] border border-[#3f3f46] font-mono text-xs text-[#a1a1aa]">
        0
      </span>
    )
  }
  const positiveGood = inverse ? num < 0 : num > 0
  const prefix = num > 0 ? '+' : ''
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded border font-mono text-xs font-semibold ${
        positiveGood
          ? 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
          : 'bg-[#ef4444]/10 border-[#ef4444]/30 text-[#ef4444]'
      }`}
    >
      {prefix}
      {num}
    </span>
  )
}

function fmt(val, suffix = '') {
  return val !== null && val !== undefined ? `${val}${suffix}` : '—'
}

export default function AuditComparisonModal({ comparison, onClose }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!comparison) return null

  const { base, target, deltas = {}, verdictSummary } = comparison

  const rows = [
    {
      metric: 'ISO/IEC 5055 Overall Code Health',
      baseVal: fmt(base?.iso5055Health?.overallScore, '/100'),
      targetVal: fmt(target?.iso5055Health?.overallScore, '/100'),
      delta: deltas.codeHealthDelta
    },
    {
      metric: 'Code Structure & Cleanliness (40%)',
      baseVal: fmt(base?.iso5055Health?.maintainability?.score, '/100'),
      targetVal: fmt(target?.iso5055Health?.maintainability?.score, '/100'),
      delta: deltas.maintainabilityDelta
    },
    {
      metric: 'Crash & Error Safety (30%)',
      baseVal: fmt(base?.iso5055Health?.reliability?.score, '/100'),
      targetVal: fmt(target?.iso5055Health?.reliability?.score, '/100'),
      delta: deltas.reliabilityDelta
    },
    {
      metric: 'Security Hygiene (30%)',
      baseVal: fmt(base?.iso5055Health?.security?.score, '/100'),
      targetVal: fmt(target?.iso5055Health?.security?.score, '/100'),
      delta: deltas.securityDelta
    },
    {
      metric: 'Viva Understanding Score',
      baseVal: fmt(base?.rubricEvaluation?.vivaScore, '/100'),
      targetVal: fmt(target?.rubricEvaluation?.vivaScore, '/100'),
      delta: deltas.vivaScoreDelta
    },
    {
      metric: 'Composite Final Grade',
      baseVal: fmt(base?.rubricEvaluation?.finalScore, '/100'),
      targetVal: fmt(target?.rubricEvaluation?.finalScore, '/100'),
      delta: deltas.finalScoreDelta
    },
    {
      metric: 'Evidence Confidence',
      baseVal: fmt(base?.evidenceConfidence?.score, '%'),
      targetVal: fmt(target?.evidenceConfidence?.score, '%'),
      delta: deltas.confidenceDelta
    },
    {
      metric: 'Database Models',
      baseVal: fmt(base?.blueprintCounts?.modelsCount),
      targetVal: fmt(target?.blueprintCounts?.modelsCount),
      delta: deltas.modelsDelta
    },
    {
      metric: 'Mounted API Routes',
      baseVal: fmt(base?.blueprintCounts?.routesCount),
      targetVal: fmt(target?.blueprintCounts?.routesCount),
      delta: deltas.routesDelta
    },
    {
      metric: 'Stitched Feature Flows',
      baseVal: fmt(base?.blueprintCounts?.featureFlowsCount),
      targetVal: fmt(target?.blueprintCounts?.featureFlowsCount),
      delta: deltas.featureFlowsDelta
    },
    {
      metric: 'AST Findings / Violations',
      baseVal: fmt(base?.blueprintCounts?.violationsCount),
      targetVal: fmt(target?.blueprintCounts?.violationsCount),
      delta: deltas.violationsDelta,
      inverse: true
    }
  ]

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Audit Report Comparison"
    >
      <div
        className="w-full max-w-4xl bg-[#18181b] border border-[#27272a] rounded-xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#27272a] bg-[#111114] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <GitCompare className="w-4 h-4 text-[#6366f1] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#fafafa] truncate">
                Side-by-Side Submission Comparison
              </h2>
              <p className="text-[11px] text-[#71717a] truncate">
                {base?.submissionName} <ArrowRight className="w-3 h-3 inline mx-1" /> {target?.submissionName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comparison modal"
            className="p-1.5 rounded-lg text-[#a1a1aa] hover:text-[#fafafa] hover:bg-[#27272a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary Verdict */}
        <div className="px-5 py-3.5 bg-[#111114]/60 border-b border-[#27272a] text-xs text-[#a1a1aa]">
          <strong className="text-[#fafafa]">Comparison Summary: </strong>
          {verdictSummary}
        </div>

        {/* Comparison Table */}
        <div className="overflow-y-auto custom-scrollbar p-5">
          <div className="overflow-x-auto border border-[#27272a] rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#111114] border-b border-[#27272a] text-[#71717a] uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-4 py-3">Dimension / Metric</th>
                  <th className="px-4 py-3 text-right">
                    <div>Baseline ({base?.submissionName})</div>
                    {base?.createdAt && (
                      <div className="text-[9px] font-mono font-normal normal-case tracking-normal text-[#a1a1aa] mt-0.5">
                        {new Date(base.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </div>
                    )}
                  </th>
                  <th className="px-4 py-3 text-right">
                    <div>Target ({target?.submissionName})</div>
                    {target?.createdAt && (
                      <div className="text-[9px] font-mono font-normal normal-case tracking-normal text-[#a1a1aa] mt-0.5">
                        {new Date(target.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </div>
                    )}
                  </th>
                  <th className="px-4 py-3 text-right">Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272a]">
                {rows.map((row) => (
                  <tr key={row.metric} className="hover:bg-[#111114]">
                    <td className="px-4 py-3 font-medium text-[#fafafa]">{row.metric}</td>
                    <td className="px-4 py-3 text-right font-mono text-[#a1a1aa]">{row.baseVal}</td>
                    <td className="px-4 py-3 text-right font-mono text-[#fafafa]">{row.targetVal}</td>
                    <td className="px-4 py-3 text-right">
                      <DeltaBadge val={row.delta} inverse={row.inverse} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  )
}
