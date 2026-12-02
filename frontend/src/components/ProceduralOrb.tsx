import { useEffect, useRef } from 'react'

interface ProceduralOrbProps {
  variant?: 'hero' | 'compact'
  active?: boolean
  stage?: number
  className?: string
}

/**
 * Esfera procedural 3D renderizada en Canvas (60fps) con anillos geodésicos,
 * brillo líquido y partículas flotantes. Se acelera y cambia de espectro
 * cuando el agente está ejecutando etapas activas.
 */
export function ProceduralOrb({
  variant = 'hero',
  active = false,
  stage = 0,
  className = '',
}: ProceduralOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let ctx: CanvasRenderingContext2D | null = null
    try {
      ctx = canvas.getContext('2d')
    } catch {
      ctx = null
    }
    if (!ctx) return

    let animId = 0
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const width = variant === 'hero' ? 680 : 120
    const height = variant === 'hero' ? 420 : 120

    canvas.width = width * dpr
    canvas.height = height * dpr
    ctx.scale(dpr, dpr)

    // Partículas flotantes procedurales
    const particleCount = variant === 'hero' ? 56 : 16
    const particles = Array.from({ length: particleCount }, (_, i) => ({
      angle: (i / particleCount) * Math.PI * 2,
      radius: (variant === 'hero' ? 130 : 28) + (i % 7) * (variant === 'hero' ? 24 : 4),
      speed: 0.002 + (i % 5) * 0.0012,
      size: 1 + (i % 3) * 0.7,
      alpha: 0.25 + (i % 4) * 0.16,
      yOffset: ((i * 37) % 100) / 100 - 0.5,
    }))

    let t = 0

    const draw = () => {
      if (!ctx) return
      const speedMult = active ? 2.4 + stage * 0.45 : 1.0
      t += 0.014 * speedMult

      ctx.clearRect(0, 0, width, height)

      const cx = width / 2
      const cy = variant === 'hero' ? height * 0.68 : height / 2
      const baseR = variant === 'hero' ? 215 : 38

      // Color dinámico según etapa del agente
      const palette =
        stage === 1
          ? ['99, 102, 241', '129, 140, 248'] // Indigo (Router)
          : stage === 2
            ? ['56, 189, 248', '99, 102, 241'] // Cyan (Tool Use)
            : stage >= 3
              ? ['52, 211, 153', '56, 189, 248'] // Emerald (Prompt Chaining)
              : ['99, 102, 241', '56, 189, 248'] // Default Midnight Indigo + Cyan

      // 1. Halo líquido atmosférico
      const glow = ctx.createRadialGradient(cx, cy - baseR * 0.18, baseR * 0.08, cx, cy, baseR * 1.35)
      glow.addColorStop(0, `rgba(${palette[1]}, ${active ? 0.42 : 0.26})`)
      glow.addColorStop(0.45, `rgba(${palette[0]}, ${active ? 0.24 : 0.14})`)
      glow.addColorStop(1, 'rgba(7, 9, 15, 0)')
      ctx.fillStyle = glow
      ctx.beginPath()
      ctx.arc(cx, cy, baseR * 1.35, 0, Math.PI * 2)
      ctx.fill()

      // 2. Cuerpo esférico oscuro translúcido con borde luminoso superior
      const bodyGrad = ctx.createRadialGradient(
        cx - baseR * 0.28,
        cy - baseR * 0.42,
        baseR * 0.1,
        cx,
        cy,
        baseR,
      )
      bodyGrad.addColorStop(0, `rgba(${palette[1]}, 0.30)`)
      bodyGrad.addColorStop(0.42, 'rgba(18, 22, 38, 0.85)')
      bodyGrad.addColorStop(1, 'rgba(8, 10, 16, 0.96)')

      ctx.fillStyle = bodyGrad
      ctx.beginPath()
      ctx.arc(cx, cy, baseR, 0, Math.PI * 2)
      ctx.fill()

      // 3. Anillos orbitales geodésicos 3D rotatorios
      const ringCount = variant === 'hero' ? 9 : 5
      for (let i = 0; i < ringCount; i++) {
        const tilt = (i / ringCount) * Math.PI + t * 0.35
        const rot = t * (0.28 + (i % 3) * 0.12) * (i % 2 === 0 ? 1 : -1)
        const rx = baseR * (0.98 - (i % 2) * 0.04)
        const ry = Math.max(8, Math.abs(Math.sin(tilt)) * baseR * 0.82)

        ctx.save()
        ctx.translate(cx, cy)
        ctx.rotate(rot)
        ctx.beginPath()
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2)
        ctx.strokeStyle =
          i % 2 === 0
            ? `rgba(${palette[0]}, ${active ? 0.55 : 0.36})`
            : `rgba(${palette[1]}, ${active ? 0.42 : 0.24})`
        ctx.lineWidth = variant === 'hero' ? 1.25 : 1.0
        ctx.stroke()
        ctx.restore()
      }

      // 4. Borde especular superior
      const rimGrad = ctx.createLinearGradient(cx, cy - baseR, cx, cy + baseR * 0.4)
      rimGrad.addColorStop(0, `rgba(255, 255, 255, ${active ? 0.55 : 0.35})`)
      rimGrad.addColorStop(0.4, `rgba(${palette[1]}, 0.22)`)
      rimGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
      ctx.strokeStyle = rimGrad
      ctx.lineWidth = variant === 'hero' ? 1.8 : 1.2
      ctx.beginPath()
      ctx.arc(cx, cy, baseR, Math.PI * 1.05, Math.PI * 1.95)
      ctx.stroke()

      // 5. Partículas orbitales procedurales
      for (const p of particles) {
        p.angle += p.speed * speedMult
        const px = cx + Math.cos(p.angle) * p.radius
        const py = cy + Math.sin(p.angle) * (p.radius * 0.55) + p.yOffset * (variant === 'hero' ? 140 : 24)
        ctx.fillStyle = `rgba(255, 255, 255, ${p.alpha})`
        ctx.beginPath()
        ctx.arc(px, py, p.size, 0, Math.PI * 2)
        ctx.fill()
      }

      animId = window.requestAnimationFrame(draw)
    }

    draw()
    return () => {
      if (animId) window.cancelAnimationFrame(animId)
    }
  }, [variant, active, stage])

  return (
    <canvas
      ref={canvasRef}
      className={`procedural-orb ${variant} ${active ? 'is-active' : ''} ${className}`}
      aria-hidden="true"
    />
  )
}
