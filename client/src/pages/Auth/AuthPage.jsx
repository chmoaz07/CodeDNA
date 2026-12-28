/**
 * src/pages/Auth/AuthPage.jsx
 * Split-screen Staff Authentication Gateway (Evidence Observatory)
 */
import { useState, useEffect } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { Dna, Eye, EyeOff, FileCheck2, GitBranch, MessagesSquare, ShieldCheck } from 'lucide-react'
import { loginUser, registerUser } from '../../api/index.js'
import useAuthStore from '../../store/useAuthStore.js'

const highlights = [
  [GitBranch, 'MERN & MEAN AST workflow tracing'],
  [ShieldCheck, '19 deterministic engineering quality checks'],
  [MessagesSquare, 'Isolated supervised individual viva'],
  [FileCheck2, 'Ed25519 cryptographically signed reports'],
]

export default function AuthPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { setAuth } = useAuthStore()
  const [tab, setTab] = useState(location.pathname.includes('register') ? 'register' : 'login')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [form, setForm] = useState({ name: '', email: '', password: '' })

  useEffect(() => {
    setTab(location.pathname.includes('register') ? 'register' : 'login')
    setError('')
    setShowPassword(false)
  }, [location.pathname])

  const handleChange = (e) => {
    setForm(f => ({ ...f, [e.target.name]: e.target.value }))
    setError('')
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const fn = tab === 'login' ? loginUser : registerUser
      const payload = tab === 'login'
        ? { email: form.email, password: form.password }
        : { name: form.name, email: form.email, password: form.password }
      const { data } = await fn(payload)
      setAuth(data.token, data.user)
      navigate(data.user?.role === 'admin' ? '/admin' : '/dashboard')
    } catch (err) {
      setError(err.response?.data?.message || 'Authentication failed. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const register = tab === 'register'
  return (
    <main className="auth-paper">
      <a className="skip" href="#auth-main">Skip to sign in form</a>
      <aside className="auth-side">
        <Link to="/" className="brand-type">
          <Dna size={24} aria-hidden="true" />
          <span>Code<b>DNA</b></span>
        </Link>
        <div className="auth-side-copy">
          <p className="auth-kicker">Source intelligence &amp; competency verification</p>
          <h2>Project assessment workspace</h2>
          <p>Trace engineering decisions from the submitted source to the developer’s explanation.</p>
        </div>
        <ul className="auth-highlights" aria-label="Platform capabilities">
          {highlights.map(([Icon, text]) => (
            <li key={text}>
              <Icon size={16} aria-hidden="true" />
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </aside>
      <section id="auth-main" tabIndex={-1} className="auth-form">
        <div className="auth-card">
          <p className="section-name">Workspace access</p>
          <h1>{register ? 'Create an account' : 'Welcome back'}</h1>
          <p className="auth-lead">{register ? 'Create an evaluator profile to inspect repositories and supervise individual vivas.' : 'Sign in to your evaluator or administrator workspace.'}</p>
          <nav className="auth-switch" aria-label="Authentication mode">
            <Link to="/login" aria-current={!register ? 'page' : undefined}>Sign in</Link>
            <Link to="/register" aria-current={register ? 'page' : undefined}>Create account</Link>
          </nav>
          <form onSubmit={handleSubmit}>
            {register && (
              <label>
                Full name
                <input name="name" value={form.name} onChange={handleChange} required autoComplete="name" placeholder="e.g., Dr. Sara Ahmed" />
              </label>
            )}
            <label>
              Email address
              <input type="email" name="email" value={form.email} onChange={handleChange} required autoComplete="username" aria-invalid={error ? 'true' : undefined} placeholder="name@institution.edu" />
            </label>
            <label>
              Password
              <span className="password-field">
                <input
                  type={showPassword ? 'text' : 'password'}
                  name="password"
                  value={form.password}
                  onChange={handleChange}
                  required
                  minLength={register ? 8 : undefined}
                  aria-describedby={register ? 'password-rule' : undefined}
                  aria-invalid={error ? 'true' : undefined}
                  autoComplete={register ? 'new-password' : 'current-password'}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword(v => !v)}
                  aria-pressed={showPassword}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                </button>
              </span>
              {register && <small id="password-rule" className="auth-hint">Minimum 8 characters. Evaluator accounts require a unique email.</small>}
            </label>
            {error && <p className="paper-alert" role="alert">{error}</p>}
            <button type="submit" disabled={loading}>{loading ? 'Please wait…' : register ? 'Create evaluator account' : 'Sign in'}</button>
          </form>
          <p className="auth-footer-note">Supervised viva participants enter via the temporary handoff URL without an account.</p>
        </div>
      </section>
    </main>
  )
}
