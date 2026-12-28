import { Link } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'

export function PageTitle({ section, title, children, action }) {
  return <header className="page-title"><div>{section && <p className="section-name">{section}</p>}
    <h1>{title}</h1>{children && <p>{children}</p>}</div>{action}</header>
}

export function ActionLink({ to, children }) {
  return <Link className="primary-link" to={to}>{children}<ArrowUpRight size={17} aria-hidden="true" /></Link>
}

export function ProjectRows({ projects }) {
  return <ul className="ledger">{projects.map(project => <li key={project.id}>
    <Link to={'/upload?project=' + project.id}><strong>{project.title || 'Submitted project'}</strong>
      <span>{project.stack ? project.stack+' · ' : ''}{project.state.replaceAll('_',' ').toLowerCase()} ↗</span></Link></li>)}</ul>
}

