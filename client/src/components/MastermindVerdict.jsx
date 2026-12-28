/**
 * client/src/components/MastermindVerdict.jsx
 * Enterprise Executive XAI Review Panel (CodeDNA v2.0 — Anti-Glow Zinc/Slate Design)
 */
import { useState } from 'react'
import {
  Brain,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Layers,
  Copy,
  Check,
  Sparkles,
  FileCode2,
  RotateCw
} from 'lucide-react'
import { sanitizePath } from '../api/index.js'

const RISK_CONFIG = {
  // Phase 3 v2.0 canonical values
  WELL_STRUCTURED_PROJECT: {
    label: 'Well-Structured Project',
    icon: ShieldCheck,
    badgeClass: 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
  },
  MODERATE_ENGINEERING_GAPS: {
    label: 'Moderate Engineering Gaps',
    icon: AlertTriangle,
    badgeClass: 'bg-[#f59e0b]/10 border-[#f59e0b]/30 text-[#f59e0b]'
  },
  HIGH_VERIFICATION_PRIORITY: {
    label: 'High Verification Priority',
    icon: ShieldAlert,
    badgeClass: 'bg-[#ef4444]/10 border-[#ef4444]/30 text-[#ef4444]'
  },
  INCOMPLETE_EVIDENCE: {
    label: 'Incomplete Evidence',
    icon: ShieldAlert,
    badgeClass: 'bg-[#27272a] border-[#3f3f46] text-[#a1a1aa]'
  },
  STACK_OUT_OF_SCOPE: {
    label: 'Stack Out of Scope',
    icon: Layers,
    badgeClass: 'bg-[#38bdf8]/10 border-[#38bdf8]/30 text-[#38bdf8]'
  },
  // Graceful fallbacks for historical local DB reports
  AUTHENTIC_DEVELOPER_WORK: {
    label: 'Well-Structured Project',
    icon: ShieldCheck,
    badgeClass: 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
  },
  HIGH_LLM_ASSISTANCE_PROBABILITY: {
    label: 'High Verification Priority',
    icon: ShieldAlert,
    badgeClass: 'bg-[#f59e0b]/10 border-[#f59e0b]/30 text-[#f59e0b]'
  },
  TUTORIAL_BOILERPLATE_DETECTED: {
    label: 'Moderate Engineering Gaps',
    icon: AlertTriangle,
    badgeClass: 'bg-[#f59e0b]/10 border-[#f59e0b]/30 text-[#f59e0b]'
  },
  COPY_PASTE_FRAGMENTATION: {
    label: 'High Verification Priority',
    icon: ShieldAlert,
    badgeClass: 'bg-[#ef4444]/10 border-[#ef4444]/30 text-[#ef4444]'
  },
  INSUFFICIENT_EVIDENCE: {
    label: 'Incomplete Evidence',
    icon: ShieldAlert,
    badgeClass: 'bg-[#27272a] border-[#3f3f46] text-[#a1a1aa]'
  },
  MIXED_PROVENANCE: {
    label: 'Moderate Engineering Gaps',
    icon: AlertTriangle,
    badgeClass: 'bg-[#f59e0b]/10 border-[#f59e0b]/30 text-[#f59e0b]'
  }
}

const SEVERITY_BADGE = {
  critical: 'bg-[#ef4444]/10 border-[#ef4444]/30 text-[#ef4444]',
  warning: 'bg-[#f59e0b]/10 border-[#f59e0b]/30 text-[#f59e0b]',
  info: 'bg-[#38bdf8]/10 border-[#38bdf8]/30 text-[#38bdf8]'
}

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(text).catch(() => {})
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }}
      aria-label="Copy summary narrative"
      title="Copy summary narrative"
      className="p-1.5 rounded-md bg-[#18181b] border border-[#27272a] text-[#71717a] hover:text-[#fafafa] hover:border-[#3f3f46] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] transition-colors"
    >
      {copied ? <Check className="w-3.5 h-3.5 text-[#10b981]" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  )
}

