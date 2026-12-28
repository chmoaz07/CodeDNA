import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { LayoutGrid, FolderKanban, ClipboardList, Files, Users, ShieldAlert, Server, Dna, ChevronRight } from 'lucide-react'
import useAuthStore from '../store/useAuthStore'

const evaluator = [
  ['Overview', '/dashboard', LayoutGrid],
  ['Projects', '/projects', FolderKanban],
  ['Assessments', '/history', ClipboardList],
  ['Reports', '/reports', Files]
]
const administrator = [
  ['Platform overview', '/admin?tab=overview', LayoutGrid],
  ['Evaluator accounts', '/admin?tab=users', Users],
  ['Legacy moderation', '/admin?tab=audits', ShieldAlert],
  ['System health', '/admin?tab=health', Server]
]

export default function DashboardLayout({ children }) {
  const { user, logout } = useAuthStore()
  const admin = user?.role === 'admin'
  const location = useLocation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  useEffect(() => { setOpen(false) }, [location.pathname, location.search])
  const items = admin ? administrator : evaluator
  const activeTab = new URLSearchParams(location.search).get('tab') || 'overview'
  const isProjectsPath = location.pathname === '/projects' || location.pathname === '/upload'
  const current = items.find(([, href]) => {
    if (admin) return href.endsWith('=' + activeTab)
    if (href === '/projects') return isProjectsPath
    if (href === '/reports') return location.pathname.startsWith('/reports') || location.pathname.startsWith('/results')
    return location.pathname === href
  })
  const section = location.pathname === '/upload'
    ? (new URLSearchParams(location.search).has('project') ? 'Project workspace' : 'New project')
    : (current?.[0] || 'Workspace')
  const brand = <Link className="brand-type" to="/"><Dna size={22} aria-hidden="true" /><span>Code<b>DNA</b></span></Link>

  return (
    <div className="studio workspace-grid">
      <a className="skip" href="#workspace">Skip to workspace</a>
      <aside
        className={'workspace-rail' + (open ? ' open' : '')}
        onKeyDown={e => { if (e.key === 'Escape') { setOpen(false); document.getElementById('menu-toggle')?.focus() } }}
      >
        <div className="desktop-brand">{brand}</div>
        <div className="mobile-bar">
          {brand}
          <button id="menu-toggle" type="button" aria-expanded={open} aria-controls="workspace-nav" onClick={() => setOpen(!open)}>Menu</button>
        </div>
        <nav id="workspace-nav" aria-label={admin ? 'Administration navigation' : 'Workspace navigation'}>
          {items.map(([name, link, Icon]) => {
            const active = admin
              ? link.endsWith('=' + activeTab)
              : link === '/projects'
                ? isProjectsPath
                : link === '/reports'
                  ? (location.pathname.startsWith('/reports') || location.pathname.startsWith('/results'))
                  : location.pathname === link
            return (
              <Link className="rail-item" key={link} to={link} aria-current={active ? 'page' : undefined}>
                <Icon size={17} aria-hidden="true" />
                <span>{name}</span>
              </Link>
            )
          })}
        </nav>
        <div className="rail-account">
          <strong>{user?.name}</strong>
          <small>{admin ? 'Administrator' : 'Evaluator'}</small>
          <button type="button" onClick={() => { logout(); navigate('/login') }}>Sign out</button>
        </div>
      </aside>
      <div className="workspace-column">
        <div className="workspace-context">
          <span>{admin ? 'Administration' : 'Evaluator workspace'}</span>
          <ChevronRight size={14} aria-hidden="true" />
          <strong>{section}</strong>
        </div>
        <main id="workspace" tabIndex={-1}>{children}</main>
      </div>
    </div>
  )
}
