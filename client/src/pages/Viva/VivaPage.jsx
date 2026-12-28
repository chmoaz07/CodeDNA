/**
 * client/src/pages/Viva/VivaPage.jsx
 * CodeDNA v2.0 Hero Module: Dual-Mode Viva Desk
 *
 * Mode A: Oral Live Viva Desk (default for evaluator)
 *   - Full 10-15 categorized Question Bank (Schulte Block Model + QLCs + PRIMM/SOLO)
 *   - Plain-English context + 3-point Examiner Answer Guide + Blind Vibe-Coding Red Flag
 *   - Collapsible Read-Only Monaco snippet viewer
 *   - 1-Click SOLO Taxonomy (Levels 1-5: 15, 35, 60, 82, 96) live grading & Ed25519 sign-off
 *
 * Mode B: Candidate Written Exam Mode (evaluator-launched student exam view)
 *   - 5 balanced questions (1 per category), calm distraction-free stepper
 *   - Strict zero-leak: answer keys & red flags stripped on backend AND never rendered in DOM
 *   - Automated SOLO grading + post-submission transparent breakdown
 */
import { useEffect, useState, useCallback, useMemo } from 'react'
import { useSearchParams, useNavigate, Link } from 'react-router-dom'
import {
  GraduationCap,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
  FileCode2,
  Printer,
  RotateCw,
  Award,
  Sparkles,
  RefreshCw,
  AlertCircle,
  BookOpen,
  Lock,
  Unlock,
  X
} from 'lucide-react'
import Editor from '../../components/LocalCodeEditor'
import {
  startAssessment,
  answerQuestion,
  submitAssessment,
  submitLiveVivaGrades,
  fetchAuditById,
  fetchAuditHistory,
  exportAuditPdf,
  sanitizePath
} from '../../api/index.js'
import useAuthStore from '../../store/useAuthStore.js'
import useExamLockStore from '../../store/useExamLockStore.js'
import { SOLO_LEVEL_STYLES, getSoloLevelStyle } from '../../constants/designTokens.js'

const VIVA_CATEGORIES = [
  { key: 'all', label: 'All' },
  { key: 'system_overview', label: 'Overview' },
  { key: 'feature_flow', label: 'Flow' },
  { key: 'db_api_design', label: 'DB & API' },
  { key: 'business_logic', label: 'Logic' },
  { key: 'what_if_debugging', label: 'What-If' }
]

const SOLO_LEVELS = [
  { level: 1, label: 'Pre-structural', score: 15, desc: 'Guesses or repeats buzzwords without explaining' },
  { level: 2, label: 'Uni-structural', score: 35, desc: 'Mentions one file or term without connections' },
  { level: 3, label: 'Multi-structural', score: 60, desc: 'Lists multiple parts without cause-and-effect trace' },
  { level: 4, label: 'Relational', score: 82, desc: 'Clearly traces end-to-end UI, API, and DB reasoning' },
  { level: 5, label: 'Extended Abstract', score: 96, desc: 'Full ownership: trade-offs, failure modes, what-if changes' }
]

function scoreToSoloClient(score) {
  if (score <= 20) return SOLO_LEVELS[0]
  if (score <= 45) return SOLO_LEVELS[1]
  if (score <= 70) return SOLO_LEVELS[2]
  if (score <= 88) return SOLO_LEVELS[3]
  return SOLO_LEVELS[4]
}

function countWords(text) {
  return String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length
}

function buildFallbackSnippet(q) {
  const fn = q.targetFunction || q.functionName || 'Module'
  const file = sanitizePath(q.targetFile || q.fileName || 'Codebase')
  return `// Source reference: ${file}\n// Symbol: ${fn}\n// Inspect the repository files to trace this flow.`
}

