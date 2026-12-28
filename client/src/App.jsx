import { Suspense, lazy } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import useAuthStore from './store/useAuthStore.js'
import './styles/workspace.css'
import DashboardLayout from './components/DashboardLayout.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'

const Reports           = lazy(() => import('./pages/Reports/Reports.jsx'))
const LandingPage       = lazy(() => import('./pages/Landing/LandingPage.jsx'))
const AuthPage          = lazy(() => import('./pages/Auth/AuthPage.jsx'))
const DashboardPage     = lazy(() => import('./pages/Dashboard/DashboardPage.jsx'))
const ProjectsPage      = lazy(() => import('./pages/Projects/ProjectsPage.jsx'))
const UploadPage        = lazy(() => import('./pages/Upload/ProjectIntelligencePage.jsx'))
const HistoryPage       = lazy(() => import('./pages/History/HistoryPage.jsx'))
const Overview          = lazy(() => import('./pages/Dashboard/Overview.jsx'))
const DependencyMapPage = lazy(() => import('./pages/DependencyMap/DependencyMapPage.jsx'))
const PrintPage         = lazy(() => import('./pages/Print/PrintPage.jsx'))
const PublicReportPage  = lazy(() => import('./pages/PublicReport/PublicReportPage.jsx'))
const AdminConsolePage  = lazy(() => import('./pages/Admin/AdminConsolePage.jsx'))
const NotFoundPage      = lazy(() => import('./pages/NotFound/NotFoundPage.jsx'))

function PageFallback() {
  return (
    <div className="workspace-loading" role="status">
      <div className="flex flex-col items-center gap-3">
        <div className="w-7 h-7 border-2 border-[#3f46b8] border-t-transparent rounded-full animate-spin" />
        <span className="text-sm">Loading CodeDNA workspace...</span>
      </div>
    </div>
  )
}

function normalizeClientRole(user) {
  return user?.role === 'admin' ? 'admin' : 'evaluator'
}

function RoleRoute({ allowedRoles, children }) {
  const { isAuthenticated, user } = useAuthStore()
  if (!isAuthenticated) return <Navigate to="/login" replace />
  if (!allowedRoles.includes(normalizeClientRole(user))) return <Navigate to={user?.role === 'admin' ? '/admin' : '/dashboard'} replace />
  return children
}
function ProjectHome() {
  return new URLSearchParams(useLocation().search).has('reportId') ? <DashboardPage /> : <Overview />
}
function History() {
  return new URLSearchParams(useLocation().search).get('edition') === 'legacy' ? <HistoryPage /> : <Overview history />
}
function PrintGuardRoute({ children }) { return <RoleRoute allowedRoles={['evaluator']}>{children}</RoleRoute> }
function AuthenticatedLayout({ children }) { return <DashboardLayout>{children}</DashboardLayout> }

export default function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<AuthPage />} />
            <Route path="/register" element={<AuthPage />} />
            <Route path="/print/:reportId" element={<PrintGuardRoute><PrintPage /></PrintGuardRoute>} />
            <Route path="/report/:slug" element={<PublicReportPage />} />

            {['/results/:id','/results/:id/preview','/reports','/reports/:id','/reports/:id/verify','/reports/:id/revisions'].map(path =>
              <Route key={path} path={path} element={<RoleRoute allowedRoles={['evaluator']}><AuthenticatedLayout><Reports key={path} /></AuthenticatedLayout></RoleRoute>} />
            )}

            <Route path="/dashboard" element={<RoleRoute allowedRoles={['evaluator']}><AuthenticatedLayout><ProjectHome /></AuthenticatedLayout></RoleRoute>} />
            <Route path="/projects" element={<RoleRoute allowedRoles={['evaluator']}><AuthenticatedLayout><ProjectsPage /></AuthenticatedLayout></RoleRoute>} />
            <Route path="/upload" element={<RoleRoute allowedRoles={['evaluator']}><AuthenticatedLayout><UploadPage /></AuthenticatedLayout></RoleRoute>} />
            <Route path="/history" element={<RoleRoute allowedRoles={['evaluator']}><AuthenticatedLayout><History /></AuthenticatedLayout></RoleRoute>} />
            <Route path="/viva" element={<RoleRoute allowedRoles={['evaluator']}><AuthenticatedLayout><Navigate to="/history" replace /></AuthenticatedLayout></RoleRoute>} />
            <Route path="/map" element={<RoleRoute allowedRoles={['evaluator']}><AuthenticatedLayout><DependencyMapPage /></AuthenticatedLayout></RoleRoute>} />

            <Route path="/admin" element={<RoleRoute allowedRoles={['admin']}><AuthenticatedLayout><AdminConsolePage /></AuthenticatedLayout></RoleRoute>} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ErrorBoundary>
  )
}
