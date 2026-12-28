/**
 * client/src/pages/History/HistoryPage.jsx
 * Institutional Evaluation Queue (Evaluator Workbench) & Audit Comparison Portal
 */
import { useEffect, useState, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Search,
  ShieldCheck,
  FolderSearch,
  ChevronRight,
  ChevronLeft,
  GraduationCap,
  Plus,
  User as UserIcon,
  RotateCw,
  GitCompare,
  AlertCircle
} from 'lucide-react'
import { fetchAuditHistory, compareAudits } from '../../api/index.js'
import AuditComparisonModal from '../../components/Dashboard/AuditComparisonModal.jsx'
import { getSoloLevelStyle } from '../../constants/designTokens.js'

const PAGE_SIZE = 10

function isReportOutOfScope(r) {
  return (
    r?.rubricEvaluation?.status === 'out_of_scope' ||
    r?.mastermindVerdict?.executiveVerdict?.primaryRiskCategory === 'STACK_OUT_OF_SCOPE'
  )
}

function isReportFinalized(r) {
  if (!r || r.status !== 'completed' || isReportOutOfScope(r)) return false
  return r.rubricEvaluation?.status === 'finalized' || r.verifiedDeveloperCompetency?.overallScore != null
}

function getIsoScoreTone(score) {
  if (score == null) return 'text-[#71717a]'
  if (score >= 80) return 'text-[#10b981]'
  if (score >= 60) return 'text-[#38bdf8]'
  return 'text-[#f59e0b]'
}

