import { useEffect, useMemo, useRef, useState } from 'react'
import { getAgentHealth, getAgentLogs, runAgent } from '../api/agentApi'
import { ApiError } from '../api/client'
import { Icon } from '../components/Icon'
import { AnalyticsRenderer } from '../components/intelligence/AnalyticsRenderer'
import { MarkdownMessage } from '../components/MarkdownMessage'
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

interface ChatThread {
  id: string
  title: string
  pinned: boolean
  updatedAt: number
  messages: ChatItem[]
}

interface AutocompleteOption {
  id: string
  trigger: '/' | '@'
  label: string
  desc: string
  insertText: string
  action?: 'clear'
}

const THREADS_STORAGE_KEY = 'reviewiq_agent_threads_v2'

const SLASH_COMMANDS: AutocompleteOption[] = [
  {
    id: '/diagnostico',
    trigger: '/',
    label: '/diagnostico',
    desc: 'Evalúa una reseña de Google Play (1–5★, 5 dimensiones y respuesta)',
    insertText: 'Analiza esta reseña de Google Play y propón la respuesta del desarrollador: "',
  },
  {
    id: '/playstore',
    trigger: '/',
    label: '/playstore',
    desc: 'Busca una app en Google Play, analiza comentarios y guárdala',
    insertText: 'Busca en Google Play "',
  },
  {
    id: '/metricas',
    trigger: '/',
    label: '/metricas',
    desc: 'Consulta Accuracy, Macro-F1, MAE y comparativa de modelos reales',
    insertText:
      '¿Qué métricas reales alcanza el clasificador de ReviewIQ y cómo se compara LogisticRegression vs MultinomialNB?',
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
    desc: 'CU-26 · Compara reputación entre 2 y 4 apps competidoras',
    insertText: 'Compara la reputación de ',
  },
  {
    id: '/mejoras',
    trigger: '/',
    label: '/mejoras',
    desc: 'CU-27 · Plan de mejora priorizado basado en evidencias',
    insertText: 'Genera un plan de mejora comercial priorizado para ',
  },
  {
    id: '/problemas',
    trigger: '/',
    label: '/problemas',
    desc: 'CU-28 · Detecta problemas recurrentes en reseñas negativas',
    insertText: 'Detecta los problemas recurrentes en las reseñas negativas de ',
  },
  {
    id: '/evolucion',
    trigger: '/',
    label: '/evolucion',
    desc: 'CU-29 · Evalúa la evolución temporal semanal o mensual',
    insertText: 'Muestra la evolución temporal mensual de reputación de ',
  },
  {
    id: '/limpiar',
    trigger: '/',
    label: '/limpiar',
    desc: 'Inicia un chat nuevo y limpia el contexto actual',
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
    desc: 'Recupera protocolo oficial del playbook para Google Play',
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
    desc: 'Extrae comentarios de Play Store, los clasifica y los guarda',
    insertText: '@fetch_and_analyze_playstore_reviews ',
  },
  {
    id: '@get_entity_reputation',
    trigger: '@',
    label: '@get_entity_reputation',
    desc: 'Consulta el semáforo 5D de una app del catálogo',
    insertText: '@get_entity_reputation ',
  },
  {
    id: '@get_entity_reviews_from_catalog',
    trigger: '@',
    label: '@get_entity_reviews_from_catalog',
    desc: 'Lee reseñas guardadas de una app del catálogo',
    insertText: '@get_entity_reviews_from_catalog ',
  },
  {
    id: '@get_model_metrics',
    trigger: '@',
    label: '@get_model_metrics',
    desc: 'Obtiene métricas reales congeladas del clasificador ML',
    insertText: '@get_model_metrics ',
  },
  {
    id: '@compare_entity_reputation',
    trigger: '@',
    label: '@compare_entity_reputation',
    desc: 'CU-26 · Compara reputación entre 2 y 4 apps en la misma cohorte',
    insertText: '@compare_entity_reputation ',
  },
  {
    id: '@build_improvement_evidence',
    trigger: '@',
    label: '@build_improvement_evidence',
    desc: 'CU-27 · Prioriza evidencias, playbook y KPIs de mejora',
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
    desc: 'CU-29 · Serie temporal semanal o mensual sin interpolación',
    insertText: '@get_reputation_evolution ',
  },
]

