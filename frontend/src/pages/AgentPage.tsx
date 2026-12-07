import { useEffect, useMemo, useRef, useState } from 'react'
import { getAgentHealth, getAgentLogs, runAgent } from '../api/agentApi'
import { ApiError } from '../api/client'
import { Icon } from '../components/Icon'
import { AnalyticsRenderer } from '../components/intelligence/AnalyticsRenderer'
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

interface AutocompleteOption {
  id: string
  trigger: '/' | '@'
  label: string
  desc: string
  insertText: string
  action?: 'clear'
}

const STORAGE_KEY = 'reviewiq_agent_chat_v1'

const SLASH_COMMANDS: AutocompleteOption[] = [
  {
    id: '/diagnostico',
    trigger: '/',
    label: '/diagnostico',
    desc: 'Evalúa una reseña de Google Play (1–5★, 5 dimensiones y respuesta de desarrollador)',
    insertText: 'Analiza esta reseña de Google Play y propón la respuesta del desarrollador: "',
  },
  {
    id: '/playstore',
    trigger: '/',
    label: '/playstore',
    desc: 'Busca una app en Google Play, analiza comentarios y guárdala por categoría',
    insertText: 'Busca en Google Play "',
  },
  {
    id: '/metricas',
    trigger: '/',
    label: '/metricas',
    desc: 'Consulta Accuracy, Macro-F1, MAE y comparación de modelos reales',
    insertText: '¿Qué métricas reales alcanza el clasificador de ReviewIQ y cómo se compara LogisticRegression vs MultinomialNB?',
  },
  {
    id: '/catalogo',
    trigger: '/',
    label: '/catalogo',
    desc: 'Consulta las apps registradas y su semáforo de reputación',
    insertText: '¿Qué aplicaciones tenemos registradas en el catálogo y cómo está su reputación?',
  },
  {
    id: '/comparar',
    trigger: '/',
    label: '/comparar',
    desc: 'CU-26 · Compara reputación entre 2 y 4 competidores del catálogo',
    insertText: 'Compara la reputación de ',
  },
  {
    id: '/mejoras',
    trigger: '/',
    label: '/mejoras',
    desc: 'CU-27 · Genera un plan de mejora comercial priorizado por evidencia',
    insertText: 'Genera un plan de mejora comercial priorizado para ',
  },
  {
    id: '/problemas',
    trigger: '/',
    label: '/problemas',
    desc: 'CU-28 · Detecta problemas y quejas recurrentes en reseñas negativas',
    insertText: 'Detecta los problemas recurrentes en las reseñas negativas de ',
  },
  {
    id: '/evolucion',
    trigger: '/',
    label: '/evolucion',
    desc: 'CU-29 · Evalúa la evolución temporal semanal o mensual de reputación',
    insertText: 'Muestra la evolución temporal mensual de reputación de ',
  },
  {
    id: '/limpiar',
    trigger: '/',
    label: '/limpiar',
    desc: 'Reinicia la conversación actual y limpia la memoria de sesión',
    insertText: '',
    action: 'clear',
  },
]

