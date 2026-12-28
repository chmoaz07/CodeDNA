/**
 * src/store/useAuthStore.js
 * Zustand store for authentication state.
 * Persists token and user to localStorage for session persistence.
 */
import { create } from 'zustand'
import useExamLockStore from './useExamLockStore.js'

function readStoredAuth() {
  if (typeof window === 'undefined') return { token: null, user: null }
  try {
    const token = localStorage.getItem('codedna_token')
    const rawUser = localStorage.getItem('codedna_user')
    const user = rawUser ? JSON.parse(rawUser) : null
    if (!token || !user || typeof user !== 'object') {
      return { token: null, user: null }
    }
    return { token, user }
  } catch {
    localStorage.removeItem('codedna_token')
    localStorage.removeItem('codedna_user')
    return { token: null, user: null }
  }
}

const initialAuth = readStoredAuth()

const useAuthStore = create((set) => ({
  token: initialAuth.token,
  user: initialAuth.user,
  isAuthenticated: Boolean(initialAuth.token),

  setAuth: (token, user) => {
    localStorage.setItem('codedna_token', token)
    localStorage.setItem('codedna_user', JSON.stringify(user))
    set({ token, user, isAuthenticated: true })
  },

  logout: () => {
    localStorage.removeItem('codedna_token')
    localStorage.removeItem('codedna_user')
    useExamLockStore.getState().forceClearLock()
    set({ token: null, user: null, isAuthenticated: false })
  },
}))

export default useAuthStore