export default function MastermindVerdict({ verdict, confidenceOverride = null, onRegenerate = null, regenerating = false }) {
  const [expanded, setExpanded] = useState(false)

  if (!verdict?.executiveVerdict) return null

  const { headline, summaryNarrative, confidenceScore, primaryRiskCategory } = verdict.executiveVerdict
  const risk = RISK_CONFIG[primaryRiskCategory] || RISK_CONFIG.INCOMPLETE_EVIDENCE
  const RiskIcon = risk.icon

  const displayConfidence =
    typeof confidenceOverride === 'number' ? confidenceOverride : confidenceScore
  const modelLabel =
    verdict.modelUsed && verdict.modelUsed !== 'deterministic-fallback'
      ? verdict.modelUsed
      : 'Deterministic Fallback'

  const findings = Array.isArray(verdict.architecturalFindings) ? verdict.architecturalFindings : []
  const focusAreas = Array.isArray(verdict.evaluatorFocusAreas) ? verdict.evaluatorFocusAreas : []
  const hasDetails = findings.length > 0 || focusAreas.length > 0

  const generatedAt = verdict.generatedAt
    ? new Date(verdict.generatedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    : null

  return (
    <div className="bg-[#18181b] border border-[#27272a] rounded-xl overflow-hidden">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[#27272a] bg-[#111114]">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-[#18181b] border border-[#27272a] flex items-center justify-center shrink-0">
            <Brain className="w-4 h-4 text-[#6366f1]" />
          </div>
          <span className="text-xs font-semibold text-[#fafafa] tracking-tight">
            Executive XAI Architectural Review
          </span>
          <span className="px-2 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-[10px] font-mono text-[#a1a1aa]">
            {modelLabel}
          </span>
          {generatedAt && (
            <span className="text-[11px] font-mono text-[#71717a] hidden sm:inline">
              {generatedAt}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {onRegenerate && (
            <button
              type="button"
              disabled={regenerating}
              onClick={onRegenerate}
              className="px-2.5 py-1 rounded-md bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-[11px] font-medium text-[#a1a1aa] hover:text-[#fafafa] transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RotateCw className={`w-3 h-3 ${regenerating ? 'animate-spin' : ''}`} />
              <span>{regenerating ? 'Synthesizing...' : 'Re-run XAI'}</span>
            </button>
          )}
          {hasDetails && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="px-2.5 py-1 rounded-md bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-[11px] font-medium text-[#a1a1aa] hover:text-[#fafafa] transition-colors inline-flex items-center gap-1"
            >
              <span>{expanded ? 'Hide Findings' : `Show Findings & Viva Probes (${findings.length + focusAreas.length})`}</span>
              {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
      </div>

      {/* Main Executive Summary */}
      <div className="p-5">
        <div className="flex flex-col sm:flex-row items-start gap-5">
          {/* Flat Evidence/XAI Confidence Tile */}
          <div className="w-20 h-20 rounded-xl bg-[#111114] border border-[#27272a] flex flex-col items-center justify-center shrink-0">
            <span className="text-2xl font-bold font-mono text-[#fafafa] leading-none">
              {displayConfidence != null ? displayConfidence : 'N/A'}
            </span>
            <span className="text-[10px] font-mono uppercase tracking-wider text-[#71717a] mt-1.5">
              Conf %
            </span>
          </div>

          <div className="flex-1 min-w-0 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h2 className="text-base sm:text-lg font-semibold text-[#fafafa] leading-snug">
                {headline}
              </h2>
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border shrink-0 ${risk.badgeClass}`}>
                <RiskIcon className="w-3.5 h-3.5 shrink-0" />
                {risk.label}
              </span>
            </div>

            {summaryNarrative && (
              <div className="relative group p-3.5 rounded-lg bg-[#111114] border border-[#27272a]">
                <p className="text-xs sm:text-sm text-[#a1a1aa] leading-relaxed pr-8">
                  {summaryNarrative}
                </p>
                <div className="absolute top-2.5 right-2.5 opacity-80 group-hover:opacity-100 transition-opacity">
                  <CopyButton text={summaryNarrative} />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Architectural Findings & Evaluator Viva Focus Areas */}
      {expanded && hasDetails && (
        <div className="px-5 pb-5 pt-4 border-t border-[#27272a] grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Column 1: Architectural Findings */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#fafafa] flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#38bdf8]" />
                Key Architectural Findings ({findings.length})
              </span>
            </div>
            {findings.length === 0 ? (
              <p className="text-xs text-[#71717a] bg-[#111114] border border-[#27272a] rounded-lg p-3">
                No major architectural findings recorded.
              </p>
            ) : (
              <div className="space-y-2.5">
                {findings.map((f, idx) => {
                  const sevCls = SEVERITY_BADGE[f.severity] || SEVERITY_BADGE.info
                  return (
                    <div key={idx} className="p-3.5 rounded-lg bg-[#111114] border border-[#27272a] space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#fafafa]">{f.area}</span>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase border shrink-0 ${sevCls}`}>
                          {f.severity || 'info'}
                        </span>
                      </div>
                      <p className="text-xs text-[#a1a1aa] leading-relaxed">{f.explanation}</p>
                      {f.file && (
                        <div className="flex items-center gap-1 text-[11px] font-mono text-[#71717a] pt-0.5 truncate">
                          <FileCode2 className="w-3 h-3 shrink-0" />
                          <span className="truncate">{sanitizePath(f.file)}</span>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Column 2: Evaluator Viva Focus Areas */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#fafafa] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#6366f1]" />
                Recommended Viva Probing Areas ({focusAreas.length})
              </span>
            </div>
            {focusAreas.length === 0 ? (
              <p className="text-xs text-[#71717a] bg-[#111114] border border-[#27272a] rounded-lg p-3">
                No specific oral defense focus areas recorded.
              </p>
            ) : (
              <div className="space-y-2.5">
                {focusAreas.map((area, idx) => (
                  <div key={idx} className="p-3.5 rounded-lg bg-[#111114] border border-[#27272a] space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#fafafa]">{area.topic}</span>
                      <span className="text-[10px] font-mono text-[#a5b4fc] bg-[#6366f1]/10 border border-[#6366f1]/30 px-2 py-0.5 rounded shrink-0">
                        Probe #{idx + 1}
                      </span>
                    </div>
                    <p className="text-xs text-[#a1a1aa] leading-relaxed">{area.rationale}</p>
                    {area.targetFile && (
                      <div className="flex items-center gap-1 text-[11px] font-mono text-[#71717a] pt-0.5 truncate">
                        <FileCode2 className="w-3 h-3 shrink-0" />
                        <span className="truncate">{sanitizePath(area.targetFile)}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
