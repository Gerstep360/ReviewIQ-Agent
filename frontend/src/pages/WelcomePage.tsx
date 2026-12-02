import { useEffect, useMemo, useRef, useState } from 'react'
import { getAgentHealth } from '../api/agentApi'
import { ORB_PRESETS, ProceduralOrb } from '../components/ProceduralOrb'
import { percent } from '../lib/format'
import type { AgentHealth } from '../types/agent'
import type { UserSession } from '../types/reviewHome'
import type { Metrics } from '../types/reviewiq'

interface WelcomePageProps {
  metrics: Metrics | null
  user: UserSession | null
  onNavigate: (pageId: string) => void
  onOpenAuth: (registerMode?: boolean) => void
}

function makeStars(count: number, seedInit = 12345) {
  let seed = seedInit
  const rand = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296)
  return Array.from({ length: count }, (_, idx) => ({
    id: idx,
    left: `${(rand() * 100).toFixed(2)}%`,
    top: `${(rand() * 100).toFixed(2)}%`,
    size: `${(0.5 + rand() * 1.4).toFixed(2)}px`,
    opacity: Number((0.1 + rand() * 0.53).toFixed(2)),
    duration: `${(3 + rand() * 7).toFixed(2)}s`,
    delay: `${(-rand() * 10).toFixed(2)}s`,
  }))
}

