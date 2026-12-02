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
    label: 'Caso 1 · Reseña crítica (ML + Playbook)',
    prompt:
      'Analiza esta reseña de un cliente y propón una respuesta comercial: "El pedido tardó dos horas en llegar, la comida llegó fría y nadie contestó en soporte."',
  },
  {
    label: 'Caso 2 · Métricas reales (Ruta alternativa)',
    prompt:
      '¿Qué métricas reales alcanza el clasificador de ReviewIQ en evaluación y cómo se compara LogisticRegression contra MultinomialNB?',
  },
  {
    label: 'Caso 3 · Solicitud incompleta',
    prompt: 'Por favor clasifica la reseña de mi cliente y redacta una respuesta comercial adecuada.',
  },
  {
    label: 'Caso 4 · Fuera de alcance',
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
  const [error, setError] = useState<string | null>(null)
  const [agentHealth, setAgentHealth] = useState<AgentHealth | null>(null)
  const [recentLogs, setRecentLogs] = useState<AgentTrace[]>([])
  const [showHistoryLogs, setShowHistoryLogs] = useState(false)

  useEffect(() => {
    void getAgentHealth()
      .then(setAgentHealth)
      .catch(() => setAgentHealth(null))
  }, [])

  async function refreshLogs() {
    try {
      const data = await getAgentLogs(8)
      setRecentLogs(data.logs)
    } catch {
      setRecentLogs([])
    }
  }

  async function submitPrompt(customPrompt?: string) {
    const text = (customPrompt ?? input).trim()
    if (!text || pending) return

    setError(null)
    setPending(true)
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
      if (showHistoryLogs) void refreshLogs()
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
      <div className="page-heading">
        <span className="eyebrow">AGENTE IA · REVIEWIQ-AGENT</span>
        <h1 tabIndex={-1}>Asistente Agéntico de Diagnóstico Comercial</h1>
        <p>
          Combina <strong>Patrón 7 (Router y especialistas)</strong>,{' '}
          <strong>Patrón 1 (Tool use)</strong> con el clasificador real del primer parcial y{' '}
          <strong>Patrón 4 (Prompt chaining)</strong> para diagnosticar reseñas, consultar métricas
          y proponer respuestas verificables.
        </p>
      </div>

      {/* Barra de estado del agente */}
      <section className="panel agent-status-bar" aria-label="Estado del agente IA">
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
              LLM: <code>{agentHealth?.llm_model ?? 'NVIDIA NIM'}</code> · Límite de herramientas:{' '}
              <code>{agentHealth?.max_tool_calls ?? 4}</code> · Predictor:{' '}
              <code>{agentHealth?.model_id ?? 'pendiente'}</code>
            </span>
          </div>
        </div>
        <div className="agent-status-actions">
          <button
            type="button"
            className="agent-secondary-btn"
            onClick={() => {
              const next = !showHistoryLogs
              setShowHistoryLogs(next)
              if (next) void refreshLogs()
            }}
          >
            {showHistoryLogs ? 'Ocultar historial de logs' : 'Ver logs recientes'}
          </button>
          {messages.length > 0 && (
            <button type="button" className="agent-secondary-btn" onClick={clearConversation}>
              Nueva conversación
            </button>
          )}
        </div>
      </section>

      {showHistoryLogs && (
        <section className="panel agent-logs-drawer" aria-label="Logs recientes del agente">
          <div className="section-heading">
            <h2>Últimas ejecuciones registradas (logs/agent_runs.jsonl)</h2>
            <button type="button" className="agent-secondary-btn" onClick={() => void refreshLogs()}>
              Actualizar
            </button>
          </div>
          {recentLogs.length === 0 ? (
            <p className="agent-muted">Aún no hay ejecuciones registradas en el archivo de logs.</p>
          ) : (
            <div className="agent-log-table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Run ID</th>
                    <th>Ruta</th>
                    <th>Estado</th>
                    <th>Tools</th>
                    <th>Errores</th>
                    <th>Duración</th>
                  </tr>
                </thead>
                <tbody>
                  {recentLogs.map((log) => (
                    <tr key={log.run_id}>
                      <td>
                        <code>{log.run_id}</code>
                      </td>
                      <td>{log.route ?? '—'}</td>
                      <td>
                        <span className={`agent-pill status-${log.final_status}`}>
                          {log.final_status}
                        </span>
                      </td>
                      <td>
                        {log.tool_calls_count}/{log.max_tool_calls}
                      </td>
                      <td>{log.errors.length}</td>
                      <td>{number(log.total_ms, 0)} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Prompts de ejemplo para demostración */}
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

      {/* Conversación y evidencias */}
      <section className="panel agent-chat-panel" aria-label="Interacción con ReviewIQ-Agent">
        <div className="agent-thread" aria-live="polite">
          {messages.length === 0 ? (
            <div className="agent-empty">
              <div className="agent-empty-icon">
                <Icon name="agent" />
              </div>
              <h3>Listo para diagnosticar reseñas o consultar métricas</h3>
              <p>
                Escribe una reseña comercial de un cliente, solicita métricas reales del modelo o
                prueba uno de los casos rápidos de arriba para observar en vivo el enrutamiento,
                las herramientas ejecutadas y la traza estructurada.
              </p>
            </div>
          ) : (
            messages.map((item) => (
              <article key={item.id} className={`agent-msg agent-msg-${item.role}`}>
                <div className="agent-msg-header">
                  <strong>{item.role === 'user' ? 'Usuario' : 'ReviewIQ-Agent'}</strong>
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
                        <span className="eyebrow">RESULTADO REAL DEL CLASIFICADOR (PRIMER PARCIAL)</span>
                        <div className="agent-stars-row">
                          <strong className="agent-stars-num">
                            {item.response.prediction.stars}/5
                          </strong>
                          <div className="stars" aria-label={`${item.response.prediction.stars} de 5 estrellas`}>
                            {STAR_VALUES.map((s) => (
                              <Icon
                                key={s}
                                name="star"
                                className={
                                  s <= item.response!.prediction!.stars
                                    ? 'filled-star'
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

                {/* Panel de registro estructurado (Logging) */}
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
                                {c.summary && <span className="agent-muted">[{c.summary}]</span>}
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

          {pending && (
            <div className="agent-loading">
              <span className="agent-spinner" aria-hidden="true" />
              <span>
                ReviewIQ-Agent está evaluando la ruta, ejecutando herramientas y redactando la
                respuesta…
              </span>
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
              {input.length}/3000 caracteres · Enter para enviar, Shift+Enter para salto de línea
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
    </div>
  )
}