const AT_TOOLS: AutocompleteOption[] = [
  {
    id: '@predict_review_stars',
    trigger: '@',
    label: '@predict_review_stars',
    desc: 'Predice estrellas (1–5★) y probabilidades con el modelo ML',
    insertText: '@predict_review_stars ',
  },
  {
    id: '@analyze_review_dimensions',
    trigger: '@',
    label: '@analyze_review_dimensions',
    desc: 'Evalúa las 5 dimensiones: Atención, Envío, Calidad, Precio y UX',
    insertText: '@analyze_review_dimensions ',
  },
  {
    id: '@retrieve_response_playbook',
    trigger: '@',
    label: '@retrieve_response_playbook',
    desc: 'Recupera protocolo oficial y plantilla del playbook comercial',
    insertText: '@retrieve_response_playbook ',
  },
  {
    id: '@search_playstore_apps',
    trigger: '@',
    label: '@search_playstore_apps',
    desc: 'Busca aplicaciones y juegos en vivo en Google Play Store',
    insertText: '@search_playstore_apps ',
  },
  {
    id: '@fetch_and_analyze_playstore_reviews',
    trigger: '@',
    label: '@fetch_and_analyze_playstore_reviews',
    desc: 'Extrae comentarios de Play Store, los clasifica y los guarda en catálogo',
    insertText: '@fetch_and_analyze_playstore_reviews ',
  },
  {
    id: '@get_entity_reputation',
    trigger: '@',
    label: '@get_entity_reputation',
    desc: 'Consulta el semáforo 5D de una app guardada en el catálogo',
    insertText: '@get_entity_reputation ',
  },
  {
    id: '@get_entity_reviews_from_catalog',
    trigger: '@',
    label: '@get_entity_reviews_from_catalog',
    desc: 'Lee reseñas reales guardadas de una app del catálogo',
    insertText: '@get_entity_reviews_from_catalog ',
  },
  {
    id: '@get_model_metrics',
    trigger: '@',
    label: '@get_model_metrics',
    desc: 'Obtiene métricas de evaluación reales del clasificador ML',
    insertText: '@get_model_metrics ',
  },
  {
    id: '@compare_entity_reputation',
    trigger: '@',
    label: '@compare_entity_reputation',
    desc: 'CU-26 · Compara reputación entre 2 y 4 entidades en la misma cohorte',
    insertText: '@compare_entity_reputation ',
  },
  {
    id: '@build_improvement_evidence',
    trigger: '@',
    label: '@build_improvement_evidence',
    desc: 'CU-27 · Prioriza evidencias, playbook y KPIs para un plan de mejora',
    insertText: '@build_improvement_evidence ',
  },
  {
    id: '@detect_recurring_issues',
    trigger: '@',
    label: '@detect_recurring_issues',
    desc: 'CU-28 · Agrupa quejas recurrentes con TF-IDF + clustering',
    insertText: '@detect_recurring_issues ',
  },
  {
    id: '@get_reputation_evolution',
    trigger: '@',
    label: '@get_reputation_evolution',
    desc: 'CU-29 · Calcula serie temporal semanal o mensual sin interpolación',
    insertText: '@get_reputation_evolution ',
  },
]