export function WelcomePage({
  metrics,
  user,
  onNavigate,
  onOpenAuth,
}: WelcomePageProps) {
  const [agentHealth, setAgentHealth] = useState<AgentHealth | null>(null)
  const [mode, setMode] = useState(0)
  const [autoMorph, setAutoMorph] = useState(true)
  const [renderLabel, setRenderLabel] = useState('Live procedural render')
  const [mouseTarget, setMouseTarget] = useState({ x: 0, y: 0 })
  const heroRef = useRef<HTMLElement | null>(null)

  const innerStars = useMemo(() => makeStars(95, 12345), [])

  useEffect(() => {
    void getAgentHealth()
      .then(setAgentHealth)
      .catch(() => setAgentHealth(null))
  }, [])

  // Sincroniza variables CSS --accent y --glow según el material activo (como en liquid-brokers.html)
  useEffect(() => {
    const preset = ORB_PRESETS[mode] ?? ORB_PRESETS[0]
    document.documentElement.style.setProperty('--orb-accent', preset.accent)
    document.documentElement.style.setProperty('--glow', preset.glow)
  }, [mode])

  useEffect(() => {
    if (!autoMorph) return
    const timer = window.setInterval(() => {
      setMode((prev) => (prev + 1) % ORB_PRESETS.length)
    }, 8000)
    return () => clearInterval(timer)
  }, [autoMorph])

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const el = heroRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const tx = ((e.clientX - r.left) / r.width) * 2 - 1
    const ty = ((e.clientY - r.top) / r.height) * 2 - 1
    el.style.setProperty('--mx', `${(tx + 1) * 50}%`)
    el.style.setProperty('--my', `${(ty + 1) * 50}%`)
    setMouseTarget({ x: tx, y: ty })
  }

  const handlePointerLeave = () => {
    setMouseTarget({ x: 0, y: 0 })
  }

  const accuracyLabel = metrics ? percent(metrics.metrics.accuracy) : '51.5%'
  const macroF1Label = metrics ? metrics.metrics.macro_f1.toFixed(4) : '0.5131'
  const preset = ORB_PRESETS[mode] ?? ORB_PRESETS[0]

  return (
    <div className="lb-welcome-wrap">
      <section
        ref={heroRef}
        className={`lb-hero ${!autoMorph ? 'paused-auto' : ''}`}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        aria-label="Bienvenida a ReviewIQ-Agent"
      >
        {/* Estrellas internas */}
        <div className="stars" aria-hidden="true">
          {innerStars.map((s) => (
            <i
              key={s.id}
              className="star"
              style={
                {
                  left: s.left,
                  top: s.top,
                  '--s': s.size,
                  '--o': s.opacity,
                  '--d': s.duration,
                  '--delay': s.delay,
                } as React.CSSProperties
              }
            />
          ))}
        </div>

        {/* Copy central */}
        <div className="lb-copy">
          <div className="lb-eyebrow">
            <span className="lb-dot" />
            <span>
              {agentHealth?.status === 'ok'
                ? 'Agente IA Operativo · Google Play & ML'
                : 'Una nueva dimensión de análisis comercial'}
            </span>
          </div>

          <h1>
            Eleva tu Análisis
            <br />
            de Reseñas con IA
          </h1>

          <p>
            Clasificación real de 1 a 5 estrellas, búsqueda en Google Play en tiempo real y
            diagnóstico agéntico verificable.
          </p>

          <div className="lb-cta-row">
            <button
              type="button"
              className="lb-cta"
              onClick={() => onNavigate('agente')}
            >
              <span>Abrir Agente IA</span>
              <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M5 12h13m-5-5 5 5-5 5"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>

            {!user && (
              <button
                type="button"
                className="lb-cta-secondary"
                onClick={() => onOpenAuth(true)}
              >
                Sign up
              </button>
            )}
          </div>
        </div>

        {/* Esfera WebGL2 Raymarched exacta de liquid-brokers.html */}
        <ProceduralOrb
          variant="hero"
          mode={mode}
          mouseTarget={mouseTarget}
          onRenderModeChange={setRenderLabel}
        />

        {/* Tarjetas flotantes glass */}
        <button
          type="button"
          className="lb-float left"
          onClick={() => onNavigate('reputacion')}
        >
          <div className="lb-float-top">
            <span>Catálogo &amp; Play Store</span>
            <span className="lb-circle" aria-hidden="true">
              ↗
            </span>
          </div>
          <div className="lb-metric">
            Análisis por
            <br />
            categorías.
          </div>
          <div className="lb-sub">
            <span>{accuracyLabel} ACC</span>
            <span>01</span>
          </div>
        </button>

        <button
          type="button"
          className="lb-float right"
          onClick={() => onNavigate('agente')}
        >
          <div className="lb-float-top">
            <span>Motor Agéntico</span>
            <span className="lb-circle" aria-hidden="true">
              ↗
            </span>
          </div>
          <div className="lb-metric big">
            {macroF1Label}
          </div>
          <div className="lb-track" aria-hidden="true">
            <i />
          </div>
          <div className="lb-sub">
            <span>Macro-F1 Real</span>
            <span>↗</span>
          </div>
        </button>

        <div className="lb-bottom-fade" aria-hidden="true" />
        <div className="lb-index">
          <b>{String(mode + 1).padStart(2, '0')}</b>
          <i />
          <span>{preset.name}</span>
        </div>
        <div className="lb-tag">
          <span className="lb-dot" style={{ display: 'inline-block', marginRight: '6px' }} />
          <span>{renderLabel}</span>
        </div>
      </section>

      {/* Barra inferior de materiales exacta de liquid-brokers.html */}
      <footer className="lb-controls">
        <div className="lb-control-label">Explorar materiales</div>
        <div className="lb-modes" role="group" aria-label="Material de la esfera">
          {ORB_PRESETS.map((p, idx) => (
            <button
              key={p.name}
              type="button"
              className="lb-mode"
              aria-pressed={mode === idx}
              onClick={() => {
                setAutoMorph(false)
                setMode(idx)
              }}
            >
              <i className="lb-swatch" style={{ '--sw': p.swatch } as React.CSSProperties} />
              {p.name.split(' ').pop()}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="lb-play"
          aria-pressed={autoMorph}
          onClick={() => setAutoMorph((v) => !v)}
        >
          <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d={autoMorph ? 'M4 3h3v10H4zm5 0h3v10H9z' : 'M5 3l8 5-8 5z'} />
          </svg>
          <span>{autoMorph ? 'Auto morph' : 'Manual mode'}</span>
        </button>
      </footer>
    </div>
  )
}
