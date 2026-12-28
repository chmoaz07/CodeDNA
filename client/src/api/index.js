/**
 * src/api/index.js — Authentication, Audit, and Assessment API calls
 */
import API from './axiosInstance'

// ── Auth ──────────────────────────────────────────────────────
export const registerUser = (data) => API.post('/auth/register', data)
export const loginUser    = (data) => API.post('/auth/login', data)

// ── Audit ─────────────────────────────────────────────────────
/**
 * Submit a .zip archive or Git URL for forensic audit.
 * @param {File|string} payload - The .zip File object or Git HTTPS URL
 * @param {Function} onProgress - Upload progress callback (0–100)
 */
export const submitAudit = (payload, onProgress, candidateInfo = {}) => {
  const cleanName = typeof candidateInfo?.candidateName === 'string' ? candidateInfo.candidateName.trim() : ''
  const cleanRegNo = typeof candidateInfo?.candidateRegNo === 'string' ? candidateInfo.candidateRegNo.trim() : ''
  const cleanEmail = typeof candidateInfo?.candidateEmail === 'string' ? candidateInfo.candidateEmail.trim() : ''

  if (typeof payload === 'string') {
    return API.post('/audit/submit', {
      gitUrl: payload,
      ...(cleanName && { candidateName: cleanName }),
      ...(cleanRegNo && { candidateRegNo: cleanRegNo }),
      ...(cleanEmail && { candidateEmail: cleanEmail }),
    }, {
      onUploadProgress: (e) => {
        if (onProgress && e.total) {
          onProgress(Math.round((e.loaded / e.total) * 100))
        }
      },
    })
  }

  const formData = new FormData()
  if (cleanName) formData.append('candidateName', cleanName)
  if (cleanRegNo) formData.append('candidateRegNo', cleanRegNo)
  if (cleanEmail) formData.append('candidateEmail', cleanEmail)
  formData.append('codebase', payload)
  return API.post('/audit/submit', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: (e) => {
      if (onProgress && e.total) {
        onProgress(Math.round((e.loaded / e.total) * 100))
      }
    },
  })
}

export const fetchAuditHistory     = (params = {}) => API.get('/audit/history', { params })
export const fetchAuditById        = (id, view = 'candidate') => API.get(`/audit/${id}?view=${view}`)
export const compareAudits         = (baseId, targetId) => API.get(`/audit/compare?baseId=${baseId}&targetId=${targetId}`)
export const exportAuditPdf        = (id) => API.get(`/audit/${id}/export`, { responseType: 'blob' })
export const shareReport           = (id) => API.post(`/audit/${id}/share`)
export const unshareReport         = (id) => API.delete(`/audit/${id}/share`)
export const triggerMastermindScan = (id) => API.post(`/audit/${id}/mastermind`)
export const updateAuditRubric     = (id, payload) => API.patch(`/audit/${id}/rubric`, payload)
export const verifyAuditSignature  = (id) => API.get(`/audit/${id}/verify`)
export const fetchPublicReport     = (slug) => API.get(`/audit/public/${slug}`)
export const verifyPublicAuditSignature = (slug) => API.get(`/audit/public/${slug}/verify`)

// ── Assessment (Viva) ─────────────────────────────────────────
export const startAssessment         = (reportId, options = {}) => API.post('/assessment/start', {
  reportId,
  mode: options.mode || 'professor_live',
  questionCount: options.questionCount || 5,
  forceReset: Boolean(options.forceReset),
})
export const answerQuestion          = (sessionId, questionId, answer) => API.post(`/assessment/${sessionId}/answer`, { questionId, answer })
export const submitAssessment        = (sessionId) => API.post(`/assessment/${sessionId}/submit`)
export const submitLiveVivaGrades    = (sessionId, payload) => API.post(`/assessment/${sessionId}/live-grade`, payload)
export const fetchAssessmentByReport = (reportId, mode) =>
  API.get(`/assessment/report/${reportId}`, mode ? { params: { mode } } : undefined)

// ── Platform Administration (/api/admin/*) ─────────────────────
export const fetchAdminOverview      = () => API.get('/admin/overview')
export const fetchAdminUsers         = (params = {}) => API.get('/admin/users', { params })
export const createAdminUser         = (payload) => API.post('/admin/users', payload)
export const toggleAdminUserStatus   = (id, isActive) => API.patch(`/admin/users/${id}/status`, { isActive })
export const deleteAdminUser         = (id) => API.delete(`/admin/users/${id}`)
export const fetchAdminAudits        = (params = {}) => API.get('/admin/audits', { params })
export const revokeAdminShareLink    = (id) => API.patch(`/admin/audits/${id}/revoke-share`)
export const deleteAdminAudit        = (id) => API.delete(`/admin/audits/${id}`)
export const cleanupAdminAudits      = (scope) => API.post('/admin/audits/cleanup', { scope })

// ── Path Sanitizer Helper ─────────────────────────────────────
export const sanitizePath = (p) => {
  if (!p) return ''
  return p
    .replace(/\\/g, '/')
    .replace(/^.*\/temp\/extract-[a-zA-Z0-9_-]+\//, '')
    .replace(/^\/+/, '')
}
