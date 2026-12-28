/**
 * src/pages/Admin/AdminConsolePage.jsx
 * Dedicated Platform Governance & System Administration Console (Role === 'admin')
 * Flat Zinc/Slate dark system (#09090b canvas, #18181b cards, #27272a borders, #6366f1 accent)
 */
import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  LayoutDashboard,
  Users,
  FileCheck2,
  Server,
  UserPlus,
  RotateCw,
  ShieldCheck,
  ShieldAlert,
  Trash2,
  Link2Off,
  ExternalLink,
  Search,
  AlertTriangle,
  CheckCircle2,
  X,
  Lock,
  Cpu,
  Database,
  KeyRound,
  Activity,
  ChevronLeft,
  ChevronRight
} from 'lucide-react'
import {
  fetchAdminOverview,
  fetchAdminUsers,
  createAdminUser,
  toggleAdminUserStatus,
  deleteAdminUser,
  fetchAdminAudits,
  revokeAdminShareLink,
  deleteAdminAudit,
  cleanupAdminAudits
} from '../../api/index.js'
import useAuthStore from '../../store/useAuthStore.js'
import { ARCH_LAYERS, SEMANTIC_STATUS } from '../../constants/designTokens.js'

const PAGE_SIZE = 10

const TABS = [
  { key: 'overview', label: 'Platform Overview', icon: LayoutDashboard },
  { key: 'users', label: 'Evaluator Accounts', icon: Users },
  { key: 'audits', label: 'Audit Moderation', icon: FileCheck2 },
  { key: 'health', label: 'System Health', icon: Server }
]

