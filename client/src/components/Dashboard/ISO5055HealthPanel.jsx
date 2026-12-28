/**
 * src/components/Dashboard/ISO5055HealthPanel.jsx
 * Three-dimension ISO/IEC 5055:2021 Source Code Health Breakdown
 */
import { Wrench, ShieldAlert, Lock, CheckCircle2 } from 'lucide-react'

const GRADE_STYLE = {
  A: 'bg-[#10b981]/10 text-[#10b981] border-[#10b981]/30',
  B: 'bg-[#38bdf8]/10 text-[#38bdf8] border-[#38bdf8]/30',
  C: 'bg-[#f59e0b]/10 text-[#f59e0b] border-[#f59e0b]/30',
  D: 'bg-[#f59e0b]/10 text-[#f59e0b] border-[#f59e0b]/30',
  F: 'bg-[#ef4444]/10 text-[#ef4444] border-[#ef4444]/30',
  'N/A': 'bg-[#27272a] text-[#a1a1aa] border-[#3f3f46]'
}

const getBarColor = (score) => {
  if (score == null) return '#52525b'
  if (score >= 80) return '#10b981'
  if (score >= 60) return '#f59e0b'
  return '#ef4444'
}

export default function ISO5055HealthPanel({ iso5055Health, projectEngineeringQuality }) {
  const standard = iso5055Health?.standard || 'ISO/IEC 5055:2021'

  const dimensions = [
    {
      key: 'maintainability',
      title: 'Code Structure & Cleanliness',
      weight: '40% Weight',
      icon: Wrench,
      accent: '#38bdf8',
      data: iso5055Health?.maintainability,
      fallbackScore: projectEngineeringQuality?.maintainability?.score,
      fallbackSummary: projectEngineeringQuality?.maintainability?.evidence,
      facts: (m) =>
        m
          ? [
              { label: 'Avg Complexity', value: m.avgCyclomaticComplexity ?? 'N/A' },
              { label: 'Max Nesting', value: m.maxNestingDepth != null ? `${m.maxNestingDepth} lvls` : 'N/A' },
              { label: 'DRY Clones', value: m.dryViolations ?? 0 },
              { label: 'Oversized Files', value: m.oversizedFiles ?? 0 }
            ]
          : []
    },
    {
      key: 'reliability',
      title: 'Crash & Error Safety',
      weight: '30% Weight',
      icon: ShieldAlert,
      accent: '#f59e0b',
      data: iso5055Health?.reliability,
      fallbackScore: projectEngineeringQuality?.reliability?.score,
      fallbackSummary: projectEngineeringQuality?.reliability?.evidence,
      facts: (m) =>
        m
          ? [
              {
                label: 'Try/Catch Coverage',
                value: m.errorHandlingCoverage != null ? `${Math.round(m.errorHandlingCoverage * 100)}%` : 'N/A'
              },
              { label: 'Test Files', value: m.testFileCount ?? 0 },
              { label: 'Assertions', value: m.assertionCount ?? 0 },
              { label: 'Test Score', value: m.testingScore != null ? `${m.testingScore}/100` : 'N/A' }
            ]
          : []
    },
    {
      key: 'security',
      title: 'Security Hygiene',
      weight: '30% Weight',
      icon: Lock,
      accent: '#10b981',
      data: iso5055Health?.security,
      fallbackScore: projectEngineeringQuality?.security?.score,
      fallbackSummary: projectEngineeringQuality?.security?.evidence,
      facts: (m) =>
        m
          ? [
              { label: 'Critical Findings', value: m.totalCritical ?? 0 },
              { label: 'High Findings', value: m.totalHigh ?? 0 },
              { label: 'Helmet Middleware', value: m.hasHelmet ? 'Present' : 'Missing' },
              { label: 'Rate Limiter', value: m.hasRateLimit ? 'Present' : 'Missing' }
            ]
          : []
    }
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-[#fafafa] tracking-tight">
            Code Health Breakdown
          </h3>
          <p className="text-xs text-[#71717a] mt-0.5">
            Measured per {standard} Automated Source Code Quality Standard
          </p>
        </div>
        {iso5055Health?.overallScore != null && (
          <div className="px-3 py-1.5 rounded-lg bg-[#111114] border border-[#27272a] text-xs font-mono text-[#a1a1aa]">
            Overall ISO Score:{' '}
            <span className="text-[#fafafa] font-semibold">{iso5055Health.overallScore}/100</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {dimensions.map((dim) => {
          const Icon = dim.icon
          const score = dim.data?.score ?? dim.fallbackScore ?? null
          const grade = dim.data?.grade || (score != null ? (score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F') : 'N/A')
          const summary =
            dim.data?.plainEnglishSummary ||
            dim.fallbackSummary ||
            'No AST measurement recorded for this dimension.'
          const issueCount = dim.data?.issueCount ?? null
          const facts = dim.facts(dim.data?.metrics)
          const gradeCls = GRADE_STYLE[grade] || GRADE_STYLE['N/A']

          return (
            <div
              key={dim.key}
              className="bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] rounded-xl p-5 flex flex-col justify-between transition-colors"
            >
              <div>
                {/* Header */}
                <div className="flex items-start justify-between gap-3 mb-4">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-[#111114] border border-[#27272a] flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" style={{ color: dim.accent }} />
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-sm font-semibold text-[#fafafa] truncate">{dim.title}</h4>
                      <span className="text-[11px] font-mono text-[#71717a]">{dim.weight}</span>
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-xs font-mono font-semibold border shrink-0 ${gradeCls}`}>
                    {grade}
                  </span>
                </div>

                {/* Score & Progress Bar */}
                <div className="flex items-baseline justify-between mb-2">
                  <span className="text-2xl font-bold text-[#fafafa] font-mono">
                    {score != null ? score : 'N/A'}
                    {score != null && <span className="text-xs font-normal text-[#71717a]"> / 100</span>}
                  </span>
                  {issueCount != null && (
                    <span className="inline-flex items-center gap-1 text-xs font-mono text-[#a1a1aa]">
                      {issueCount === 0 && <CheckCircle2 className="w-3.5 h-3.5 text-[#10b981]" />}
                      {issueCount} {issueCount === 1 ? 'issue' : 'issues'}
                    </span>
                  )}
                </div>

                <div className="h-1.5 w-full bg-[#111114] rounded-full overflow-hidden mb-4">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${score ?? 0}%`,
                      backgroundColor: getBarColor(score)
                    }}
                  />
                </div>

                {/* Plain-English Summary */}
                <p className="text-xs text-[#a1a1aa] leading-relaxed mb-4">
                  {summary}
                </p>
              </div>

              {/* Underlying Telemetry Facts */}
              {facts.length > 0 && (
                <div className="pt-3 border-t border-[#27272a] grid grid-cols-2 gap-x-4 gap-y-2">
                  {facts.map((fact) => (
                    <div key={fact.label} className="min-w-0">
                      <div className="text-[10px] text-[#71717a] uppercase tracking-wider truncate">
                        {fact.label}
                      </div>
                      <div className="text-xs font-mono font-medium text-[#fafafa] truncate mt-0.5">
                        {String(fact.value)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