const DEMO_PROMPTS = [
  {
    label: 'Caso 1 · Diagnóstico Google Play',
    prompt:
      'Analiza esta reseña de Google Play de una app de delivery y propón la respuesta del desarrollador: "La app se traba al pagar, el pedido tardó dos horas en llegar, la comida llegó fría y nadie contestó en soporte."',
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
    prompt: 'Por favor clasifica la reseña de Google Play de mi app y redacta una respuesta del desarrollador.',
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
  competitor_comparison: 'Comparación Competitiva',
  improvement_plan: 'Plan de Mejora',
  recurring_issues: 'Problemas Recurrentes',
  reputation_evolution: 'Evolución Temporal',
  need_more_info: 'Requiere más datos',
  out_of_scope: 'Fuera de alcance',
}

const STAGE_TEXT: Record<number, string> = {
  1: 'Analizando intención y contexto…',
  2: 'Ejecutando herramientas y clasificador ML…',
  3: 'Redactando respuesta verificable…',
}

function loadStoredMessages(): ChatItem[] {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function getOrbModeForResponse(res?: AgentRunResponse): number {
  if (!res) return 1
  if (res.status === 'prediction_error' || res.status === 'llm_error') return 2
  if (res.route === 'playstore_ops') return 3
  if (
    res.route === 'reputation_consult' ||
    res.route === 'competitor_comparison' ||
    res.route === 'improvement_plan' ||
    res.route === 'recurring_issues' ||
    res.route === 'reputation_evolution'
  ) {
    return 0
  }
  if (res.route === 'review_diagnosis') {
    const stars = res.prediction?.stars ?? 3
    return stars <= 2 ? 2 : 0
  }
  return 1
}

export function AgentPage() {
  const [input, setInput] = useState('')
  const [messages, setMessages] = useState<ChatItem[]>(loadStoredMessages)
  const [pending, setPending] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [activeStage, setActiveStage] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [agentHealth, setAgentHealth] = useState<AgentHealth | null>(null)
  const [recentLogs, setRecentLogs] = useState<AgentTrace[]>([])
  const [selectedTrace, setSelectedTrace] = useState<AgentTrace | null>(null)
  const [showHistory, setShowHistory] = useState(false)
  const [pulseKey, setPulseKey] = useState(0)
  const [menuIndex, setMenuIndex] = useState(0)
  const [menuDismissed, setMenuDismissed] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const threadEndRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    void getAgentHealth()
      .then(setAgentHealth)
      .catch(() => setAgentHealth(null))
    void refreshLogs()
  }, [])

  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-20)))
    } catch {
      // Ignora errores de cuota o entorno sin sessionStorage
    }
  }, [messages])

  useEffect(() => {
    if (messages.length > 0 || pending) {
      threadEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' })
    }
  }, [messages.length, pending])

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

  // Detecta si el usuario está escribiendo `/` o `@` para abrir el popover
  const activeAutocomplete = useMemo(() => {
    if (menuDismissed || !input) return null
    const cursor = textareaRef.current?.selectionStart ?? input.length
    const beforeCursor = input.slice(0, cursor)
    const match = beforeCursor.match(/(?:^|\s)([/@][^\s]*)$/)
    if (!match) return null

    const token = match[1]
    const trigger = token[0] as '/' | '@'
    const query = token.slice(1).toLowerCase()
    const source = trigger === '/' ? SLASH_COMMANDS : AT_TOOLS
    const items = source.filter(
      (item) =>
        item.label.toLowerCase().includes(query) ||
        item.desc.toLowerCase().includes(query),
    )
    if (items.length === 0) return null

    const startIndex = beforeCursor.length - token.length
    return { trigger, items, startIndex, endIndex: cursor }
  }, [input, menuDismissed])

  useEffect(() => {
    setMenuIndex(0)
  }, [activeAutocomplete?.trigger, activeAutocomplete?.items.length])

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

  function applyAutocomplete(option: AutocompleteOption) {
    if (option.action === 'clear') {
      clearConversation()
      setInput('')
      setMenuDismissed(false)
      return
    }
    if (!activeAutocomplete) return
    const { startIndex, endIndex } = activeAutocomplete
    const nextValue =
      input.slice(0, startIndex) + option.insertText + input.slice(endIndex)
    setInput(nextValue)
    setMenuDismissed(false)
    window.requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el) {
        el.focus()
        const pos = startIndex + option.insertText.length
        el.setSelectionRange(pos, pos)
      }
    })
  }

  async function submitPrompt(customPrompt?: string) {
    const text = (customPrompt ?? input).trim()
    if (!text || pending) return

    setError(null)
    setPending(true)
    setActiveStage(1)
    setPulseKey((k) => k + 1)
    setMenuDismissed(false)
    if (!customPrompt) setInput('')

    const history: AgentHistoryTurn[] = messages
      .filter((item) => item.text.trim().length > 0)
      .slice(-8)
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
        setRecentLogs((prev) =>
          [res.trace, ...prev.filter((x) => x.run_id !== res.trace.run_id)].slice(0, 10),
        )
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
    try {
      window.sessionStorage.removeItem(STORAGE_KEY)
    } catch {
      // noop
    }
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
            className={`agent-ghost-btn ${showHistory ? 'is-active' : ''}`}
            onClick={() => setShowHistory((v) => !v)}
          >
            {showHistory ? 'Ocultar actividad' : `Actividad (${recentLogs.length})`}
          </button>
          {messages.length > 0 && (
            <button type="button" className="agent-ghost-btn" onClick={clearConversation}>
              Nueva sesión
            </button>
          )}
        </div>
      </header>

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

      {/* Workspace conversacional */}
      <div className={`agent-workbench ${showHistory ? 'with-history' : 'chat-focused'}`}>
        <section className="glass-card agent-chat-panel" aria-label="Interacción con ReviewIQ-Agent">
          <div className="agent-thread" aria-live="polite">
            {messages.length === 0 && !pending ? (
              <div className="agent-empty agent-empty-3d">
                <div className="agent-empty-orb">
                  <ProceduralOrb variant="agent" mode={1} active={false} mouseTarget={typingTarget} />
                </div>
                <h3>¿Qué reseña, app o métrica analizamos hoy?</h3>
                <p>
                  Conversa en lenguaje natural con memoria de contexto. Usa{' '}
                  <code>/</code> para comandos rápidos o <code>@</code> para invocar una herramienta
                  específica.
                </p>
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

                  {item.response?.analytics && (
                    <AnalyticsRenderer analytics={item.response.analytics} />
                  )}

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
              <div className="agent-live-feedback agent-msg-enter" role="status" aria-live="polite">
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
            <div ref={threadEndRef} />
          </div>

          <form
            className="agent-form"
            onSubmit={(e) => {
              e.preventDefault()
              void submitPrompt()
            }}
          >
            {activeAutocomplete && (
              <div
                className="agent-slash-popover"
                role="listbox"
                aria-label={
                  activeAutocomplete.trigger === '/'
                    ? 'Comandos rápidos'
                    : 'Herramientas del agente'
                }
              >
                <div className="agent-slash-head">
                  <span>
                    {activeAutocomplete.trigger === '/'
                      ? 'Comandos rápidos (/)'
                      : 'Invocar herramienta (@)'}
                  </span>
                  <span className="agent-muted">↑↓ navegar · Enter elegir · Esc cerrar</span>
                </div>
                <div className="agent-slash-list">
                  {activeAutocomplete.items.map((opt, idx) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="option"
                      aria-selected={idx === menuIndex}
                      className={`agent-slash-item ${idx === menuIndex ? 'is-selected' : ''}`}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        applyAutocomplete(opt)
                      }}
                    >
                      <code>{opt.label}</code>
                      <span>{opt.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <label htmlFor="agent-input" className="sr-only">
              Solicitud para ReviewIQ-Agent
            </label>
            <textarea
              ref={textareaRef}
              id="agent-input"
              rows={2}
              maxLength={3000}
              value={input}
              onChange={(e) => {
                setInput(e.target.value)
                setMenuDismissed(false)
              }}
              placeholder="Pregunta en lenguaje natural, usa / para comandos o @ para herramientas…"
              disabled={pending}
              onKeyDown={(e) => {
                if (activeAutocomplete) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    setMenuIndex((i) => (i + 1) % activeAutocomplete.items.length)
                    return
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault()
                    setMenuIndex(
                      (i) =>
                        (i - 1 + activeAutocomplete.items.length) %
                        activeAutocomplete.items.length,
                    )
                    return
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault()
                    const chosen = activeAutocomplete.items[menuIndex]
                    if (chosen) applyAutocomplete(chosen)
                    return
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    setMenuDismissed(true)
                    return
                  }
                }
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void submitPrompt()
                }
              }}
            />
            <div className="agent-form-footer">
              <div className="agent-form-hints">
                <span className="agent-muted">{input.length}/3000</span>
                <button
                  type="button"
                  className="agent-hint-chip"
                  onClick={() => {
                    setInput((prev) => (prev ? `${prev.trimEnd()} /` : '/'))
                    setMenuDismissed(false)
                    textareaRef.current?.focus()
                  }}
                >
                  / comandos
                </button>
                <button
                  type="button"
                  className="agent-hint-chip"
                  onClick={() => {
                    setInput((prev) => (prev ? `${prev.trimEnd()} @` : '@'))
                    setMenuDismissed(false)
                    textareaRef.current?.focus()
                  }}
                >
                  @ herramientas
                </button>
              </div>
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

        {/* Historial lateral colapsable */}
        {showHistory && (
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
        )}
      </div>
    </div>
  )
}
