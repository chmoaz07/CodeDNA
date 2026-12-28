/**
 * client/src/pages/Dashboard/DashboardPage.jsx
 * CodeDNA v2.0 Enterprise Assessment Workspace
 *
 * Modular 4-Pillar Architecture:
 *   1. Executive Hero Summary (Final Evaluation Scoreboard + Interactive Rubric Switcher)
 *   2. Executive XAI Review (MastermindVerdict)
 *   3. 4 Clean Workspace Tabs:
 *      - Tab 1: Project Blueprint & Map (Models, Routes, Controllers, Flows, React Flow Map)
 *      - Tab 2: ISO/IEC 5055 Health & Code Inspector (3 Dimension Cards + Split-Pane Monaco Inspector)
 *      - Tab 3: Viva Assessment & SOLO Breakdown (5 Categories + SOLO Level Summary)
 *      - Tab 4: Provenance, Forensics & Integrity Seal (Git / Ed25519 / Artifact Forensics)
 */
import { useEffect, useState, useRef, useMemo } from 'react'
import { useSearchParams, useNavigate, Link } from 'react-router-dom'
import {
  Activity,
  AlertCircle,
  Play,
  Cpu,
  ArrowUpRight,
  Printer,
  Share2,
  Copy,
  Check,
  X,
  FileCode,
  ShieldCheck,
  GraduationCap,
  Layers,
  Lock,
  AlertTriangle,
  Info,
  RotateCw,
  CheckCircle2,
  ExternalLink
} from 'lucide-react'
import Editor from '../../components/LocalCodeEditor'
import {
  fetchAuditHistory,
  fetchAuditById,
  sanitizePath,
  triggerMastermindScan,
  fetchAssessmentByReport,
  exportAuditPdf,
  shareReport,
  unshareReport
} from '../../api/index.js'
import ISO5055HealthPanel from '../../components/Dashboard/ISO5055HealthPanel.jsx'
import ProjectBlueprintPanel from '../../components/Dashboard/ProjectBlueprintPanel.jsx'
import MastermindVerdict from '../../components/MastermindVerdict.jsx'
import ProvenanceCard from '../../components/ProvenanceCard.jsx'
import { getSoloLevelStyle } from '../../constants/designTokens.js'

const VIVA_CATEGORY_LIST = [
  { key: 'system_overview', title: 'System Overview & Architecture', basis: 'Schulte Block Model (2008)' },
  { key: 'feature_flow', title: 'End-to-End Request & Data Flow', basis: 'Schulte Block Model (2008)' },
  { key: 'db_api_design', title: 'Database & API Design Choices', basis: 'Schulte Block Model (2008)' },
  { key: 'business_logic', title: 'Core Business Logic Check', basis: 'QLCs (Lehtinen et al., 2021–2024)' },
  { key: 'what_if_debugging', title: 'What-If Modification & Debugging', basis: 'PRIMM + SOLO Extended Abstract' }
]

const Skeleton = ({ className }) => (
  <div className={`bg-[#18181b] border border-[#27272a] rounded-xl animate-pulse ${className}`} />
)

