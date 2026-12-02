import { useEffect, useState } from 'react'
import { getAgentHealth } from '../api/agentApi'
import { ProceduralOrb } from '../components/ProceduralOrb'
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

function ArrowUpRightSvg() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17 17 7M9 7h8v8" />
    </svg>
  )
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
    ? agentHealth.llm_model.split('/').pop()
    : 'nemotron-3.5-lightning'

  return (
    <section className="liquid-hero" aria-label="Bienvenida a ReviewIQ">
      {/* Atmósfera superior + micro-estrellas */}
      <div className="liquid-bloom" aria-hidden="true" />
      <div className="liquid-stars" aria-hidden="true" />

      {/* Bloque central tipográfico */}
      <div className="liquid-hero-header">
        <div className="liquid-status-chip">
          <span
            className={`agent-dot ${agentHealth?.status === 'ok' ? 'ok' : 'degraded'}`}
            aria-hidden="true"
          />
          <span>
            {agentHealth?.status === 'ok' ? 'Agente IA Operativo' : 'Conectando con motor IA'}
          </span>
        </div>

        <h1>
          Eleva tu Inteligencia
          <br />
          en Cada Reseña
        </h1>

        <p>
          Diagnóstico comercial en español impulsado por un agente autónomo con{' '}
          <strong>Router, Tool Use y Prompt Chaining</strong> sobre nuestro clasificador real de 1 a
          5 estrellas.
        </p>

        <div className="liquid-cta-row">
          <button
            type="button"
            className="liquid-cta-white"
            onClick={() => onNavigate('agente')}
          >
            Explorar Agente IA
          </button>
          {!user && (
            <button
              type="button"
              className="liquid-cta-ghost"
              onClick={() => onOpenAuth(true)}
            >
              Crear cuenta
            </button>
          )}
        </div>
      </div>

      {/* Escenario inferior: Esfera procedural 3D + 2 tarjetas glass flotantes */}
      <div className="liquid-orb-stage">
        <ProceduralOrb variant="hero" active={agentHealth?.status === 'ok'} />

        {/* Tarjeta flotante izquierda */}
        <button
          type="button"
          className="liquid-float-card card-left"
          onClick={() => onNavigate('reputacion')}
        >
          <div className="float-card-head">
            <span>Modelo Base</span>
            <span className="float-arrow-circle">
              <ArrowUpRightSvg />
            </span>
          </div>
          <div className="float-card-body">
            <strong>Semáforo 5D &amp; Catálogo</strong>
            <span className="float-card-metric">{accuracyLabel} ACC</span>
          </div>
        </button>

        {/* Tarjeta flotante derecha */}
        <button
          type="button"
          className="liquid-float-card card-right"
          onClick={() => onNavigate('agente')}
        >
          <div className="float-card-head">
            <span>Motor Agéntico · {modelName}</span>
            <span className="float-arrow-circle">
              <ArrowUpRightSvg />
            </span>
          </div>
          <div className="float-card-big">
            <strong>F1 {macroF1Label}</strong>
            <div className="float-progress-track" aria-hidden="true">
              <div className="float-progress-fill" />
            </div>
          </div>
        </button>
      </div>
    </section>
  )
}