export default function VivaPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()

  const reportId = searchParams.get('reportId')
  const requestedMode = searchParams.get('mode')
  const { user } = useAuthStore()
  const { isLocked, lockedReportId, lockExam, unlockExam } = useExamLockStore()

  // Two Evaluator-operated exam modes: Oral Live Viva Desk (default) vs Answer-Key-Free Candidate Written Exam
  const resolvedMode =
    isLocked || requestedMode === 'student_defense' ? 'student_defense' : 'professor_live'

  const [report, setReport] = useState(null)
  const [historyList, setHistoryList] = useState([])
  const [sessionId, setSessionId] = useState(null)
  const [questions, setQuestions] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Student Defense State
  const [activeIdx, setActiveIdx] = useState(0)
  const [answersMap, setAnswersMap] = useState({})
  const [savingAnswer, setSavingAnswer] = useState(false)
  const [submittingDefense, setSubmittingDefense] = useState(false)
  const [studentResult, setStudentResult] = useState(null)

  // Professor Live Desk State
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [difficultyFilter, setDifficultyFilter] = useState('all')
  const [selectedQuestionId, setSelectedQuestionId] = useState(null)
  const [showSnippet, setShowSnippet] = useState(false)
  const [ratingsMap, setRatingsMap] = useState({}) // questionId -> { soloLevel, score, notes }
  const [evaluatorNotes, setEvaluatorNotes] = useState('')
  const [finalizingLive, setFinalizingLive] = useState(false)
  const [liveSummary, setLiveSummary] = useState(null)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [printSheetOpen, setPrintSheetOpen] = useState(false)

  // Examiner Kiosk Lock Modal states
  const [lockModalOpen, setLockModalOpen] = useState(false)
  const [pinInput, setPinInput] = useState('')
  const [pinError, setPinError] = useState('')
  const [unlockModalOpen, setUnlockModalOpen] = useState(false)
  const [unlockPinInput, setUnlockPinInput] = useState('')
  const [unlockPinError, setUnlockPinError] = useState('')

  useEffect(() => {
    if (isLocked && lockedReportId && (reportId !== lockedReportId || requestedMode !== 'student_defense')) {
      setSearchParams({ reportId: lockedReportId, mode: 'student_defense' }, { replace: true })
    }
  }, [isLocked, lockedReportId, reportId, requestedMode, setSearchParams])

  useEffect(() => {
    const onEsc = () => {
      setLockModalOpen(false)
      setUnlockModalOpen(false)
      setPinError('')
      setUnlockPinError('')
    }
    window.addEventListener('app:escape', onEsc)
    return () => window.removeEventListener('app:escape', onEsc)
  }, [])

  const handleActivateLock = async (e) => {
    e.preventDefault()
    const clean = pinInput.trim()
    if (!/^\d{4}$/.test(clean)) {
      setPinError('Please enter a 4-digit numeric PIN (e.g., 2026).')
      return
    }
    await lockExam(reportId, clean)
    setLockModalOpen(false)
    setPinInput('')
    setPinError('')
  }

  const handleUnlockSubmit = async (e) => {
    e.preventDefault()
    const clean = unlockPinInput.trim()
    if (!/^\d{4}$/.test(clean)) {
      setUnlockPinError('Please enter the 4-digit numeric Examiner PIN.')
      return
    }
    const ok = await unlockExam(clean)
    if (!ok) {
      setUnlockPinError('Invalid PIN. Access remains locked.')
      return
    }
    setUnlockModalOpen(false)
    setUnlockPinInput('')
    setUnlockPinError('')
  }

  const renderKioskModals = () => (
    <>
      {lockModalOpen && (
        <div
          id="modal-lock-kiosk"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          onClick={() => setLockModalOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-[#18181b] border border-[#27272a] rounded-xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2.5 border-b border-[#27272a]">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#f59e0b]" />
                <h2 className="text-sm font-semibold text-[#fafafa]">Activate Exam Kiosk Lock</h2>
              </div>
              <button
                type="button"
                aria-label="Close lock modal"
                onClick={() => setLockModalOpen(false)}
                className="p-1 rounded-md text-[#71717a] hover:text-[#fafafa]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#a1a1aa] leading-relaxed">
              Hides workspace navigation and Examiner Answer Guides while the candidate completes their written defense on this device.
            </p>
            <form onSubmit={handleActivateLock} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#fafafa] mb-1.5">
                  Set 4-Digit Session PIN
                </label>
                <input
                  id="input-lock-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  autoFocus
                  placeholder="4 digits (e.g., 2026)"
                  value={pinInput}
                  onChange={(e) => {
                    setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))
                    setPinError('')
                  }}
                  className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3.5 py-2.5 text-sm font-mono tracking-[0.35em] text-[#fafafa] placeholder:tracking-normal placeholder-[#71717a] focus:outline-none focus:border-[#6366f1]"
                />
              </div>
              {pinError && (
                <div className="p-2.5 rounded-lg bg-[#f43f5e]/10 border border-[#f43f5e]/30 text-xs text-[#fda4af]">
                  {pinError}
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setLockModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg bg-[#111114] border border-[#27272a] text-xs font-medium text-[#a1a1aa]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  id="btn-activate-exam-lock"
                  className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5" /> Activate Exam Lock
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {unlockModalOpen && (
        <div
          id="modal-unlock-kiosk"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          onClick={() => setUnlockModalOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-[#18181b] border border-[#27272a] rounded-xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2.5 border-b border-[#27272a]">
              <div className="flex items-center gap-2">
                <Unlock className="w-4 h-4 text-[#6366f1]" />
                <h2 className="text-sm font-semibold text-[#fafafa]">Examiner PIN Required</h2>
              </div>
              <button
                type="button"
                aria-label="Close unlock modal"
                onClick={() => setUnlockModalOpen(false)}
                className="p-1 rounded-md text-[#71717a] hover:text-[#fafafa]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#a1a1aa]">
              Enter the 4-digit session PIN set by the examiner to restore full workspace controls.
            </p>
            <form onSubmit={handleUnlockSubmit} className="space-y-3">
              <div>
                <input
                  id="input-unlock-pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  autoFocus
                  placeholder="Enter 4-digit PIN"
                  value={unlockPinInput}
                  onChange={(e) => {
                    setUnlockPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))
                    setUnlockPinError('')
                  }}
                  className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3.5 py-2.5 text-sm font-mono tracking-[0.35em] text-[#fafafa] placeholder:tracking-normal placeholder-[#71717a] focus:outline-none focus:border-[#6366f1]"
                />
              </div>
              {unlockPinError && (
                <div
                  id="unlock-pin-error"
                  className="p-2.5 rounded-lg bg-[#f43f5e]/10 border border-[#f43f5e]/30 text-xs text-[#fda4af]"
                >
                  {unlockPinError}
                </div>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setUnlockModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg bg-[#111114] border border-[#27272a] text-xs font-medium text-[#a1a1aa]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  id="btn-confirm-unlock-pin"
                  className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Unlock className="w-3.5 h-3.5" /> Unlock Workspace
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  )

  // Pick-report view when /viva has no reportId
  useEffect(() => {
    if (reportId) return
    setLoading(true)
    fetchAuditHistory()
      .then(({ data }) => {
        setHistoryList(
          (data.reports || []).filter(
            (r) =>
              r.status === 'completed' &&
              r.rubricEvaluation?.status !== 'out_of_scope' &&
              r.mastermindVerdict?.executiveVerdict?.primaryRiskCategory !== 'STACK_OUT_OF_SCOPE'
          )
        )
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [reportId])

  const loadSession = useCallback(
    async (forceReset = false) => {
      if (!reportId) return
      setLoading(true)
      setError('')

      try {
        const auditRes = await fetchAuditById(reportId)
        const rep = auditRes.data?.report || null
        setReport(rep)

        const isOos =
          rep?.rubricEvaluation?.status === 'out_of_scope' ||
          rep?.mastermindVerdict?.executiveVerdict?.primaryRiskCategory === 'STACK_OUT_OF_SCOPE'

        if (isOos) {
          setQuestions([])
          setSessionId(null)
          return
        }

        const sessRes = await startAssessment(reportId, {
          mode: resolvedMode,
          questionCount: resolvedMode === 'student_defense' ? 5 : 15,
          forceReset
        })

        const sess = sessRes.data || null
        setSessionId(sess?.sessionId || null)
        const qs = Array.isArray(sess?.questions) ? sess.questions : []
        setQuestions(qs)

        if (qs.length > 0) {
          setSelectedQuestionId(qs[0].id)
          setActiveIdx(0)
        }

        if (forceReset) {
          setAnswersMap({})
          setRatingsMap({})
          setStudentResult(null)
          setLiveSummary(null)
          setEvaluatorNotes('')
        } else {
          // Restore saved answers / ratings if session already has progress or scores
          const aMap = {}
          const rMap = {}
          ;(sess?.responses || []).forEach((r) => {
            if (r.questionId) {
              aMap[r.questionId] = r.answer || ''
              if (r.soloLevel) {
                rMap[r.questionId] = {
                  soloLevel: r.soloLevel,
                  score: r.evaluatorScore ?? SOLO_LEVELS[r.soloLevel - 1]?.score ?? 60,
                  notes: r.evaluatorFeedback || ''
                }
              }
            }
          })
          setAnswersMap(aMap)
          setRatingsMap(rMap)

          if (sess?.status === 'scored' && sess?.finalRubric) {
            if (resolvedMode === 'professor_live') {
              setEvaluatorNotes(sess.finalRubric.evaluatorNotes || '')
              setLiveSummary({
                rubricEvaluation: rep?.rubricEvaluation || null,
                evidenceConfidence: rep?.evidenceConfidence || null,
                auditSignature: rep?.auditSignature || null,
                finalRubric: sess.finalRubric
              })
            } else {
              setStudentResult({
                evaluation: {
                  ...sess.finalRubric,
                  results: sess.responses || []
                },
                rubricEvaluation: rep?.rubricEvaluation || null
              })
            }
          } else {
            setStudentResult(null)
            setLiveSummary(null)
          }
        }
      } catch (err) {
        setError(err.response?.data?.message || 'Unable to initialize Viva assessment session.')
      } finally {
        setLoading(false)
      }
    },
    [reportId, resolvedMode]
  )

  useEffect(() => {
    if (reportId) loadSession(false)
  }, [reportId, loadSession])

  // Computed filters & stats for Professor Live Mode
  const categoryCounts = useMemo(() => {
    const counts = { all: questions.length }
    questions.forEach((q) => {
      const cat = q.category || 'system_overview'
      counts[cat] = (counts[cat] || 0) + 1
    })
    return counts
  }, [questions])

  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      const catOk = categoryFilter === 'all' || q.category === categoryFilter
      const diffOk = difficultyFilter === 'all' || (q.difficulty || 'intermediate') === difficultyFilter
      return catOk && diffOk
    })
  }, [questions, categoryFilter, difficultyFilter])

  const activeLiveQuestion = useMemo(() => {
    return (
      filteredQuestions.find((q) => q.id === selectedQuestionId) ||
      filteredQuestions[0] ||
      questions[0] ||
      null
    )
  }, [filteredQuestions, selectedQuestionId, questions])

  const liveGradingStats = useMemo(() => {
    const entries = Object.values(ratingsMap)
    if (entries.length === 0) return { count: 0, avgScore: null, solo: null }
    const avg = Math.round(entries.reduce((s, r) => s + Number(r.score || 0), 0) / entries.length)
    return {
      count: entries.length,
      avgScore: avg,
      solo: scoreToSoloClient(avg)
    }
  }, [ratingsMap])

  const handleSelectSoloLevel = useCallback((questionId, levelObj) => {
    setRatingsMap((prev) => ({
      ...prev,
      [questionId]: {
        soloLevel: levelObj.level,
        score: levelObj.score,
        notes: prev[questionId]?.notes || ''
      }
    }))
  }, [])

  // Professor Live Mode keyboard shortcuts (1-5 assign SOLO L1-L5, ArrowUp/Down or j/k switch questions)
  useEffect(() => {
    if (resolvedMode !== 'professor_live' || liveSummary || loading) return

    const onKeyDown = (e) => {
      if (e.key === 'Escape' && printSheetOpen) {
        setPrintSheetOpen(false)
        return
      }
      if (printSheetOpen) return
      const tag = document.activeElement?.tagName
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || e.ctrlKey || e.metaKey || e.altKey) {
        return
      }

      if (/^[1-5]$/.test(e.key) && activeLiveQuestion) {
        const lvlObj = SOLO_LEVELS[Number(e.key) - 1]
        if (lvlObj) {
          e.preventDefault()
          handleSelectSoloLevel(activeLiveQuestion.id, lvlObj)
        }
        return
      }

      if ((e.key === 'ArrowDown' || e.key.toLowerCase() === 'j') && filteredQuestions.length > 0) {
        e.preventDefault()
        const currIdx = filteredQuestions.findIndex((q) => q.id === activeLiveQuestion?.id)
        const nextIdx = currIdx < 0 ? 0 : Math.min(filteredQuestions.length - 1, currIdx + 1)
        setSelectedQuestionId(filteredQuestions[nextIdx].id)
        setShowSnippet(false)
        return
      }

      if ((e.key === 'ArrowUp' || e.key.toLowerCase() === 'k') && filteredQuestions.length > 0) {
        e.preventDefault()
        const currIdx = filteredQuestions.findIndex((q) => q.id === activeLiveQuestion?.id)
        const prevIdx = currIdx <= 0 ? 0 : currIdx - 1
        setSelectedQuestionId(filteredQuestions[prevIdx].id)
        setShowSnippet(false)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    resolvedMode,
    liveSummary,
    loading,
    printSheetOpen,
    activeLiveQuestion,
    filteredQuestions,
    handleSelectSoloLevel
  ])

  const handleFinalizeLive = async () => {
    if (!sessionId || finalizingLive) return
    const ratings = Object.entries(ratingsMap).map(([questionId, val]) => ({
      questionId,
      soloLevel: val.soloLevel,
      score: Number(val.score),
      notes: val.notes || undefined
    }))

    if (ratings.length === 0) {
      setError('Rate at least one question on the SOLO scale before finalizing.')
      return
    }

    setFinalizingLive(true)
    setError('')
    try {
      const { data } = await submitLiveVivaGrades(sessionId, {
        ratings,
        evaluatorNotes
      })
      setLiveSummary({
        rubricEvaluation: data.rubricEvaluation,
        evidenceConfidence: data.evidenceConfidence,
        auditSignature: data.auditSignature,
        finalRubric: data.session?.finalRubric || null
      })
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to finalize SOLO grades.')
    } finally {
      setFinalizingLive(false)
    }
  }

  const handleStudentNavigate = async (nextIdx) => {
    const currentQ = questions[activeIdx]
    if (currentQ && sessionId && answersMap[currentQ.id] !== undefined) {
      setSavingAnswer(true)
      try {
        await answerQuestion(sessionId, currentQ.id, answersMap[currentQ.id] || '')
      } catch {
        // non-blocking autosave
      } finally {
        setSavingAnswer(false)
      }
    }
    setActiveIdx(nextIdx)
  }

  const handleStudentSubmit = async () => {
    if (!sessionId || submittingDefense) return
    setSubmittingDefense(true)
    setError('')
    try {
      const currentQ = questions[activeIdx]
      if (currentQ) {
        await answerQuestion(sessionId, currentQ.id, answersMap[currentQ.id] || '')
      }
      const { data } = await submitAssessment(sessionId)
      let latestRubric = null
      try {
        const repRes = await fetchAuditById(reportId)
        latestRubric = repRes.data?.report?.rubricEvaluation || null
      } catch {
        latestRubric = null
      }
      setStudentResult({
        evaluation: data.evaluation,
        session: data.session,
        rubricEvaluation: latestRubric
      })
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to submit Viva defense.')
    } finally {
      setSubmittingDefense(false)
    }
  }

  const handleDownloadPdf = async () => {
    if (!reportId || exportingPdf) return
    setExportingPdf(true)
    try {
      const res = await exportAuditPdf(reportId)
      const blob = new Blob([res.data], { type: 'application/pdf' })
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `CodeDNA-Evaluation-${(report?.submissionName || 'Report').replace(/[^a-zA-Z0-9_-]/g, '-')}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)
    } catch {
      window.open(`/print/${reportId}`, '_blank', 'noopener,noreferrer')
    } finally {
      setExportingPdf(false)
    }
  }

  // ── Empty / Choose Report State (when /viva visited without reportId) ──
  if (!reportId) {
    return (
      <div className="max-w-3xl mx-auto py-8 space-y-6">
        <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#111114] border border-[#27272a] flex items-center justify-center">
              <GraduationCap className="w-5 h-5 text-[#6366f1]" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-[#fafafa]">
                Evaluator Viva Desk
              </h1>
              <p className="text-xs text-[#71717a]">
                Select a completed audit submission to launch Oral Live Viva or Candidate Written Exam Mode.
              </p>
            </div>
          </div>

          {loading ? (
            <div className="py-10 flex justify-center">
              <RotateCw className="w-5 h-5 animate-spin text-[#6366f1]" />
            </div>
          ) : historyList.length === 0 ? (
            <div className="p-6 rounded-lg bg-[#111114] border border-[#27272a] text-center space-y-3">
              <p className="text-sm text-[#a1a1aa]">No completed audits available for Viva yet.</p>
              <button
                type="button"
                onClick={() => navigate('/upload')}
                className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium"
              >
                Submit a Project Archive
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#27272a] border border-[#27272a] rounded-lg bg-[#111114]">
              {historyList.map((item) => (
                <div key={item._id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#fafafa] truncate">
                      {item.submissionName}
                    </div>
                    <div className="text-xs font-mono text-[#71717a] mt-0.5">
                      {item.projectBlueprint?.stackProfile?.frameworkType || 'Full-Stack-JS'}
                      {item.user?.name ? ` · ${item.user.name}` : ''}
                      {` · ISO Health: ${item.iso5055Health?.overallScore ?? 'N/A'}`}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setSearchParams({
                          reportId: item._id,
                          mode: 'professor_live'
                        })
                      }
                      className="px-3.5 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium transition-colors inline-flex items-center gap-1.5"
                    >
                      <span>Oral Live Viva</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSearchParams({
                          reportId: item._id,
                          mode: 'student_defense'
                        })
                      }
                      className="px-3 py-2 rounded-lg bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-[#fafafa] text-xs font-medium transition-colors"
                    >
                      Written Exam Mode
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[65vh] gap-3">
        <RotateCw className="w-6 h-6 animate-spin text-[#6366f1]" />
        <p className="text-xs font-mono text-[#a1a1aa]">
          Loading {resolvedMode === 'professor_live' ? 'Professor Live Question Bank' : '5-Category Defense Session'}...
        </p>
      </div>
    )
  }

  const isOutOfScope =
    report?.rubricEvaluation?.status === 'out_of_scope' ||
    report?.mastermindVerdict?.executiveVerdict?.primaryRiskCategory === 'STACK_OUT_OF_SCOPE'

  if (isOutOfScope) {
    return (
      <div className="max-w-xl mx-auto py-14">
        <div className="bg-[#18181b] border border-amber-500/35 rounded-xl p-6 text-center space-y-4">
          <div className="w-11 h-11 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-5 h-5 text-amber-400" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-[#fafafa]">Viva Defense Unavailable for Out-of-Scope Stacks</h2>
            <p className="text-xs text-[#a1a1aa] leading-relaxed">
              &ldquo;{report?.submissionName}&rdquo; was flagged as non-MERN/MEAN ({report?.mastermindVerdict?.executiveVerdict?.primaryRiskCategory || 'STACK_OUT_OF_SCOPE'}). Oral Viva exams apply only to supported JavaScript/TypeScript repositories.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate(`/dashboard?reportId=${reportId}`)}
            className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Return to Dashboard
          </button>
        </div>
      </div>
    )
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // MODE A: PROFESSOR LIVE VIVA DESK
  // ═══════════════════════════════════════════════════════════════════════════
  if (resolvedMode === 'professor_live') {
    if (liveSummary) {
      const rubric = liveSummary.rubricEvaluation || {}
      const fr = liveSummary.finalRubric || {}
      const conf = liveSummary.evidenceConfidence || {}
      const catBreak = fr.categoryBreakdown || {}

      return (
        <div className="max-w-4xl mx-auto py-6 space-y-6">
          <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#27272a] pb-5">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#10b981]/10 border border-[#10b981]/30 text-[#10b981] text-xs font-medium">
                  <ShieldCheck className="w-3.5 h-3.5" /> Live Oral Evaluation Finalized & Signed
                </div>
                <h1 className="text-xl font-semibold text-[#fafafa] pt-1">
                  {report?.submissionName || 'Evaluation Finalized'}
                </h1>
                <p className="text-xs text-[#71717a] font-mono">
                  Professor Live SOLO Grading Complete
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => navigate(`/dashboard?reportId=${reportId}`)}
                  className="px-3.5 py-2 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#fafafa]"
                >
                  Return to Dashboard
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={handleDownloadPdf}
                  className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{exportingPdf ? 'Generating...' : 'Export Official PDF'}</span>
                </button>
              </div>
            </div>

            {/* Key Finalized Metrics */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <div className="p-4 rounded-lg bg-[#6366f1]/10 border border-[#6366f1]/35">
                <div className="text-xs text-[#a1a1aa]">Composite Final Grade</div>
                <div className="text-2xl font-bold font-mono text-[#fafafa] mt-1">
                  {rubric.finalScore ?? fr.overallScore ?? 'N/A'}
                  <span className="text-xs font-normal text-[#a1a1aa]">/100</span>
                </div>
              </div>
              <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a]">
                <div className="text-xs text-[#71717a]">Live Viva Average</div>
                <div className="text-2xl font-bold font-mono text-[#fafafa] mt-1">
                  {fr.overallScore ?? rubric.vivaScore ?? 'N/A'}
                  <span className="text-xs font-normal text-[#71717a]">/100</span>
                </div>
              </div>
              <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a]">
                <div className="text-xs text-[#71717a]">SOLO Level</div>
                <div className="text-sm font-semibold text-[#fafafa] mt-2">
                  L{fr.soloLevel} · {fr.soloLabel}
                </div>
              </div>
              <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a]">
                <div className="text-xs text-[#71717a]">Evidence Confidence</div>
                <div className="text-2xl font-bold font-mono text-[#10b981] mt-1">
                  {conf.score ?? report?.evidenceConfidence?.score ?? 'N/A'}%
                </div>
              </div>
            </div>

            {Object.keys(catBreak).length > 0 && (
              <div className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#a1a1aa]">
                  Category SOLO Performance
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {Object.entries(catBreak).map(([catKey, val]) => {
                    const label = VIVA_CATEGORIES.find((c) => c.key === catKey)?.label || catKey
                    return (
                      <div key={catKey} className="p-3 rounded-lg bg-[#111114] border border-[#27272a] flex items-center justify-between text-xs">
                        <span className="text-[#fafafa] font-medium">{label}</span>
                        <span className="font-mono font-semibold text-[#fafafa]">{val}/100</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {liveSummary.auditSignature && (
              <div className="p-3.5 rounded-lg bg-[#111114] border border-[#27272a] text-xs font-mono text-[#71717a] flex items-center justify-between gap-3">
                <span>Ed25519 Audit Seal Updated</span>
                <span className="text-[#a5b4fc] truncate">{liveSummary.auditSignature}</span>
              </div>
            )}

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => loadSession(true)}
                className="text-xs text-[#a1a1aa] hover:text-[#fafafa] inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Start New Live Re-Examination
              </button>
            </div>
          </div>
        </div>
      )
    }

    // Printable Examiner Sheet Mode
    if (printSheetOpen) {
      return (
        <div className="min-h-screen bg-slate-100 py-6 px-4 text-slate-900">
          <style>{`
            @media print {
              html, body { background: #ffffff !important; color: #0f172a !important; }
              .no-print { display: none !important; }
              #examiner-print-sheet { box-shadow: none !important; border: none !important; padding: 0 !important; margin: 0 !important; max-width: 100% !important; }
            }
          `}</style>
          <div className="no-print max-w-4xl mx-auto mb-4 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setPrintSheetOpen(false)}
              className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Interactive Desk
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" /> Print / Save Examiner Sheet
            </button>
          </div>

          <div
            id="examiner-print-sheet"
            className="max-w-4xl mx-auto bg-white border border-slate-300 rounded-xl p-8 space-y-6 shadow-sm"
          >
            <div className="border-b-2 border-slate-900 pb-4 flex flex-wrap justify-between items-start gap-4">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-widest text-slate-500">
                  Confidential Examiner Reference · CodeDNA v2.0
                </div>
                <h1 className="text-lg font-bold text-slate-900 mt-1">
                  Oral Viva Examiner Sheet &amp; Answer Guide
                </h1>
                <p className="text-xs text-slate-600 mt-0.5">
                  Project: {report?.submissionName || 'Evaluation'} · {questions.length} Categorized Questions
                </p>
              </div>
              <div className="text-right text-[10px] font-mono text-slate-600">
                <div>SOLO Scale: L1(15) · L2(35) · L3(60) · L4(82) · L5(96)</div>
                <div className="mt-1">Examiner: {user?.name || 'FYP Panel'}</div>
              </div>
            </div>

            <div className="space-y-4">
              {questions.map((q, idx) => (
                <div
                  key={q.id}
                  className="border border-slate-300 rounded-lg p-4 space-y-2.5 break-inside-avoid"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                    <span className="font-bold text-slate-900">
                      Q{idx + 1}. [{q.categoryLabel || q.category}] ({q.difficulty || 'intermediate'})
                    </span>
                    <span className="text-slate-600">
                      {sanitizePath(q.targetFile || q.fileName)} &gt; {q.targetFunction || q.functionName}
                    </span>
                  </div>

                  <p className="text-sm font-semibold text-slate-900 leading-snug">{q.question}</p>

                  {q.plainEnglishContext && (
                    <p className="text-xs text-slate-600">
                      <strong>Context:</strong> {q.plainEnglishContext}
                    </p>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="bg-emerald-50 border border-emerald-200 rounded p-2.5">
                      <div className="font-semibold text-emerald-900 mb-1">Answer Guide Points</div>
                      <ul className="list-disc pl-4 space-y-0.5 text-slate-800">
                        {(q.expectedAnswerGuide || []).map((pt, pIdx) => (
                          <li key={pIdx}>{pt}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="bg-rose-50 border border-rose-200 rounded p-2.5">
                      <div className="font-semibold text-rose-900 mb-1">Blind Vibe-Coding Red Flag</div>
                      <p className="text-slate-800">{q.redFlagIndicator || 'Generic buzzword response'}</p>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-700">
                    <div className="flex flex-wrap gap-3">
                      {SOLO_LEVELS.map((l) => (
                        <span key={l.level}>[ ] L{l.level} ({l.score})</span>
                      ))}
                    </div>
                    <span>Notes: __________________________</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )
    }

    const activeRating = activeLiveQuestion ? ratingsMap[activeLiveQuestion.id] : null

    return (
      <div className="space-y-5 pb-16">
        {/* Top Bar */}
        <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              <button
                type="button"
                onClick={() => navigate(`/dashboard?reportId=${reportId}`)}
                className="text-xs text-[#a1a1aa] hover:text-[#fafafa] inline-flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Dashboard
              </button>
              <span className="text-[#3f3f46]">·</span>
              <div className="inline-flex items-center p-0.5 rounded-lg bg-[#111114] border border-[#27272a]">
                <button
                  type="button"
                  id="viva-mode-oral"
                  onClick={() => setSearchParams({ reportId, mode: 'professor_live' })}
                  className="px-2.5 py-1 rounded-md bg-[#6366f1]/20 text-[#a5b4fc] text-[11px] font-medium"
                >
                  Oral Live Viva Desk
                </button>
                <button
                  type="button"
                  id="viva-mode-written"
                  onClick={() => setSearchParams({ reportId, mode: 'student_defense' })}
                  className="px-2.5 py-1 rounded-md text-[#71717a] hover:text-[#fafafa] text-[11px] font-medium transition-colors"
                >
                  Candidate Written Exam
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold text-[#fafafa] truncate">
                {report?.submissionName || 'Oral Examination'}
              </h1>
              {(report?.candidateInfo?.name || report?.candidateInfo?.regNo) && (
                <span className="text-xs font-mono text-[#71717a]">
                  · {report.candidateInfo?.name || 'Candidate'}
                  {report.candidateInfo?.regNo ? ` (${report.candidateInfo.regNo})` : ''}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="px-3 py-2 rounded-lg bg-[#111114] border border-[#27272a] text-xs font-mono text-[#a1a1aa]">
              Graded:{' '}
              <span className="text-[#fafafa] font-semibold">
                {liveGradingStats.count} of {questions.length}
              </span>
            </div>

            {liveGradingStats.avgScore != null && (
              <div className="px-3 py-2 rounded-lg bg-[#111114] border border-[#27272a] text-xs font-mono flex items-center gap-2">
                <span className="text-[#fafafa] font-semibold">{liveGradingStats.avgScore}/100</span>
                <span className={`px-1.5 py-0.5 rounded text-[10px] border ${getSoloLevelStyle(liveGradingStats.solo.level).pillClass}`}>
                  L{liveGradingStats.solo.level} · {liveGradingStats.solo.label}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => setPrintSheetOpen(true)}
              aria-label="Print Examiner Sheet"
              className="px-3 py-2 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#fafafa] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] inline-flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5 text-[#a1a1aa]" />
              <span>Print Examiner Sheet</span>
            </button>

            <button
              type="button"
              disabled={finalizingLive || liveGradingStats.count === 0}
              onClick={handleFinalizeLive}
              className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] transition-colors disabled:opacity-50 inline-flex items-center gap-2"
            >
              {finalizingLive ? <RotateCw className="w-3.5 h-3.5 animate-spin" /> : <Award className="w-4 h-4" />}
              <span>Finalize & Sign Evaluation</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3.5 rounded-lg bg-[#ef4444]/10 border border-[#ef4444]/30 text-xs text-[#fca5a5] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-[#ef4444]" />
            <span>{error}</span>
          </div>
        )}

        {/* Category & Difficulty Single-Row Balanced Filter Bar */}
        <div className="bg-[#18181b] border border-[#27272a] rounded-xl px-4 py-3 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {VIVA_CATEGORIES.map((cat) => {
              const active = categoryFilter === cat.key
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setCategoryFilter(cat.key)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#6366f1]/15 border-[#6366f1] text-[#fafafa]'
                      : 'bg-[#111114] border-[#27272a] text-[#a1a1aa] hover:text-[#fafafa] hover:border-[#3f3f46]'
                  }`}
                >
                  {cat.label}{' '}
                  <span className="font-mono text-[11px] opacity-75">
                    ({categoryCounts[cat.key] || 0})
                  </span>
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[11px] text-[#71717a] mr-1">Difficulty:</span>
            {['all', 'basic', 'intermediate', 'applied'].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDifficultyFilter(d)}
                className={`px-2.5 py-1 rounded-md text-xs capitalize border transition-colors whitespace-nowrap ${
                  difficultyFilter === d
                    ? 'bg-[#27272a] border-[#3f3f46] text-[#fafafa]'
                    : 'bg-[#111114] border-[#27272a] text-[#71717a] hover:text-[#fafafa]'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
        </div>

        {/* Split-Pane Examiner Workspace (4 cols list / 8 cols active examiner card) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Rail: Scrollable Question Bank */}
          <div className="lg:col-span-4 bg-[#18181b] border border-[#27272a] rounded-xl overflow-hidden flex flex-col max-h-[720px]">
            <div className="px-4 py-3 border-b border-[#27272a] bg-[#111114] flex items-center justify-between text-xs">
              <span className="font-semibold text-[#fafafa]">Question Bank</span>
              <span className="font-mono text-[#71717a]">{filteredQuestions.length} shown</span>
            </div>

            <div className="overflow-y-auto custom-scrollbar divide-y divide-[#27272a]">
              {filteredQuestions.map((q, idx) => {
                const rating = ratingsMap[q.id]
                const isSelected = activeLiveQuestion?.id === q.id
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      setSelectedQuestionId(q.id)
                      setShowSnippet(false)
                    }}
                    className={`w-full text-left p-4 transition-colors space-y-1.5 ${
                      isSelected ? 'bg-[#6366f1]/10' : 'hover:bg-[#111114]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-[#a5b4fc]">
                        Q{idx + 1} · {q.categoryLabel || q.category}
                      </span>
                      {rating ? (
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono border shrink-0 ${getSoloLevelStyle(rating.soloLevel).pillClass}`}>
                          L{rating.soloLevel} · {rating.score}
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#111114] border border-[#27272a] text-[#71717a] capitalize shrink-0">
                          {q.difficulty || 'intermediate'}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-medium text-[#fafafa] line-clamp-2 leading-relaxed">
                      {q.question}
                    </p>
                    <div className="text-[11px] font-mono text-[#71717a] truncate">
                      {sanitizePath(q.targetFile || q.fileName)} · {q.targetFunction || q.functionName}
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Right Panel: Active Examiner Verification Guide & 1-Click SOLO Grading */}
          <div className="lg:col-span-8 space-y-5">
            {activeLiveQuestion ? (
              <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-6 space-y-5">
                {/* Meta Badges */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded-md bg-[#111114] border border-[#27272a] text-xs font-medium text-[#fafafa]">
                      {activeLiveQuestion.categoryLabel || activeLiveQuestion.category}
                    </span>
                    {activeLiveQuestion.academicBasis && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#111114] border border-[#27272a] text-[11px] text-[#a1a1aa]">
                        <BookOpen className="w-3 h-3 text-[#6366f1]" />
                        {activeLiveQuestion.academicBasis}
                      </span>
                    )}
                  </div>
                  <span className="px-2.5 py-1 rounded-md bg-[#111114] border border-[#27272a] text-[11px] font-mono capitalize text-[#38bdf8]">
                    {activeLiveQuestion.difficulty || 'intermediate'}
                  </span>
                </div>

                {/* Question to Ask Student */}
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-[#71717a] mb-1.5">
                    Question to Ask Student
                  </div>
                  <h2 className="text-lg sm:text-xl font-semibold text-[#fafafa] leading-snug">
                    {activeLiveQuestion.question}
                  </h2>
                </div>

                {/* Plain-English Context Box */}
                {activeLiveQuestion.plainEnglishContext && (
                  <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a] space-y-1">
                    <div className="text-[11px] font-medium uppercase tracking-wider text-[#38bdf8]">
                      Plain-English Architecture Context
                    </div>
                    <p className="text-xs sm:text-sm text-[#a1a1aa] leading-relaxed">
                      {activeLiveQuestion.plainEnglishContext}
                    </p>
                  </div>
                )}

                {/* 2-Column Examiner Guide: Answer Points vs Blind Vibe-Coding Red Flag */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 rounded-lg bg-[#10b981]/5 border border-[#10b981]/30 space-y-2.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#10b981]">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>What a Genuine Author Should Mention</span>
                    </div>
                    <ul className="space-y-1.5 text-xs text-[#fafafa] list-disc pl-4 leading-relaxed">
                      {(activeLiveQuestion.expectedAnswerGuide || []).map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-4 rounded-lg bg-[#ef4444]/5 border border-[#ef4444]/30 space-y-2.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#ef4444]">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>Blind Vibe-Coding Red Flag</span>
                    </div>
                    <p className="text-xs text-[#fca5a5] leading-relaxed">
                      {activeLiveQuestion.redFlagIndicator || 'Candidate deflects with generic buzzwords without referencing real files or control flow.'}
                    </p>
                  </div>
                </div>

                {/* Collapsible Source Code Evidence */}
                <div className="border border-[#27272a] rounded-lg overflow-hidden bg-[#111114]">
                  <button
                    type="button"
                    onClick={() => setShowSnippet((v) => !v)}
                    className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-mono text-[#a1a1aa] hover:text-[#fafafa] transition-colors"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <FileCode2 className="w-4 h-4 text-[#6366f1] shrink-0" />
                      <span className="truncate">
                        {sanitizePath(activeLiveQuestion.targetFile || activeLiveQuestion.fileName)} &gt;{' '}
                        {activeLiveQuestion.targetFunction || activeLiveQuestion.functionName}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 shrink-0 text-[11px]">
                      {showSnippet ? 'Hide Source' : 'Inspect Source'}
                      {showSnippet ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </span>
                  </button>

                  {showSnippet && (
                    <div className="h-[260px] border-t border-[#27272a]">
                      <Editor
                        height="100%"
                        language="javascript"
                        theme="vs-dark"
                        value={activeLiveQuestion.codeSnippet || buildFallbackSnippet(activeLiveQuestion)}
                        options={{
                          readOnly: true,
                          minimap: { enabled: false },
                          fontSize: 12,
                          fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                          scrollBeyondLastLine: false
                        }}
                      />
                    </div>
                  )}
                </div>

                {/* 1-Click SOLO Taxonomy Live Grading Bar */}
                <div className="pt-4 border-t border-[#27272a] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-xs font-semibold text-[#fafafa]">
                        1-Click SOLO Taxonomy Live Grading
                      </span>
                      <span className="text-[11px] font-mono text-[#71717a] hidden sm:inline">
                        Keys: 1–5 SOLO Level · ↑/↓ Switch Question
                      </span>
                    </div>
                    {activeRating && (
                      <span className="text-xs font-mono text-[#10b981]">
                        Recorded: L{activeRating.soloLevel} · {activeRating.score}/100
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {SOLO_LEVELS.map((lvl) => {
                      const isPicked = activeRating?.soloLevel === lvl.level
                      const soloStyle = SOLO_LEVEL_STYLES[lvl.level] || SOLO_LEVEL_STYLES[3]
                      return (
                        <button
                          key={lvl.level}
                          type="button"
                          onClick={() => handleSelectSoloLevel(activeLiveQuestion.id, lvl)}
                          title={lvl.desc}
                          className={`relative overflow-hidden p-2.5 pt-3 rounded-lg border text-left transition-colors ${
                            isPicked
                              ? soloStyle.activeClass
                              : 'bg-[#111114] border-[#27272a] text-[#a1a1aa] hover:border-[#3f3f46] hover:text-[#fafafa]'
                          }`}
                        >
                          <span
                            className={`absolute inset-x-0 top-0 h-[3px] ${soloStyle.accentClass} ${
                              isPicked ? 'opacity-100' : 'opacity-45'
                            }`}
                          />
                          <div className="text-xs font-mono font-semibold flex items-center justify-between gap-1">
                            <span>L{lvl.level} ({lvl.score})</span>
                          </div>
                          <div className="text-[11px] truncate mt-0.5">{lvl.label}</div>
                        </button>
                      )
                    })}
                  </div>

                  {activeRating && (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1">
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] text-[#71717a] mb-1">Fine-tune Score (0–100)</label>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={activeRating.score}
                          onChange={(e) => {
                            const val = Math.max(0, Math.min(100, Number(e.target.value) || 0))
                            setRatingsMap((prev) => ({
                              ...prev,
                              [activeLiveQuestion.id]: {
                                ...prev[activeLiveQuestion.id],
                                score: val
                              }
                            }))
                          }}
                          className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3 py-1.5 text-xs font-mono text-[#fafafa] focus:outline-none focus:border-[#6366f1]"
                        />
                      </div>
                      <div className="sm:col-span-9">
                        <label className="block text-[11px] text-[#71717a] mb-1">Optional 1-Line Question Note</label>
                        <input
                          type="text"
                          placeholder="e.g., Explained JWT middleware check clearly but missed DB index."
                          value={activeRating.notes || ''}
                          onChange={(e) => {
                            const val = e.target.value
                            setRatingsMap((prev) => ({
                              ...prev,
                              [activeLiveQuestion.id]: {
                                ...prev[activeLiveQuestion.id],
                                notes: val
                              }
                            }))
                          }}
                          className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3 py-1.5 text-xs text-[#fafafa] placeholder-[#71717a] focus:outline-none focus:border-[#6366f1]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Overall Examiner Session Notes */}
                <div className="pt-2">
                  <label className="block text-[11px] text-[#71717a] mb-1.5">
                    Overall Oral Defense Examiner Notes (Included in Final Sign-Off)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Summary observations for FYP thesis record..."
                    value={evaluatorNotes}
                    onChange={(e) => setEvaluatorNotes(e.target.value)}
                    className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3 py-2 text-xs text-[#fafafa] placeholder-[#71717a] focus:outline-none focus:border-[#6366f1]"
                  />
                </div>
              </div>
            ) : (
              <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-8 text-center text-xs text-[#71717a]">
                No questions match the selected category/difficulty filter.
              </div>
            )}
          </div>
        </div>
      </div>
    )
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // MODE B: STUDENT SELF-DEFENSE MODE (Zero answer keys rendered)
  // ═══════════════════════════════════════════════════════════════════════════
  if (studentResult) {
    if (isLocked) {
      return (
        <div className="max-w-2xl mx-auto py-16 px-4">
          <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-8 text-center space-y-5">
            <div className="w-12 h-12 rounded-xl bg-[#10b981]/10 border border-[#10b981]/30 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6 text-[#10b981]" />
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#f59e0b]/10 border border-[#f59e0b]/35 text-[11px] font-mono text-[#fbbf24]">
              <Lock className="w-3.5 h-3.5" /> Exam Kiosk Locked — Candidate Mode
            </div>
            <h1 className="text-xl font-semibold text-[#fafafa]">
              Written Defense Submitted — Please return the device to the Examiner
            </h1>
            <p className="text-xs sm:text-sm text-[#a1a1aa] leading-relaxed max-w-md mx-auto">
              Your written responses have been securely saved and evaluated. Examiner PIN verification is required to unlock results and resume grading.
            </p>
            <div className="pt-2">
              <button
                type="button"
                id="btn-open-unlock-modal"
                onClick={() => {
                  setUnlockPinInput('')
                  setUnlockPinError('')
                  setUnlockModalOpen(true)
                }}
                className="px-5 py-2.5 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#6366f1] text-xs font-medium text-[#fafafa] inline-flex items-center gap-2 transition-colors"
              >
                <Unlock className="w-3.5 h-3.5 text-[#6366f1]" />
                <span>Examiner Unlock</span>
              </button>
            </div>
          </div>
          {renderKioskModals()}
        </div>
      )
    }

    const evalSummary = studentResult.evaluation || {}
    const results = evalSummary.results || []
    const overall = evalSummary.overallScore ?? 'N/A'
    const soloLvl = evalSummary.soloLevel
    const soloLbl = evalSummary.soloLabel
    const compFinal = studentResult.rubricEvaluation?.finalScore

    return (
      <div className="max-w-4xl mx-auto py-6 space-y-6">
        <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#27272a] pb-5">
            <div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#10b981]/10 border border-[#10b981]/30 text-[#10b981] text-xs font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" /> Defense Assessment Evaluated
              </div>
              <h1 className="text-xl font-semibold text-[#fafafa] mt-2">
                {report?.submissionName || 'Viva Self-Defense Summary'}
              </h1>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => navigate(`/dashboard?reportId=${reportId}`)}
                className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium"
              >
                View Full Dashboard
              </button>
              <button
                type="button"
                onClick={() => setSearchParams({ reportId, mode: 'professor_live' })}
                className="px-3.5 py-2 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#a5b4fc]"
              >
                Oral Live Desk
              </button>
              <button
                type="button"
                onClick={() => loadSession(true)}
                className="px-3.5 py-2 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#fafafa] inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Retake Written Exam
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a]">
              <div className="text-xs text-[#71717a]">Viva Defense Score</div>
              <div className="text-2xl font-bold font-mono text-[#fafafa] mt-1">
                {overall} <span className="text-xs font-normal text-[#71717a]">/ 100</span>
              </div>
            </div>
            <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a]">
              <div className="text-xs text-[#71717a]">SOLO Attainment</div>
              <div className="text-base font-semibold text-[#fafafa] mt-1.5">
                {soloLvl ? `Level ${soloLvl} · ${soloLbl}` : 'Evaluated'}
              </div>
            </div>
            <div className="p-4 rounded-lg bg-[#6366f1]/10 border border-[#6366f1]/35">
              <div className="text-xs text-[#a1a1aa]">Composite Final Grade</div>
              <div className="text-2xl font-bold font-mono text-[#fafafa] mt-1">
                {compFinal != null ? compFinal : overall}
                <span className="text-xs font-normal text-[#a1a1aa]"> / 100</span>
              </div>
            </div>
          </div>

          {/* Transparent Per-Question Breakdown (Strict Zero Answer Key Rendering) */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#a1a1aa]">
              Question-by-Question SOLO Breakdown
            </h3>
            {questions.map((q, idx) => {
              const r = results.find((x) => x.questionId === q.id) || {}
              return (
                <div key={q.id} className="p-4 rounded-lg bg-[#111114] border border-[#27272a] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#fafafa]">
                      Part {idx + 1}: {q.categoryLabel || q.category}
                    </span>
                    {r.soloLevel && (
                      <span className={`px-2 py-0.5 rounded text-[10px] font-mono border ${getSoloLevelStyle(r.soloLevel).pillClass}`}>
                        SOLO L{r.soloLevel} · {r.soloLabel} ({r.evaluatorScore ?? '—'})
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#fafafa]">{q.question}</p>
                  <div className="text-xs text-[#71717a] font-mono">
                    Your Answer: {r.answer || answersMap[q.id] || '(No response entered)'}
                  </div>
                  {r.evaluatorFeedback && (
                    <div className="text-xs text-[#a1a1aa] pt-1 border-t border-[#27272a]">
                      Feedback: {r.evaluatorFeedback}
                    </div>
                  )}
                  {r.redFlagTriggered && (
                    <div className="text-xs text-[#f59e0b] flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Response lacked concrete explanation of this file&apos;s execution flow.</span>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  const currentQ = questions[activeIdx]
  const currentAnswer = currentQ ? answersMap[currentQ.id] || '' : ''
  const wordCount = countWords(currentAnswer)
  const answeredCount = questions.filter((q) => countWords(answersMap[q.id]) > 0).length

  return (
    <div className="space-y-5 pb-16">
      {/* Header */}
      <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            {!isLocked ? (
              <>
                <button
                  type="button"
                  onClick={() => navigate(`/dashboard?reportId=${reportId}`)}
                  className="text-xs text-[#a1a1aa] hover:text-[#fafafa] inline-flex items-center gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Dashboard
                </button>
                <span className="text-[#3f3f46]">·</span>
                <span className="px-2 py-0.5 rounded bg-[#111114] border border-[#27272a] text-[11px] text-[#38bdf8]">
                  Candidate Written Exam (Keys Stripped)
                </span>
              </>
            ) : (
              <span
                id="badge-exam-kiosk-locked"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#f59e0b]/10 border border-[#f59e0b]/35 text-[11px] font-mono text-[#fbbf24]"
              >
                <Lock className="w-3 h-3" /> Exam Kiosk Locked — Candidate Mode
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold text-[#fafafa] truncate">
              {report?.submissionName || 'Oral Comprehension Defense'}
            </h1>
            {(report?.candidateInfo?.name || report?.candidateInfo?.regNo) && (
              <span className="text-xs font-mono text-[#71717a]">
                · {report.candidateInfo?.name || 'Candidate'}
                {report.candidateInfo?.regNo ? ` (${report.candidateInfo.regNo})` : ''}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!isLocked ? (
            <>
              <button
                type="button"
                id="viva-mode-back-oral"
                onClick={() => setSearchParams({ reportId, mode: 'professor_live' })}
                className="text-xs text-[#a5b4fc] hover:underline"
              >
                Switch to Oral Live Viva Desk
              </button>
              <button
                type="button"
                id="btn-lock-exam-kiosk"
                onClick={() => {
                  setPinInput('')
                  setPinError('')
                  setLockModalOpen(true)
                }}
                className="px-3 py-1.5 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#6366f1] text-xs font-medium text-[#fafafa] inline-flex items-center gap-1.5 transition-colors"
              >
                <Lock className="w-3.5 h-3.5 text-[#f59e0b]" />
                <span>Lock Screen for Candidate</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              id="btn-open-unlock-modal"
              onClick={() => {
                setUnlockPinInput('')
                setUnlockPinError('')
                setUnlockModalOpen(true)
              }}
              className="px-3 py-1.5 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#6366f1] text-xs font-medium text-[#fafafa] inline-flex items-center gap-1.5 transition-colors"
            >
              <Unlock className="w-3.5 h-3.5 text-[#6366f1]" />
              <span>Examiner Unlock</span>
            </button>
          )}
          <span className="px-3 py-1.5 rounded-lg bg-[#111114] border border-[#27272a] text-xs font-mono text-[#a1a1aa]">
            Question {activeIdx + 1} / {questions.length} ({answeredCount} answered)
          </span>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-[#ef4444]/10 border border-[#ef4444]/30 text-xs text-[#fca5a5] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-[#ef4444]" />
          <span>{error}</span>
        </div>
      )}

      {/* 5-Category Progress Stepper */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {questions.map((q, idx) => {
          const isCurrent = idx === activeIdx
          const isAnswered = countWords(answersMap[q.id]) > 0
          return (
            <button
              key={q.id}
              type="button"
              onClick={() => handleStudentNavigate(idx)}
              className={`p-3 rounded-lg border text-left transition-colors ${
                isCurrent
                  ? 'bg-[#6366f1]/15 border-[#6366f1] text-[#fafafa]'
                  : 'bg-[#18181b] border-[#27272a] text-[#a1a1aa] hover:border-[#3f3f46]'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-mono">
                <span>Part {idx + 1}</span>
                <span className={`w-2 h-2 rounded-full ${isAnswered ? 'bg-[#10b981]' : 'bg-[#3f3f46]'}`} />
              </div>
              <div className="text-xs font-medium truncate mt-1">
                {q.categoryLabel || q.category}
              </div>
            </button>
          )
        })}
      </div>

      {/* Main Split-Pane Student Defense Workspace */}
      {currentQ && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Panel: Prompt & Response Editor (Zero Answer Keys) */}
          <div className="lg:col-span-6 bg-[#18181b] border border-[#27272a] rounded-xl p-5 flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="px-2.5 py-1 rounded-md bg-[#111114] border border-[#27272a] text-xs font-medium text-[#38bdf8]">
                  {currentQ.categoryLabel || currentQ.category}
                </span>
                {currentQ.academicBasis && (
                  <span className="text-[11px] text-[#71717a]">{currentQ.academicBasis}</span>
                )}
              </div>

              <h2 className="text-base sm:text-lg font-semibold text-[#fafafa] leading-snug">
                {currentQ.question}
              </h2>

              <div className="text-xs font-mono text-[#71717a]">
                Target: {sanitizePath(currentQ.targetFile || currentQ.fileName)} &gt;{' '}
                {currentQ.targetFunction || currentQ.functionName}
              </div>

              <div>
                <textarea
                  rows={8}
                  value={currentAnswer}
                  onChange={(e) =>
                    setAnswersMap((prev) => ({
                      ...prev,
                      [currentQ.id]: e.target.value
                    }))
                  }
                  placeholder="Explain the request flow, validation logic, database interaction, or architectural trade-off in your own words..."
                  className="w-full bg-[#111114] border border-[#27272a] rounded-lg p-3.5 text-sm text-[#fafafa] placeholder-[#71717a] focus:outline-none focus:border-[#6366f1] leading-relaxed"
                />
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#71717a]">
                  <span className="font-mono">{wordCount} words</span>
                  <span>
                    {wordCount < 15
                      ? 'Tip: explain which file triggers this, what data changes, and how errors are handled.'
                      : 'Detail level looks good — cite exact routes or models where relevant.'}
                  </span>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-[#27272a] flex items-center justify-between gap-3">
              <button
                type="button"
                disabled={activeIdx === 0 || savingAnswer}
                onClick={() => handleStudentNavigate(activeIdx - 1)}
                className="px-3.5 py-2 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#fafafa] disabled:opacity-40 inline-flex items-center gap-1.5"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Previous
              </button>

              {activeIdx < questions.length - 1 ? (
                <button
                  type="button"
                  disabled={savingAnswer}
                  onClick={() => handleStudentNavigate(activeIdx + 1)}
                  className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <span>Next Question</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submittingDefense}
                  onClick={handleStudentSubmit}
                  className="px-5 py-2 rounded-lg bg-[#10b981] hover:bg-[#059669] text-black font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {submittingDefense ? <RotateCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>{submittingDefense ? 'Evaluating Defense...' : 'Submit Final Defense'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Right Panel: Read-Only Code Snippet Evidence */}
          <div className="lg:col-span-6 bg-[#18181b] border border-[#27272a] rounded-xl overflow-hidden flex flex-col min-h-[460px]">
            <div className="px-4 py-3 border-b border-[#27272a] bg-[#111114] flex items-center gap-2 text-xs font-mono text-[#fafafa]">
              <FileCode2 className="w-4 h-4 text-[#6366f1] shrink-0" />
              <span className="truncate">
                {sanitizePath(currentQ.targetFile || currentQ.fileName)} &gt;{' '}
                {currentQ.targetFunction || currentQ.functionName}
              </span>
            </div>
            <div className="flex-1 min-h-[400px]">
              <Editor
                height="100%"
                language="javascript"
                theme="vs-dark"
                value={currentQ.codeSnippet || buildFallbackSnippet(currentQ)}
                options={{
                  readOnly: true,
                  minimap: { enabled: false },
                  fontSize: 12,
                  fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                  scrollBeyondLastLine: false,
                  lineNumbers: 'on'
                }}
              />
            </div>
          </div>
        </div>
      )}
      {renderKioskModals()}
    </div>
  )
}
