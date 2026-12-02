import { useEffect, useState } from 'react'
import { getAgentHealth, getAgentLogs, runAgent } from '../api/agentApi'
import { ApiError } from '../api/client'
import { Icon } from '../components/Icon'
import { ProbabilityBars } from '../components/ProbabilityBars'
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
    label: 'CASO 1 · DIAGNÓSTICO ML + PLAYBOOK',
    prompt:
      'Analiza esta reseña de un cliente y propón una respuesta comercial: "El pedido tardó dos horas en llegar, la comida llegó fría y nadie contestó en soporte."',
  },
  {
    label: 'CASO 2 · MÉTRICAS REALES (RUTA ALT)',
    prompt:
      '¿Qué métricas reales alcanza el clasificador de ReviewIQ en evaluación y cómo se compara LogisticRegression contra MultinomialNB?',
  },
  {
    label: 'CASO 3 · SOLICITUD INCOMPLETA',
    prompt: 'Por favor clasifica la reseña de mi cliente y redacta una respuesta comercial adecuada.',
  },
  {
    label: 'CASO 4 · FUERA DE ALCANCE',
    prompt: '¿Puedes darme una receta paso a paso para preparar pasta carbonara?',
  },
]

const ROUTE_LABELS: Record<string, string> = {
  review_diagnosis: 'Especialista · Diagnóstico de Reseñas',
  reputation_consult: 'Especialista · Métricas y Reputación',
  need_more_info: 'Clarificación · Solicita información',
  out_of_scope: 'Acotación · Fuera de alcance',
}