export default function DashboardPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const reportId = searchParams.get('reportId')
  const tabParam = searchParams.get('tab')
  const fileParam = searchParams.get('file')

  const [report, setReport] = useState(null)
  const [vivaSession, setVivaSession] = useState(null)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState(() => {
    if (tabParam === 'health' || tabParam === 'codehealth') return 'codehealth'
    if (tabParam === 'viva') return 'viva'
    if (tabParam === 'provenance') return 'provenance'
    return 'blueprint'
  })

  // Code Inspector state
  const [activeFile, setActiveFile] = useState(null)
  const [selectedViolation, setSelectedViolation] = useState(null)
  const editorRef = useRef(null)

  // Header action states
  const [isScanningMastermind, setIsScanningMastermind] = useState(false)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [shareModalOpen, setShareModalOpen] = useState(false)
  const [shareLoading, setShareLoading] = useState(false)
  const [copiedPublicUrl, setCopiedPublicUrl] = useState(false)
  const [toast, setToast] = useState(null)

  const pushToast = (type, message) => {
    setToast({ type, message })
    setTimeout(() => setToast(null), 4000)
  }

  useEffect(() => {
    if (!shareModalOpen) return
    const onKey = (e) => {
      if (e.key === 'Escape') setShareModalOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shareModalOpen])

  // Fetch report & active assessment session with polling during processing
  useEffect(() => {
    let intervalId = null
    setReport(null)
    setActiveFile(null)
    setSelectedViolation(null)

    const loadDetails = async (id) => {
      const { data } = await fetchAuditById(id)
      const current = data.report
      setReport(current)

      const isOutOfScopeDoc =
        current?.rubricEvaluation?.status === 'out_of_scope' ||
        current?.mastermindVerdict?.executiveVerdict?.primaryRiskCategory === 'STACK_OUT_OF_SCOPE'

      if (current?.status === 'completed' && !isOutOfScopeDoc) {
        try {
          const { data: sessData } = await fetchAssessmentByReport(id)
          setVivaSession(sessData?.session || null)
        } catch {
          setVivaSession(null)
        }
      } else {
        setVivaSession(null)
      }
      return current
    }

    const init = async () => {
      setLoading(true)
      try {
        let activeId = reportId
        if (!activeId) {
          const { data } = await fetchAuditHistory()
          if (data.reports?.length > 0) activeId = data.reports[0]._id
        }
        if (activeId) {
          const current = await loadDetails(activeId)
          if (current?.status === 'pending' || current?.status === 'processing') {
            intervalId = setInterval(async () => {
              try {
                const updated = await loadDetails(activeId)
                if (updated?.status === 'completed' || updated?.status === 'failed') {
                  clearInterval(intervalId)
                  intervalId = null
                }
              } catch {
                // ignore transient poll error
              }
            }, 2000)
          }
        }
      } catch (err) {
        console.error('[Dashboard] Load error:', err)
      } finally {
        setLoading(false)
      }
    }

    init()
    return () => {
      if (intervalId) clearInterval(intervalId)
    }
  }, [reportId])

  // Sync tab query parameter when navigating from Dependency Map or links
  useEffect(() => {
    if (tabParam === 'health' || tabParam === 'codehealth') setActiveTab('codehealth')
    else if (tabParam === 'viva') setActiveTab('viva')
    else if (tabParam === 'provenance') setActiveTab('provenance')
  }, [tabParam])

  // Select deep-linked file or default file once report arrives
  useEffect(() => {
    if (!report?.fileAnalyses?.length) return

    if (fileParam) {
      const targetNorm = sanitizePath(decodeURIComponent(fileParam)).toLowerCase()
      const deepMatch = report.fileAnalyses.find((f) => {
        const clean = sanitizePath(f.filePath || '').toLowerCase()
        return clean === targetNorm || clean.endsWith(`/${targetNorm}`)
      })
      if (deepMatch) {
        setActiveFile(deepMatch)
        setSelectedViolation(deepMatch.violations?.[0] || null)
        return
      }
    }

    if (!activeFile || !report.fileAnalyses.some((f) => f.filePath === activeFile.filePath)) {
      const withViolations = report.fileAnalyses.find((f) => (f.violations?.length || 0) > 0)
      const fallbackFile = report.fileAnalyses.find((f) => {
        const p = (f.filePath || '').toLowerCase()
        return p.includes('controller') || p.includes('route') || p.includes('service')
      })
      const chosen = withViolations || fallbackFile || report.fileAnalyses[0]
      if (chosen) {
        setActiveFile(chosen)
        setSelectedViolation(chosen.violations?.[0] || null)
      }
    }
  }, [report, activeFile, fileParam])

  // Monaco violation highlighter
  useEffect(() => {
    if (!editorRef.current || !selectedViolation?.lineStart) return
    const line = selectedViolation.lineStart
    editorRef.current.revealLineInCenter(line)
    editorRef.current.setPosition({ lineNumber: line, column: 1 })
    const model = editorRef.current.getModel()
    if (!model) return

    const decorations = editorRef.current.deltaDecorations(
      [],
      [
        {
          range: {
            startLineNumber: line,
            startColumn: 1,
            endLineNumber: selectedViolation.lineEnd || line,
            endColumn: 200
          },
          options: {
            isWholeLine: true,
            className: 'monaco-line-highlight',
            glyphMarginClassName: 'monaco-glyph-error'
          }
        }
      ]
    )
    return () => {
      try {
        editorRef.current?.deltaDecorations(decorations, [])
      } catch {
        // editor unmounted
      }
    }
  }, [selectedViolation, activeFile])

  // Aggregate all AST violations across repository cleanly
  const allViolations = useMemo(() => {
    const list = []
    ;(report?.fileAnalyses || []).forEach((file) => {
      const cleanPath = sanitizePath(file.filePath)
      ;(file.violations || []).forEach((v, idx) => {
        list.push({
          ...v,
          _key: `${cleanPath}-${v.lineStart}-${idx}`,
          cleanPath,
          shortName: cleanPath.split('/').pop() || cleanPath,
          fileAnalysis: file
        })
      })
    })
    return list.sort((a, b) => {
      if (a.severity === 'critical' && b.severity !== 'critical') return -1
      if (b.severity === 'critical' && a.severity !== 'critical') return 1
      return (a.lineStart || 0) - (b.lineStart || 0)
    })
  }, [report?.fileAnalyses])

  // Category question counts from the extracted blueprint Viva Bank
  const vivaCategoryCounts = useMemo(() => {
    const bank =
      report?.vivaQuestionBank?.length > 0
        ? report.vivaQuestionBank
        : report?.vivaQuestions || []
    const counts = {}
    bank.forEach((q) => {
      const cat = q.category || 'system_overview'
      counts[cat] = (counts[cat] || 0) + 1
    })
    return { counts, total: bank.length }
  }, [report?.vivaQuestionBank, report?.vivaQuestions])

  const handleRunMastermindScan = async () => {
    if (!report?._id || isScanningMastermind) return
    setIsScanningMastermind(true)
    try {
      const { data } = await triggerMastermindScan(report._id)
      if (data?.mastermindVerdict) {
        setReport((prev) => ({
          ...prev,
          mastermindVerdict: data.mastermindVerdict,
          vivaQuestions: data.report?.vivaQuestions || prev?.vivaQuestions,
          auditSignature: data.report?.auditSignature || prev?.auditSignature
        }))
        pushToast('success', 'Executive XAI synthesis refreshed.')
      }
    } catch (err) {
      pushToast('error', err.response?.data?.message || 'XAI synthesis failed.')
    } finally {
      setIsScanningMastermind(false)
    }
  }

  const handleExportPdf = async () => {
    if (!report?._id || exportingPdf) return
    setExportingPdf(true)
    try {
      const response = await exportAuditPdf(report._id)
      const blob = new Blob([response.data], { type: 'application/pdf' })
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      const cleanName = (report.submissionName || 'Audit').replace(/[^a-zA-Z0-9_-]/g, '-')
      a.href = url
      a.download = `CodeDNA-Evaluation-Dossier-${cleanName}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.URL.revokeObjectURL(url)
      pushToast('success', 'Official A4 Evaluation Dossier PDF downloaded.')
    } catch (err) {
      pushToast('error', err.response?.data?.message || 'PDF export failed — opening printable view is also available.')
    } finally {
      setExportingPdf(false)
    }
  }

  const handleToggleShare = async (makePublic) => {
    if (!report?._id || shareLoading) return
    setShareLoading(true)
    try {
      if (makePublic) {
        const { data } = await shareReport(report._id)
        setReport((prev) => ({ ...prev, isPublic: true, publicSlug: data.publicSlug }))
        pushToast('success', 'Public report link enabled.')
      } else {
        await unshareReport(report._id)
        setReport((prev) => ({ ...prev, isPublic: false }))
        pushToast('info', 'Public report link revoked.')
      }
    } catch (err) {
      pushToast('error', err.response?.data?.message || 'Could not update share settings.')
    } finally {
      setShareLoading(false)
    }
  }

  // ── Loading State ──
  if (loading) {
    return (
      <div className="space-y-6 pb-16">
        <div className="flex flex-wrap justify-between items-center gap-4">
          <Skeleton className="h-10 w-72" />
          <Skeleton className="h-10 w-64" />
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <Skeleton className="h-56 xl:col-span-7" />
          <Skeleton className="h-56 xl:col-span-5" />
        </div>
        <Skeleton className="h-44" />
        <Skeleton className="h-[420px]" />
      </div>
    )
  }

  // ── Empty State ──
  if (!report) {
    return (
      <div className="flex items-center justify-center min-h-[70vh]">
        <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-8 text-center max-w-md space-y-5">
          <div className="w-14 h-14 rounded-xl bg-[#111114] border border-[#27272a] flex items-center justify-center mx-auto">
            <Cpu className="w-7 h-7 text-[#6366f1]" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-[#fafafa]">No Audit Reports Found</h2>
            <p className="text-xs text-[#a1a1aa] leading-relaxed mt-1.5">
              Upload a full-stack JavaScript (MERN/MEAN) project archive or Git URL to extract its architecture blueprint and ISO/IEC 5055 quality metrics.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/upload')}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#6366f1] hover:bg-[#4f46e5] text-white font-medium text-xs rounded-lg transition-colors"
          >
            <Play className="w-3.5 h-3.5" /> Start New Audit
          </button>
        </div>
      </div>
    )
  }

  // ── Processing State (Truthful 7-Stage Pipeline Poll) ──
  if (report.status === 'pending' || report.status === 'processing') {
    const pct = report.progress ?? 0
    const phase = report.progressPhase || 'Parsing Abstract Syntax Trees...'
    return (
      <div className="flex items-center justify-center min-h-[70vh]">
        <div className="w-full max-w-lg bg-[#18181b] border border-[#27272a] rounded-xl p-8 text-center space-y-5">
          <div className="w-12 h-12 rounded-xl bg-[#111114] border border-[#27272a] flex items-center justify-center mx-auto">
            <Activity className="w-6 h-6 text-[#6366f1] animate-spin" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-[#fafafa]">Analyzing Project Architecture</h2>
            <p className="text-xs font-mono text-[#71717a] mt-1">{report.submissionName}</p>
          </div>
          <div className="bg-[#111114] border border-[#27272a] rounded-lg p-4 text-left space-y-2.5">
            <div className="flex justify-between items-center text-xs font-mono">
              <span className="text-[#38bdf8] truncate pr-2">{phase}</span>
              <span className="text-[#fafafa] font-semibold shrink-0">{pct}%</span>
            </div>
            <div className="h-2 bg-[#18181b] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#6366f1] rounded-full transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    )
  }

  // ── Failed State ──
  if (report.status === 'failed') {
    return (
      <div className="flex items-center justify-center min-h-[70vh]">
        <div className="max-w-md w-full bg-[#18181b] border border-[#ef4444]/35 rounded-xl p-8 text-center space-y-5">
          <div className="w-12 h-12 rounded-xl bg-[#ef4444]/10 border border-[#ef4444]/30 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6 text-[#ef4444]" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-[#fafafa]">Audit Processing Failed</h2>
            <p className="text-xs font-mono text-[#71717a] mt-1">{report.submissionName}</p>
          </div>
          <p className="text-xs text-[#fca5a5] font-mono bg-[#111114] border border-[#ef4444]/25 rounded-lg p-3 leading-relaxed">
            {report.errorMessage || 'An unexpected error occurred during AST extraction or evaluation.'}
          </p>
          <div className="flex items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => navigate('/upload')}
              className="px-4 py-2 bg-[#6366f1] hover:bg-[#4f46e5] text-white font-medium text-xs rounded-lg transition-colors"
            >
              Upload Valid Repository
            </button>
            <button
              type="button"
              onClick={() => navigate('/history')}
              className="px-4 py-2 bg-[#111114] border border-[#27272a] hover:border-[#3f3f46] text-[#fafafa] font-medium text-xs rounded-lg transition-colors"
            >
              View History
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ── Ground-Truth Value Extraction ──
  const isoHealth = report.iso5055Health || {}
  const rubric = report.rubricEvaluation || {}
  const devComp = report.verifiedDeveloperCompetency || {}
  const evConf = report.evidenceConfidence || {}
  const stack = report.projectBlueprint?.stackProfile || {}
  const forensics = report.artifactForensics || null
  const fileAnalyses = report.fileAnalyses || []

  const isOutOfScope =
    rubric.status === 'out_of_scope' ||
    report.mastermindVerdict?.executiveVerdict?.primaryRiskCategory === 'STACK_OUT_OF_SCOPE'

  if (isOutOfScope) {
    return (
      <div className="space-y-6 pb-20">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#27272a]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="px-2.5 py-0.5 rounded-md bg-amber-500/10 text-amber-400 border border-amber-500/30 text-[11px] font-mono font-medium">
                Out of Scope
              </span>
              {report.auditSignature && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#10b981]/10 border border-[#10b981]/25 text-[11px] font-mono text-[#10b981]">
                  <ShieldCheck className="w-3 h-3" /> Ed25519 Signed
                </span>
              )}
            </div>

            <h1 className="text-xl sm:text-2xl font-semibold text-[#fafafa] tracking-tight truncate">
              {report.submissionName || 'Evaluation Report'}
            </h1>
            <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono text-[#71717a] mt-1">
              <span>{report.totalFilesScanned ?? 0} Files Scanned</span>
              <span>·</span>
              <span>
                {new Date(report.createdAt).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric'
                })}
              </span>
              <span>·</span>
              <span>ID {report._id?.slice(-8)}</span>
              {(report.candidateInfo?.name || report.candidateInfo?.regNo) && (
                <>
                  <span>·</span>
                  <span className="text-[#fafafa]">
                    Candidate: {report.candidateInfo?.name || 'Assigned'}
                    {report.candidateInfo?.regNo ? ` (${report.candidateInfo.regNo})` : ''}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/history')}
              className="px-3.5 py-2 rounded-lg bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#fafafa] transition-colors"
            >
              Evaluation Queue
            </button>
            <button
              type="button"
              onClick={() => navigate('/upload')}
              className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium transition-colors inline-flex items-center gap-2"
            >
              <Play className="w-3.5 h-3.5" /> Submit MERN / MEAN Project
            </button>
          </div>
        </div>

        {/* Dedicated Unsupported Stack Banner */}
        <div className="bg-[#18181b] border border-amber-500/35 rounded-xl p-5 flex items-start gap-4">
          <div className="w-10 h-10 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5 text-amber-400" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <div className="text-sm font-semibold text-[#fafafa]">
              Unsupported Technology Stack — Deep Scan Skipped
            </div>
            <p className="text-xs text-[#a1a1aa] leading-relaxed">
              CodeDNA v2.0 evaluates full-stack JavaScript and TypeScript architectures (MERN, MEAN, Express, React, Next.js). Because this submission does not contain recognized MERN/MEAN dependencies, ISO/IEC 5055 scoring, Project Blueprint extraction, Evaluator Rubric weighting, and Viva sessions are intentionally disabled.
            </p>
          </div>
        </div>

        <MastermindVerdict verdict={report.mastermindVerdict} onRegenerate={null} />

        <ProvenanceCard
          reportId={report._id}
          candidateInfo={report.candidateInfo}
          provenance={report.provenance}
          auditSignature={report.auditSignature}
          submissionArchiveHash={report.submissionArchiveHash}
        />
      </div>
    )
  }

  const codeHealthScore =
    isoHealth.overallScore ??
    rubric.codeHealthScore ??
    report.projectEngineeringQuality?.overallScore ??
    null

  const activeSession = vivaSession?.session || vivaSession
  const isVivaScored =
    rubric.status === 'finalized' ||
    activeSession?.status === 'scored' ||
    devComp.overallScore != null

  const vivaScore = isVivaScored
    ? (rubric.vivaScore ?? activeSession?.finalRubric?.overallScore ?? devComp.overallScore ?? null)
    : null

  const soloLevel =
    devComp.soloSummary?.level ??
    activeSession?.finalRubric?.soloLevel ??
    null
  const soloLabel =
    devComp.soloSummary?.label ||
    activeSession?.finalRubric?.soloLabel ||
    null

  const finalGrade = isVivaScored ? (rubric.finalScore ?? null) : null
  const provisionalScore = rubric.provisionalCodeHealthScore ?? codeHealthScore
  const confidenceScore = evConf.score ?? null
  const factors = evConf.factors || {}

  const publicShareUrl = report.publicSlug
    ? `${window.location.origin}/report/${report.publicSlug}`
    : ''

  const confidenceFactors = [
    { label: 'Git History', ok: Boolean(factors.gitHistoryPresent), penalty: '-15 if absent' },
    { label: 'Automated Tests', ok: Boolean(factors.testEvidencePresent), penalty: '-10 if absent' },
    { label: 'Viva Defense', ok: Boolean(factors.vivaCompleted), penalty: '-45 if pending' },
    { label: 'Evaluator Verified', ok: Boolean(factors.evaluatorVerified), penalty: 'Live oral sign-off' }
  ]

  const categoryBreakdown = activeSession?.finalRubric?.categoryBreakdown || {}

  return (
    <div className="space-y-6 pb-20">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-lg border text-xs font-medium flex items-center gap-2 bg-[#18181b] ${
            toast.type === 'error'
              ? 'border-[#ef4444]/40 text-[#fca5a5]'
              : toast.type === 'info'
                ? 'border-[#38bdf8]/40 text-[#7dd3fc]'
                : 'border-[#10b981]/40 text-[#6ee7b7]'
          }`}
        >
          {toast.type === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          1. PAGE HEADER BAR
      ══════════════════════════════════════════════════════════════════════ */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#27272a]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <span className="px-2.5 py-0.5 rounded-md bg-[#38bdf8]/10 text-[#38bdf8] border border-[#38bdf8]/25 text-[11px] font-mono font-medium">
              {stack.frameworkType || 'Full-Stack-JS'}
            </span>
            <span className="px-2.5 py-0.5 rounded-md bg-[#18181b] border border-[#27272a] text-[11px] font-mono text-[#a1a1aa]">
              {isoHealth.standard || 'ISO/IEC 5055:2021'}
            </span>
            {report.auditSignature && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#10b981]/10 border border-[#10b981]/25 text-[11px] font-mono text-[#10b981]">
                <ShieldCheck className="w-3 h-3" /> Ed25519 Signed
              </span>
            )}
          </div>

          <h1 className="text-xl sm:text-2xl font-semibold text-[#fafafa] tracking-tight truncate">
            {report.submissionName || 'Evaluation Report'}
          </h1>

          <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono text-[#71717a] mt-1">
            <span>{report.totalFilesScanned ?? fileAnalyses.length} Files Scanned</span>
            <span>·</span>
            <span>
              {new Date(report.createdAt).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric'
              })}
            </span>
            <span>·</span>
            <span>ID {report._id?.slice(-8)}</span>
            {(report.candidateInfo?.name || report.candidateInfo?.regNo) && (
              <>
                <span>·</span>
                <span className="px-2 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-[#fafafa]">
                  Student: {report.candidateInfo?.name || 'Assigned'}
                  {report.candidateInfo?.regNo ? ` · ${report.candidateInfo.regNo}` : ''}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Single Clear Primary CTA + Calm Secondary Actions */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setShareModalOpen(true)}
            className="px-3.5 py-2 rounded-lg bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#fafafa] transition-colors inline-flex items-center gap-1.5"
          >
            <Share2 className="w-3.5 h-3.5 text-[#a1a1aa]" />
            <span>{report.isPublic ? 'Shared' : 'Share'}</span>
          </button>

          <button
            type="button"
            disabled={exportingPdf}
            onClick={handleExportPdf}
            className="px-3.5 py-2 rounded-lg bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#fafafa] transition-colors inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {exportingPdf ? <RotateCw className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5 text-[#a1a1aa]" />}
            <span className="sm:hidden">{exportingPdf ? 'PDF...' : 'PDF'}</span>
            <span className="hidden sm:inline">{exportingPdf ? 'Generating PDF...' : 'Export PDF'}</span>
          </button>

          <Link
            to={`/print/${report._id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-2 rounded-lg bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#a1a1aa] hover:text-[#fafafa] transition-colors inline-flex items-center gap-1.5"
            title="Open Print-Ready A4 View"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span className="sm:hidden">Print</span>
            <span className="hidden sm:inline">Print View</span>
          </Link>
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          2. HERO ASSESSMENT SUMMARY ROW (2 BALANCED PANELS)
      ══════════════════════════════════════════════════════════════════════ */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Final Evaluation Scoreboard */}
        <div className="xl:col-span-7 bg-[#18181b] border border-[#27272a] rounded-xl p-5 flex flex-col justify-between space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#fafafa] tracking-tight">
                Final Evaluation Scoreboard
              </h2>
              <p className="text-[11px] text-[#71717a] mt-0.5">
                {rubric.label || 'GenAI-Era Viva Focus'} · Real AST telemetry & SOLO defense status
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium border ${
                isVivaScored
                  ? 'bg-[#10b981]/10 text-[#10b981] border-[#10b981]/30'
                  : 'bg-[#f59e0b]/10 text-[#f59e0b] border-[#f59e0b]/30'
              }`}
            >
              {isVivaScored ? 'Finalized Grade' : 'Provisional · Awaiting Viva'}
            </span>
          </div>

          {/* 4 Balanced Metric Blocks */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {/* ISO/IEC 5055 Code Health */}
            <div className="p-3.5 rounded-lg bg-[#111114] border border-[#27272a]">
              <div className="text-[11px] text-[#71717a] font-medium">ISO/IEC 5055 Health</div>
              <div className="mt-1.5 flex items-baseline gap-1">
                <span className="text-2xl font-bold font-mono text-[#fafafa]">
                  {codeHealthScore != null ? codeHealthScore : 'N/A'}
                </span>
                {codeHealthScore != null && <span className="text-xs font-mono text-[#71717a]">/100</span>}
              </div>
              <div className="text-[11px] font-mono text-[#38bdf8] mt-1">
                Weight: {Math.round((rubric.codeHealthWeight ?? 0.3) * 100)}%
              </div>
            </div>

            {/* Viva Understanding (SOLO) */}
            <div className="p-3.5 rounded-lg bg-[#111114] border border-[#27272a]">
              <div className="text-[11px] text-[#71717a] font-medium">Viva Understanding</div>
              <div className="mt-1.5 flex items-baseline gap-1">
                <span className="text-2xl font-bold font-mono text-[#fafafa]">
                  {vivaScore != null ? vivaScore : '—'}
                </span>
                {vivaScore != null && <span className="text-xs font-mono text-[#71717a]">/100</span>}
              </div>
              <div className="mt-1">
                {soloLevel ? (
                  <span
                    className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                      getSoloLevelStyle(soloLevel).pillClass
                    }`}
                  >
                    SOLO L{soloLevel} · {soloLabel}
                  </span>
                ) : (
                  <span className="text-[11px] font-mono text-[#f59e0b]">Awaiting Viva</span>
                )}
              </div>
            </div>

            {/* Composite Final Grade */}
            <div
              className={`p-3.5 rounded-lg border ${
                isVivaScored
                  ? 'bg-[#6366f1]/10 border-[#6366f1]/35'
                  : 'bg-[#111114] border-[#27272a]'
              }`}
            >
              <div className="text-[11px] text-[#a1a1aa] font-medium">Composite Final Grade</div>
              <div className="mt-1.5 flex items-baseline gap-1">
                <span className="text-2xl font-bold font-mono text-[#fafafa]">
                  {finalGrade != null ? finalGrade : provisionalScore != null ? provisionalScore : 'N/A'}
                </span>
                <span className="text-xs font-mono text-[#71717a]">/100</span>
              </div>
              <div className="text-[11px] font-mono mt-1 text-[#a1a1aa]">
                {isVivaScored ? 'Weighted Code + Viva' : 'Provisional Code Only'}
              </div>
            </div>

            {/* Evidence Confidence */}
            <div className="p-3.5 rounded-lg bg-[#111114] border border-[#27272a]">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] text-[#71717a] font-medium">Confidence</span>
                <span
                  title="Starts at 100 minus missing Git history (-15), missing Viva (-45), and missing automated tests (-10)."
                  className="text-[#71717a] hover:text-[#fafafa] cursor-help"
                >
                  <Info className="w-3.5 h-3.5" />
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline gap-1">
                <span className="text-2xl font-bold font-mono text-[#fafafa]">
                  {confidenceScore != null ? `${confidenceScore}%` : 'N/A'}
                </span>
              </div>
              <div className="text-[11px] font-mono text-[#71717a] mt-1">
                {confidenceScore != null && confidenceScore >= 75
                  ? 'Strong Verification'
                  : 'Partial Evidence'}
              </div>
            </div>
          </div>

          {/* Honest Confidence Factors Strip */}
          <div className="pt-3.5 border-t border-[#27272a] flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-[#71717a] mr-1">Verification Signals:</span>
            {confidenceFactors.map((f) => (
              <span
                key={f.label}
                title={f.penalty}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono border ${
                  f.ok
                    ? 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
                    : 'bg-[#111114] border-[#27272a] text-[#71717a]'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${f.ok ? 'bg-[#10b981]' : 'bg-[#52525b]'}`} />
                {f.label}
              </span>
            ))}
          </div>
        </div>

        {/* Right: Interactive Rubric Switcher */}
        <div className="xl:col-span-5">
          <section className="sheet"><h2>Historical assessment</h2><p>Recorded rubric · {report.rubricEvaluation?.preset || 'Historical version'}</p><p>Final mark · {report.rubricEvaluation?.finalScore ?? 'Pending'}</p></section>
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          3. EXECUTIVE XAI REVIEW (MASTERMIND VERDICT)
      ══════════════════════════════════════════════════════════════════════ */}
      <MastermindVerdict
        verdict={report.mastermindVerdict}
        confidenceOverride={evConf.score ?? null}
        onRegenerate={null}
        regenerating={isScanningMastermind}
      />

      {/* ══════════════════════════════════════════════════════════════════════
          4. WORKSPACE TABS (4 CLEAN FOCUSED VIEWS)
      ══════════════════════════════════════════════════════════════════════ */}
      <div className="border-b border-[#27272a]">
        <div className="flex items-center gap-1 overflow-x-auto pb-px">
          {[
            { id: 'blueprint', label: 'Project Blueprint & Map', icon: Layers },
            {
              id: 'codehealth',
              label: `ISO/IEC 5055 Health & Code Inspector (${allViolations.length})`,
              icon: ShieldCheck
            },
            { id: 'viva', label: 'Viva Assessment & SOLO Breakdown', icon: GraduationCap },
            { id: 'provenance', label: 'Provenance, Forensics & Integrity Seal', icon: Lock }
          ].map((tab) => {
            const Icon = tab.icon
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  isActive
                    ? 'border-[#6366f1] text-[#fafafa]'
                    : 'border-transparent text-[#a1a1aa] hover:text-[#fafafa]'
                }`}
              >
                <Icon className={`w-4 h-4 ${isActive ? 'text-[#6366f1]' : 'text-[#71717a]'}`} />
                <span>{tab.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* TAB 1: Project Blueprint & Map */}
      {activeTab === 'blueprint' && <ProjectBlueprintPanel report={report} />}

      {/* TAB 2: ISO/IEC 5055 Health & Split-Pane Code Inspector */}
      {activeTab === 'codehealth' && (
        <div className="space-y-6">
          <ISO5055HealthPanel
            iso5055Health={report.iso5055Health}
            projectEngineeringQuality={report.projectEngineeringQuality}
          />

          {/* Split-Pane Issue Feed + Read-Only Monaco Code Inspector */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left Rail: AST Violation Feed */}
            <div className="lg:col-span-5 bg-[#18181b] border border-[#27272a] rounded-xl flex flex-col h-[540px] overflow-hidden">
              <div className="px-4 py-3.5 border-b border-[#27272a] bg-[#111114] flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-[#fafafa]">Structural & Safety Findings</h4>
                  <p className="text-[11px] text-[#71717a]">
                    Select a finding to inspect the exact source line
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-xs font-mono text-[#a1a1aa]">
                  {allViolations.length}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-[#27272a]">
                {allViolations.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center p-6 text-center">
                    <CheckCircle2 className="w-8 h-8 text-[#10b981] mb-2" />
                    <p className="text-sm font-medium text-[#fafafa]">No AST Violations Detected</p>
                    <p className="text-xs text-[#71717a] mt-1">
                      Scanned modules met cyclomatic, nesting, and error-boundary thresholds.
                    </p>
                  </div>
                ) : (
                  allViolations.map((v) => {
                    const isSelected = selectedViolation?._key === v._key || (
                      selectedViolation?.lineStart === v.lineStart &&
                      selectedViolation?.violationType === v.violationType &&
                      sanitizePath(activeFile?.filePath) === v.cleanPath
                    )
                    return (
                      <button
                        key={v._key}
                        type="button"
                        onClick={() => {
                          setActiveFile(v.fileAnalysis)
                          setSelectedViolation(v)
                        }}
                        className={`w-full text-left p-4 transition-colors space-y-1.5 ${
                          isSelected ? 'bg-[#6366f1]/10' : 'hover:bg-[#111114]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#fafafa] truncate">
                            {v.violationType || 'Code Quality Issue'}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase border shrink-0 ${
                              v.severity === 'critical'
                                ? 'bg-[#ef4444]/10 text-[#ef4444] border-[#ef4444]/30'
                                : 'bg-[#f59e0b]/10 text-[#f59e0b] border-[#f59e0b]/30'
                            }`}
                          >
                            {v.severity || 'warning'}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-[#38bdf8] truncate">
                          {v.cleanPath} · Line {v.lineStart}
                        </div>
                        {(v.remediation?.explanation || v.recommendation || v.message) && (
                          <p className="text-xs text-[#a1a1aa] line-clamp-2 leading-relaxed">
                            {v.remediation?.explanation || v.recommendation || v.message}
                          </p>
                        )}
                      </button>
                    )
                  })
                )}
              </div>
            </div>

            {/* Right Pane: File Picker + Read-Only Monaco Editor + Advice Banner */}
            <div className="lg:col-span-7 bg-[#18181b] border border-[#27272a] rounded-xl flex flex-col h-[540px] overflow-hidden">
              <div className="px-4 py-3 border-b border-[#27272a] bg-[#111114] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <FileCode className="w-4 h-4 text-[#6366f1] shrink-0" />
                  <span className="text-xs font-mono font-medium text-[#fafafa] truncate">
                    {activeFile?.filePath ? sanitizePath(activeFile.filePath) : 'Select a source file'}
                  </span>
                  {activeFile?.linesOfCode > 0 && (
                    <span className="text-[11px] font-mono text-[#71717a] shrink-0">
                      ({activeFile.linesOfCode} LOC)
                    </span>
                  )}
                </div>

                <select
                  value={activeFile?.filePath || ''}
                  onChange={(e) => {
                    const match = fileAnalyses.find((f) => f.filePath === e.target.value)
                    if (match) {
                      setActiveFile(match)
                      setSelectedViolation(match.violations?.[0] || null)
                    }
                  }}
                  className="bg-[#18181b] border border-[#27272a] rounded-lg px-3 py-1.5 text-xs font-mono text-[#fafafa] focus:outline-none focus:border-[#6366f1] max-w-xs"
                >
                  {fileAnalyses.map((f, idx) => (
                    <option key={idx} value={f.filePath}>
                      {sanitizePath(f.filePath)}
                    </option>
                  ))}
                </select>
              </div>

              {selectedViolation && (
                <div className="px-4 py-2.5 bg-[#111114] border-b border-[#27272a] flex items-start gap-2.5 text-xs">
                  <AlertTriangle className="w-4 h-4 text-[#f59e0b] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <span className="font-semibold text-[#fafafa]">
                      Line {selectedViolation.lineStart}:{' '}
                    </span>
                    <span className="text-[#a1a1aa]">
                      {selectedViolation.recommendation ||
                        selectedViolation.remediation?.explanation ||
                        selectedViolation.message ||
                        selectedViolation.violationType}
                    </span>
                  </div>
                </div>
              )}

              <div className="flex-1 min-h-0">
                <Editor
                  height="100%"
                  language="javascript"
                  theme="vs-dark"
                  value={activeFile?.codeContent || '// Select a file from the dropdown to inspect source code.'}
                  onMount={(editor) => {
                    editorRef.current = editor
                  }}
                  options={{
                    readOnly: true,
                    minimap: { enabled: false },
                    fontSize: 12,
                    fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                    scrollBeyondLastLine: false,
                    lineNumbers: 'on',
                    glyphMargin: true,
                    renderLineHighlight: 'all'
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Viva Assessment & SOLO Breakdown */}
      {activeTab === 'viva' && (
        <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-[#27272a]">
            <div>
              <h3 className="text-base font-semibold text-[#fafafa]">
                Research-Backed Oral Viva Assessment (SOLO Taxonomy)
              </h3>
              <p className="text-xs text-[#71717a] mt-1">
                {isVivaScored
                  ? 'Verified oral comprehension breakdown across 5 Schulte Block Model / QLC categories.'
                  : `${vivaCategoryCounts.total} blueprint-grounded defense questions ready across 5 categories.`}
              </p>
            </div>
          </div>

          {isVivaScored ? (
            <div className="space-y-6">
              {/* Scored Summary Strip */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a]">
                  <div className="text-xs text-[#71717a]">Overall Viva Score</div>
                  <div className="text-2xl font-bold font-mono text-[#fafafa] mt-1">
                    {vivaScore ?? 'N/A'}{' '}
                    <span className="text-xs font-normal text-[#71717a]">/ 100</span>
                  </div>
                </div>
                <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a]">
                  <div className="text-xs text-[#71717a]">SOLO Taxonomy Attainment</div>
                  <div className="text-lg font-semibold text-[#fafafa] mt-1">
                    {soloLevel ? `Level ${soloLevel} · ${soloLabel}` : 'Recorded'}
                  </div>
                </div>
                <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a]">
                  <div className="text-xs text-[#71717a]">Evaluation Mode</div>
                  <div className="text-sm font-mono text-[#a5b4fc] mt-2">
                    {devComp.soloSummary?.gradedMode === 'professor_live' || activeSession?.mode === 'professor_live'
                      ? 'Professor Live Viva Desk'
                      : 'Student Self-Defense'}
                  </div>
                </div>
              </div>

              {/* 5-Category Performance Bars */}
              {Object.keys(categoryBreakdown).length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-[#a1a1aa]">
                    Category Breakdown
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {VIVA_CATEGORY_LIST.map((cat) => {
                      const scoreVal = categoryBreakdown[cat.key]
                      if (scoreVal === undefined) return null
                      return (
                        <div key={cat.key} className="p-3.5 rounded-lg bg-[#111114] border border-[#27272a] space-y-2">
                          <div className="flex justify-between items-center text-xs">
                            <span className="font-medium text-[#fafafa]">{cat.title}</span>
                            <span className="font-mono font-semibold text-[#fafafa]">{scoreVal}/100</span>
                          </div>
                          <div className="h-1.5 bg-[#18181b] rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#6366f1]"
                              style={{ width: `${Math.min(100, Math.max(0, scoreVal))}%` }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Evaluated Responses */}
              {Array.isArray(activeSession?.responses) && activeSession.responses.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-[#a1a1aa]">
                    Per-Question SOLO Feedback
                  </h4>
                  <div className="space-y-3">
                    {activeSession.responses.map((resp, idx) => {
                      const qMeta = (activeSession.questions || []).find((q) => q.id === resp.questionId)
                      return (
                        <div key={resp.questionId || idx} className="p-4 rounded-lg bg-[#111114] border border-[#27272a] space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#fafafa]">
                              Q{idx + 1}: {qMeta?.question || resp.questionId}
                            </span>
                            {resp.soloLevel && (
                              <span className={`px-2 py-0.5 rounded text-[10px] font-mono border ${getSoloLevelStyle(resp.soloLevel).pillClass}`}>
                                SOLO L{resp.soloLevel} · {resp.soloLabel} ({resp.evaluatorScore ?? '—'})
                              </span>
                            )}
                          </div>
                          {resp.answer && (
                            <p className="text-xs text-[#71717a] font-mono">
                              Response: {resp.answer}
                            </p>
                          )}
                          {resp.evaluatorFeedback && (
                            <p className="text-xs text-[#a1a1aa] leading-relaxed">
                              Feedback: {resp.evaluatorFeedback}
                            </p>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Pre-Viva Category Bank Overview (No answer keys leaked!) */
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {VIVA_CATEGORY_LIST.map((cat, idx) => (
                <div key={cat.key} className="p-4 rounded-lg bg-[#111114] border border-[#27272a] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono text-[#6366f1]">Category {idx + 1}</span>
                    <span className="px-2 py-0.5 rounded bg-[#18181b] border border-[#27272a] text-[11px] font-mono text-[#fafafa]">
                      {vivaCategoryCounts.counts[cat.key] || 0} Qs
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-[#fafafa]">{cat.title}</div>
                  <div className="text-[11px] text-[#71717a]">{cat.basis}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Provenance, Forensics & Integrity Seal */}
      {activeTab === 'provenance' && (
        <div className="space-y-6">
          <ProvenanceCard
            reportId={report._id}
            candidateInfo={report.candidateInfo}
            provenance={report.provenance}
            auditSignature={report.auditSignature}
            submissionArchiveHash={report.submissionArchiveHash}
          />

          {/* Snapshot Artifact Forensics */}
          <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-[#fafafa]">Snapshot Artifact Forensics</h3>
              <p className="text-xs text-[#71717a] mt-0.5">
                Factual archive timestamp clustering, declared vs. used packages, and style consistency telemetry.
              </p>
            </div>

            {forensics ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a]">
                  <div className="text-[11px] uppercase tracking-wider text-[#71717a]">Archive Timestamps</div>
                  <div className="text-sm font-mono font-semibold text-[#fafafa] mt-1">
                    {forensics.timestampClustering?.isAnomaly
                      ? `Anomaly Flagged (${forensics.timestampClustering.anomalyScore ?? 0}%)`
                      : 'Normal / None Flagged'}
                  </div>
                </div>

                <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a]">
                  <div className="text-[11px] uppercase tracking-wider text-[#71717a]">Unused Dependencies</div>
                  <div className="text-sm font-mono font-semibold text-[#fafafa] mt-1">
                    {forensics.dependencyAudit?.unusedDependencies?.length ?? 0} unused packages
                  </div>
                  {forensics.dependencyAudit?.unusedDependencies?.length > 0 && (
                    <div className="text-[11px] font-mono text-[#a1a1aa] mt-1.5 truncate">
                      {forensics.dependencyAudit.unusedDependencies.slice(0, 4).join(', ')}
                    </div>
                  )}
                </div>

                <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a]">
                  <div className="text-[11px] uppercase tracking-wider text-[#71717a]">Style Consistency</div>
                  <div className="text-sm font-mono font-semibold text-[#fafafa] mt-1">
                    {forensics.styleInconsistencies?.anomalyScore != null && forensics.styleInconsistencies.anomalyScore > 0
                      ? `${forensics.styleInconsistencies.anomalyScore}% variance`
                      : 'Consistent'}
                  </div>
                  {forensics.styleInconsistencies?.anomalyScore > 0 && forensics.styleInconsistencies?.details && (
                    <div className="text-[11px] text-[#a1a1aa] mt-1.5 leading-snug">
                      {forensics.styleInconsistencies.details}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-[#111114] border border-[#27272a] text-xs text-[#71717a]">
                No artifact forensics metadata recorded for this submission.
              </div>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          PUBLIC SHARE LINK MODAL
      ══════════════════════════════════════════════════════════════════════ */}
      {shareModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShareModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Share Anonymized Report"
        >
          <div
            className="w-full max-w-md bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#fafafa]">Share Anonymized Report</h3>
              <button
                type="button"
                aria-label="Close share dialog"
                onClick={() => setShareModalOpen(false)}
                className="p-1 rounded-lg text-[#71717a] hover:text-[#fafafa] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#a1a1aa] leading-relaxed">
              Public reports expose high-level ISO/IEC 5055 scores, architecture summaries, and Ed25519 signature status while stripping all source snippets and Viva answer keys.
            </p>

            {report.isPublic && publicShareUrl ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    value={publicShareUrl}
                    className="flex-1 bg-[#111114] border border-[#27272a] rounded-lg px-3 py-2 text-xs font-mono text-[#fafafa]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(publicShareUrl).catch(() => {})
                      setCopiedPublicUrl(true)
                      setTimeout(() => setCopiedPublicUrl(false), 2000)
                    }}
                    className="px-3 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    {copiedPublicUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedPublicUrl ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <button
                  type="button"
                  disabled={shareLoading}
                  onClick={() => handleToggleShare(false)}
                  className="w-full py-2 rounded-lg bg-[#ef4444]/10 border border-[#ef4444]/30 text-[#ef4444] text-xs font-medium hover:bg-[#ef4444]/15 transition-colors disabled:opacity-50"
                >
                  Revoke Public Access
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={shareLoading}
                onClick={() => handleToggleShare(true)}
                className="w-full py-2.5 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium transition-colors disabled:opacity-50"
              >
                {shareLoading ? 'Enabling Link...' : 'Generate Public Share Link'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
