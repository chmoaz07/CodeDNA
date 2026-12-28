/**
 * src/components/Dashboard/RubricSwitcher.jsx
 * Interactive Evaluator Rubric Preset & Custom Weight Switcher
 * Syncs with PATCH /api/audit/:id/rubric and confirms Ed25519 signature updates.
 */
import { useState, useEffect } from 'react'
import { Sliders, ShieldCheck, Check, AlertCircle, RotateCw } from 'lucide-react'
import { updateAuditRubric } from '../../api/index.js'

const PRESETS = [
  {
    id: 'genai_viva',
    shortLabel: 'GenAI-Era Viva',
    weightSummary: '30% Code · 70% Viva',
    title: 'GenAI-Era Viva Focus',
    codeWeight: 30,
    vivaWeight: 70,
    hint: 'Recommended: emphasizes live oral comprehension over static AI-generated code.'
  },
  {
    id: 'balanced_capstone',
    shortLabel: 'Balanced Capstone',
    weightSummary: '50% Code · 50% Viva',
    title: 'Balanced FYP Capstone',
    codeWeight: 50,
    vivaWeight: 50,
    hint: 'Equal weighting between ISO/IEC 5055 code quality and Viva defense.'
  },
  {
    id: 'code_heavy_audit',
    shortLabel: 'Audit Focus',
    weightSummary: '60% Code · 40% Viva',
    title: 'Engineering Audit Focus',
    codeWeight: 60,
    vivaWeight: 40,
    hint: 'Architecture-first weighting for production engineering review.'
  }
]

