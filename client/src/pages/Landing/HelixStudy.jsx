import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'

const ParticleHelix = lazy(() => import('../../components/DNAHelixCanvas'))

class HelixErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { failed: false }
  }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    this.props.onError?.()
  }
  render() {
    if (this.state.failed) return null
    return this.props.children
  }
}

function CanvasMountProbe({ stageRef, onMissingCanvas, children }) {
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      if (!stageRef.current?.querySelector('canvas')) onMissingCanvas()
    })
    return () => cancelAnimationFrame(raf)
  }, [stageRef, onMissingCanvas])
  return children
}

function probeWebglSupport() {
  if (typeof document === 'undefined') return false
  try {
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl')
    if (!ctx || (typeof ctx.isContextLost === 'function' && ctx.isContextLost())) return false
    ctx.getExtension?.('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
}

function buildStaticParticleData() {
  const angleAt = (t) => ((t - 0.5) * 3.1 + 0.07) * Math.PI + Math.PI * 0.5
  const strandDots = []
  const steps = 68
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1)
    const y = 32 + t * 536
    const baseTheta = angleAt(t)
    for (let s = 0; s < 2; s++) {
      const theta = s === 0 ? baseTheta : baseTheta + Math.PI
      const sinT = Math.sin(theta)
      const depth = (Math.cos(theta) + 1) / 2
      const pinch = Math.max(0, 1 - Math.abs(sinT) / 0.52)
      const x = 250 + sinT * 106
      const subOffsets = [
        [0, 0, 2.7 + depth * 1.9, 0.72 + depth * 0.25],
        [((i % 3) - 1) * 5.5, ((s ? 1 : -1) * ((i % 5) - 2)) * 2.4, 1.5 + depth * 1.1, 0.36 + depth * 0.24],
      ]
      for (const [dx, dy, r, alpha] of subOffsets) {
        const fill = pinch > 0.42 ? '#22d3ee' : s === 0 ? (i % 2 ? '#06b6d4' : '#8b5cf6') : '#b983ff'
        strandDots.push({ cx: x + dx, cy: y + dy, r, fill, alpha: Number(alpha.toFixed(2)), glow: pinch > 0.55 })
      }
    }
  }

  const rungDots = []
  const redBands = new Set([4, 9, 10, 14, 15, 20])
  const cyanBands = new Set([1, 6, 12, 17, 22])
  const rungs = 24
  for (let rIdx = 0; rIdx < rungs; rIdx++) {
    const t = (rIdx + 0.5) / rungs
    const y = 50 + t * 500
    const theta = angleAt(t)
    const xA = 250 + Math.sin(theta) * 104
    const xB = 250 - Math.sin(theta) * 104
    const arcSign = Math.cos(theta)
    const isRed = redBands.has(rIdx)
    const isCyan = cyanBands.has(rIdx)
    for (let k = 0; k < 8; k++) {
      const u = 0.08 + (k / 7) * 0.84
      const px = xA + u * (xB - xA)
      const py = y + Math.sin(u * Math.PI) * 5.5 * arcSign
      const fill = isRed ? (k % 2 ? '#ff3b5c' : '#f43f5e') : isCyan ? '#22d3ee' : (u < 0.18 || u > 0.82 ? '#22d3ee' : '#b983ff')
      rungDots.push({ cx: px, cy: py, r: isRed ? 2.5 : 2.1, fill, alpha: 0.84 })
    }
  }

  const stardust = []
  for (let i = 0; i < 96; i++) {
    const t = ((i * 37) % 100) / 100
    const y = 24 + t * 552
    const theta = angleAt(t) + (i % 2 === 0 ? 0 : Math.PI)
    const spreadX = (((i * 73) % 19) - 9) * 4.8
    const spreadY = (((i * 41) % 15) - 7) * 3.1
    const cx = 250 + Math.sin(theta) * 104 + spreadX
    const cy = y + spreadY
    stardust.push({ cx, cy, r: (i % 3) * 0.45 + 0.75, fill: i % 2 ? '#7dd3fc' : '#a78bfa', alpha: 0.28 + (i % 4) * 0.11 })
  }

  return { strandDots, rungDots, stardust }
}

