import { useEffect, useRef } from 'react'
import * as THREE from 'three'

/**
 * DNAHelixCanvas
 * Hardware-accelerated Three.js 3D Volumetric Particle Cloud Double-Helix.
 *
 * Designed to match the CodeDNA obsidian dark-glass aesthetic:
 *  - Dynamic Crossover Cyan Bloom: Helical strands glow radiant electric cyan (#00f5ff)
 *    as they pinch across the optical center axis, transitioning into luminous violet/indigo
 *    across open lobes.
 *  - Structured Molecular Rungs: Evenly-spaced curved base-pair bridges composed of crisp
 *    luminous bokeh nodes in amethyst purple, cyan, and prominent ruby/coral-red loci.
 *  - Volumetric Cosmic Stardust Sheath: ~3,400 ultra-fine Gaussian stardust micro-particles
 *    enveloping the helical ribbons for true 3D atmospheric depth.
 *  - Scroll-Synced Rotation & Damped Mouse Parallax: Responds fluidly at 60 FPS as the user
 *    scrolls through the Dual-Engine and Six Forensic Dimensions sections.
 */

const VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uRadius;

  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  attribute float aKind;  // 0.0 = backbone, 1.0 = rung node, 2.0 = outer stardust mist
  attribute float aPhase;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vec4 axisCenter = modelViewMatrix * vec4(0.0, position.y, 0.0, 1.0);

    // Optical crossover pinch proximity along view-space X
    float xFromAxis = abs(mvPosition.x - axisCenter.x) / max(uRadius, 0.001);
    float pinchBoost = 1.0 - smoothstep(0.0, 0.56, xFromAxis);

    vec3 col = aColor;
    if (aKind < 0.5) {
      // Backbone ribbons flare radiant electric cyan at crossover pinch zones
      vec3 hotCyan = vec3(0.08, 0.96, 1.00);
      col = mix(col, hotCyan, pinchBoost * 0.88);
    } else if (aKind > 1.5) {
      // Subtle cyan-violet shimmer on enveloping stardust mist
      vec3 softCyan = vec3(0.28, 0.86, 1.00);
      col = mix(col, softCyan, pinchBoost * 0.42);
    }

    float shimmer = 0.88 + 0.12 * sin(uTime * 2.1 + aPhase);
    float dist = max(-mvPosition.z, 1.0);
    float depthFade = clamp(1.38 - (dist - 12.2) / 9.2, 0.30, 1.18);
    float sizeFactor = (aKind < 0.5) ? (1.0 + pinchBoost * 0.42) : 1.0;

    vColor = col;
    vAlpha = aAlpha * shimmer * depthFade * ((aKind < 0.5) ? (0.85 + pinchBoost * 0.35) : 1.0);

    gl_PointSize = clamp(aSize * sizeFactor * uPixelRatio * (330.0 / dist), 1.4, 58.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 centered = gl_PointCoord - vec2(0.5);
    float d = length(centered) * 2.0;
    if (d > 1.0) discard;

    // Crisp luminous bokeh sphere core + soft optical additive halo
    float core = smoothstep(0.46, 0.0, d);
    float halo = exp(-d * d * 4.4) * 0.62;
    float alpha = (core * 0.92 + halo) * vAlpha;

    // Gentle hot-white core saturation for glowing stardust realism
    vec3 finalColor = mix(vColor, vec3(0.98, 0.99, 1.0), core * 0.32);

    gl_FragColor = vec4(finalColor, alpha);
  }