function renderFormattedText(text: string) {
  return text.split('\n').map((line, index) => {
    const trimmed = line.trim()
    if (!trimmed) return <div key={index} className="agent-spacer" />

    const parts = trimmed.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
    return (
      <p key={index} className="agent-paragraph">
        {parts.map((part, idx) => {
          if (part.startsWith('**') && part.endsWith('**')) {
            return <strong key={idx}>{part.slice(2, -2)}</strong>
          }
          if (part.startsWith('`') && part.endsWith('`')) {
            return <code key={idx}>{part.slice(1, -1)}</code>
          }
          return <span key={idx}>{part}</span>
        })}
      </p>
    )
  })
}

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

  useEffect(() => {
    void getAgentHealth()
      .then(setAgentHealth)
      .catch(() => setAgentHealth(null))
    void refreshLogs()
  }, [])

  // Temporizador y secuencia animada de etapas mientras el agente responde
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
      if (sec < 1.6) setActiveStage(1)
      else if (sec < 4.2) setActiveStage(2)
      else setActiveStage(3)
    }, 120)
    return () => clearInterval(timer)
  }, [pending])

  async function refreshLogs() {
    try {
      const data = await getAgentLogs(12)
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
    if (!customPrompt) setInput('')

    const history: AgentHistoryTurn[] = messages.slice(-6).map((item) => ({
      role: item.role,
      content: item.text,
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
      if (res.trace) {
        setSelectedTrace(res.trace)
        setRecentLogs((prev) => [res.trace, ...prev.filter((x) => x.run_id !== res.trace.run_id)].slice(0, 12))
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

  return (
    <div className="agent-page">
      <div className="page-heading agent-hero-head">
        <div>
          <span className="eyebrow">TERMINAL AGÉNTICO · REVIEWIQ-AGENT</span>
          <h1 tabIndex={-1}>Asistente Agéntico de Diagnóstico Comercial</h1>
          <p>
            Orquestación en tiempo real con <strong>Patrón 7 (Router y especialistas)</strong>,{' '}
            <strong>Patrón 1 (Tool use)</strong> sobre el clasificador del primer parcial y{' '}
            <strong>Patrón 4 (Prompt chaining)</strong>.
          </p>
        </div>

        {/* Barra de estado compacta */}
        <div className="agent-status-bar panel" aria-label="Estado del agente IA">
          <div className="agent-status-meta">
            <span
              className={`agent-dot ${agentHealth?.status === 'ok' ? 'ok' : 'degraded'}`}
              aria-hidden="true"
            />
            <div>
              <strong>
                {agentHealth
                  ? agentHealth.status === 'ok'
                    ? 'Agente operativo'
                    : 'Agente en modo degradado'
                  : 'Comprobando agente…'}
              </strong>
              <span className="agent-status-sub">
                <code>{agentHealth?.llm_model ?? 'NVIDIA NIM'}</code> · Límite{' '}
                <code>{agentHealth?.max_tool_calls ?? 4}</code> tools ·{' '}
                <code>{agentHealth?.model_id ?? 'pendiente'}</code>
              </span>
            </div>
          </div>
          {messages.length > 0 && (
            <button type="button" className="agent-secondary-btn" onClick={clearConversation}>
              Limpiar chat
            </button>
          )}
        </div>
      </div>

      {/* Prompts de demostración rápida */}
      <section className="agent-prompts" aria-label="Ejemplos rápidos de prueba">
        {DEMO_PROMPTS.map((item) => (
          <button
            key={item.label}
            type="button"
            className="agent-prompt-chip"
            disabled={pending}
            onClick={() => void submitPrompt(item.prompt)}
          >
            <strong>{item.label}</strong>
            <span>{item.prompt}</span>
          </button>
        ))}
      </section>

      {/* Layout de 2 columnas: Chat interactivo + Historial / Inspector en vivo */}
      <div className="agent-workbench">
        <section className="panel agent-chat-panel" aria-label="Interacción con ReviewIQ-Agent">
          <div className="agent-thread" aria-live="polite">
            {messages.length === 0 && !pending ? (
              <div className="agent-empty">
                <div className="agent-empty-orbit" aria-hidden="true">
                  <div className="agent-empty-ring" />
                  <div className="agent-empty-icon">
                    <Icon name="agent" />
                  </div>
                </div>
                <h3>Terminal listo para diagnosticar o consultar métricas</h3>
                <p>
                  Envía una reseña comercial de cliente, consulta el desempeño real del modelo o
                  selecciona uno de los casos rápidos para observar la secuencia animada de decisión,
                  las herramientas ejecutadas y la traza en vivo.
                </p>
              </div>
            ) : (
              messages.map((item) => (
                <article
                  key={item.id}
                  className={`agent-msg agent-msg-${item.role} agent-msg-enter`}
                >
                  <div className="agent-msg-header">
                    <div className="agent-msg-author">
                      <span className={`agent-role-badge ${item.role}`}>
                        {item.role === 'user' ? 'USR' : 'AI'}
                      </span>
                      <strong>{item.role === 'user' ? 'Usuario' : 'ReviewIQ-Agent'}</strong>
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

                  {/* Evidencia real del clasificador del primer parcial */}
                  {item.response?.prediction && (
                    <div className="agent-evidence-box">
                      <div className="agent-evidence-head">
                        <div>
                          <span className="eyebrow">
                            RESULTADO REAL DEL CLASIFICADOR (PRIMER PARCIAL)
                          </span>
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
                        </div>
                      </div>
                      <ProbabilityBars
                        probabilities={item.response.prediction.probabilities}
                        selected={item.response.prediction.stars}
                      />
                    </div>
                  )}

                  {/* Dimensiones detectadas y Playbook citado */}
                  {(item.response?.dimensions || item.response?.playbook) && (
                    <div className="agent-meta-strip">
                      {item.response.dimensions && (
                        <div>
                          <span className="eyebrow">DIMENSIONES AFECTADAS</span>
                          <div className="agent-chip-row">
                            <span
                              className={`agent-pill sentiment-${item.response.dimensions.sentimiento_global}`}
                            >
                              Sentimiento: {item.response.dimensions.sentimiento_global}
                            </span>
                            {item.response.dimensions.dimensiones_detalle.length > 0 ? (
                              item.response.dimensions.dimensiones_detalle.map((d) => (
                                <span key={d.key} className="agent-dim-chip">
                                  {d.label}
                                </span>
                              ))
                            ) : (
                              <span className="agent-muted">Sin mención explícita de dimensión</span>
                            )}
                          </div>
                        </div>
                      )}
                      {item.response.playbook && (
                        <div>
                          <span className="eyebrow">SECCIONES DEL PLAYBOOK CITADAS</span>
                          <div className="agent-chip-row">
                            {item.response.playbook.cited_sections.map((sec) => (
                              <code key={sec} className="agent-section-code">
                                {sec}
                              </code>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Respuesta textual del agente */}
                  <div className="agent-msg-body">{renderFormattedText(item.text)}</div>

                  {/* Registro estructurado inline */}
                  {item.response?.trace && (
                    <details className="agent-trace-details">
                      <summary>
                        Registro de ejecución · <code>{item.response.trace.run_id}</code> ·{' '}
                        {item.response.trace.tool_calls_count}/{item.response.trace.max_tool_calls}{' '}
                        herramientas · {number(item.response.trace.total_ms, 0)} ms
                        {item.response.trace.errors.length > 0 &&
                          ` · ${item.response.trace.errors.length} error(es)`}
                      </summary>
                      <div className="agent-trace-body">
                        <p>
                          <strong>Decisión del router:</strong>{' '}
                          {item.response.trace.decision_reason || '—'}
                        </p>

                        {item.response.trace.llm_calls.length > 0 && (
                          <div className="agent-trace-section">
                            <strong>Llamadas al LLM:</strong>
                            <ul>
                              {item.response.trace.llm_calls.map((c, idx) => (
                                <li key={idx}>
                                  <code>{c.step}</code> ({c.model}) — {number(c.duration_ms, 0)} ms{' '}
                                  {c.summary && (
                                    <span className="agent-muted">[{c.summary}]</span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {item.response.trace.tool_calls.length > 0 && (
                          <div className="agent-trace-section">
                            <strong>Herramientas ejecutadas:</strong>
                            <ul>
                              {item.response.trace.tool_calls.map((tc) => (
                                <li key={tc.step}>
                                  <strong>#{tc.step}</strong> <code>{tc.tool}</code>{' '}
                                  <span className={`agent-pill status-${tc.status}`}>
                                    {tc.status}
                                  </span>{' '}
                                  ({number(tc.duration_ms, 2)} ms)
                                  <pre className="agent-trace-pre">
                                    {JSON.stringify(
                                      {
                                        arguments: tc.arguments,
                                        ...(tc.error ? { error: tc.error } : { result: tc.result }),
                                      },
                                      null,
                                      2,
                                    )}
                                  </pre>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {item.response.trace.errors.length > 0 && (
                          <div className="agent-trace-errors">
                            <strong>Errores registrados:</strong>
                            <ul>
                              {item.response.trace.errors.map((e, idx) => (
                                <li key={idx}>
                                  <code>
                                    [{e.stage}/{e.code}]
                                  </code>{' '}
                                  {e.message}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </details>
                  )}
                </article>
              ))
            )}

            {/* Motion graphics de ejecución en tiempo real */}
            {pending && (
              <div className="agent-thinking-stage" role="status" aria-live="polite">
                <div className="agent-thinking-header">
                  <div className="agent-radar-spinner" aria-hidden="true">
                    <span className="radar-ring" />
                    <span className="radar-core" />
                  </div>
                  <div>
                    <strong>ReviewIQ-Agent procesando solicitud…</strong>
                    <span className="agent-muted">
                      Tiempo transcurrido: <code>{elapsedSec.toFixed(1)}s</code>
                    </span>
                  </div>
                </div>
                <div className="agent-stage-steps">
                  <div className={`agent-stage-step ${activeStage >= 1 ? 'active' : ''}`}>
                    <span className="step-num">01</span>
                    <span>Patrón 7 · Enrutador LLM analizando intención</span>
                  </div>
                  <div className={`agent-stage-step ${activeStage >= 2 ? 'active' : ''}`}>
                    <span className="step-num">02</span>
                    <span>Patrón 1 · Tool Use (Predictor ML + Dimensiones + Playbook)</span>
                  </div>
                  <div className={`agent-stage-step ${activeStage >= 3 ? 'active' : ''}`}>
                    <span className="step-num">03</span>
                    <span>Patrón 4 · Prompt Chaining redactando diagnóstico verificable</span>
                  </div>
                </div>
                <div className="agent-scanline" aria-hidden="true" />
              </div>
            )}

            {error && (
              <div className="agent-error-banner" role="alert">
                <strong>Error de comunicación:</strong> {error}
              </div>
            )}
          </div>

          {/* Formulario de envío */}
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
              rows={3}
              maxLength={3000}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Escribe una reseña comercial para diagnosticar o consulta las métricas del modelo de ReviewIQ…"
              disabled={pending}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void submitPrompt()
                }
              }}
            />
            <div className="agent-form-footer">
              <span className="agent-muted">
                {input.length}/3000 caracteres · Enter para enviar · Shift+Enter para nueva línea
              </span>
              <button
                type="submit"
                className="agent-submit-btn"
                disabled={pending || !input.trim()}
              >
                {pending ? 'Ejecutando agente…' : 'Enviar a ReviewIQ-Agent'}
                <Icon name="arrow" />
              </button>
            </div>
          </form>
        </section>

        {/* Panel lateral derecho: Historial en vivo & Inspector de actividad */}
        <aside className="panel agent-history-panel" aria-label="Historial de actividad del agente">
          <div className="agent-history-head">
            <div>
              <span className="eyebrow">TELEMETRÍA Y AUDITORÍA</span>
              <h2>Historial de Ejecuciones</h2>
            </div>
            <button
              type="button"
              className="agent-secondary-btn"
              onClick={() => void refreshLogs()}
            >
              Actualizar
            </button>
          </div>

          {recentLogs.length === 0 ? (
            <p className="agent-muted">
              Aún no hay ejecuciones registradas en <code>logs/agent_runs.jsonl</code>.
            </p>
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
              <p className="inspector-reason">
                <strong>Motivo del Router:</strong> {selectedTrace.decision_reason || '—'}
              </p>
              <div className="inspector-tools-list">
                <strong>Secuencia de pasos:</strong>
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
                  <div key={`err-${idx}`} className="inspector-step error-row">
                    <span className="step-badge err">ERR</span>
                    <span>
                      {err.stage}: {err.code}
                    </span>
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
