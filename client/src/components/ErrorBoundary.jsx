/**
 * src/components/ErrorBoundary.jsx
 * Application-wide React ErrorBoundary providing calm recovery during render/chunk errors.
 */
import React from 'react'
import { AlertTriangle, RotateCw, LayoutGrid } from 'lucide-react'
import useAuthStore from '../store/useAuthStore.js'

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, errorMessage: '' }
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.'
    }
  }

  componentDidCatch(error, errorInfo) {
    console.error('[ErrorBoundary] Uncaught UI exception:', error, errorInfo)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#09090b] text-[#fafafa] flex items-center justify-center p-6 font-sans">
          <div className="max-w-md w-full bg-[#18181b] border border-[#27272a] rounded-xl p-8 text-center space-y-5">
            <div className="w-12 h-12 rounded-xl bg-[#ef4444]/10 border border-[#ef4444]/30 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6 text-[#ef4444]" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-semibold text-[#fafafa]">Something Went Wrong</h1>
              <p className="text-xs text-[#a1a1aa] leading-relaxed">
                CodeDNA caught an unexpected UI exception cleanly without losing backend data.
              </p>
            </div>
            {this.state.errorMessage && (
              <div className="p-3 rounded-lg bg-[#111114] border border-[#27272a] text-[11px] font-mono text-[#fca5a5] break-words">
                {this.state.errorMessage}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] inline-flex items-center gap-1.5"
              >
                <RotateCw className="w-3.5 h-3.5" /> Reload Application
              </button>
              <button
                type="button"
                onClick={() => {
                  const user = useAuthStore.getState()?.user
                  this.setState({ hasError: false, errorMessage: '' })
                  window.location.href = user?.role === 'admin' ? '/admin' : user ? '/dashboard' : '/login'
                }}
                className="px-4 py-2 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#3f3f46] text-[#fafafa] text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] inline-flex items-center gap-1.5"
              >
                <LayoutGrid className="w-3.5 h-3.5" /> Return to Workspace
              </button>
            </div>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}
