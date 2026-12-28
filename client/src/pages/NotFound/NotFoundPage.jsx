/**
 * src/pages/NotFound/NotFoundPage.jsx
 * Branded 404 Not Found Page matching the Zinc/Slate + Indigo design system.
 */
import { useNavigate } from 'react-router-dom'
import { FileQuestion, ArrowLeft, LayoutGrid } from 'lucide-react'
import BrandLogo from '../../components/BrandLogo.jsx'
import useAuthStore from '../../store/useAuthStore.js'

export default function NotFoundPage() {
  const navigate = useNavigate()
  const { user, isAuthenticated } = useAuthStore()
  const workspaceTarget = !isAuthenticated ? '/login' : user?.role === 'admin' ? '/admin' : '/dashboard'
  const workspaceLabel = !isAuthenticated ? 'Sign In' : user?.role === 'admin' ? 'Admin Console' : 'Open Dashboard'

  return (
    <div className="min-h-screen bg-[#09090b] text-[#fafafa] flex flex-col items-center justify-center p-6 font-sans gap-6">
      <div className="cursor-pointer" onClick={() => navigate('/')}>
        <BrandLogo size="md" showVersion={true} />
      </div>
      <div className="max-w-md w-full bg-[#18181b] border border-[#27272a] rounded-xl p-8 text-center space-y-5">
        <div className="w-12 h-12 rounded-xl bg-[#111114] border border-[#27272a] flex items-center justify-center mx-auto">
          <FileQuestion className="w-6 h-6 text-[#6366f1]" />
        </div>
        <div className="space-y-2">
          <div className="text-xs font-mono uppercase tracking-widest text-[#6366f1]">Error 404</div>
          <h1 className="text-xl font-semibold text-[#fafafa]">404 — Route Not Found</h1>
          <p className="text-xs text-[#a1a1aa] leading-relaxed">
            The requested CodeDNA workspace URL does not exist or may have moved.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="px-4 py-2 rounded-lg bg-[#111114] border border-[#27272a] hover:border-[#3f3f46] text-[#fafafa] text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Return Home
          </button>
          <button
            type="button"
            onClick={() => navigate(workspaceTarget)}
            className="px-4 py-2 rounded-lg bg-[#6366f1] hover:bg-[#4f46e5] text-white text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366f1] inline-flex items-center gap-1.5"
          >
            <LayoutGrid className="w-3.5 h-3.5" /> {workspaceLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
