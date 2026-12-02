import { useEffect, useState } from 'react'
import { getAgentHealth } from '../api/agentApi'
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

export function WelcomePage({
  metrics,
  user,
  onNavigate,
  onOpenAuth,
}: WelcomePageProps) {
  const [agentHealth, setAgentHealth] = useState<AgentHealth | null>(null)

  useEffect(() => {
    void getAgentHealth()
      .then(setAgentHealth)
      .catch(() => setAgentHealth(null))
  }, [])

  const accuracyLabel = metrics ? percent(metrics.metrics.accuracy) : '51.5%'
  const macroF1Label = metrics ? metrics.metrics.macro_f1.toFixed(4) : '0.5131'
  const modelName = agentHealth?.llm_model
    ? agentHealth.llm_model.split('/').pop()?.toUpperCase()
    : 'NEMOTRON 3.5'

  return (
    <section className="welcome-stage" aria-label="Bienvenida a ReviewIQ-Agent">
      {/* Fondo arquitectónico con grilla animada y halo radial */}
      <div className="welcome-grid-bg" aria-hidden="true" />
      <div className="welcome-ambient-glow" aria-hidden="true" />

      {/* Encabezado sutil de contexto */}
      <div className="welcome-eyebrow-bar">
        <span className="welcome-live-pill">
          <span
            className={`agent-dot ${agentHealth?.status === 'ok' ? 'ok' : 'degraded'}`}
            aria-hidden="true"
          />
          {agentHealth?.status === 'ok' ? 'SISTEMA AGÉNTICO OPERATIVO' : 'CONECTANDO CON MOTOR IA'}
        </span>
        <span className="welcome-version-tag">
          MODELO BASE · <code>{metrics?.model_id ?? 'reviewiq-8f0ef24251ae5522'}</code>
        </span>
      </div>

      {/* Pieza central Motion Graphics estilo BlackOpal */}
      <div className="welcome-centerpiece">
        {/* Anillos orbitales de radar */}
        <div className="welcome-orbit welcome-orbit-outer" aria-hidden="true" />
        <div className="welcome-orbit welcome-orbit-inner" aria-hidden="true" />

        {/* Texto circular rotatorio alrededor del emblema */}
        <svg
          className="welcome-ring-svg"
          viewBox="0 0 380 380"
          aria-hidden="true"
        >
          <defs>
            <path
              id="welcome-circle-path"
              d="M 190, 190 m -138, 0 a 138,138 0 1,1 276,0 a 138,138 0 1,1 -276,0"
            />
          </defs>
          <text className="welcome-ring-text">
            <textPath href="#welcome-circle-path" startOffset="0%">
              Intelligent NLP &amp; Agentic Diagnostics · ReviewIQ · 1–5★ ·
            </textPath>
          </text>
        </svg>

        {/* Emblema 3D Glassmorphic Starburst / Asterisk animado */}
        <div className="welcome-emblem-3d" aria-hidden="true">
          <svg className="welcome-asterisk-blur" viewBox="0 0 200 200">
            <g transform="translate(100,100)">
              {[0, 45, 90, 135].map((deg) => (
                <rect
                  key={deg}
                  x="-15"
                  y="-74"
                  width="30"
                  height="148"
                  rx="4"
                  transform={`rotate(${deg})`}
                  fill="rgba(255,255,255,0.22)"
                />
              ))}
            </g>
          </svg>
          <svg className="welcome-asterisk-core" viewBox="0 0 200 200">
            <defs>
              <linearGradient id="opal-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="rgba(255,255,255,0.52)" />
                <stop offset="45%" stopColor="rgba(160,170,190,0.16)" />
                <stop offset="100%" stopColor="rgba(255,255,255,0.06)" />
              </linearGradient>
            </defs>
            <g transform="translate(100,100)">
              {[0, 45, 90, 135].map((deg) => (
                <rect
                  key={deg}
                  x="-14"
                  y="-72"
                  width="28"
                  height="144"
                  rx="3"
                  transform={`rotate(${deg})`}
                  fill="url(#opal-grad)"
                  stroke="rgba(255,255,255,0.34)"
                  strokeWidth="1.2"
                />
              ))}
              <circle cx="0" cy="0" r="14" fill="rgba(14,16,22,0.85)" stroke="rgba(255,255,255,0.4)" strokeWidth="1" />
            </g>
          </svg>
        </div>

        <div className="welcome-hero-copy">
          <h1>Diagnóstico Comercial con Agente IA</h1>
          <p>
            Clasificación real de 1 a 5 estrellas, semáforo de 5 dimensiones y síntesis agéntica
            verificable impulsada por <strong>Router + Tool Use + Prompt Chaining</strong>.
          </p>
        </div>
      </div>

      {/* Pie del lienzo estilo editorial oscuro */}
      <div className="welcome-footer-grid">
        {/* Métricas reales abajo-izquierda */}
        <div className="welcome-kpis">
          <div className="welcome-kpi">
            <span className="welcome-kpi-label">EVALUACIÓN CLASIFICADOR (TEST)</span>
            <strong className="welcome-kpi-value">
              {accuracyLabel} <small>ACC · F1 {macroF1Label}</small>
            </strong>
            <span className="welcome-kpi-sub">CORPUS 200K RESEÑAS ESPAÑOL</span>
          </div>
          <div className="welcome-kpi">
            <span className="welcome-kpi-label">MOTOR AGÉNTICO ACTIVO</span>
            <strong className="welcome-kpi-value">
              {modelName} <small>NIM</small>
            </strong>
            <span className="welcome-kpi-sub">
              LÍMITE {agentHealth?.max_tool_calls ?? 4} TOOLS · LOGS EN VIVO
            </span>
          </div>
        </div>

        {/* CTAs centrales */}
        <div className="welcome-cta-group">
          <button
            type="button"
            className="welcome-cta-primary"
            onClick={() => onNavigate('agente')}
          >
            ABRIR AGENTE IA
          </button>
          {!user ? (
            <button
              type="button"
              className="welcome-cta-secondary"
              onClick={() => onOpenAuth(false)}
            >
              SIGN IN / REGISTER ↗
            </button>
          ) : (
            <button
              type="button"
              className="welcome-cta-secondary"
              onClick={() => onNavigate('reputacion')}
            >
              SEMÁFORO COMERCIAL ↗
            </button>
          )}
        </div>

        {/* Enlaces abajo-derecha */}
        <div className="welcome-links">
          <button type="button" onClick={() => onNavigate('reputacion')}>
            CATÁLOGO
          </button>
          <button type="button" onClick={() => onNavigate('versus')}>
            VERSUS
          </button>
          <a
            href="/api/schema/swagger-ui/"
            target="_blank"
            rel="noreferrer"
          >
            SWAGGER
          </a>
        </div>
      </div>
    </section>
  )
}
