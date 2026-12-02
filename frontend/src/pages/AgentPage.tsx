import { useEffect, useState } from 'react'
import { getAgentHealth, getAgentLogs, runAgent } from '../api/agentApi'
import { ApiError } from '../api/client'
import { Icon } from '../components/Icon'
import { MarkdownMessage } from '../components/MarkdownMessage'
import { ProbabilityBars } from '../components/ProbabilityBars'
import { ProceduralOrb } from '../components/ProceduralOrb'
import { number, percent } from '../lib/format'
import type {
  AgentHealth,
  AgentHistoryTurn,
  AgentRunResponse,
  AgentTrace,
} from '../types/agent'
import { STAR_VALUES } from '../types/reviewiq'

interface ChatItem {
  id: string
  role: 'user' | 'assistant'
  text: string
  response?: AgentRunResponse
}

const DEMO_PROMPTS = [
  {
    label: 'Caso 1 · Diagnóstico ML',
    prompt:
      'Analiza esta reseña de un cliente y propón una respuesta comercial: "El pedido tardó dos horas en llegar, la comida llegó fría y nadie contestó en soporte."',
  },
  {
    label: 'Caso 2 · Métricas reales',
    prompt:
      '¿Qué métricas reales alcanza el clasificador de ReviewIQ en evaluación y cómo se compara LogisticRegression contra MultinomialNB?',
  },
  {
    label: 'Google Play · Juegos',
    prompt:
      'Busca el juego "Clash Royale" en Google Play, analiza sus últimos 8 comentarios reales con ReviewIQ y guárdalo en la categoría juegos.',
  },
  {
    label: 'Caso 3 · Incompleta',
    prompt: 'Por favor clasifica la reseña de mi cliente y redacta una respuesta comercial adecuada.',
  },
  {
    label: 'Caso 4 · Fuera de alcance',
    prompt: '¿Puedes darme una receta paso a paso para preparar pasta carbonara?',
  },
]

const ROUTE_LABELS: Record<string, string> = {
  review_diagnosis: 'Diagnóstico de Reseñas',
  reputation_consult: 'Métricas y Reputación',
  playstore_ops: 'Google Play & Categorías',
  need_more_info: 'Requiere más datos',
  out_of_scope: 'Fuera de alcance',
}

const STAGE_TEXT: Record<number, string> = {
  1: 'Patrón 7 · Enrutando intención con LLM…',
  2: 'Patrón 1 · Ejecutando clasificador ML y herramientas…',
  3: 'Patrón 4 · Encadenando síntesis verificable…',
}

function getOrbModeForResponse(res?: AgentRunResponse): number {
  if (!res) return 1
  if (res.status === 'prediction_error' || res.status === 'llm_error') return 2 // Molten metal
  if (res.route === 'playstore_ops') return 3 // Orbital network
  if (res.route === 'reputation_consult') return 0 // Liquid glass
  if (res.route === 'review_diagnosis') {
    const stars = res.prediction?.stars ?? 3
    return stars <= 2 ? 2 : 0 // Crítico = Molten metal, Positivo/Neutro = Liquid glass
  }
  return 1 // Dark fluid
}

const AGENT_TOOLS_CATALOG = [
  {
    name: 'predict_review_stars',
    title: 'Clasificador 1–5★',
    desc: 'Predice estrellas y probabilidades reales con el modelo del 1er parcial.',
    sample: 'Analiza esta reseña: "El pedido llegó tarde pero el soporte fue amable."',
  },
  {
    name: 'analyze_review_dimensions',
    title: 'Semáforo 5 Dimensiones',
    desc: 'Detecta Atención, Envío, Calidad, Precio y UX/Bugs.',
    sample: 'Evalúa esta queja: "La app se cierra al pagar y nadie responde en chat."',
  },
  {
    name: 'retrieve_response_playbook',
    title: 'Playbook Comercial',
    desc: 'Propone respuesta empática y protocolo oficial (SEC-SEV / SEC-DIM).',
    sample: '¿Qué protocolo del playbook aplica para una reseña crítica de 1 estrella por envío?',
  },
  {
    name: 'search_playstore_apps',
    title: 'Buscar en Google Play',
    desc: 'Busca apps o juegos en vivo en Google Play Store.',
    sample: 'Busca aplicaciones de juegos de estrategia en Google Play Store.',
  },
  {
    name: 'fetch_and_analyze_playstore_reviews',
    title: 'Importar y Clasificar Play Store',
    desc: 'Extrae comentarios de Play Store, los clasifica y los guarda por categoría.',
    sample: 'Busca "Clash Royale" en Google Play, analiza 8 comentarios y guárdalo en juegos.',
  },
  {
    name: 'get_entity_reputation',
    title: 'Catálogo y Comentarios Guardados',
    desc: 'Consulta el semáforo 5D y comentarios ya guardados de cualquier app.',
    sample: '¿Qué aplicaciones tenemos registradas en el catálogo y cómo está su reputación?',
  },
  {
    name: 'get_model_metrics',
    title: 'Métricas del Modelo ML',
    desc: 'Consulta Accuracy, Macro-F1, MAE y comparación LR vs Naive Bayes.',
    sample: '¿Qué métricas reales alcanza LogisticRegression frente a MultinomialNB?',
  },
]