const SUGGESTIONS = [
  {
    id: 'diag',
    color: '#38bdf8',
    label: 'Evalúa una reseña negativa de Google Play y redacta la respuesta del desarrollador',
    prompt:
      'Analiza esta reseña de Google Play de una app de delivery y propón la respuesta del desarrollador: "La app se traba al pagar, el pedido tardó dos horas en llegar, la comida llegó fría y nadie contestó en soporte."',
  },
  {
    id: 'playstore',
    color: '#a78bfa',
    label: 'Busca "Clash Royale" en Google Play, analiza sus últimos comentarios y guárdalo en juegos',
    prompt:
      'Busca el juego "Clash Royale" en Google Play, analiza sus últimos 8 comentarios reales con ReviewIQ y guárdalo en la categoría juegos.',
  },
  {
    id: 'metrics',
    color: '#34d399',
    label: 'Consulta las métricas reales del clasificador ML (LogisticRegression vs MultinomialNB)',
    prompt:
      '¿Qué métricas reales alcanza el clasificador de ReviewIQ en evaluación y cómo se compara LogisticRegression contra MultinomialNB?',
  },
  {
    id: 'intel',
    color: '#fbbf24',
    label: 'Compara la reputación de DemoDelivery Norte y DemoDelivery Sur entre 2026-02-01 y 2026-05-01',
    prompt:
      'Compara la reputación de DemoDelivery Norte y DemoDelivery Sur entre 2026-02-01 y 2026-05-01.',
  },
]

const ROUTE_LABELS: Record<string, string> = {
  review_diagnosis: 'Diagnóstico Google Play',
  reputation_consult: 'Métricas y Catálogo',
  playstore_ops: 'Google Play Store',
  competitor_comparison: 'Comparación Competitiva',
  improvement_plan: 'Plan de Mejora',
  recurring_issues: 'Problemas Recurrentes',
  reputation_evolution: 'Evolución Temporal',
  need_more_info: 'Falta información',
  out_of_scope: 'Fuera de alcance',
}

const STAGE_TEXT: Record<number, string> = {
  1: 'Analizando intención…',
  2: 'Ejecutando herramientas y modelo ML…',
  3: 'Redactando respuesta…',
}

