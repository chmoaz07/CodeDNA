/**
 * src/api/axiosInstance.js
 * Centralized Axios instance for all Gateway API calls.
 * Automatically attaches JWT from localStorage to every request.
 */
import axios from 'axios'

const API = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 120000, // 2 minutes — audits can take time
})

import useAuthStore from '../store/useAuthStore.js'
import useExamLockStore from '../store/useExamLockStore.js'

// Request interceptor: attach JWT token to Authorization header
API.interceptors.request.use((config) => {
  const token = localStorage.getItem('codedna_token') || useAuthStore.getState()?.token
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// Response interceptor: handle 401 globally (expired session) without breaking login form feedback
API.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const reqUrl = String(error.config?.url || '')
      const isAuthAttempt = reqUrl.includes('/auth/login') || reqUrl.includes('/auth/register')
      if (!isAuthAttempt) {
        useAuthStore.getState().logout()
        useExamLockStore.getState().forceClearLock()
        if (window.location.pathname !== '/login') {
          window.location.href = '/login'
        }
      }
    }
    return Promise.reject(error)
  }
)

export default API