export function AgentPage() {
  const [input, setInput] = useState('')
  const [messages, setMessages] = useState<ChatItem[]>([])
  const [pending, setPending] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [activeStage, setActiveStage] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [agentHealth, setAgentHealth] = useState<AgentHealth | null>(null)
  const [recentLogs, setRecentLogs] = useState<AgentTrace[]>([])
  const [selectedTrace, setSelectedTrace] = useState<AgentTrace | null>(null)
  const [showToolsCatalog, setShowToolsCatalog] = useState(false)
  const [pulseKey, setPulseKey] = useState(0)

  useEffect(() => {
    void getAgentHealth()
      .then(setAgentHealth)
      .catch(() => setAgentHealth(null))
    void refreshLogs()
  }, [])

  useEffect(() => {
    if (!pending) {
      setElapsedSec(0)
      setActiveStage(0)
      return
    }
    const started = Date.now()
    const timer = window.setInterval(() => {
      const sec = (Date.now() - started) / 1000
      setElapsedSec(sec)
      if (sec < 1.5) setActiveStage(1)
      else if (sec < 4.0) setActiveStage(2)
      else setActiveStage(3)
    }, 100)
    return () => clearInterval(timer)
  }, [pending])

  async function refreshLogs() {
    try {
      const data = await getAgentLogs(10)
      setRecentLogs(data.logs)
      if (data.logs.length > 0 && !selectedTrace) {
        setSelectedTrace(data.logs[0])
      }
    } catch {
      setRecentLogs([])
    }
  }

  async function submitPrompt(customPrompt?: string) {
    const text = (customPrompt ?? input).trim()
    if (!text || pending) return

    setError(null)
    setPending(true)
    setActiveStage(1)
    setPulseKey((k) => k + 1)
    if (!customPrompt) setInput('')

    const history: AgentHistoryTurn[] = messages
      .filter((item) => item.text.trim().length > 0)
      .slice(-6)
      .map((item) => ({
        role: item.role,
        content: item.text.trim().slice(0, 1500),
      }))

    const userMsg: ChatItem = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
    }
    setMessages((prev) => [...prev, userMsg])

    try {
      const res = await runAgent(text, history)
      const assistantMsg: ChatItem = {
        id: res.run_id || `a-${Date.now()}`,
        role: 'assistant',
        text: res.answer,
        response: res,
      }
      setMessages((prev) => [...prev, assistantMsg])
      setPulseKey((k) => k + 1)
      if (res.trace) {
        setSelectedTrace(res.trace)
        setRecentLogs((prev) => [res.trace, ...prev.filter((x) => x.run_id !== res.trace.run_id)].slice(0, 10))
      }
      void refreshLogs()
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : 'Ocurrió un error inesperado al consultar el agente.'
      setError(msg)
    } finally {
      setPending(false)
    }
  }

  function clearConversation() {
    setMessages([])
    setError(null)
  }

  const latestAssistant = [...messages].reverse().find((m) => m.role === 'assistant')?.response
  const headerOrbMode = pending
    ? activeStage === 1
      ? 1
      : activeStage === 2
        ? 3
        : 2
    : getOrbModeForResponse(latestAssistant)
  const typingTarget = {
    x: input ? Math.sin(input.length * 0.25) * 0.45 : 0,
    y: input ? Math.cos(input.length * 0.18) * 0.3 : 0,
  }

  return (
    <div className="agent-page">
      {/* Cabecera limpia con esfera WebGL2 líquida reactiva */}
      <header className="agent-header-card glass-card">
        <div className="agent-header-left">
          <div className={`agent-orb-badge ${pending ? 'is-thinking' : ''}`}>
            <ProceduralOrb
              variant="compact"
              mode={headerOrbMode}
              active={pending}
              pulseKey={pulseKey}
              mouseTarget={typingTarget}
            />
          </div>
          <div>
            <div className="agent-status-line">
              <span
                className={`agent-dot ${agentHealth?.status === 'ok' ? 'ok' : 'degraded'}`}
                aria-hidden="true"
              />
              <span>
                {agentHealth
                  ? agentHealth.status === 'ok'
                    ? 'Agente operativo'
                    : 'Agente en modo degradado'
                  : 'Comprobando agente…'}
              </span>
              <span className="agent-sep">·</span>
              <code>{agentHealth?.llm_model ?? 'NVIDIA NIM'}</code>
            </div>
            <h1 tabIndex={-1}>Asistente Agéntico ReviewIQ</h1>
          </div>
        </div>

        <div className="agent-header-actions">
          <span className="agent-cap-pill">
            Límite <code>{agentHealth?.max_tool_calls ?? 4}</code> tools ·{' '}
            <code>{agentHealth?.model_id ?? 'pendiente'}</code>
          </span>
          <button
            type="button"
            className="agent-ghost-btn"
            onClick={() => setShowToolsCatalog((v) => !v)}
          >
            {showToolsCatalog ? 'Ocultar herramientas' : `Herramientas (${AGENT_TOOLS_CATALOG.length})`}
          </button>
          {messages.length > 0 && (
            <button type="button" className="agent-ghost-btn" onClick={clearConversation}>
              Nueva sesión
            </button>
          )}
        </div>
      </header>

      {showToolsCatalog && (
        <section className="glass-card agent-tools-drawer" aria-label="Herramientas disponibles del agente">
          <div className="agent-tools-drawer-head">
            <span className="eyebrow">HERRAMIENTAS DEL AGENTE (TOOL USE)</span>
            <span className="agent-muted">Haz clic en cualquiera para probarla</span>
          </div>
          <div className="agent-tools-grid">
            {AGENT_TOOLS_CATALOG.map((tool) => (
              <button
                key={tool.name}
                type="button"
                className="agent-tool-card"
                disabled={pending}
                onClick={() => {
                  setInput(tool.sample)
                  setShowToolsCatalog(false)
                }}
              >
                <div className="agent-tool-top">
                  <strong>{tool.title}</strong>
                  <code>{tool.name}</code>
                </div>
                <p>{tool.desc}</p>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Chips de demostración rápida */}
      <section className="agent-quick-row" aria-label="Ejemplos rápidos de prueba">
        {DEMO_PROMPTS.map((item) => (
          <button
            key={item.label}
            type="button"
            className="agent-quick-pill"
            disabled={pending}
            onClick={() => void submitPrompt(item.prompt)}
            title={item.prompt}
          >
            {item.label}
          </button>
        ))}
      </section>

      {/* Workspace limpio: Chat principal + Historial lateral compacto */}
      <div className="agent-workbench">
        <section className="glass-card agent-chat-panel" aria-label="Interacción con ReviewIQ-Agent">
          <div className="agent-thread" aria-live="polite">
            {messages.length === 0 && !pending ? (
              <div className="agent-empty">
                <ProceduralOrb variant="compact" mode={0} active={false} />
                <h3>¿Qué reseña, app de Google Play o métrica analizamos?</h3>
                <p>
                  El agente puede predecir estrellas, buscar apps en Google Play, guardar comentarios
                  por categoría y consultar métricas reales. Elige una herramienta o escribe abajo:
                </p>
                <div className="agent-tools-grid compact-grid">
                  {AGENT_TOOLS_CATALOG.map((tool) => (
                    <button
                      key={tool.name}
                      type="button"
                      className="agent-tool-card"
                      disabled={pending}
                      onClick={() => setInput(tool.sample)}
                    >
                      <div className="agent-tool-top">
                        <strong>{tool.title}</strong>
                        <code>{tool.name}</code>
                      </div>
                      <p>{tool.desc}</p>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((item, idx) => (
                <article
                  key={item.id}
                  className={`agent-msg agent-msg-${item.role} agent-msg-enter`}
                >
                  <div className="agent-msg-header">
                    <div className="agent-msg-author-wrap">
                      {item.role === 'assistant' && (
                        <div className="msg-orb-mini">
                          <ProceduralOrb
                            variant="compact"
                            mode={getOrbModeForResponse(item.response)}
                            active={idx === messages.length - 1 && pending}
                            pulseKey={idx === messages.length - 1 ? pulseKey : 0}
                          />
                        </div>
                      )}
                      <span className="agent-author-label">
                        {item.role === 'user' ? 'Tú' : 'ReviewIQ'}
                      </span>
                    </div>
                    {item.response && (
                      <div className="agent-badges">
                        {item.response.route && (
                          <span className={`agent-pill route-${item.response.route}`}>
                            {ROUTE_LABELS[item.response.route] ?? item.response.route}
                          </span>
                        )}
                        <span className={`agent-pill status-${item.response.status}`}>
                          {item.response.status}
                        </span>
                      </div>
                    )}
                  </div>

                  {item.response && item.response.patterns_activated.length > 0 && (
                    <div className="agent-patterns">
                      {item.response.patterns_activated.map((pat) => (
                        <span key={pat} className="agent-pattern-tag">
                          {pat}
                        </span>
                      ))}
                    </div>
                  )}

                  {item.response?.prediction && (
                    <div className="agent-evidence-box">
                      <div className="agent-stars-row">
                        <strong className="agent-stars-num">
                          {item.response.prediction.stars}/5
                        </strong>
                        <div
                          className="stars"
                          aria-label={`${item.response.prediction.stars} de 5 estrellas`}
                        >
                          {STAR_VALUES.map((s) => (
                            <Icon
                              key={s}
                              name="star"
                              className={
                                s <= item.response!.prediction!.stars
                                  ? 'filled-star star-pop'
                                  : 'empty-star'
                              }
                            />
                          ))}
                        </div>
                        <span className="agent-muted">
                          {percent(
                            item.response.prediction.probabilities[
                              item.response.prediction.stars
                            ],
                          )}{' '}
                          · {number(item.response.prediction.inference_ms, 2)} ms ·{' '}
                          <code>{item.response.prediction.model_id}</code>
                        </span>
                      </div>
                      <ProbabilityBars
                        probabilities={item.response.prediction.probabilities}
                        selected={item.response.prediction.stars}
                      />
                    </div>
                  )}

                  {(item.response?.dimensions || item.response?.playbook) && (
                    <div className="agent-meta-strip">
                      {item.response.dimensions && (
                        <div className="agent-chip-row">
                          <span
                            className={`agent-pill sentiment-${item.response.dimensions.sentimiento_global}`}
                          >
                            {item.response.dimensions.sentimiento_global}
                          </span>
                          {item.response.dimensions.dimensiones_detalle.map((d) => (
                            <span key={d.key} className="agent-dim-chip">
                              {d.label}
                            </span>
                          ))}
                        </div>
                      )}
                      {item.response.playbook && (
                        <div className="agent-chip-row">
                          {item.response.playbook.cited_sections.map((sec) => (
                            <code key={sec} className="agent-section-code">
                              {sec}
                            </code>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="agent-msg-body">
                    <MarkdownMessage
                      text={item.text}
                      animate={item.role === 'assistant' && idx === messages.length - 1}
                    />
                  </div>

                  {item.response?.playstore_search && item.response.playstore_search.apps.length > 0 && (
                    <div className="agent-meta-strip">
                      <span className="eyebrow">
                        GOOGLE PLAY · {item.response.playstore_search.count} APPS ENCONTRADAS
                      </span>
                      <div className="agent-chip-row">
                        {item.response.playstore_search.apps.slice(0, 5).map((app) => (
                          <span key={app.package_id} className="agent-dim-chip">
                            {app.title} (<code>{app.package_id}</code>)
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {item.response?.playstore_reviews && (
                    <div className="agent-meta-strip">
                      <span className="eyebrow">
                        {item.response.playstore_reviews.saved_to_catalog
                          ? `GUARDADO EN CATÁLOGO (${item.response.playstore_reviews.entity?.categoria_label ?? 'Categoría'})`
                          : 'ANÁLISIS EN TIEMPO REAL DE GOOGLE PLAY'}
                      </span>
                      <div className="agent-chip-row">
                        <span className="agent-pill status-ok">
                          Promedio IA: {item.response.playstore_reviews.average_predicted_stars ?? '—'}★
                        </span>
                        <span className="agent-dim-chip">
                          {item.response.playstore_reviews.total_processed ??
                            item.response.playstore_reviews.total_analyzed ??
                            0}{' '}
                          reseñas analizadas
                        </span>
                      </div>
                    </div>
                  )}

                  {item.response?.trace && (
                    <details className="agent-trace-details">
                      <summary>
                        Traza <code>{item.response.trace.run_id}</code> ·{' '}
                        {item.response.trace.tool_calls_count}/{item.response.trace.max_tool_calls}{' '}
                        tools · {number(item.response.trace.total_ms, 0)} ms
                      </summary>
                      <div className="agent-trace-body">
                        <p>
                          <strong>Decisión:</strong> {item.response.trace.decision_reason || '—'}
                        </p>
                        {item.response.trace.tool_calls.length > 0 && (
                          <pre className="agent-trace-pre">
                            {JSON.stringify(item.response.trace.tool_calls, null, 2)}
                          </pre>
                        )}
                      </div>
                    </details>
                  )}
                </article>
              ))
            )}

            {/* Feedback WebGL2 en vivo animado cuando pregunta */}
            {pending && (
              <div className="agent-live-feedback" role="status" aria-live="polite">
                <div className="live-orb-wrap is-agent-stage">
                  <ProceduralOrb
                    variant="agent"
                    mode={activeStage === 1 ? 1 : activeStage === 2 ? 3 : 2}
                    active={true}
                    pulseKey={pulseKey}
                  />
                </div>
                <div className="live-feedback-info">
                  <div className="live-feedback-top">
                    <strong>{STAGE_TEXT[activeStage] ?? STAGE_TEXT[1]}</strong>
                    <code>{elapsedSec.toFixed(1)}s</code>
                  </div>
                  <div className="live-stage-bars" aria-hidden="true">
                    <span className={activeStage >= 1 ? 'done' : ''} />
                    <span className={activeStage >= 2 ? 'done' : ''} />
                    <span className={activeStage >= 3 ? 'done' : ''} />
                  </div>
                </div>
              </div>
            )}

            {error && (
              <div className="agent-error-banner" role="alert">
                {error}
              </div>
            )}
          </div>

          <form
            className="agent-form"
            onSubmit={(e) => {
              e.preventDefault()
              void submitPrompt()
            }}
          >
            <label htmlFor="agent-input" className="sr-only">
              Solicitud para ReviewIQ-Agent
            </label>
            <textarea
              id="agent-input"
              rows={2}
              maxLength={3000}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Escribe una reseña comercial o consulta métricas del modelo…"
              disabled={pending}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void submitPrompt()
                }
              }}
            />
            <div className="agent-form-footer">
              <span className="agent-muted">{input.length}/3000</span>
              <button
                type="submit"
                className="agent-submit-btn"
                disabled={pending || !input.trim()}
              >
                {pending ? 'Procesando…' : 'Enviar a ReviewIQ-Agent'}
                <Icon name="arrow" />
              </button>
            </div>
          </form>
        </section>

        {/* Historial lateral compacto */}
        <aside className="glass-card agent-history-panel" aria-label="Historial de actividad del agente">
          <div className="agent-history-head">
            <div>
              <span className="eyebrow">ACTIVIDAD</span>
              <h2>Historial</h2>
            </div>
            <button
              type="button"
              className="agent-ghost-btn"
              onClick={() => void refreshLogs()}
            >
              Actualizar
            </button>
          </div>

          {recentLogs.length === 0 ? (
            <p className="agent-muted">Sin ejecuciones registradas aún.</p>
          ) : (
            <div className="agent-timeline">
              {recentLogs.map((log) => {
                const isSelected = selectedTrace?.run_id === log.run_id
                return (
                  <button
                    key={log.run_id}
                    type="button"
                    className={`agent-timeline-item ${isSelected ? 'selected' : ''}`}
                    onClick={() => setSelectedTrace(log)}
                  >
                    <div className="timeline-row-top">
                      <code>{log.run_id}</code>
                      <span className={`agent-pill status-${log.final_status}`}>
                        {log.final_status}
                      </span>
                    </div>
                    <p className="timeline-input">{log.input_message}</p>
                    <div className="timeline-row-meta">
                      <span>{log.route ?? '—'}</span>
                      <span>
                        {log.tool_calls_count}/{log.max_tool_calls} tools ·{' '}
                        {number(log.total_ms, 0)} ms
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}

          {selectedTrace && (
            <div className="agent-inspector-card">
              <span className="eyebrow">INSPECTOR · {selectedTrace.run_id}</span>
              <p className="inspector-reason">{selectedTrace.decision_reason || '—'}</p>
              <div className="inspector-tools-list">
                {selectedTrace.llm_calls.map((c, idx) => (
                  <div key={`llm-${idx}`} className="inspector-step">
                    <span className="step-badge llm">LLM</span>
                    <span>{c.step}</span>
                    <code>{number(c.duration_ms, 0)} ms</code>
                  </div>
                ))}
                {selectedTrace.tool_calls.map((tc) => (
                  <div key={`tool-${tc.step}`} className="inspector-step">
                    <span className={`step-badge ${tc.status === 'ok' ? 'tool' : 'err'}`}>
                      TOOL
                    </span>
                    <span>{tc.tool}</span>
                    <code>{number(tc.duration_ms, 1)} ms</code>
                  </div>
                ))}
                {selectedTrace.errors.map((err, idx) => (
                  <div key={`err-${idx}`} className="inspector-step">
                    <span className="step-badge err">ERR</span>
                    <span>{err.code}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