export default function HistoryPage() {
  const navigate = useNavigate()

  const [reports, setReports] = useState([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('All')
  const [currentPage, setCurrentPage] = useState(1)

  const [selectedIds, setSelectedIds] = useState([])
  const [comparing, setComparing] = useState(false)
  const [comparisonData, setComparisonData] = useState(null)
  const [compareError, setCompareError] = useState('')

  useEffect(() => {
    setLoading(true)
    setSelectedIds([])
    fetchAuditHistory()
      .then(({ data }) => setReports(data.reports || []))
      .catch(() => setReports([]))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    setCurrentPage(1)
  }, [searchQuery, statusFilter])

  const toggleSelectReport = (id) => {
    setCompareError('')
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id)
      if (prev.length >= 2) return [prev[1], id]
      return [...prev, id]
    })
  }

  const handleRunCompare = async () => {
    if (selectedIds.length !== 2 || comparing) return
    setComparing(true)
    setCompareError('')
    try {
      const [idA, idB] = selectedIds
      const repA = reports.find((r) => r._id === idA)
      const repB = reports.find((r) => r._id === idB)
      let baseId = idA
      let targetId = idB
      if (repA?.createdAt && repB?.createdAt && new Date(repA.createdAt) > new Date(repB.createdAt)) {
        baseId = idB
        targetId = idA
      }
      const { data } = await compareAudits(baseId, targetId)
      setComparisonData(data)
    } catch (err) {
      setCompareError(err.response?.data?.message || 'Unable to compare selected reports.')
    } finally {
      setComparing(false)
    }
  }

  const filterCounts = useMemo(() => {
    return {
      All: reports.length,
      'Needs Viva': reports.filter((r) => r.status === 'completed' && !isReportOutOfScope(r) && !isReportFinalized(r)).length,
      Finalized: reports.filter((r) => isReportFinalized(r)).length,
      'Out of Scope': reports.filter((r) => isReportOutOfScope(r)).length,
      Failed: reports.filter((r) => r.status === 'failed').length
    }
  }, [reports])

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return reports.filter((r) => {
      const hashValue = (r.submissionArchiveHash || r.auditSignature || '').toLowerCase()
      const candidateName = (r.candidateInfo?.name || '').toLowerCase()
      const evaluatorName = (r.user?.name || '').toLowerCase()
      const candidateReg = (r.candidateInfo?.regNo || '').toLowerCase()
      const candidateEmail = (r.candidateInfo?.email || r.user?.email || '').toLowerCase()
      const projectName = (r.submissionName || '').toLowerCase()

      const matchesSearch =
        !q ||
        projectName.includes(q) ||
        hashValue.includes(q) ||
        candidateName.includes(q) ||
        evaluatorName.includes(q) ||
        candidateReg.includes(q) ||
        candidateEmail.includes(q)

      if (!matchesSearch) return false

      const oos = isReportOutOfScope(r)
      const fin = isReportFinalized(r)

      if (statusFilter === 'Needs Viva') return r.status === 'completed' && !oos && !fin
      if (statusFilter === 'Finalized') return fin
      if (statusFilter === 'Out of Scope') return oos
      if (statusFilter === 'Failed') return r.status === 'failed'
      return true
    })
  }, [reports, searchQuery, statusFilter])

  const totalPages = Math.max(1, Math.ceil(filteredReports.length / PAGE_SIZE))
  const safePage = Math.min(currentPage, totalPages)
  const startIdx = (safePage - 1) * PAGE_SIZE
  const endIdx = Math.min(startIdx + PAGE_SIZE, filteredReports.length)
  const pageReports = filteredReports.slice(startIdx, endIdx)

  return (
    <div className="space-y-6 pb-20">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#27272a]">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <h1 className="text-xl sm:text-2xl font-semibold text-[#fafafa] tracking-tight">
              My Assessments
            </h1>
          </div>
          <p className="text-xs text-[#71717a] font-mono">
            {reports.length} forensic {reports.length === 1 ? 'record' : 'records'} loaded · select up to 2 completed in-scope audits to compare
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/upload')}
          className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] transition-colors inline-flex items-center gap-1.5 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" /> New Audit
        </button>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
        <div className="relative w-full xl:w-80">
          <Search className="w-4 h-4 text-[#71717a] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            aria-label="Search audit history"
            placeholder="Search project, student, reg no., or hash..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-[#111114] border border-[#27272a] rounded-lg pl-10 pr-4 py-2 text-xs text-[#fafafa] placeholder-[#71717a] focus:outline-none focus:border-[#6366f1]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {['All', 'Needs Viva', 'Finalized', 'Out of Scope', 'Failed'].map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] transition-colors inline-flex items-center gap-1.5 ${
                statusFilter === status
                  ? 'bg-[#27272a] border-[#3f3f46] text-[#fafafa]'
                  : 'bg-[#111114] border-[#27272a] text-[#a1a1aa] hover:text-[#fafafa]'
              }`}
            >
              <span>{status}</span>
              <span className="text-[10px] font-mono text-[#71717a]">{filterCounts[status]}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Compare Selection Action Bar */}
      {selectedIds.length === 2 && (
        <div className="bg-[#18181b] border border-[#6366f1]/40 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#fafafa]">
            <GitCompare className="w-4 h-4 text-[#6366f1]" />
            <span>Two reports selected for side-by-side ISO/IEC 5055 &amp; SOLO delta comparison.</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedIds([])
                setCompareError('')
              }}
              className="px-3 py-1.5 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#a1a1aa] hover:text-[#fafafa]"
            >
              Clear Selection
            </button>
            <button
              type="button"
              disabled={comparing}
              onClick={handleRunCompare}
              className="px-4 py-1.5 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {comparing ? <RotateCw className="w-3.5 h-3.5 animate-spin" /> : <GitCompare className="w-3.5 h-3.5" />}
              <span>Compare Selected (2)</span>
            </button>
          </div>
        </div>
      )}

      {compareError && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/35 text-xs text-rose-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{compareError}</span>
        </div>
      )}

      {/* Compact Unclipped Table Card */}
      {loading ? (
        <div className="flex items-center justify-center py-20 gap-2 text-xs font-mono text-[#a1a1aa]">
          <RotateCw className="w-4 h-4 animate-spin text-[#6366f1]" /> Loading records...
        </div>
      ) : filteredReports.length === 0 ? (
        <div className="bg-[#18181b] border border-[#27272a] rounded-xl py-16 px-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[#111114] border border-[#27272a] flex items-center justify-center mx-auto">
            <FolderSearch className="w-6 h-6 text-[#71717a]" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-[#fafafa]">No Matching Audits Found</h3>
            <p className="text-xs text-[#71717a] mt-1">
              {reports.length === 0
                ? 'Submit a full-stack JavaScript repository to start auditing.'
                : 'Adjust your search query or filter pill.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="bg-[#18181b] border border-[#27272a] rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-[#111114] border-b border-[#27272a] text-[#71717a] uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="pl-4 pr-2 py-3 w-10">Pick</th>
                  <th className="px-3 py-3 min-w-[200px]">Submission</th>
                  <th className="px-3 py-3 min-w-[160px]">Student</th>
                  <th className="px-3 py-3 w-24 text-right">ISO 5055</th>
                  <th className="px-3 py-3 w-28">Viva / SOLO</th>
                  <th className="px-3 py-3 w-24 text-right">Final Grade</th>
                  <th className="pl-3 pr-4 py-3 w-44 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272a]">
                {pageReports.map((r) => {
                  const oos = isReportOutOfScope(r)
                  const isCompleted = r.status === 'completed'
                  const canCompare = isCompleted && !oos
                  const isPicked = selectedIds.includes(r._id)

                  const isoScore = !oos
                    ? r.iso5055Health?.overallScore ?? r.projectEngineeringQuality?.overallScore ?? null
                    : null
                  const solo = r.verifiedDeveloperCompetency?.soloSummary
                  const vivaScore = !oos && isReportFinalized(r)
                    ? r.rubricEvaluation?.vivaScore ?? r.verifiedDeveloperCompetency?.overallScore ?? null
                    : null
                  const finalGrade = !oos && isReportFinalized(r) ? r.rubricEvaluation?.finalScore ?? null : null
                  const stackLabel = oos
                    ? 'Out of Scope'
                    : r.projectBlueprint?.stackProfile?.frameworkType || 'JS/TS'
                  const sig = r.auditSignature || r.submissionArchiveHash
                  const dateText = r.createdAt
                    ? new Date(r.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                    : ''

                  return (
                    <tr
                      key={r._id}
                      className={`transition-colors ${isPicked ? 'bg-[#6366f1]/5' : 'hover:bg-[#111114]'}`}
                    >
                      {/* Col 1: Compare Checkbox */}
                      <td className="pl-4 pr-2 py-3.5 align-middle">
                        <input
                          type="checkbox"
                          disabled={!canCompare}
                          checked={isPicked}
                          onChange={() => toggleSelectReport(r._id)}
                          title={
                            !isCompleted
                              ? 'Pending or failed reports cannot be compared'
                              : oos
                              ? 'Out-of-scope submissions cannot be compared'
                              : `Select ${r.submissionName} to compare`
                          }
                          aria-label={`Select ${r.submissionName} for comparison`}
                          className="w-4 h-4 rounded border-[#3f3f46] bg-[#111114] accent-[#6366f1] cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                        />
                      </td>

                      {/* Col 2: Submission + Stack Pill + Date / Hash */}
                      <td className="px-3 py-3.5 min-w-[200px] align-middle">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-[#fafafa] truncate max-w-[220px]" title={r.submissionName}>
                            {r.submissionName}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded font-mono text-[10px] border whitespace-nowrap ${
                              oos
                                ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                                : 'bg-sky-500/10 border-sky-500/30 text-sky-400'
                            }`}
                          >
                            {stackLabel}
                          </span>
                          {r.status !== 'completed' && (
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono text-[10px] border uppercase ${
                                r.status === 'failed'
                                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                                  : 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                              }`}
                            >
                              {r.status}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-[#71717a] flex items-center gap-2 mt-0.5">
                          <span>{dateText}</span>
                          {sig && (
                            <span className="inline-flex items-center gap-1">
                              <ShieldCheck className="w-3 h-3 text-[#10b981]" />
                              {sig.slice(0, 12)}...
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Col 3: Student / Candidate */}
                      <td className="px-3 py-3.5 min-w-[160px] align-middle">
                        <div className="flex items-center gap-2 min-w-0">
                          <UserIcon className="w-3.5 h-3.5 text-[#71717a] shrink-0" />
                          <div className="min-w-0">
                            <div className="font-medium text-[#fafafa] truncate max-w-[150px]">
                              {r.candidateInfo?.name || 'Unassigned Candidate'}
                            </div>
                            <div className="text-[11px] font-mono text-[#71717a] truncate max-w-[150px]">
                              {r.candidateInfo?.regNo || (r.user?.name ? `By: ${r.user.name}` : 'Former Evaluator')}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Col 4: ISO 5055 */}
                      <td className={`px-3 py-3.5 w-24 text-right font-mono font-semibold align-middle whitespace-nowrap ${getIsoScoreTone(isoScore)}`}>
                        {isoScore != null ? `${isoScore}/100` : '—'}
                      </td>

                      {/* Col 5: Viva / SOLO */}
                      <td className="px-3 py-3.5 w-28 font-mono align-middle whitespace-nowrap">
                        {oos || r.status !== 'completed' ? (
                          <span className="text-[#71717a]">{oos ? 'Out of Scope' : '—'}</span>
                        ) : vivaScore != null ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span className="text-[#fafafa] font-medium">{vivaScore}/100</span>
                            {solo?.level ? (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] border ${
                                  getSoloLevelStyle(solo.level).pillClass
                                }`}
                              >
                                L{solo.level}
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-amber-400">Pending</span>
                        )}
                      </td>

                      {/* Col 6: Final Grade */}
                      <td className="px-3 py-3.5 w-24 text-right font-mono align-middle whitespace-nowrap">
                        {oos || r.status !== 'completed' ? (
                          <span className="text-[#71717a]">—</span>
                        ) : finalGrade != null ? (
                          <span className="text-[#10b981] font-semibold">{finalGrade}/100</span>
                        ) : (
                          <span className="text-[#71717a]">Provisional</span>
                        )}
                      </td>

                      {/* Col 7: Actions (Strictly bounded & unclipped) */}
                      <td className="pl-3 pr-4 py-3.5 w-44 text-right align-middle whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => navigate(`/dashboard?reportId=${r._id}`)}
                            aria-label={`Open ${r.submissionName} report`}
                            className="px-2.5 py-1.5 rounded-md bg-[#111114] border border-[#27272a] hover:border-[#3f3f46] text-[#fafafa] text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] inline-flex items-center gap-1 shrink-0"
                          >
                            <span>Open</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="px-4 py-3 border-t border-[#27272a] bg-[#111114] flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="text-[#71717a] font-mono">
              Showing {startIdx + 1}–{endIdx} of {filteredReports.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded-md bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-[#fafafa] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Previous
              </button>
              <span className="font-mono text-[#a1a1aa] px-1">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded-md bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-[#fafafa] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {comparisonData && (
        <AuditComparisonModal
          comparison={comparisonData}
          onClose={() => setComparisonData(null)}
        />
      )}
    </div>
  )
}