function ParticleHelixFallback() {
  const data = useMemo(buildStaticParticleData, [])
  return (
    <svg
      className="helix-fallback"
      viewBox="0 0 500 600"
      role="img"
      aria-label="Luminous cyan, indigo, and coral-red particle double helix"
    >
      <defs>
        <radialGradient id="dnaBloom" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.16" />
          <stop offset="48%" stopColor="#6366f1" stopOpacity="0.08" />
          <stop offset="100%" stopColor="#10152a" stopOpacity="0" />
        </radialGradient>
        <filter id="particleGlow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="2.6" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <ellipse cx="250" cy="300" rx="196" ry="270" fill="url(#dnaBloom)" />
      <g>
        {data.stardust.map((p, i) => (
          <circle key={`d-${i}`} cx={p.cx} cy={p.cy} r={p.r} fill={p.fill} opacity={p.alpha} />
        ))}
        {data.rungDots.map((p, i) => (
          <circle key={`r-${i}`} cx={p.cx} cy={p.cy} r={p.r} fill={p.fill} opacity={p.alpha} filter="url(#particleGlow)" />
        ))}
        {data.strandDots.map((p, i) => (
          <circle
            key={`s-${i}`}
            cx={p.cx}
            cy={p.cy}
            r={p.r}
            fill={p.fill}
            opacity={p.alpha}
            filter={p.glow ? 'url(#particleGlow)' : undefined}
          />
        ))}
      </g>
    </svg>
  )
}

export default function HelixStudy() {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  )
  const [webglUnavailable, setWebglUnavailable] = useState(() => !probeWebglSupport())
  const [userPaused, setUserPaused] = useState(false)
  const [inView, setInView] = useState(true)
  const [tabHidden, setTabHidden] = useState(() => typeof document !== 'undefined' && Boolean(document.hidden))
  const [chunkFailed, setChunkFailed] = useState(false)
  const stage = useRef(null)

  const handleUnavailable = useCallback(() => {
    setWebglUnavailable(true)
  }, [])

  useEffect(() => {
    const pref = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const onMotionChange = () => setReduced(Boolean(pref?.matches))
    const element = stage.current
    const observer = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => setInView(Boolean(entry?.isIntersecting)))
      : null
    const onVisibilityChange = () => setTabHidden(Boolean(document.hidden))
    const onContextLost = () => setWebglUnavailable(true)

    if (element) {
      element.addEventListener('webglcontextlost', onContextLost, true)
      observer?.observe(element)
    }
    pref?.addEventListener('change', onMotionChange)
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      observer?.disconnect()
      element?.removeEventListener('webglcontextlost', onContextLost, true)
      pref?.removeEventListener('change', onMotionChange)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])

  const unavailable = webglUnavailable || chunkFailed
  const shouldRenderParticleCanvas = !unavailable && !reduced && !userPaused && inView && !tabHidden

  function togglePause() {
    if (!userPaused) {
      setUserPaused(true)
      return
    }
    if (!probeWebglSupport()) {
      setWebglUnavailable(true)
      return
    }
    setUserPaused(false)
  }

  return (
    <figure className="helix-stage" ref={stage}>
      <div className="helix-art">
        <ParticleHelixFallback />
        {shouldRenderParticleCanvas && (
          <HelixErrorBoundary onError={() => setChunkFailed(true)}>
            <Suspense fallback={null}>
              <CanvasMountProbe stageRef={stage} onMissingCanvas={handleUnavailable}>
                <ParticleHelix className="particle-study" />
              </CanvasMountProbe>
            </Suspense>
          </HelixErrorBoundary>
        )}
      </div>
      {!reduced && (
        <figcaption>
          {unavailable ? (
            <span role="status">Static particle helix · 3D unavailable</span>
          ) : (
            <button type="button" onClick={togglePause} aria-pressed={userPaused}>
              {userPaused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
              {userPaused ? 'Resume helix' : 'Pause helix'}
            </button>
          )}
        </figcaption>
      )}
    </figure>
  )
}
