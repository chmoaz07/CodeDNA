import { Link } from 'react-router-dom'
import { ArrowDown, ArrowRight, CheckCircle2, Cpu, Dna, FileCheck2, GitBranch, Layers, MessagesSquare, ShieldCheck } from 'lucide-react'
import { ActionLink } from '../../components/Workspace'
import HelixStudy from './HelixStudy'
import './landing.css'

const stages = [
  ['01', GitBranch, 'Analyze', 'Inert Babel AST parsing maps UI components, API routes, handlers, database models, and 19 static checks — without ever executing submitted code.'],
  ['02', MessagesSquare, 'Assess', 'A supervised 5–20 question viva runs in an isolated participant window, letting developers explain the project in English or Roman Urdu.'],
  ['03', FileCheck2, 'Explain', 'Export clean Project DNA and Developer DNA diagnostic reports with source evidence, strengths, misconceptions, and honest analysis limits.'],
]

export default function LandingPage() {
  return (
    <div className="public-site">
      <a className="skip" href="#intro">Skip to content</a>
      <nav className="public-nav" aria-label="Main navigation">
        <Link className="brand-type" to="/"><Dna aria-hidden="true" /><span>Code<b>DNA</b></span></Link>
        <div>
          <a href="#workflow">Workflow</a>
          <a href="#pillars">Capabilities</a>
          <Link to="/login">Sign in <ArrowRight size={15} /></Link>
        </div>
      </nav>

      <main id="intro" tabIndex={-1}>
        <header className="public-hero">
          <div className="hero-copy">
            <p className="public-kicker">CodeDNA · Intelligent Software Project &amp; Developer Competency Assessment</p>
            <h1>Every project<br />has a <em>DNA.</em></h1>
            <p>Understand projects. Assess competencies. Empower evaluators. Static architecture intelligence, natural project-specific vivas, and explainable diagnostic reports — without compulsory manual marking.</p>
            <div className="hero-actions">
              <ActionLink to="/login">Open evaluator workspace</ActionLink>
              <a href="#workflow">Explore how it works <ArrowDown size={15} /></a>
            </div>
          </div>
          <HelixStudy />
        </header>

        <dl className="public-facts">
          <div><dt>Supported stack</dt><dd>MERN &amp; MEAN (JS / TS)</dd></div>
          <div><dt>Assessment model</dt><dd>Project DNA + Developer DNA</dd></div>
          <div><dt>Academic authority</dt><dd>Human evaluator retains final judgment</dd></div>
        </dl>

        <section id="workflow" className="public-section">
          <div className="public-section-head">
            <p className="section-name">Three-stage workflow</p>
            <h2>From source code to <em>explainable understanding.</em></h2>
          </div>
          <ol className="public-stage-grid">
            {stages.map(([num, Icon, title, body]) => (
              <li key={num} className="public-stage-card">
                <div className="public-stage-top">
                  <span>{num}</span>
                  <Icon size={20} aria-hidden="true" />
                </div>
                <h3>{title}</h3>
                <p>{body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="pillars" className="public-section public-section-alt">
          <div className="public-pillars-grid">
            <article className="public-pillar-card">
              <div className="public-pillar-icon"><Layers size={20} aria-hidden="true" /></div>
              <p className="section-name">Pillar 01</p>
              <h3>Project DNA</h3>
              <p>Five concise descriptive engineering areas backed by 19 deterministic static checks — reporting observed controls, potential concerns, and insufficient evidence honestly without fake percentages or forced marks.</p>
              <ul>
                <li><CheckCircle2 size={15} aria-hidden="true" /> Architecture &amp; integration</li>
                <li><CheckCircle2 size={15} aria-hidden="true" /> Maintainability, reliability &amp; security checks</li>
                <li><CheckCircle2 size={15} aria-hidden="true" /> Testing &amp; readiness syntax coverage</li>
              </ul>
            </article>

            <article className="public-pillar-card">
              <div className="public-pillar-icon"><Cpu size={20} aria-hidden="true" /></div>
              <p className="section-name">Pillar 02</p>
              <h3>Developer DNA</h3>
              <p>Five qualitative competency domains from a supervised 5–20 question viva. Contradictions and misconceptions are preserved explicitly — never averaged away behind a hidden numeric score.</p>
              <ul>
                <li><CheckCircle2 size={15} aria-hidden="true" /> Source-grounded undergraduate questions</li>
                <li><CheckCircle2 size={15} aria-hidden="true" /> English &amp; Roman Urdu answer support</li>
                <li><CheckCircle2 size={15} aria-hidden="true" /> Learning recommendations &amp; verbatim evidence</li>
              </ul>
            </article>
          </div>

          <div className="public-arch-card" aria-label="Static architecture tracing illustration">
            <div>
              <p className="section-name">Explainable evaluator assistance</p>
              <h3>Trace how layers connect — honestly.</h3>
              <p>Every workflow link clearly distinguishes observed source connections, inferred matches, partial links, and unresolved expressions. Uploaded code is never executed.</p>
              <div className="public-boundaries">
                <span><ShieldCheck size={15} aria-hidden="true" /> No authorship or plagiarism claims</span>
                <span><ShieldCheck size={15} aria-hidden="true" /> No runtime security certification</span>
                <span><ShieldCheck size={15} aria-hidden="true" /> Historical Ed25519 reports preserved</span>
              </div>
            </div>
            <svg className="public-arch-svg" viewBox="0 0 420 156" role="img" aria-label="Conceptual static flow from Frontend UI to Express API to MongoDB database">
              <rect x="6" y="34" width="108" height="72" rx="10" fill="#eef0fd" stroke="#3f46b8" strokeWidth="1.5" />
              <text x="60" y="64" textAnchor="middle" fontSize="11" fontWeight="700" fill="#182238">Frontend UI</text>
              <text x="60" y="81" textAnchor="middle" fontSize="9.5" fill="#4c5973">React / Angular</text>
              <text x="60" y="95" textAnchor="middle" fontSize="8.5" fill="#3f46b8">Components &amp; Actions</text>

              <rect x="156" y="34" width="108" height="72" rx="10" fill="#e6f4ed" stroke="#16794e" strokeWidth="1.5" />
              <text x="210" y="64" textAnchor="middle" fontSize="11" fontWeight="700" fill="#182238">API &amp; Logic</text>
              <text x="210" y="81" textAnchor="middle" fontSize="9.5" fill="#4c5973">Express Routes</text>
              <text x="210" y="95" textAnchor="middle" fontSize="8.5" fill="#16794e">Handlers &amp; Middleware</text>

              <rect x="306" y="34" width="108" height="72" rx="10" fill="#fdf3df" stroke="#946200" strokeWidth="1.5" />
              <text x="360" y="64" textAnchor="middle" fontSize="11" fontWeight="700" fill="#182238">Database</text>
              <text x="360" y="81" textAnchor="middle" fontSize="9.5" fill="#4c5973">MongoDB / Mongoose</text>
              <text x="360" y="95" textAnchor="middle" fontSize="8.5" fill="#946200">Models &amp; Queries</text>

              <line x1="114" y1="70" x2="152" y2="70" stroke="#3f46b8" strokeWidth="2" />
              <polygon points="150,65 158,70 150,75" fill="#3f46b8" />
              <line x1="264" y1="70" x2="302" y2="70" stroke="#16794e" strokeWidth="2" />
              <polygon points="300,65 308,70 300,75" fill="#16794e" />

              <circle cx="80" cy="134" r="4" fill="#16794e" /><text x="90" y="137" fontSize="9" fill="#4c5973">Observed</text>
              <circle cx="160" cy="134" r="4" fill="#3f46b8" /><text x="170" y="137" fontSize="9" fill="#4c5973">Inferred</text>
              <circle cx="236" cy="134" r="4" fill="#c48a1a" /><text x="246" y="137" fontSize="9" fill="#4c5973">Partial</text>
              <circle cx="304" cy="134" r="4" fill="#8c98b0" /><text x="314" y="137" fontSize="9" fill="#4c5973">Unresolved</text>
            </svg>
          </div>
        </section>

        <section className="public-cta">
          <div>
            <h2>Ready to inspect a MERN or MEAN project?</h2>
            <p>Sign in with your authorized evaluator account to analyze repositories, conduct supervised vivas, and download diagnostic reports.</p>
          </div>
          <ActionLink to="/login">Enter workspace</ActionLink>
        </section>
      </main>

      <footer className="public-footer">
        <span>CodeDNA · Intelligent Software Project &amp; Developer Competency Assessment Platform</span>
        <a href="#intro">Back to top ↑</a>
      </footer>
    </div>
  )
}