export default function RubricSwitcher({ reportId, rubricEvaluation, onRubricUpdated }) {
  const activePreset = rubricEvaluation?.preset || 'genai_viva'
  const currentCodePct = rubricEvaluation?.codeHealthWeight != null
    ? Math.round(rubricEvaluation.codeHealthWeight * 100)
    : 30

  const [selectedPreset, setSelectedPreset] = useState(activePreset)
  const [customCodePct, setCustomCodePct] = useState(currentCodePct)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [resignedBadge, setResignedBadge] = useState(false)

  useEffect(() => {
    setSelectedPreset(rubricEvaluation?.preset || 'genai_viva')
    if (rubricEvaluation?.codeHealthWeight != null) {
      setCustomCodePct(Math.round(rubricEvaluation.codeHealthWeight * 100))
    }
  }, [rubricEvaluation?.preset, rubricEvaluation?.codeHealthWeight])

  const applyRubric = async (payload) => {
    if (!reportId || saving) return
    setSaving(true)
    setError('')
    try {
      const { data } = await updateAuditRubric(reportId, payload)
      if (onRubricUpdated) {
        onRubricUpdated({
          rubricEvaluation: data.rubricEvaluation,
          auditSignature: data.auditSignature
        })
      }
      setResignedBadge(true)
      setTimeout(() => setResignedBadge(false), 3500)
    } catch (err) {
      setError(err.response?.data?.message || 'Could not update rubric weights.')
    } finally {
      setSaving(false)
    }
  }

  const handlePresetClick = (preset) => {
    setSelectedPreset(preset.id)
    setCustomCodePct(preset.codeWeight)
    applyRubric({ preset: preset.id })
  }

  const handleCustomSelect = () => {
    setSelectedPreset('custom')
  }

  const handleApplyCustom = () => {
    const codeW = Number((customCodePct / 100).toFixed(2))
    const vivaW = Number(((100 - customCodePct) / 100).toFixed(2))
    applyRubric({
      preset: 'custom',
      codeHealthWeight: codeW,
      vivaWeight: vivaW
    })
  }

  const isFinalized = rubricEvaluation?.status === 'finalized' && rubricEvaluation?.finalScore != null
  const customVivaPct = 100 - customCodePct
  const activeMeta = PRESETS.find((p) => p.id === selectedPreset)

  return (
    <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 flex flex-col justify-between h-full">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-[#111114] border border-[#27272a] flex items-center justify-center shrink-0">
              <Sliders className="w-4 h-4 text-[#6366f1]" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-[#fafafa] tracking-tight">Evaluation Rubric</h3>
              <p className="text-[11px] text-[#71717a]">Live grading split · Code Health vs. Viva</p>
            </div>
          </div>

          {resignedBadge && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#10b981]/10 text-[#10b981] border border-[#10b981]/30">
              <ShieldCheck className="w-3.5 h-3.5" /> Ed25519 Re-Signed
            </span>
          )}
        </div>

        {/* Preset Radio Cards (2-Line Clean Enterprise Layout) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {PRESETS.map((preset) => {
            const isActive = selectedPreset === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                disabled={saving}
                onClick={() => handlePresetClick(preset)}
                className={`p-3 rounded-lg border text-left transition-colors flex flex-col gap-0.5 ${
                  isActive
                    ? 'bg-[#6366f1]/15 border-[#6366f1] text-[#fafafa]'
                    : 'bg-[#111114] border-[#27272a] text-[#a1a1aa] hover:border-[#3f3f46] hover:text-[#fafafa]'
                } disabled:opacity-60`}
              >
                <span className="w-full flex items-center justify-between gap-2 text-xs font-semibold">
                  <span>{preset.shortLabel}</span>
                  {isActive && <Check className="w-3.5 h-3.5 text-[#6366f1] shrink-0" />}
                </span>
                <span className="text-[11px] font-mono text-[#a1a1aa]">{preset.weightSummary}</span>
              </button>
            )
          })}

          <button
            type="button"
            disabled={saving}
            onClick={handleCustomSelect}
            className={`p-3 rounded-lg border text-left transition-colors flex flex-col gap-0.5 ${
              selectedPreset === 'custom'
                ? 'bg-[#6366f1]/15 border-[#6366f1] text-[#fafafa]'
                : 'bg-[#111114] border-[#27272a] text-[#a1a1aa] hover:border-[#3f3f46] hover:text-[#fafafa]'
            } disabled:opacity-60`}
          >
            <span className="w-full flex items-center justify-between gap-2 text-xs font-semibold">
              <span>Custom Split</span>
              {selectedPreset === 'custom' && <Check className="w-3.5 h-3.5 text-[#6366f1] shrink-0" />}
            </span>
            <span className="text-[11px] font-mono text-[#a1a1aa]">Set weights</span>
          </button>
        </div>

        {/* Custom Split Linked Slider */}
        {selectedPreset === 'custom' ? (
          <div className="mt-4 p-3.5 rounded-lg bg-[#111114] border border-[#27272a] space-y-3">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-[#38bdf8]">Code Health: {customCodePct}%</span>
              <span className="text-[#fafafa] font-semibold">Viva Defense: {customVivaPct}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={customCodePct}
              onChange={(e) => setCustomCodePct(Number(e.target.value))}
              aria-label="Code Health Weight Percentage"
              className="w-full accent-[#6366f1] cursor-pointer"
            />
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-[#71717a]">Weights sum to 100%</span>
              <button
                type="button"
                disabled={saving}
                onClick={handleApplyCustom}
                className="px-3 py-1.5 rounded-md bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {saving && <RotateCw className="w-3 h-3 animate-spin" />}
                Apply & Re-Sign
              </button>
            </div>
          </div>
        ) : (
          <p className="mt-3 text-xs text-[#71717a] leading-relaxed">
            {activeMeta?.hint || 'Adjust weighting to inspect sensitivity across engineering quality and oral defense.'}
          </p>
        )}

        {error && (
          <div className="mt-3 p-2.5 rounded-lg bg-[#ef4444]/10 border border-[#ef4444]/30 text-xs text-[#fca5a5] flex items-center gap-2">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 text-[#ef4444]" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Live Weight & Outcome Readout */}
      <div className="mt-4 pt-3.5 border-t border-[#27272a] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="font-mono text-[#a1a1aa]">
          Active:{' '}
          <span className="text-[#fafafa]">
            {Math.round((rubricEvaluation?.codeHealthWeight ?? 0.3) * 100)}% Code
          </span>
          {' / '}
          <span className="text-[#fafafa]">
            {Math.round((rubricEvaluation?.vivaWeight ?? 0.7) * 100)}% Viva
          </span>
        </div>
        <div className="font-mono">
          {isFinalized ? (
            <span className="text-[#10b981] font-semibold">
              Final: {rubricEvaluation.finalScore}/100
            </span>
          ) : (
            <span className="text-[#f59e0b]">
              Provisional (Awaiting Viva)
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