function loadStoredThreads(): ChatThread[] {
  try {
    const raw = window.localStorage.getItem(THREADS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function makeTitleFromPrompt(prompt: string): string {
  const clean = prompt.replace(/\s+/g, ' ').trim()
  return clean.length > 36 ? `${clean.slice(0, 36)}…` : clean || 'Chat nuevo'
}

export function AgentPage() {
  const [threads, setThreads] = useState<ChatThread[]>(loadStoredThreads)
  const [activeThreadId, setActiveThreadId] = useState<string | null>(() => {
    const stored = loadStoredThreads()
    return stored[0]?.id ?? null
  })
  const [input, setInput] = useState('')
  const [pending, setPending] = useState(false)
  const [elapsedSec, setElapsedSec] = useState(0)
  const [activeStage, setActiveStage] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [agentHealth, setAgentHealth] = useState<AgentHealth | null>(null)
  const [recentLogs, setRecentLogs] = useState<AgentTrace[]>([])
  const [selectedTrace, setSelectedTrace] = useState<AgentTrace | null>(null)
  const [activeTab, setActiveTab] = useState<'chat' | 'activity'>('chat')
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [menuIndex, setMenuIndex] = useState(0)
  const [menuDismissed, setMenuDismissed] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const threadEndRef = useRef<HTMLDivElement | null>(null)

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId],
  )
  const messages = activeThread?.messages ?? []

  useEffect(() => {
    void getAgentHealth()
      .then(setAgentHealth)
      .catch(() => setAgentHealth(null))
    void refreshLogs()
  }, [])

  useEffect(() => {
    try {
      window.localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(threads.slice(0, 30)))
    } catch {
      // noop
    }
  }, [threads])

  useEffect(() => {
    if (messages.length > 0 || pending) {
      threadEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' })
    }
  }, [messages.length, pending])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [input])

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

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = q ? threads.filter((t) => t.title.toLowerCase().includes(q)) : threads
    return {
      pinned: list.filter((t) => t.pinned),
      recent: list.filter((t) => !t.pinned),
    }
  }, [threads, searchQuery])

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
      const data = await getAgentLogs(15)
      setRecentLogs(data.logs)
      if (data.logs.length > 0 && !selectedTrace) {
        setSelectedTrace(data.logs[0])
      }
    } catch {
      setRecentLogs([])
    }
  }

  function startNewChat() {
    setActiveThreadId(null)
    setActiveTab('chat')
    setError(null)
    setInput('')
    setMenuDismissed(false)
    window.requestAnimationFrame(() => textareaRef.current?.focus())
  }

  function togglePinThread(id: string) {
    setThreads((prev) =>
      prev.map((t) => (t.id === id ? { ...t, pinned: !t.pinned } : t)),
    )
  }

  function deleteThread(id: string) {
    setThreads((prev) => prev.filter((t) => t.id !== id))
    if (activeThreadId === id) {
      setActiveThreadId(null)
    }
  }

  function applyAutocomplete(option: AutocompleteOption) {
    if (option.action === 'clear') {
      startNewChat()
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

  function copyReply(id: string, text: string) {
    void navigator.clipboard?.writeText(text)
    setCopiedId(id)
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500)
  }

  async function submitPrompt(customPrompt?: string) {
    const text = (customPrompt ?? input).trim()
    if (!text || pending) return

    setActiveTab('chat')
    setError(null)
    setPending(true)
    setActiveStage(1)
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

    let threadId = activeThreadId
    if (!threadId) {
      threadId = `th-${Date.now()}`
      const created: ChatThread = {
        id: threadId,
        title: makeTitleFromPrompt(text),
        pinned: false,
        updatedAt: Date.now(),
        messages: [userMsg],
      }
      setThreads((prev) => [created, ...prev])
      setActiveThreadId(threadId)
    } else {
      const targetId = threadId
      setThreads((prev) =>
        prev.map((t) =>
          t.id === targetId
            ? { ...t, updatedAt: Date.now(), messages: [...t.messages, userMsg] }
            : t,
        ),
      )
    }

    const currentThreadId = threadId
    try {
      const res = await runAgent(text, history)
      const assistantMsg: ChatItem = {
        id: res.run_id || `a-${Date.now()}`,
        role: 'assistant',
        text: res.answer,
        response: res,
      }
      setThreads((prev) =>
        prev.map((t) =>
          t.id === currentThreadId
            ? {
                ...t,
                updatedAt: Date.now(),
                messages: [...t.messages, assistantMsg].slice(-30),
              }
            : t,
        ),
      )
      if (res.trace) {
        setSelectedTrace(res.trace)
        setRecentLogs((prev) =>
          [res.trace, ...prev.filter((x) => x.run_id !== res.trace.run_id)].slice(0, 15),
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

  const isEmptyChat = messages.length === 0 && !pending

  const renderComposer = (centered: boolean) => (
    <form
      className={`gpt-composer-form ${centered ? 'is-centered' : 'is-docked'}`}
      onSubmit={(e) => {
        e.preventDefault()
        void submitPrompt()
      }}
    >
      {activeAutocomplete && (
        <div
          className="gpt-popover"
          role="listbox"
          aria-label={
            activeAutocomplete.trigger === '/'
              ? 'Comandos rápidos'
              : 'Herramientas del agente'
          }
        >
          <div className="gpt-popover-head">
            <span>
              {activeAutocomplete.trigger === '/'
                ? 'Comandos rápidos (/)'
                : 'Herramientas (@)'}
            </span>
            <span className="gpt-muted">↑↓ · Enter · Esc</span>
          </div>
          <div className="gpt-popover-list">
            {activeAutocomplete.items.map((opt, idx) => (
              <button
                key={opt.id}
                type="button"
                role="option"
                aria-selected={idx === menuIndex}
                className={`gpt-popover-item ${idx === menuIndex ? 'is-selected' : ''}`}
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

      <div className="gpt-pill-box">
        <button
          type="button"
          className="gpt-pill-plus"
          title="Comandos rápidos (/)"
          aria-label="Abrir comandos rápidos"
          onClick={() => {
            setInput((prev) => (prev ? `${prev.trimEnd()} /` : '/'))
            setMenuDismissed(false)
            textareaRef.current?.focus()
          }}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 5v14M5 12h14" strokeLinecap="round" />
          </svg>
        </button>

        <label htmlFor="agent-input" className="sr-only">
          Solicitud para ReviewIQ-Agent
        </label>
        <textarea
          ref={textareaRef}
          id="agent-input"
          className="gpt-textarea"
          rows={1}
          maxLength={3000}
          value={input}
          onChange={(e) => {
            setInput(e.target.value)
            setMenuDismissed(false)
          }}
          placeholder="Preguntar a ReviewIQ"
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

        <div className="gpt-pill-actions">
          <button
            type="button"
            className="gpt-tool-trigger"
            title="Mencionar herramienta (@)"
            onClick={() => {
              setInput((prev) => (prev ? `${prev.trimEnd()} @` : '@'))
              setMenuDismissed(false)
              textareaRef.current?.focus()
            }}
          >
            @ Tools
          </button>

          <button
            type="submit"
            className={`gpt-send-circle ${input.trim() ? 'is-ready' : ''}`}
            disabled={pending || !input.trim()}
            aria-label="Enviar a ReviewIQ-Agent"
            title="Enviar"
          >
            {pending ? (
              <span className="gpt-spinner" aria-hidden="true" />
            ) : (
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4">
                <path d="M12 19V5M5 12l7-7 7 7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </form>
  )

  return (
    <div className={`gpt-shell ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}>
      {/* Sidebar estilo ChatGPT */}
      <aside className="gpt-sidebar" aria-label="Conversaciones de ReviewIQ-Agent">
        <div className="gpt-sidebar-top">
          <span className="gpt-brand">ReviewIQ</span>
          <div className="gpt-sidebar-icons">
            <button
              type="button"
              className={`gpt-icon-btn ${searchOpen ? 'is-active' : ''}`}
              title="Buscar chats"
              aria-label="Buscar chats"
              onClick={() => setSearchOpen((v) => !v)}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" strokeLinecap="round" />
              </svg>
            </button>
            <button
              type="button"
              className="gpt-icon-btn"
              title="Ocultar barra lateral"
              aria-label="Ocultar barra lateral"
              onClick={() => setSidebarOpen(false)}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
              </svg>
            </button>
          </div>
        </div>

        <button type="button" className="gpt-new-chat-btn" onClick={startNewChat}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9">
            <path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>Chat nuevo</span>
        </button>

        {searchOpen && (
          <div className="gpt-search-wrap">
            <input
              type="text"
              className="gpt-search-input"
              placeholder="Filtrar chats…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        )}

        <div className="gpt-thread-list">
          {filteredThreads.pinned.length > 0 && (
            <div className="gpt-thread-group">
              <div className="gpt-group-label">Fijados</div>
              {filteredThreads.pinned.map((t) => (
                <div
                  key={t.id}
                  className={`gpt-thread-row ${t.id === activeThreadId && activeTab === 'chat' ? 'is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="gpt-thread-title"
                    onClick={() => {
                      setActiveThreadId(t.id)
                      setActiveTab('chat')
                    }}
                  >
                    {t.title}
                  </button>
                  <div className="gpt-thread-actions">
                    <button
                      type="button"
                      title="Desfijar"
                      onClick={() => togglePinThread(t.id)}
                    >
                      ★
                    </button>
                    <button
                      type="button"
                      title="Eliminar"
                      onClick={() => deleteThread(t.id)}
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="gpt-thread-group">
            <div className="gpt-group-label">Recientes</div>
            {filteredThreads.recent.length === 0 ? (
              <div className="gpt-sidebar-empty">Sin conversaciones guardadas</div>
            ) : (
              filteredThreads.recent.map((t) => (
                <div
                  key={t.id}
                  className={`gpt-thread-row ${t.id === activeThreadId && activeTab === 'chat' ? 'is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="gpt-thread-title"
                    onClick={() => {
                      setActiveThreadId(t.id)
                      setActiveTab('chat')
                    }}
                  >
                    {t.title}
                  </button>
                  <div className="gpt-thread-actions">
                    <button
                      type="button"
                      title="Fijar"
                      onClick={() => togglePinThread(t.id)}
                    >
                      ☆
                    </button>
                    <button
                      type="button"
                      title="Eliminar"
                      onClick={() => deleteThread(t.id)}
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="gpt-sidebar-footer">
          <div className="gpt-status-pill">
            <span
              className={`gpt-dot ${agentHealth?.status === 'ok' ? 'ok' : 'degraded'}`}
              aria-hidden="true"
            />
            <span>
              {agentHealth
                ? agentHealth.status === 'ok'
                  ? 'Agente operativo'
                  : 'Agente en modo degradado'
                : 'Comprobando agente…'}
            </span>
          </div>
          <div className="gpt-model-sub">
            {agentHealth?.model_id ?? 'modelo pendiente'} · máx. {agentHealth?.max_tool_calls ?? 4} tools
          </div>
        </div>
      </aside>

      {/* Canvas principal */}
      <div className="gpt-main">
        {/* Barra superior minimalista tipo ChatGPT */}
        <header className="gpt-topbar">
          <div className="gpt-topbar-left">
            {!sidebarOpen && (
              <>
                <button
                  type="button"
                  className="gpt-icon-btn"
                  title="Mostrar barra lateral"
                  aria-label="Mostrar barra lateral"
                  onClick={() => setSidebarOpen(true)}
                >
                  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <rect x="3" y="4" width="18" height="16" rx="2" />
                    <path d="M9 4v16" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="gpt-icon-btn"
                  title="Chat nuevo"
                  aria-label="Chat nuevo"
                  onClick={startNewChat}
                >
                  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </>
            )}
            <span className="gpt-topbar-model">
              {agentHealth?.llm_model?.split('/').pop() ?? 'ReviewIQ-Agent'}
            </span>
          </div>

          {/* Toggle central tipo Chat | Actividad */}
          <div className="gpt-mode-switch" role="tablist" aria-label="Modo del agente">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'chat'}
              className={activeTab === 'chat' ? 'is-active' : ''}
              onClick={() => setActiveTab('chat')}
            >
              Chat
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'activity'}
              className={activeTab === 'activity' ? 'is-active' : ''}
              onClick={() => {
                setActiveTab('activity')
                void refreshLogs()
              }}
            >
              Actividad ({recentLogs.length})
            </button>
          </div>

          <div className="gpt-topbar-right">
            <button
              type="button"
              className="gpt-subtle-btn"
              onClick={startNewChat}
            >
              + Nuevo
            </button>
          </div>
        </header>

        {/* Vista de Actividad / Auditoría */}
        {activeTab === 'activity' ? (
          <section className="gpt-activity-view" aria-label="Registro de actividad del agente">
            <div className="gpt-activity-inner">
              <div className="gpt-activity-head">
                <div>
                  <h2>Auditoría y trazas del agente</h2>
                  <p className="gpt-muted">
                    Registro reproducible de ejecuciones (<code>GET /api/v1/agent/logs/</code>).
                  </p>
                </div>
                <button
                  type="button"
                  className="gpt-subtle-btn"
                  onClick={() => void refreshLogs()}
                >
                  Actualizar
                </button>
              </div>

              <div className="gpt-activity-grid">
                <div className="gpt-log-list">
                  {recentLogs.length === 0 ? (
                    <div className="gpt-sidebar-empty">Sin ejecuciones registradas aún.</div>
                  ) : (
                    recentLogs.map((log) => (
                      <button
                        key={log.run_id}
                        type="button"
                        className={`gpt-log-card ${selectedTrace?.run_id === log.run_id ? 'is-selected' : ''}`}
                        onClick={() => setSelectedTrace(log)}
                      >
                        <div className="gpt-log-card-top">
                          <code>{log.run_id}</code>
                          <span className={`gpt-mini-status status-${log.final_status}`}>
                            {log.final_status}
                          </span>
                        </div>
                        <div className="gpt-log-card-msg">{log.input_message}</div>
                        <div className="gpt-log-card-meta">
                          <span>{ROUTE_LABELS[log.route ?? ''] ?? log.route ?? '—'}</span>
                          <span>
                            {log.tool_calls_count}/{log.max_tool_calls} tools · {number(log.total_ms, 0)} ms
                          </span>
                        </div>
                      </button>
                    ))
                  )}
                </div>

                <div className="gpt-log-detail">
                  {selectedTrace ? (
                    <>
                      <div className="gpt-log-detail-head">
                        <code>{selectedTrace.run_id}</code>
                        <span className={`gpt-mini-status status-${selectedTrace.final_status}`}>
                          {selectedTrace.final_status}
                        </span>
                      </div>
                      <p className="gpt-log-reason">
                        <strong>Decisión:</strong> {selectedTrace.decision_reason || '—'}
                      </p>
                      <div className="gpt-pattern-row">
                        {selectedTrace.patterns_activated.map((p) => (
                          <span key={p} className="gpt-micro-pill">
                            {p}
                          </span>
                        ))}
                      </div>
                      <pre className="gpt-trace-pre">
                        {JSON.stringify(selectedTrace, null, 2)}
                      </pre>
                    </>
                  ) : (
                    <div className="gpt-sidebar-empty">Selecciona una ejecución para inspeccionar su traza.</div>
                  )}
                </div>
              </div>
            </div>
          </section>
        ) : isEmptyChat ? (
          /* Estado inicial centrado idéntico a ChatGPT */
          <section className="gpt-empty-stage" aria-label="Nuevo chat de ReviewIQ">
            <div className="gpt-empty-box">
              <h1 className="gpt-empty-title" tabIndex={-1}>
                Listo cuando quieras.
              </h1>

              {renderComposer(true)}

              <div className="gpt-suggestions" aria-label="Sugerencias rápidas">
                {SUGGESTIONS.map((sug) => (
                  <button
                    key={sug.id}
                    type="button"
                    className="gpt-suggestion-row"
                    disabled={pending}
                    onClick={() => void submitPrompt(sug.prompt)}
                  >
                    <span
                      className="gpt-sug-icon"
                      style={{ background: sug.color }}
                      aria-hidden="true"
                    />
                    <span>{sug.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </section>
        ) : (
          /* Conversación activa centrada estilo ChatGPT */
          <section className="gpt-chat-stage" aria-label="Conversación activa">
            <div className="gpt-thread-scroll" aria-live="polite">
              <div className="gpt-thread-column">
                {messages.map((item, idx) =>
                  item.role === 'user' ? (
                    <div key={item.id} className="gpt-row-user">
                      <div className="gpt-user-bubble">{item.text}</div>
                    </div>
                  ) : (
                    <article key={item.id} className="gpt-row-assistant">
                      <div className="gpt-ai-avatar" aria-hidden="true">
                        <span>IQ</span>
                      </div>

                      <div className="gpt-ai-content">
                        {item.response && (
                          <div className="gpt-ai-meta">
                            {item.response.route && (
                              <span className="gpt-micro-pill">
                                {ROUTE_LABELS[item.response.route] ?? item.response.route}
                              </span>
                            )}
                            {item.response.patterns_activated.map((pat) => (
                              <span key={pat} className="gpt-micro-pill is-subtle">
                                {pat}
                              </span>
                            ))}
                          </div>
                        )}

                        {item.response?.prediction && (
                          <div className="gpt-ml-card">
                            <div className="gpt-ml-head">
                              <strong className="gpt-ml-stars">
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
                                        ? 'filled-star'
                                        : 'empty-star'
                                    }
                                  />
                                ))}
                              </div>
                              <span className="gpt-muted">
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
                            {(item.response.dimensions || item.response.playbook) && (
                              <div className="gpt-ml-tags">
                                {item.response.dimensions && (
                                  <>
                                    <span
                                      className={`gpt-micro-pill sentiment-${item.response.dimensions.sentimiento_global}`}
                                    >
                                      {item.response.dimensions.sentimiento_global}
                                    </span>
                                    {item.response.dimensions.dimensiones_detalle.map((d) => (
                                      <span key={d.key} className="gpt-micro-pill">
                                        {d.label}
                                      </span>
                                    ))}
                                  </>
                                )}
                                {item.response.playbook?.cited_sections.map((sec) => (
                                  <code key={sec} className="gpt-code-pill">
                                    {sec}
                                  </code>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="gpt-prose">
                          <MarkdownMessage
                            text={item.text}
                            animate={idx === messages.length - 1}
                          />
                        </div>

                        {item.response?.analytics && (
                          <AnalyticsRenderer analytics={item.response.analytics} />
                        )}

                        {item.response?.playstore_search &&
                          item.response.playstore_search.apps.length > 0 && (
                            <div className="gpt-inline-strip">
                              <span className="gpt-muted">
                                Google Play ({item.response.playstore_search.count} resultados):
                              </span>
                              <div className="gpt-ml-tags">
                                {item.response.playstore_search.apps.slice(0, 5).map((app) => (
                                  <span key={app.package_id} className="gpt-micro-pill">
                                    {app.title} (<code>{app.package_id}</code>)
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}

                        {item.response?.playstore_reviews && (
                          <div className="gpt-inline-strip">
                            <span className="gpt-micro-pill">
                              {item.response.playstore_reviews.saved_to_catalog
                                ? `Guardado en ${item.response.playstore_reviews.entity?.categoria_label ?? 'catálogo'}`
                                : 'Google Play en vivo'}
                            </span>
                            <span className="gpt-micro-pill">
                              Promedio IA: {item.response.playstore_reviews.average_predicted_stars ?? '—'}★
                            </span>
                            <span className="gpt-muted">
                              {item.response.playstore_reviews.total_processed ??
                                item.response.playstore_reviews.total_analyzed ??
                                0}{' '}
                              reseñas
                            </span>
                          </div>
                        )}

                        <div className="gpt-ai-footer">
                          <button
                            type="button"
                            className="gpt-copy-btn"
                            onClick={() => copyReply(item.id, item.text)}
                          >
                            {copiedId === item.id ? 'Copiado' : 'Copiar'}
                          </button>

                          {item.response?.trace && (
                            <details className="gpt-trace-disclosure">
                              <summary>
                                Traza <code>{item.response.trace.run_id}</code> ·{' '}
                                {item.response.trace.tool_calls_count}/
                                {item.response.trace.max_tool_calls} tools ·{' '}
                                {number(item.response.trace.total_ms, 0)} ms
                              </summary>
                              <div className="gpt-trace-body">
                                <p>
                                  <strong>Decisión:</strong>{' '}
                                  {item.response.trace.decision_reason || '—'}
                                </p>
                                {item.response.trace.tool_calls.length > 0 && (
                                  <pre className="gpt-trace-pre">
                                    {JSON.stringify(item.response.trace.tool_calls, null, 2)}
                                  </pre>
                                )}
                              </div>
                            </details>
                          )}
                        </div>
                      </div>
                    </article>
                  ),
                )}

                {pending && (
                  <div className="gpt-thinking-row" role="status" aria-live="polite">
                    <div className="gpt-ai-avatar is-pulsing" aria-hidden="true">
                      <span>IQ</span>
                    </div>
                    <div className="gpt-thinking-text">
                      <span>{STAGE_TEXT[activeStage] ?? STAGE_TEXT[1]}</span>
                      <code>{elapsedSec.toFixed(1)}s</code>
                    </div>
                  </div>
                )}

                {error && (
                  <div className="gpt-error-box" role="alert">
                    {error}
                  </div>
                )}

                <div ref={threadEndRef} />
              </div>
            </div>

            <div className="gpt-dock-footer">
              {renderComposer(false)}
              <p className="gpt-disclaimer">
                ReviewIQ-Agent predice estrellas con su clasificador ML real y puede cometer errores en síntesis. Verifica las métricas y trazas.
              </p>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
