/**
 * src/store/useExamLockStore.js
 * Session-persisted Examiner Kiosk Lock state for Candidate Written Exam Mode.
 * Survives accidental browser refreshes while keeping Answer Guides isolated behind a 4-digit PIN.
 */
import { create } from 'zustand'

const STORAGE_KEY = 'codedna_exam_lock_v1'
const PIN_SALT = 'codedna-kiosk-salt-2026'

async function computePinHash(pin) {
  const normalized = `${PIN_SALT}:${String(pin || '').trim()}`
  try {
    if (typeof window !== 'undefined' && window.crypto?.subtle) {
      const encoded = new TextEncoder().encode(normalized)
      const digest = await window.crypto.subtle.digest('SHA-256', encoded)
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
    }
  } catch {
    // Fallback below if Web Crypto subtle is unavailable
  }

  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 0x01000193)
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b)
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`
}

function readSavedLock() {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed?.isLocked && parsed?.lockedReportId && parsed?.pinHash) {
      return parsed
    }
  } catch {
    // Ignore corrupted storage
  }
  return null
}

const initialLock = readSavedLock()

const useExamLockStore = create((set, get) => ({
  isLocked: Boolean(initialLock?.isLocked),
  lockedReportId: initialLock?.lockedReportId || null,
  pinHash: initialLock?.pinHash || null,

  lockExam: async (reportId, pin) => {
    const cleanPin = String(pin || '').trim()
    if (!/^\d{4}$/.test(cleanPin) || !reportId) {
      return false
    }
    const pinHash = await computePinHash(cleanPin)
    const nextState = {
      isLocked: true,
      lockedReportId: String(reportId),
      pinHash,
    }
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(nextState))
      }
    } catch {
      // Non-fatal storage fallback
    }
    set(nextState)
    return true
  },

  unlockExam: async (pin) => {
    const cleanPin = String(pin || '').trim()
    if (!/^\d{4}$/.test(cleanPin)) return false
    const storedHash = get().pinHash || readSavedLock()?.pinHash
    if (!storedHash) {
      get().forceClearLock()
      return true
    }
    const candidateHash = await computePinHash(cleanPin)
    if (candidateHash !== storedHash) return false
    get().forceClearLock()
    return true
  },

  forceClearLock: () => {
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem(STORAGE_KEY)
      }
    } catch {}
    set({ isLocked: false, lockedReportId: null, pinHash: null })
  },
}))

export default useExamLockStore