`

function randGaussian(mean = 0, stdev = 1) {
  const u1 = Math.random() || 1e-4
  const u2 = Math.random() || 1e-4
  return mean + stdev * Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2)
}

function createSeededColor(hex) {
  return new THREE.Color(hex)
}

function buildDnaGeometry(radius, height, twistHalfSpan) {
  const positions = []
  const colors = []
  const sizes = []
  const alphas = []
  const kinds = []
  const phases = []

  const pushPoint = (x, y, z, color, size, alpha, kind) => {
    positions.push(x, y, z)
    colors.push(color.r, color.g, color.b)
    sizes.push(size)
    alphas.push(alpha)
    kinds.push(kind)
    phases.push(Math.random() * Math.PI * 2)
  }

  const cVioletBright = createSeededColor('#b983ff')
  const cVioletDeep = createSeededColor('#8b5cf6')
  const cIndigo = createSeededColor('#6366f1')
  const cCyanBright = createSeededColor('#22d3ee')
  const cCyanDeep = createSeededColor('#06b6d4')
  const cRedBright = createSeededColor('#ff3b5c')
  const cRedWarm = createSeededColor('#f43f5e')
  const cMistIce = createSeededColor('#7dd3fc')
  const cMistViolet = createSeededColor('#a78bfa')

  // Align wide open middle lobe slightly below center, with crisp crossover pinches top & bottom
  const angleAtY = (y) => ((y + 0.55) / twistHalfSpan) * Math.PI + Math.PI * 0.5

  // 1. Twin Helical Backbone Ribbons (~2,500 points)
  const strandSteps = 220
  for (let s = 0; s < strandSteps; s++) {
    const frac = s / (strandSteps - 1)
    const y = (frac - 0.5) * height
    const baseTheta = angleAtY(y)

    for (let strand = 0; strand < 2; strand++) {
      const theta = strand === 0 ? baseTheta : baseTheta + Math.PI
      const bx = Math.cos(theta) * radius
      const bz = Math.sin(theta) * radius

      // Core ribbon micro-nodes + tight volumetric spread
      const perStep = 6
      for (let p = 0; p < perStep; p++) {
        const spread = p < 2 ? 0.08 : 0.22
        const px = bx + randGaussian(0, spread)
        const py = y + randGaussian(0, 0.09)
        const pz = bz + randGaussian(0, spread)

        const ribbonColor =
          strand === 0
            ? (Math.random() > 0.4 ? cCyanDeep : cVioletDeep)
            : (Math.random() > 0.3 ? cVioletBright : cIndigo)

        const ptSize = p < 2 ? 0.34 + Math.random() * 0.24 : 0.18 + Math.random() * 0.20
        const ptAlpha = p < 2 ? 0.85 : 0.45 + Math.random() * 0.3

        pushPoint(px, py, pz, ribbonColor, ptSize, ptAlpha, 0.0)
      }
    }
  }

  // 2. Structured Molecular Base-Pair Rungs (~40 rungs, crisp dotted bridges)
  const totalRungs = 40
  const nodesPerRung = 13
  // Coral-red cluster bands positioned visibly across upper, middle, and lower chambers
  const redBands = new Set([6, 7, 15, 16, 17, 24, 25, 33, 34])
  const cyanBands = new Set([2, 11, 20, 29, 37])

  for (let r = 0; r < totalRungs; r++) {
    const frac = (r + 0.5) / totalRungs
    const y = (frac - 0.5) * (height * 0.94)
    const theta = angleAtY(y)

    const xA = Math.cos(theta) * radius
    const zA = Math.sin(theta) * radius
    const xB = -xA
    const zB = -zA

    const isRed = redBands.has(r)
    const isCyan = cyanBands.has(r)

    // Structured glowing dots spanning Strand A -> Strand B
    for (let n = 0; n < nodesPerRung; n++) {
      const u = 0.08 + (n / (nodesPerRung - 1)) * 0.84 + randGaussian(0, 0.012)
      const curveArc = Math.sin(u * Math.PI) * 0.14 * Math.cos(theta)
      const px = xA + u * (xB - xA) + randGaussian(0, 0.045)
      const py = y + curveArc + randGaussian(0, 0.045)
      const pz = zA + u * (zB - zA) + randGaussian(0, 0.055)

      let rungColor
      if (isRed) {
        rungColor = Math.random() > 0.35 ? cRedBright : cRedWarm
      } else if (isCyan) {
        rungColor = Math.random() > 0.35 ? cCyanBright : cCyanDeep
      } else {
        const edgeMix = u < 0.16 || u > 0.84
        rungColor = edgeMix && Math.random() > 0.55 ? cCyanBright : cVioletBright
      }

      const ptSize = 0.44 + Math.random() * 0.22
      const ptAlpha = 0.78 + Math.random() * 0.22
      pushPoint(px, py, pz, rungColor, ptSize, ptAlpha, 1.0)
    }

    // Fine luminous haze particles weaving along each rung bridge
    for (let m = 0; m < 10; m++) {
      const u = 0.06 + Math.random() * 0.88
      const px = xA + u * (xB - xA) + randGaussian(0, 0.12)
      const py = y + randGaussian(0, 0.12)
      const pz = zA + u * (zB - zA) + randGaussian(0, 0.14)
      const mistColor = isRed ? cRedWarm : isCyan ? cCyanDeep : cVioletDeep
      pushPoint(px, py, pz, mistColor, 0.15 + Math.random() * 0.14, 0.35 + Math.random() * 0.28, 2.0)
    }
  }

  // 3. Outer Volumetric Cosmic Stardust Sheath (~3,400 pinprick micro-particles)
  const mistTotal = 3400
  for (let i = 0; i < mistTotal; i++) {
    const y = (Math.random() - 0.5) * height * 1.08
    const baseTheta = angleAtY(y)

    let px, py, pz
    if (i < mistTotal * 0.75) {
      // 75% hugs the two helical ribbon contours like a magnetic dust nebula
      const theta = baseTheta + (i % 2 === 0 ? 0 : Math.PI) + randGaussian(0, 0.26)
      const r = radius + randGaussian(0, 0.58)
      px = Math.cos(theta) * r
      py = y + randGaussian(0, 0.35)
      pz = Math.sin(theta) * r
    } else {
      // 25% wide atmospheric stardust field
      const theta = Math.random() * Math.PI * 2
      const r = radius * (0.45 + Math.sqrt(Math.random()) * 1.15)
      px = Math.cos(theta) * r
      py = y + randGaussian(0, 0.5)
      pz = Math.sin(theta) * r
    }

    const col = Math.random() > 0.45 ? cMistIce : cMistViolet
    pushPoint(px, py, pz, col, 0.09 + Math.random() * 0.13, 0.18 + Math.random() * 0.38, 2.0)
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('aColor', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('aSize', new THREE.Float32BufferAttribute(sizes, 1))
  geometry.setAttribute('aAlpha', new THREE.Float32BufferAttribute(alphas, 1))
  geometry.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1))
  geometry.setAttribute('aPhase', new THREE.Float32BufferAttribute(phases, 1))
  return geometry
}

export default function DNAHelixCanvas({ className = '' }) {
  const containerRef = useRef(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let renderer
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      })
    } catch {
      return
    }

    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
    renderer.setPixelRatio(pixelRatio)
    renderer.setClearColor(0x000000, 0)
    renderer.domElement.style.width = '100%'
    renderer.domElement.style.height = '100%'
    renderer.domElement.style.display = 'block'
    container.appendChild(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
    camera.position.set(0, 1.1, 16.6)
    camera.lookAt(0, -0.2, 0)

    const RADIUS = 3.25
    const HEIGHT = 26.0
    const TWIST_HALF_SPAN = 8.4

    const geometry = buildDnaGeometry(RADIUS, HEIGHT, TWIST_HALF_SPAN)
    const uniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uRadius: { value: RADIUS },
    }

    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })

    const helixPoints = new THREE.Points(geometry, material)
    const helixGroup = new THREE.Group()
    helixGroup.add(helixPoints)
    // Gentle forward pitch produces 3D parabolic curvature on base-pair rungs
    helixGroup.rotation.x = 0.14
    scene.add(helixGroup)

    const updateSize = () => {
      const rect = container.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return
      camera.aspect = rect.width / rect.height
      // Pull camera back on narrow portrait viewports so the full helix stays framed
      camera.position.z = camera.aspect < 0.75 ? 16.6 * (0.75 / Math.max(camera.aspect, 0.45)) : 16.6
      camera.updateProjectionMatrix()
      renderer.setSize(rect.width, rect.height, false)
    }

    updateSize()
    const resizeObserver = new ResizeObserver(updateSize)
    resizeObserver.observe(container)
    window.addEventListener('resize', updateSize)

    let targetTiltX = 0.14
    let targetTiltZ = -0.04
    let currentTiltX = 0.14
    let currentTiltZ = -0.04
    let scrollY = typeof window !== 'undefined' ? window.scrollY : 0

    const handleMouseMove = (e) => {
      const nx = e.clientX / Math.max(window.innerWidth, 1) - 0.5
      const ny = e.clientY / Math.max(window.innerHeight, 1) - 0.5
      targetTiltX = 0.14 - ny * 0.22
      targetTiltZ = -0.04 - nx * 0.12
    }

    const handleScroll = () => {
      scrollY = window.scrollY
    }

    window.addEventListener('mousemove', handleMouseMove, { passive: true })
    window.addEventListener('scroll', handleScroll, { passive: true })

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

    let animId
    const clock = new THREE.Clock()

    const animate = () => {
      const elapsed = clock.getElapsedTime()
      uniforms.uTime.value = elapsed

      currentTiltX += (targetTiltX - currentTiltX) * 0.05
      currentTiltZ += (targetTiltZ - currentTiltZ) * 0.05

      helixGroup.rotation.x = currentTiltX
      helixGroup.rotation.z = currentTiltZ
      // Continuous majestic spin + scroll-driven twist
      helixGroup.rotation.y = elapsed * 0.22 + scrollY * 0.0022

      renderer.render(scene, camera)
      if (!prefersReducedMotion) {
        animId = requestAnimationFrame(animate)
      }
    }

    if (prefersReducedMotion) {
      helixGroup.rotation.x = currentTiltX
      helixGroup.rotation.z = currentTiltZ
      renderer.render(scene, camera)
    } else {
      animate()
    }

    return () => {
      cancelAnimationFrame(animId)
      resizeObserver.disconnect()
      window.removeEventListener('resize', updateSize)
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('scroll', handleScroll)
      geometry.dispose()
      material.dispose()
      renderer.dispose()
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement)
      }
    }
  }, [])

  return (
    <div
      ref={containerRef}
      className={`w-full h-full pointer-events-none select-none ${className}`}
      aria-hidden="true"
    />
  )
}