function formatUptime(seconds) {
  const s = Number(seconds || 0)
  const hrs = Math.floor(s / 3600)
  const mins = Math.floor((s % 3600) / 60)
  const secs = s % 60
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`
  if (mins > 0) return `${mins}m ${secs}s`
  return `${secs}s`
}

export default function AdminConsolePage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const { user: currentUser } = useAuthStore()

  const activeTab = useMemo(() => {
    const raw = searchParams.get('tab') || 'overview'
    return TABS.some((t) => t.key === raw) ? raw : 'overview'
  }, [searchParams])

  const setActiveTab = (tabKey) => {
    setSearchParams({ tab: tabKey })
  }

  const [overview, setOverview] = useState(null)
  const [users, setUsers] = useState([])
  const [audits, setAudits] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [toast, setToast] = useState(null)

  // Users tab state
  const [userSearch, setUserSearch] = useState('')
  const [userRoleFilter, setUserRoleFilter] = useState('all')
  const [userPage, setUserPage] = useState(1)
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState(null)
  const [busyUserId, setBusyUserId] = useState(null)

  // Audits tab state
  const [auditSearch, setAuditSearch] = useState('')
  const [auditFilter, setAuditFilter] = useState('all')
  const [auditPage, setAuditPage] = useState(1)
  const [confirmDeleteAuditId, setConfirmDeleteAuditId] = useState(null)
  const [confirmCleanupScope, setConfirmCleanupScope] = useState(null)
  const [busyAuditId, setBusyAuditId] = useState(null)

  // Provision Modal & accessible suspend confirmation state
  const [modalOpen, setModalOpen] = useState(false)
  const [creatingUser, setCreatingUser] = useState(false)
  const [modalError, setModalError] = useState('')
  const [confirmToggleUser, setConfirmToggleUser] = useState(null)
  const provisionBtnRef = useRef(null)
  const provisionDialogRef = useRef(null)
  const toggleDialogRef = useRef(null)
  const toggleTriggerRef = useRef(null)
  const [newUserForm, setNewUserForm] = useState({
    name: '',
    email: '',
    department: '',
    password: '',
    role: 'evaluator'
  })

  const closeProvisionModal = useCallback(() => {
    setModalOpen(false)
    requestAnimationFrame(() => provisionBtnRef.current?.focus())
  }, [])

  const closeToggleDialog = useCallback(() => {
    setConfirmToggleUser(null)
    requestAnimationFrame(() => toggleTriggerRef.current?.focus())
  }, [])

  useEffect(() => {
    const node = provisionDialogRef.current
    if (!node) return
    if (modalOpen && !node.open) node.showModal()
    else if (!modalOpen && node.open) node.close()
  }, [modalOpen])

  useEffect(() => {
    const node = toggleDialogRef.current
    if (!node) return
    if (confirmToggleUser && !node.open) node.showModal()
    else if (!confirmToggleUser && node.open) node.close()
  }, [confirmToggleUser])

  const pushToast = useCallback((type, message) => {
    setToast({ type, message })
    setTimeout(() => setToast(null), 4000)
  }, [])

  const loadAllData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true)
    else setLoading(true)
    try {
      const [ovRes, usersRes, auditsRes] = await Promise.all([
        fetchAdminOverview(),
        fetchAdminUsers(),
        fetchAdminAudits()
      ])
      setOverview(ovRes.data || null)
      setUsers(usersRes.data?.users || [])
      setAudits(auditsRes.data?.audits || [])
    } catch (err) {
      pushToast('error', err.response?.data?.message || 'Failed to load platform governance telemetry.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [pushToast])

  useEffect(() => {
    loadAllData(false)
  }, [loadAllData])

  useEffect(() => {
    const onEscape = () => {
      closeProvisionModal()
      closeToggleDialog()
      setConfirmDeleteUserId(null)
      setConfirmDeleteAuditId(null)
      setConfirmCleanupScope(null)
    }
    window.addEventListener('app:escape', onEscape)
    return () => window.removeEventListener('app:escape', onEscape)
  }, [closeProvisionModal, closeToggleDialog])

  // Derived filtered users & pagination
  useEffect(() => {
    setUserPage(1)
  }, [userSearch, userRoleFilter])

  useEffect(() => {
    setAuditPage(1)
  }, [auditSearch, auditFilter])

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase()
    return users.filter((u) => {
      if (userRoleFilter !== 'all' && u.role !== userRoleFilter) return false
      if (!q) return true
      return (
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        (u.department || '').toLowerCase().includes(q)
      )
    })
  }, [users, userSearch, userRoleFilter])

  const userTotalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE))
  const safeUserPage = Math.min(userPage, userTotalPages)
  const pagedUsers = filteredUsers.slice((safeUserPage - 1) * PAGE_SIZE, safeUserPage * PAGE_SIZE)

  // Derived filtered audits & pagination
  const filteredAudits = useMemo(() => {
    const q = auditSearch.trim().toLowerCase()
    return audits.filter((a) => {
      if (auditFilter === 'failed' && a.status !== 'failed') return false
      if (auditFilter === 'out_of_scope' && a.rubricEvaluation?.status !== 'out_of_scope') return false
      if (auditFilter === 'public' && !a.isPublic) return false
      if (!q) return true
      return (
        (a.submissionName || '').toLowerCase().includes(q) ||
        (a.candidateInfo?.name || '').toLowerCase().includes(q) ||
        (a.candidateInfo?.regNo || '').toLowerCase().includes(q) ||
        (a.user?.name || '').toLowerCase().includes(q) ||
        (a.user?.email || '').toLowerCase().includes(q)
      )
    })
  }, [audits, auditSearch, auditFilter])

  const auditTotalPages = Math.max(1, Math.ceil(filteredAudits.length / PAGE_SIZE))
  const safeAuditPage = Math.min(auditPage, auditTotalPages)
  const pagedAudits = filteredAudits.slice((safeAuditPage - 1) * PAGE_SIZE, safeAuditPage * PAGE_SIZE)

  const renderPagination = (totalCount, currentPage, totalPages, onPageChange) => {
    if (totalCount === 0) return null
    const startItem = (currentPage - 1) * PAGE_SIZE + 1
    const endItem = Math.min(currentPage * PAGE_SIZE, totalCount)
    return (
      <div className="px-4 py-3 border-t border-[#27272a] bg-[#111114] flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-mono text-[#71717a]">
          Showing {startItem}–{endItem} of {totalCount}
        </span>
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(currentPage - 1)}
            aria-label="Previous page"
            className="px-2.5 py-1 rounded-md bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-[#fafafa] disabled:opacity-40 inline-flex items-center gap-1"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Previous</span>
          </button>
          <span className="px-2 font-mono text-[#a1a1aa]">
            {currentPage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange(currentPage + 1)}
            aria-label="Next page"
            className="px-2.5 py-1 rounded-md bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-[#fafafa] disabled:opacity-40 inline-flex items-center gap-1"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    )
  }

  const handleCreateUser = async (e) => {
    e.preventDefault()
    setModalError('')
    setCreatingUser(true)
    try {
      await createAdminUser(newUserForm)
      closeProvisionModal()
      setNewUserForm({ name: '', email: '', department: '', password: '', role: 'evaluator' })
      pushToast('success', 'Account provisioned successfully.')
      await loadAllData(true)
    } catch (err) {
      setModalError(err.response?.data?.message || 'Failed to create account.')
    } finally {
      setCreatingUser(false)
    }
  }

  const requestToggleUserStatus = (targetUser, event) => {
    toggleTriggerRef.current = event?.currentTarget || null
    const nextActive = !(targetUser.isActive !== false)
    setConfirmToggleUser({ user: targetUser, nextActive })
  }

  const confirmToggleUserStatus = async () => {
    if (!confirmToggleUser) return
    const { user: targetUser, nextActive } = confirmToggleUser
    setBusyUserId(targetUser._id)
    try {
      await toggleAdminUserStatus(targetUser._id, nextActive)
      closeToggleDialog()
      pushToast('success', `${targetUser.email} ${nextActive ? 'activated' : 'suspended'}.`)
      await loadAllData(true)
    } catch (err) {
      pushToast('error', err.response?.data?.message || 'Failed to update account status.')
    } finally {
      setBusyUserId(null)
    }
  }

  const handleDeleteUser = async (targetUser) => {
    setBusyUserId(targetUser._id)
    try {
      await deleteAdminUser(targetUser._id)
      setConfirmDeleteUserId(null)
      pushToast('success', `Deleted account ${targetUser.email}.`)
      await loadAllData(true)
    } catch (err) {
      pushToast('error', err.response?.data?.message || 'Failed to delete account.')
    } finally {
      setBusyUserId(null)
    }
  }

  const handleRevokeShare = async (auditId) => {
    setBusyAuditId(auditId)
    try {
      await revokeAdminShareLink(auditId)
      pushToast('success', 'Public share link revoked.')
      await loadAllData(true)
    } catch (err) {
      pushToast('error', err.response?.data?.message || 'Failed to revoke public link.')
    } finally {
      setBusyAuditId(null)
    }
  }

  const handleDeleteAudit = async (auditId) => {
    setBusyAuditId(auditId)
    try {
      await deleteAdminAudit(auditId)
      setConfirmDeleteAuditId(null)
      pushToast('success', 'Audit report and linked Viva sessions removed.')
      await loadAllData(true)
    } catch (err) {
      pushToast('error', err.response?.data?.message || 'Failed to delete audit.')
    } finally {
      setBusyAuditId(null)
    }
  }

  const handleBulkCleanup = async (scope) => {
    setBusyAuditId(`cleanup-${scope}`)
    try {
      const { data } = await cleanupAdminAudits(scope)
      setConfirmCleanupScope(null)
      pushToast('success', `Cleaned ${data.deletedCount} ${scope === 'out_of_scope' ? 'out-of-scope' : 'failed'} audit(s).`)
      await loadAllData(true)
    } catch (err) {
      pushToast('error', err.response?.data?.message || 'Cleanup failed.')
    } finally {
      setBusyAuditId(null)
    }
  }

  const ovUsers = overview?.users || {}
  const ovV3 = overview?.v3 || {}
  const v3Projects = ovV3.projects || {}
  const v3Assessments = ovV3.assessments || {}
  const v3Reports = ovV3.reports || {}
  const v3ByStack = v3Projects.byStack || { MERN: 0, MEAN: 0, Other: 0 }
  const totalV3Stack = Math.max(1, (v3ByStack.MERN || 0) + (v3ByStack.MEAN || 0) + (v3ByStack.Other || 0))
  const ovAudits = overview?.audits || {}
  const ovAi = overview?.aiEngine || {}
  const ovHealth = overview?.systemHealth || {}
  const moderationCount = (ovAudits.failed || 0) + (ovAudits.outOfScope || 0)

  return (
    <div className="ops-paper admin-workspace folio space-y-6 pb-20">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-lg border text-xs font-medium flex items-center gap-2 bg-[#18181b] ${
            toast.type === 'error'
              ? 'border-[#f43f5e]/40 text-[#fda4af]'
              : 'border-[#10b981]/40 text-[#6ee7b7]'
          }`}
        >
          {toast.type === 'error' ? <ShieldAlert className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span role="status">{toast.message}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-[#27272a]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-mono font-medium border ${
                ovHealth.dbConnected === true
                  ? 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
                  : 'bg-[#f43f5e]/10 border-[#f43f5e]/30 text-[#f43f5e]'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${ovHealth.dbConnected === true ? 'bg-[#10b981]' : 'bg-[#f43f5e]'}`} />
              {ovHealth.dbConnected === true ? 'Database connected' : 'Database status unavailable'}
            </span>
            <span className="px-2.5 py-0.5 rounded-md bg-[#18181b] border border-[#27272a] text-[11px] font-mono text-[#a1a1aa]">
              Administrator workspace
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-semibold text-[#fafafa] tracking-tight">
            Platform administration
          </h1>
          <p className="text-xs text-[#71717a] mt-1">
            Manage evaluator access, historical publications and service configuration.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => loadAllData(true)}
            className="px-3.5 py-2 rounded-lg bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-xs font-medium text-[#fafafa] transition-colors inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <RotateCw className={`w-3.5 h-3.5 text-[#a1a1aa] ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh Telemetry</span>
          </button>

          <button
            ref={provisionBtnRef}
            type="button"
            id="btn-open-provision-modal"
            onClick={() => {
              setModalError('')
              setModalOpen(true)
            }}
            className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium transition-colors inline-flex items-center gap-1.5"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Provision Evaluator</span>
          </button>
        </div>
      </div>

      {/* Navigation lives solely in the left sidebar rail (single consistent admin navigation — UX-07) */}

      {loading && !overview ? (
        <div className="flex items-center justify-center py-24 gap-2.5 text-xs font-mono text-[#a1a1aa]">
          <RotateCw className="w-4 h-4 animate-spin text-[#6366f1]" />
          <span>Loading platform governance telemetry...</span>
        </div>
      ) : (
        <>
          {/* ══════════ TAB 1: PLATFORM OVERVIEW ══════════ */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-2">
                  <div className="flex items-center justify-between text-xs text-[#71717a]">
                    <span>Evaluator Accounts</span>
                    <Users className="w-4 h-4 text-[#6366f1]" />
                  </div>
                  <div className="text-2xl font-bold font-mono text-[#fafafa]">
                    {ovUsers.activeEvaluators ?? 0}
                    <span className="text-xs font-normal text-[#71717a]"> / {ovUsers.evaluators ?? 0} active</span>
                  </div>
                  <div className="text-[11px] font-mono text-[#a1a1aa]">
                    {ovUsers.admins ?? 0} Admin(s) · {ovUsers.suspendedEvaluators ?? 0} Suspended
                  </div>
                </div>

                <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-2">
                  <div className="flex items-center justify-between text-xs text-[#71717a]">
                    <span>v3.1 Submitted Projects</span>
                    <FileCheck2 className="w-4 h-4 text-[#10b981]" />
                  </div>
                  <div className="text-2xl font-bold font-mono text-[#fafafa]">
                    {v3Projects.total ?? 0}
                    <span className="text-xs font-normal text-[#71717a]"> snapshots</span>
                  </div>
                  <div className="text-[11px] font-mono text-[#a1a1aa]">
                    {v3Projects.ready ?? 0} Supported · {v3Projects.partialOrLimited ?? 0} Limited · {v3Projects.failed ?? 0} Failed
                  </div>
                </div>

                <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-2">
                  <div className="flex items-center justify-between text-xs text-[#71717a]">
                    <span>Active Examinations</span>
                    <Users className="w-4 h-4 text-[#f59e0b]" />
                  </div>
                  <div className="text-2xl font-bold font-mono text-[#fafafa]">
                    {v3Assessments.activeExaminations ?? v3Assessments.inProgress ?? 0}
                    <span className="text-xs font-normal text-[#71717a]"> in progress</span>
                  </div>
                  <div className="text-[11px] font-mono text-[#a1a1aa]">
                    {v3Assessments.readyToStart ?? 0} Ready · {v3Assessments.submitted ?? 0} Review · {v3Assessments.approved ?? 0} Done
                  </div>
                </div>

                <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-2">
                  <div className="flex items-center justify-between text-xs text-[#71717a]">
                    <span>Issued Signed Reports</span>
                    <ShieldCheck className="w-4 h-4 text-[#38bdf8]" />
                  </div>
                  <div className="text-2xl font-bold font-mono text-[#fafafa]">
                    {v3Reports.issued ?? 0}
                  </div>
                  <div className="text-[11px] font-mono text-[#a1a1aa]">
                    {v3Reports.withdrawn ?? 0} Withdrawn · Ed25519 Signed
                  </div>
                </div>
              </div>

              {/* Distribution Bars + Legacy v2 Audit Moderation */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-7 bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-5">
                  <div>
                    <h2 className="text-sm font-semibold text-[#fafafa]">v3.1 Architecture Stack Distribution</h2>
                    <p className="text-xs text-[#71717a] mt-0.5">Breakdown of analyzed v3.1 project snapshots by detected stack.</p>
                    <div className="h-2.5 w-full bg-[#111114] border border-[#27272a] rounded-full overflow-hidden flex mt-3">
                      <div
                        className="h-full"
                        style={{
                          width: `${Math.round(((v3ByStack.MERN || 0) / totalV3Stack) * 100)}%`,
                          backgroundColor: '#3746b7'
                        }}
                        title={`MERN: ${v3ByStack.MERN || 0}`}
                      />
                      <div
                        className="h-full"
                        style={{
                          width: `${Math.round(((v3ByStack.MEAN || 0) / totalV3Stack) * 100)}%`,
                          backgroundColor: '#0284c7'
                        }}
                        title={`MEAN: ${v3ByStack.MEAN || 0}`}
                      />
                      <div
                        className="h-full"
                        style={{
                          width: `${Math.round(((v3ByStack.Other || 0) / totalV3Stack) * 100)}%`,
                          backgroundColor: '#64748b'
                        }}
                        title={`Other / Limited: ${v3ByStack.Other || 0}`}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-4 mt-2.5 text-xs font-mono text-[#a1a1aa]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: '#3746b7' }} /> MERN: {v3ByStack.MERN || 0}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: '#0284c7' }} /> MEAN: {v3ByStack.MEAN || 0}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: '#64748b' }} /> Other: {v3ByStack.Other || 0}
                      </span>
                    </div>
                  </div>

                  <div className="pt-4 border-t border-[#27272a] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-[#fafafa]">External Provider &amp; Offline Boundary</h2>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                          ovAi.reasoning?.state === 'DISABLED'
                            ? 'bg-[#111114] border-[#27272a] text-[#a1a1aa]'
                            : 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
                        }`}
                      >
                        {({
                          DISABLED: 'Disabled (Offline Local Mode)',
                          RATE_LIMITED: 'Rate Limited',
                          VERIFIED_IN_PROCESS: 'Verified in Process',
                          CONFIGURED_UNVERIFIED: 'Configured (Unverified)',
                          UNAVAILABLE: 'Unavailable'
                        })[ovAi.reasoning?.state] || 'Disabled'}
                      </span>
                    </div>
                    <p className="text-xs text-[#71717a]">
                      Ordinary participant assessments run locally without sending source or answers to external models.
                    </p>
                  </div>
                </div>

                <div className="lg:col-span-5 bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[#fafafa]">Legacy v2 Archive &amp; Moderation</h2>
                    <span className="text-[11px] font-mono text-[#71717a] shrink-0 whitespace-nowrap">{moderationCount} alert(s)</span>
                  </div>
                  <p className="text-xs text-[#71717a]">
                    Historical v2 records: <span className="font-mono text-[#a1a1aa]">{ovAudits.completed ?? 0} / {ovAudits.total ?? 0}</span> completed ·{' '}
                    <span className="font-mono text-[#a1a1aa]">{ovAudits.vivaFinalized ?? 0}</span> SOLO vivas
                  </p>

                  <div className="space-y-2.5 pt-1">
                    <div className="p-3 rounded-lg bg-[#111114] border border-[#27272a] flex items-center justify-between gap-3">
                      <div className="text-xs">
                        <div className="font-medium text-[#fafafa]">Out-of-Scope Non-JS Archives</div>
                        <div className="text-[#71717a] text-[11px]">{ovAudits.outOfScope ?? 0} archive(s) blocked before deep scan</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAuditFilter('out_of_scope')
                          setActiveTab('audits')
                        }}
                        className="px-2.5 py-1.5 rounded-md bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-[11px] font-medium text-[#fafafa]"
                      >
                        Moderate
                      </button>
                    </div>

                    <div className="p-3 rounded-lg bg-[#111114] border border-[#27272a] flex items-center justify-between gap-3">
                      <div className="text-xs">
                        <div className="font-medium text-[#fafafa]">Failed Background Jobs</div>
                        <div className="text-[#71717a] text-[11px]">{ovAudits.failed ?? 0} failed record(s) eligible for cleanup</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAuditFilter('failed')
                          setActiveTab('audits')
                        }}
                        className="px-2.5 py-1.5 rounded-md bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-[11px] font-medium text-[#fafafa]"
                      >
                        Inspect
                      </button>
                    </div>

                    <div className="p-3 rounded-lg bg-[#111114] border border-[#27272a] flex items-center justify-between gap-3">
                      <div className="text-xs">
                        <div className="font-medium text-[#fafafa]">Active Public Share Links</div>
                        <div className="text-[#71717a] text-[11px]">{ovAudits.publicLinksActive ?? 0} report(s) publicly exposed</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAuditFilter('public')
                          setActiveTab('audits')
                        }}
                        className="px-2.5 py-1.5 rounded-md bg-[#18181b] border border-[#27272a] hover:border-[#3f3f46] text-[11px] font-medium text-[#fafafa]"
                      >
                        Review Links
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ══════════ TAB 2: EVALUATOR ACCOUNTS ══════════ */}
          {activeTab === 'users' && (
            <div className="space-y-4">
              <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative w-full md:w-80">
                  <Search className="w-4 h-4 text-[#71717a] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    aria-label="Search accounts"
                    placeholder="Search name, email, or department..."
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    className="w-full bg-[#111114] border border-[#27272a] rounded-lg pl-10 pr-4 py-2 text-xs text-[#fafafa] placeholder-[#71717a] focus:outline-none focus:border-[#6366f1]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { key: 'all', label: 'All' },
                    { key: 'evaluator', label: 'Evaluators' },
                    { key: 'admin', label: 'Admins' }
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setUserRoleFilter(f.key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        userRoleFilter === f.key
                          ? 'bg-[#6366f1] border-[#6366f1] text-white'
                          : 'bg-[#111114] border-[#27272a] text-[#a1a1aa] hover:text-[#fafafa]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-[#18181b] border border-[#27272a] rounded-xl overflow-hidden">
                {/* Mobile Responsive Cards (< md) */}
                <div className="md:hidden divide-y divide-[#27272a]">
                  {pagedUsers.map((u) => {
                    const isSelf = String(u._id) === String(currentUser?._id)
                    const active = u.isActive !== false
                    const isBusy = busyUserId === u._id
                    return (
                      <div key={u._id} className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[#fafafa] truncate">{u.name}</div>
                            <div className="text-[11px] font-mono text-[#a1a1aa] truncate">{u.email}</div>
                            <div className="text-[11px] font-mono text-[#71717a] truncate">
                              {u.department || 'General Academic Panel'} · {u.projectCount ?? 0} v3 projects · {u.auditCount ?? 0} legacy
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded text-[10px] font-mono border capitalize ${
                                u.role === 'admin'
                                  ? 'bg-[#f43f5e]/10 border-[#f43f5e]/30 text-[#fda4af]'
                                  : 'bg-[#10b981]/10 border-[#10b981]/30 text-[#34d399]'
                              }`}
                            >
                              {u.role}
                            </span>
                            <span
                              className={`inline-flex px-2 py-0.5 rounded text-[10px] font-mono border ${
                                active
                                  ? 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
                                  : 'bg-[#f43f5e]/10 border-[#f43f5e]/30 text-[#f43f5e]'
                              }`}
                            >
                              {active ? 'Active' : 'Suspended'}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                          {isSelf ? (
                            <span className="px-2.5 py-1 rounded-md bg-[#111114] border border-[#27272a] text-[11px] font-mono text-[#71717a]">
                              Current Session
                            </span>
                          ) : confirmDeleteUserId === u._id ? (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDeleteUser(u)}
                                className="px-2.5 py-1 rounded-md bg-[#f43f5e] text-white text-[11px] font-medium"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserId(null)}
                                className="px-2.5 py-1 rounded-md bg-[#111114] border border-[#27272a] text-[#a1a1aa] text-[11px]"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={(e) => requestToggleUserStatus(u, e)}
                                className={`px-2.5 py-1 rounded-md border text-[11px] font-medium ${
                                  active
                                    ? 'bg-[#111114] border-[#f59e0b]/35 text-[#fbbf24]'
                                    : 'bg-[#111114] border-[#10b981]/35 text-[#34d399]'
                                }`}
                              >
                                {active ? 'Suspend' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteUserId(u._id)}
                                aria-label={`Delete ${u.email}`}
                                className="p-1.5 rounded-md bg-[#111114] border border-[#27272a] text-[#a1a1aa] hover:text-[#f43f5e]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    )
                  })}
                  {filteredUsers.length === 0 && (
                    <div className="px-4 py-12 text-center text-xs text-[#71717a]">
                      No accounts match the active filter criteria.
                    </div>
                  )}
                </div>

                {/* Desktop & Laptop Unclipped Table (md+) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#111114] border-b border-[#27272a] text-[#71717a] uppercase text-[10px] tracking-wider">
                      <tr>
                        <th className="pl-4 pr-2.5 py-3">Account &amp; Department</th>
                        <th className="px-2.5 py-3">Email</th>
                        <th className="px-2.5 py-3 w-24">Role</th>
                        <th className="px-2.5 py-3 w-24">Status</th>
                        <th className="px-2.5 py-3 w-28 text-right">Projects / Legacy</th>
                        <th className="hidden xl:table-cell px-2.5 py-3 w-28">Created</th>
                        <th className="pl-2.5 pr-4 py-3 w-40 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#27272a]">
                      {pagedUsers.map((u) => {
                        const isSelf = String(u._id) === String(currentUser?._id)
                        const active = u.isActive !== false
                        const isBusy = busyUserId === u._id

                        return (
                          <tr key={u._id} className="hover:bg-[#111114]/60 transition-colors">
                            <td className="pl-4 pr-2.5 py-3.5 max-w-[200px]">
                              <div className="font-medium text-[#fafafa] truncate">{u.name}</div>
                              <div className="text-[11px] font-mono text-[#71717a] truncate">
                                {u.department || 'General Academic Panel'}
                              </div>
                            </td>
                            <td className="px-2.5 py-3.5 font-mono text-[#a1a1aa] max-w-[210px] truncate">{u.email}</td>
                            <td className="px-2.5 py-3.5">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded text-[11px] font-mono border capitalize ${
                                  u.role === 'admin'
                                    ? 'bg-[#f43f5e]/10 border-[#f43f5e]/30 text-[#fda4af]'
                                    : 'bg-[#10b981]/10 border-[#10b981]/30 text-[#34d399]'
                                }`}
                              >
                                {u.role}
                              </span>
                            </td>
                            <td className="px-2.5 py-3.5">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded text-[11px] font-mono border ${
                                  active
                                    ? 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
                                    : 'bg-[#f43f5e]/10 border-[#f43f5e]/30 text-[#f43f5e]'
                                }`}
                              >
                                {active ? 'Active' : 'Suspended'}
                              </span>
                            </td>
                            <td className="px-2.5 py-3.5 text-right font-mono text-[#fafafa]">
                              {u.projectCount ?? 0} / {u.auditCount ?? 0}
                            </td>
                            <td className="hidden xl:table-cell px-2.5 py-3.5 font-mono text-[#71717a] whitespace-nowrap">
                              {new Date(u.createdAt).toLocaleDateString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric'
                              })}
                            </td>
                            <td className="pl-2.5 pr-4 py-3.5 text-right whitespace-nowrap">
                              {isSelf ? (
                                <span className="px-2.5 py-1 rounded-md bg-[#111114] border border-[#27272a] text-[11px] font-mono text-[#71717a]">
                                  Current Session
                                </span>
                              ) : confirmDeleteUserId === u._id ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleDeleteUser(u)}
                                    className="px-2.5 py-1 rounded-md bg-[#f43f5e] text-white text-[11px] font-medium hover:bg-[#e11d48] disabled:opacity-50"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteUserId(null)}
                                    className="px-2 py-1 rounded-md bg-[#111114] border border-[#27272a] text-[#a1a1aa] text-[11px]"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={(e) => requestToggleUserStatus(u, e)}
                                    className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors disabled:opacity-50 ${
                                      active
                                        ? 'bg-[#111114] border-[#f59e0b]/35 text-[#fbbf24] hover:bg-[#f59e0b]/10'
                                        : 'bg-[#111114] border-[#10b981]/35 text-[#34d399] hover:bg-[#10b981]/10'
                                    }`}
                                  >
                                    {active ? 'Suspend' : 'Activate'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => setConfirmDeleteUserId(u._id)}
                                    aria-label={`Delete ${u.email}`}
                                    className="p-1.5 rounded-md bg-[#111114] border border-[#27272a] hover:border-[#f43f5e]/45 text-[#a1a1aa] hover:text-[#f43f5e] transition-colors disabled:opacity-50"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                      {filteredUsers.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-4 py-12 text-center text-xs text-[#71717a]">
                            No accounts match the active filter criteria.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(filteredUsers.length, safeUserPage, userTotalPages, setUserPage)}
              </div>
            </div>
          )}

          {/* ══════════ TAB 3: AUDIT MODERATION ══════════ */}
          {activeTab === 'audits' && (
            <div className="space-y-4">
              <div className="bg-[#18181b] border border-[#27272a] rounded-xl px-4 py-3 text-xs text-[#a1a1aa]">
                Moderating historical <span className="font-mono text-[#fafafa]">v2</span> AuditReport records. Active <span className="font-mono text-[#fafafa]">v3.1</span> projects and issued reports appear on <span className="font-mono text-[#fafafa]">Platform Overview</span>.
              </div>
              <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1">
                  <div className="relative flex-1 max-w-xs">
                    <Search className="w-3.5 h-3.5 text-[#71717a] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="admin-audit-search"
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder="Search project, student, reg no., evaluator..."
                      aria-label="Search audits"
                      className="w-full bg-[#111114] border border-[#27272a] rounded-lg pl-9 pr-3 py-1.5 text-xs text-[#fafafa] placeholder-[#71717a] focus:outline-none focus:border-[#6366f1]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { key: 'all', label: 'All' },
                    { key: 'out_of_scope', label: 'Out of Scope' },
                    { key: 'failed', label: 'Failed' },
                    { key: 'public', label: 'Active Public Links' }
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setAuditFilter(f.key)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        auditFilter === f.key
                          ? 'bg-[#6366f1] border-[#6366f1] text-white'
                          : 'bg-[#111114] border-[#27272a] text-[#a1a1aa] hover:text-[#fafafa]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {confirmCleanupScope === 'out_of_scope' ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyAuditId === 'cleanup-out_of_scope'}
                        onClick={() => handleBulkCleanup('out_of_scope')}
                        className="px-3 py-1.5 rounded-lg bg-[#f59e0b] text-black text-xs font-semibold"
                      >
                        Confirm Clean Out-of-Scope ({ovAudits.outOfScope ?? 0})
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmCleanupScope(null)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#111114] border border-[#27272a] text-xs text-[#a1a1aa]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={(ovAudits.outOfScope ?? 0) === 0}
                      onClick={() => setConfirmCleanupScope('out_of_scope')}
                      className="px-3 py-1.5 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#f59e0b]/45 text-xs font-medium text-[#fbbf24] disabled:opacity-40"
                    >
                      Clean Out-of-Scope
                    </button>
                  )}

                  {confirmCleanupScope === 'failed' ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyAuditId === 'cleanup-failed'}
                        onClick={() => handleBulkCleanup('failed')}
                        className="px-3 py-1.5 rounded-lg bg-[#f43f5e] text-white text-xs font-semibold"
                      >
                        Confirm Clean Failed ({ovAudits.failed ?? 0})
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmCleanupScope(null)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#111114] border border-[#27272a] text-xs text-[#a1a1aa]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={(ovAudits.failed ?? 0) === 0}
                      onClick={() => setConfirmCleanupScope('failed')}
                      className="px-3 py-1.5 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#f43f5e]/45 text-xs font-medium text-[#fda4af] disabled:opacity-40"
                    >
                      Clean Failed
                    </button>
                  )}
                </div>
              </div>

              <div className="bg-[#18181b] border border-[#27272a] rounded-xl overflow-hidden">
                {/* Mobile Cards (< md) */}
                <div className="md:hidden divide-y divide-[#27272a]">
                  {pagedAudits.map((a) => {
                    const oos = a.rubricEvaluation?.status === 'out_of_scope'
                    const stack = oos
                      ? 'Out of Scope'
                      : a.projectBlueprint?.stackProfile?.frameworkType || 'Full-Stack-JS'
                    const isoScore = a.iso5055Health?.overallScore
                    const isBusy = busyAuditId === a._id
                    return (
                      <div key={a._id} className="p-4 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[#fafafa] truncate">{a.submissionName}</div>
                            <div className="text-[11px] font-mono text-[#71717a]">{stack}</div>
                          </div>
                          {a.status === 'failed' ? (
                            <span className="px-2 py-0.5 rounded bg-[#f43f5e]/10 border border-[#f43f5e]/30 text-[#f43f5e] text-[10px] uppercase shrink-0">
                              Failed
                            </span>
                          ) : oos ? (
                            <span className="px-2 py-0.5 rounded bg-[#f59e0b]/10 border border-[#f59e0b]/30 text-[#fbbf24] text-[10px] shrink-0">
                              Out of Scope
                            </span>
                          ) : (
                            <span className="font-mono text-xs text-[#fafafa] shrink-0">
                              ISO {isoScore ?? '—'}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-[#a1a1aa]">
                          Candidate:{' '}
                          {a.candidateInfo?.name
                            ? `${a.candidateInfo.name}${a.candidateInfo.regNo ? ` (${a.candidateInfo.regNo})` : ''}`
                            : '—'}{' '}
                          · Eval: {a.user?.name || 'Unknown'}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div>
                            {a.isPublic ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleRevokeShare(a._id)}
                                className="px-2.5 py-1 rounded bg-[#111114] border border-[#27272a] text-[11px] text-[#fda4af] inline-flex items-center gap-1"
                              >
                                <Link2Off className="w-3 h-3" /> Revoke Public Link
                              </button>
                            ) : (
                              <span className="text-[11px] font-mono text-[#71717a]">Private</span>
                            )}
                          </div>
                          {confirmDeleteAuditId === a._id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDeleteAudit(a._id)}
                                className="px-2.5 py-1 rounded bg-[#f43f5e] text-white text-[11px] font-medium"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteAuditId(null)}
                                className="px-2 py-1 rounded bg-[#111114] border border-[#27272a] text-[11px] text-[#a1a1aa]"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteAuditId(a._id)}
                              aria-label={`Delete audit ${a.submissionName}`}
                              className="p-1.5 rounded-md bg-[#111114] border border-[#27272a] text-[#a1a1aa] hover:text-[#f43f5e]"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                  {filteredAudits.length === 0 && (
                    <div className="px-4 py-12 text-center text-xs text-[#71717a]">
                      No audit records match this filter.
                    </div>
                  )}
                </div>

                {/* Desktop & Laptop Unclipped Table (md+) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#111114] border-b border-[#27272a] text-[#71717a] uppercase text-[10px] tracking-wider">
                      <tr>
                        <th className="pl-4 pr-2.5 py-3">Project &amp; Stack</th>
                        <th className="px-2.5 py-3">Candidate</th>
                        <th className="px-2.5 py-3">Assigned Evaluator</th>
                        <th className="px-2.5 py-3 w-32">ISO / Status</th>
                        <th className="px-2.5 py-3 w-36">Public Share</th>
                        <th className="hidden xl:table-cell px-2.5 py-3 w-28">Date</th>
                        <th className="pl-2.5 pr-4 py-3 w-24 text-right">Delete</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#27272a]">
                      {pagedAudits.map((a) => {
                        const oos = a.rubricEvaluation?.status === 'out_of_scope'
                        const stack = oos
                          ? 'Out of Scope'
                          : a.projectBlueprint?.stackProfile?.frameworkType || 'Full-Stack-JS'
                        const isoScore = a.iso5055Health?.overallScore
                        const isBusy = busyAuditId === a._id

                        return (
                          <tr key={a._id} className="hover:bg-[#111114]/60 transition-colors">
                            <td className="pl-4 pr-2.5 py-3.5 max-w-[190px]">
                              <div className="font-medium text-[#fafafa] truncate">
                                {a.submissionName}
                              </div>
                              <div className="text-[11px] font-mono text-[#71717a]">{stack}</div>
                            </td>
                            <td className="px-2.5 py-3.5 max-w-[150px]">
                              {a.candidateInfo?.name || a.candidateInfo?.regNo ? (
                                <div>
                                  <div className="font-medium text-[#fafafa] truncate">
                                    {a.candidateInfo.name || 'Candidate'}
                                  </div>
                                  {a.candidateInfo.regNo && (
                                    <div className="text-[11px] font-mono text-[#71717a] truncate">
                                      {a.candidateInfo.regNo}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[#71717a] font-mono">—</span>
                              )}
                            </td>
                            <td className="px-2.5 py-3.5 max-w-[180px]">
                              <div className="text-[#fafafa] truncate">{a.user?.name || 'Unknown'}</div>
                              <div className="text-[11px] font-mono text-[#71717a] truncate">{a.user?.email || '—'}</div>
                            </td>
                            <td className="px-2.5 py-3.5 font-mono whitespace-nowrap">
                              {a.status === 'failed' ? (
                                <span className="px-2 py-0.5 rounded bg-[#f43f5e]/10 border border-[#f43f5e]/30 text-[#f43f5e] text-[10px] uppercase">
                                  Failed
                                </span>
                              ) : oos ? (
                                <span className="px-2 py-0.5 rounded bg-[#f59e0b]/10 border border-[#f59e0b]/30 text-[#fbbf24] text-[10px]">
                                  Out of Scope
                                </span>
                              ) : (
                                <span className="text-[#fafafa]">
                                  ISO {isoScore ?? '—'} ·{' '}
                                  <span className="text-[#71717a]">
                                    {a.rubricEvaluation?.status === 'finalized' ? 'Final' : 'Pending'}
                                  </span>
                                </span>
                              )}
                            </td>
                            <td className="px-2.5 py-3.5">
                              {a.isPublic ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <span className="px-1.5 py-0.5 rounded bg-[#10b981]/10 border border-[#10b981]/30 text-[#10b981] text-[10px] font-mono">
                                    Active
                                  </span>
                                  {a.publicSlug && (
                                    <a
                                      href={`/report/${a.publicSlug}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      aria-label={`Open public report ${a.submissionName}`}
                                      className="text-[#a1a1aa] hover:text-[#fafafa]"
                                      title="Open public report"
                                    >
                                      <ExternalLink className="w-3.5 h-3.5" />
                                    </a>
                                  )}
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleRevokeShare(a._id)}
                                    className="px-2 py-0.5 rounded bg-[#111114] border border-[#27272a] hover:border-[#f43f5e]/45 text-[11px] text-[#fda4af] inline-flex items-center gap-1"
                                  >
                                    <Link2Off className="w-3 h-3" /> Revoke
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[11px] font-mono text-[#71717a]">Private</span>
                              )}
                            </td>
                            <td className="hidden xl:table-cell px-2.5 py-3.5 font-mono text-[#71717a] whitespace-nowrap">
                              {new Date(a.createdAt).toLocaleDateString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric'
                              })}
                            </td>
                            <td className="pl-2.5 pr-4 py-3.5 text-right whitespace-nowrap">
                              {confirmDeleteAuditId === a._id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleDeleteAudit(a._id)}
                                    className="px-2 py-1 rounded bg-[#f43f5e] text-white text-[11px] font-medium"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteAuditId(null)}
                                    className="px-2 py-1 rounded bg-[#111114] border border-[#27272a] text-[11px] text-[#a1a1aa]"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteAuditId(a._id)}
                                  aria-label={`Delete audit ${a.submissionName}`}
                                  className="p-1.5 rounded-md bg-[#111114] border border-[#27272a] hover:border-[#f43f5e]/45 text-[#a1a1aa] hover:text-[#f43f5e] transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                      {filteredAudits.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-4 py-12 text-center text-xs text-[#71717a]">
                            No audit records match this filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {renderPagination(filteredAudits.length, safeAuditPage, auditTotalPages, setAuditPage)}
              </div>
            </div>
          )}

          {/* ══════════ TAB 4: SYSTEM HEALTH & GOVERNANCE ══════════ */}
          {activeTab === 'health' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#a1a1aa] inline-flex items-center gap-2">
                      <Database className="w-4 h-4 text-[#6366f1]" /> Database Storage Engine
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                        ovHealth.dbConnected
                          ? 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
                          : 'bg-[#f43f5e]/10 border-[#f43f5e]/30 text-[#f43f5e]'
                      }`}
                    >
                      {ovHealth.dbConnected ? 'Connected' : 'Offline'}
                    </span>
                  </div>
                  <div className="text-base font-semibold text-[#fafafa]">{ovHealth.dbMode || 'Unknown'}</div>
                  <div className="text-[11px] font-mono text-[#71717a]">
                    Active persistent datastore backing Users, IntelligenceJobs, V3ParticipantAssessments, and legacy AuditReports.
                  </div>
                </div>

                <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#a1a1aa] inline-flex items-center gap-2">
                      <Cpu className="w-4 h-4 text-[#10b981]" /> AI Provider Configuration &amp; Telemetry
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                        (ovAi.groqConfigured || ovAi.geminiConfigured || ovAi.reasoning?.enabled)
                          ? 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
                          : 'bg-[#f59e0b]/10 border-[#f59e0b]/30 text-[#fbbf24]'
                      }`}
                    >
                      {ovAi.reasoning?.provider ? `${ovAi.reasoning.provider} (${ovAi.reasoning.tier || 'free'}${ovAi.reasoning.zdr ? ' · ZDR' : ''})` : (ovAi.geminiConfigured ? 'Configured' : 'Unavailable')}
                    </span>
                  </div>
                  <div className="text-base font-semibold text-[#fafafa]">
                    {({DISABLED:'External processing disabled', RATE_LIMITED:'Provider rate limited', VERIFIED_IN_PROCESS:'Verified in this server process', CONFIGURED_UNVERIFIED:'Configured, awaiting verification', UNAVAILABLE:'Most recent request unavailable', AUTHENTICATION_FAILED:'Provider authentication failed'})[ovAi.reasoning?.state] || 'Status unavailable'}
                  </div>
                  <div className="text-[11px] font-mono text-[#71717a] space-y-0.5">
                    <div>Model: {ovAi.reasoning?.model || 'None'} · Groq: {ovAi.groqConfigured ? 'configured' : 'unset'} · Gemini: {ovAi.geminiConfigured ? 'configured' : 'unset'} · Fallback: {ovAi.fallbackEnabled ? (ovAi.fallbackProvider || 'enabled') : 'off'}</div>
                    {ovAi.reasoning?.telemetry && <div>HTTP sends: {ovAi.reasoning.telemetry.httpRequestsSent} · OK: {ovAi.reasoning.telemetry.httpRequestsSucceeded} · Retries: {ovAi.reasoning.telemetry.validationRetries} · 429 hits: {ovAi.reasoning.telemetry.rateLimitHits} · Tokens: {ovAi.reasoning.telemetry.totalTokens}</div>}
                    <div>{ovAi.reasoning?.verifiedAt ? 'Last validated response · ' + new Date(ovAi.reasoning.verifiedAt).toLocaleString() : 'No validated provider response recorded in this process.'}</div>
                  </div>
                </div>

                <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#a1a1aa] inline-flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-[#f59e0b]" /> Ed25519 Report Signing Key
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                        ovHealth.ed25519KeyReady
                          ? 'bg-[#10b981]/10 border-[#10b981]/30 text-[#10b981]'
                          : 'bg-[#f43f5e]/10 border-[#f43f5e]/30 text-[#f43f5e]'
                      }`}
                    >
                      {ovHealth.ed25519KeyReady ? 'Active' : 'Missing'}
                    </span>
                  </div>
                  <div className="text-base font-semibold font-mono text-[#fafafa]">
                    SHA-256: {ovHealth.publicKeyFingerprint || 'Unavailable'}
                  </div>
                  <div className="text-[11px] font-mono text-[#71717a]">
                    Signs canonical 14-field evaluation payloads &amp; detects database tampering.
                  </div>
                </div>

                <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#a1a1aa] inline-flex items-center gap-2">
                      <Activity className="w-4 h-4 text-[#38bdf8]" /> Gateway Runtime &amp; Uptime
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono border bg-[#111114] border-[#27272a] text-[#a1a1aa]">
                      {ovHealth.nodeVersion || 'Node.js'}
                    </span>
                  </div>
                  <div className="text-base font-semibold font-mono text-[#fafafa]">
                    Uptime: {formatUptime(ovHealth.uptimeSeconds)}
                  </div>
                  <div className="text-[11px] font-mono text-[#71717a]">
                    2-Tier Node.js Express Gateway serving React/Vite UI (loopback isolated profile).
                  </div>
                </div>
              </div>

              {/* Separation of Duties Policy Matrix */}
              <div className="bg-[#18181b] border border-[#27272a] rounded-xl p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#6366f1]" />
                  <h2 className="text-sm font-semibold text-[#fafafa]">Institutional Separation of Duties Matrix</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#111114] border-b border-[#27272a] text-[#71717a] uppercase text-[10px]">
                      <tr>
                        <th className="px-3 py-2.5">Domain Capability</th>
                        <th className="px-3 py-2.5">Evaluator Role</th>
                        <th className="px-3 py-2.5">Administrator Role</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#27272a]">
                      {[
                        ['Submit projects and inspect source evidence', 'Allowed', 'Blocked (HTTP 403)'],
                        ['Review evidence against the unified rubric', 'Allowed', 'Blocked (HTTP 403)'],
                        ['Supervise an isolated text viva', 'Allowed', 'Blocked (HTTP 403)'],
                        ['Provision / Suspend Evaluator Accounts', 'Blocked (HTTP 403)', 'Allowed (/api/admin/users)'],
                        ['System Telemetry, Cleanup & Public Link Moderation', 'Blocked (HTTP 403)', 'Allowed (/api/admin/*)']
                      ].map(([cap, evPerm, admPerm]) => (
                        <tr key={cap}>
                          <td className="px-3 py-2.5 font-medium text-[#fafafa]">{cap}</td>
                          <td className="px-3 py-2.5 font-mono">
                            <span className={evPerm.startsWith('Allowed') ? 'text-[#10b981]' : 'text-[#f43f5e]'}>
                              {evPerm}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 font-mono">
                            <span className={admPerm.startsWith('Allowed') ? 'text-[#10b981]' : 'text-[#f43f5e]'}>
                              {admPerm}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── Accessible Account Access Toggle Dialog (TD-10) ── */}
      {confirmToggleUser && (
        <dialog
          ref={toggleDialogRef}
          className="confirm-dialog"
          aria-labelledby="toggle-user-dialog-title"
          onCancel={(e) => { e.preventDefault(); closeToggleDialog() }}
          onClick={(e) => { if (e.target === e.currentTarget) closeToggleDialog() }}
        >
          <h2 id="toggle-user-dialog-title">
            {confirmToggleUser.nextActive ? 'Activate account?' : 'Suspend account access?'}
          </h2>
          <p className="paper-sub">
            {confirmToggleUser.nextActive
              ? `Restore workspace sign-in for ${confirmToggleUser.user.email}.`
              : `Suspend workspace sign-in for ${confirmToggleUser.user.email}. Existing historical assessments and signed reports remain preserved.`}
          </p>
          <div className="confirm-dialog-actions">
            <button type="button" className="paper-btn" disabled={busyUserId === confirmToggleUser.user._id} onClick={closeToggleDialog}>
              Cancel
            </button>
            <button type="button" className="paper-btn paper-btn-primary" disabled={busyUserId === confirmToggleUser.user._id} onClick={confirmToggleUserStatus}>
              {busyUserId === confirmToggleUser.user._id ? 'Updating…' : (confirmToggleUser.nextActive ? 'Confirm activate' : 'Confirm suspend')}
            </button>
          </div>
        </dialog>
      )}

      {/* ── Provision Account Modal ── */}
      {modalOpen && (
        <dialog className="account-dialog" aria-labelledby="account-dialog-title" ref={provisionDialogRef}
          onCancel={e => { e.preventDefault(); closeProvisionModal() }} onClick={e=>{if(e.target===e.currentTarget)closeProvisionModal()}}>

          <div
            className="w-full max-w-md bg-[#18181b] border border-[#27272a] rounded-xl p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#27272a]">
              <div>
                <h2 id="account-dialog-title" className="text-base font-semibold text-[#fafafa]">Provision an account</h2>
                <p className="text-xs text-[#71717a] mt-0.5">Assign faculty evaluator or governance administrator access.</p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={closeProvisionModal}
                className="p-1.5 rounded-lg text-[#71717a] hover:text-[#fafafa] hover:bg-[#111114]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateUser} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#a1a1aa] mb-1" htmlFor="account-name">Full Name</label>
                <input
                  type="text"
                  required
                  autoComplete="off"
                  id="account-name" value={newUserForm.name}
                  onChange={(e) => setNewUserForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3.5 py-2 text-xs text-[#fafafa] placeholder-[#71717a] focus:outline-none focus:border-[#6366f1]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#a1a1aa] mb-1" htmlFor="account-email">Email Address</label>
                <input
                  type="email"
                  required
                  autoComplete="off"
                  id="account-email" value={newUserForm.email}
                  onChange={(e) => setNewUserForm((f) => ({ ...f, email: e.target.value }))}
                  className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3.5 py-2 text-xs text-[#fafafa] placeholder-[#71717a] focus:outline-none focus:border-[#6366f1]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#a1a1aa] mb-1" htmlFor="account-department">Department</label>
                  <input
                    type="text"
                    placeholder="Computer Science"
                    id="account-department" value={newUserForm.department}
                    onChange={(e) => setNewUserForm((f) => ({ ...f, department: e.target.value }))}
                    className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3.5 py-2 text-xs text-[#fafafa] placeholder-[#71717a] focus:outline-none focus:border-[#6366f1]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#a1a1aa] mb-1" htmlFor="account-role">Role</label>
                  <select
                    id="account-role" value={newUserForm.role}
                    onChange={(e) => setNewUserForm((f) => ({ ...f, role: e.target.value }))}
                    className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3 py-2 text-xs text-[#fafafa] focus:outline-none focus:border-[#6366f1]"
                  >
                    <option value="evaluator">Evaluator (Faculty / Examiner)</option>
                    <option value="admin">Administrator (Governance)</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="account-password" className="block text-xs font-medium text-[#a1a1aa] mb-1">Initial Password (min 8 chars)</label>
                <input
                  type="password" autoComplete="new-password" aria-label="Account password"
                  required
                  minLength={8}
                  placeholder="••••••••"
                  id="account-password" value={newUserForm.password}
                  onChange={(e) => setNewUserForm((f) => ({ ...f, password: e.target.value }))}
                  className="w-full bg-[#111114] border border-[#27272a] rounded-lg px-3.5 py-2 text-xs text-[#fafafa] placeholder-[#71717a] focus:outline-none focus:border-[#6366f1]"
                />
              </div>

              {modalError && (
                <div role="alert" className="p-2.5 rounded-lg bg-[#f43f5e]/10 border border-[#f43f5e]/30 text-xs text-[#fda4af]">
                  {modalError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={closeProvisionModal}
                  className="px-3.5 py-2 rounded-lg bg-[#111114] border border-[#27272a] text-xs font-medium text-[#a1a1aa] hover:text-[#fafafa]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingUser}
                  className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {creatingUser ? <RotateCw className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
                  <span>Create Account</span>
                </button>
              </div>
            </form>
          </div>
        </dialog>
      )}
    </div>
  )
}
