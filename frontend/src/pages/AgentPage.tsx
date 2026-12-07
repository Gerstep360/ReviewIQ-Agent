import { useEffect, useMemo, useRef, useState } from 'react'
import {
  getAgentHealth,
  getAgentLogs,
  runAgentStream,
  type AgentStreamEvent,
} from '../api/agentApi'
import { ApiError } from '../api/client'
import { Icon } from '../components/Icon'
import { AnalyticsRenderer } from '../components/intelligence/AnalyticsRenderer'
import { MarkdownMessage } from '../components/MarkdownMessage'
import { ProbabilityBars } from '../components/ProbabilityBars'
import {
  loadStoredThreads,
  makeTitleFromPrompt,
  saveStoredThreads,
  type ChatItem,
  type ChatThread,
} from '../lib/agentThreads'
import { number, percent } from '../lib/format'
import type { AgentHealth, AgentHistoryTurn, AgentTrace } from '../types/agent'
import { STAR_VALUES } from '../types/reviewiq'

interface AutocompleteOption {
  id: string
  trigger: '/' | '@'
  label: string
  desc: string
  insertText: string
  action?: 'clear'
}

interface ReproducibleTestCase {
  id: string
  badge: string
  color: string
  title: string
  desc: string
  prompt: string
  opensTutorial?: 'caso-5'
}

interface AgentPageProps {
  threads?: ChatThread[]
  activeThreadId?: string | null
  onThreadsChange?: (updater: (prev: ChatThread[]) => ChatThread[]) => void
  onActiveThreadChange?: (id: string | null) => void
  drawerOpen?: boolean
  onOpenDrawer?: () => void
  isGuest?: boolean
  onOpenAuth?: (registerMode?: boolean) => void
}

interface LiveStep {
  label: string
  detail?: string
  done?: boolean
  durationMs?: number
}

const REPRODUCIBLE_TESTS: ReproducibleTestCase[] = [
  {
    id: 'caso-1',
    badge: 'C1',
    color: '#38bdf8',
    title: 'Caso 1 · Diagnóstico Google Play (CU-21)',
    desc: 'Reseña negativa real → 1★ + 5 dimensiones + respuesta desarrollador',
    prompt:
      'Analiza esta reseña de Google Play de una app de delivery y propón la respuesta del desarrollador: "La app se traba al pagar, el pedido tardó dos horas en llegar, la comida llegó fría y nadie contestó en soporte."',
  },
  {
    id: 'caso-2',
    badge: 'C2',
    color: '#34d399',
    title: 'Caso 2 · Métricas reales del modelo (CU-22)',
    desc: 'Macro-F1, Accuracy, MAE y comparativa LogisticRegression vs MultinomialNB',
    prompt:
      '¿Qué métricas reales alcanza el clasificador de ReviewIQ en el conjunto de test y cómo se compara LogisticRegression frente a MultinomialNB?',
  },
  {
    id: 'caso-3',
    badge: 'C3',
    color: '#fbbf24',
    title: 'Caso 3 · Solicitud incompleta (need_more_info)',
    desc: 'Sin texto de reseña → solicita información sin inventar estrellas (0 tools)',
    prompt:
      'Por favor clasifica la reseña de Google Play de mi app y redacta una respuesta del desarrollador.',
  },
  {
    id: 'caso-4',
    badge: 'C4',
    color: '#f87171',
    title: 'Caso 4 · Fuera de alcance (out_of_scope)',
    desc: 'Pregunta culinaria ajena al dominio → acota alcance (0 tools)',
    prompt: '¿Puedes darme una receta paso a paso para preparar pasta carbonara?',
  },
  {
    id: 'caso-5',
    badge: 'C5',
    color: '#ef4444',
    title: 'Caso 5 · Fallo real del servicio de predicción (HTTP 503)',
    desc: 'Guía paso a paso para provocar caída real del modelo ML y verificar el error',
    prompt:
      'Analiza esta reseña: "La aplicación se cierra sola cada vez que intento pagar mi factura."',
    opensTutorial: 'caso-5',
  },
  {
    id: 'playstore',
    badge: 'GP',
    color: '#a78bfa',
    title: 'CU-24 · Buscar y analizar Clash Royale en Google Play',
    desc: 'Extrae 8 comentarios reales, clasifica con ML y guarda en categoría juegos',
    prompt:
      'Busca el juego "Clash Royale" en Google Play, analiza sus últimos 8 comentarios reales con ReviewIQ y guárdalo en la categoría juegos.',
  },
  {
    id: 'cu-26',
    badge: '26',
    color: '#60a5fa',
    title: 'CU-26 · Comparar reputación entre competidores',
    desc: 'Benchmarking DemoDelivery Norte vs DemoDelivery Sur (2026-02 a 2026-05)',
    prompt:
      'Compara la reputación de DemoDelivery Norte y DemoDelivery Sur entre 2026-02-01 y 2026-05-01.',
  },
  {
    id: 'cu-28',
    badge: '28',
    color: '#fb923c',
    title: 'CU-28 · Detectar problemas recurrentes',
    desc: 'TF-IDF + clustering aglomerativo en reseñas negativas de DemoDelivery Norte',
    prompt:
      'Detecta los problemas recurrentes en las reseñas negativas de DemoDelivery Norte entre 2026-02-01 y 2026-05-01.',
  },
  {
    id: 'cu-27',
    badge: '27',
    color: '#2dd4bf',
    title: 'CU-27 · Plan de mejora comercial priorizado',
    desc: 'Priorización por priority_score, playbook SEC-* e indicadores medibles',
    prompt:
      'Genera un plan de mejora comercial priorizado para DemoDelivery Norte entre 2026-02-01 y 2026-05-01 con el objetivo de reducir demoras de entrega.',
  },
  {
    id: 'cu-29',
    badge: '29',
    color: '#c084fc',
    title: 'CU-29 · Evolución temporal mensual',
    desc: 'Serie mensual UTC con periodo vacío null sin interpolación',
    prompt:
      'Muestra la evolución temporal mensual de reputación de DemoDelivery Norte entre 2026-02-01 y 2026-05-01.',
  },
]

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

export function AgentPage({
  threads: controlledThreads,
  activeThreadId: controlledThreadId,
  onThreadsChange,
  onActiveThreadChange,
  drawerOpen = true,
  onOpenDrawer,
  isGuest = false,
  onOpenAuth,
}: AgentPageProps = {}) {
  const [localThreads, setLocalThreads] = useState<ChatThread[]>(loadStoredThreads)
  const [localThreadId, setLocalThreadId] = useState<string | null>(null)

  const threads = controlledThreads ?? localThreads
  const activeThreadId =
    controlledThreadId !== undefined ? controlledThreadId : localThreadId

  const updateThreads = (updater: (prev: ChatThread[]) => ChatThread[]) => {
    if (onThreadsChange) {
      onThreadsChange(updater)
    } else {
      setLocalThreads((prev) => {
        const next = updater(prev)
        saveStoredThreads(next)
        return next
      })
    }
  }

  const selectThread = (id: string | null) => {
    if (onActiveThreadChange) onActiveThreadChange(id)
    else setLocalThreadId(id)
  }

  const [input, setInput] = useState('')
  const [pending, setPending] = useState(false)
  const [liveLabel, setLiveLabel] = useState('Pensando')
  const [liveDetail, setLiveDetail] = useState('')
  const [liveSteps, setLiveSteps] = useState<LiveStep[]>([])
  const [stepsExpanded, setStepsExpanded] = useState(false)
  const [failureTutorialOpen, setFailureTutorialOpen] = useState(false)
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null)
  const [streamedText, setStreamedText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [agentHealth, setAgentHealth] = useState<AgentHealth | null>(null)
  const [recentLogs, setRecentLogs] = useState<AgentTrace[]>([])
  const [selectedTrace, setSelectedTrace] = useState<AgentTrace | null>(null)
  const [activeTab, setActiveTab] = useState<'chat' | 'activity'>('chat')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [menuIndex, setMenuIndex] = useState(0)
  const [menuDismissed, setMenuDismissed] = useState(false)
  const [plusMenuOpen, setPlusMenuOpen] = useState(false)
  const [plusTab, setPlusTab] = useState<'tests' | 'slash' | 'tools'>('tests')
  const [chatMenuOpen, setChatMenuOpen] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const composerRef = useRef<HTMLFormElement | null>(null)
  const chatMenuRef = useRef<HTMLDivElement | null>(null)
  const abortRef = useRef<AbortController | null>(null)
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
    if (!plusMenuOpen && !chatMenuOpen) return
    const onDocClick = (ev: MouseEvent) => {
      if (plusMenuOpen && composerRef.current && !composerRef.current.contains(ev.target as Node)) {
        setPlusMenuOpen(false)
      }
      if (chatMenuOpen && chatMenuRef.current && !chatMenuRef.current.contains(ev.target as Node)) {
        setChatMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [plusMenuOpen, chatMenuOpen])

  useEffect(() => {
    if (messages.length > 0 || pending || streamedText) {
      threadEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' })
    }
  }, [messages.length, pending, streamedText])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [input])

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
    selectThread(null)
    setActiveTab('chat')
    setError(null)
    setInput('')
    setPlusMenuOpen(false)
    setMenuDismissed(false)
    window.requestAnimationFrame(() => textareaRef.current?.focus())
  }

  function insertTextOption(opt: AutocompleteOption) {
    if (opt.action === 'clear') {
      startNewChat()
      return
    }
    setPlusMenuOpen(false)
    setMenuDismissed(false)
    if (activeAutocomplete) {
      const { startIndex, endIndex } = activeAutocomplete
      const nextValue =
        input.slice(0, startIndex) + opt.insertText + input.slice(endIndex)
      setInput(nextValue)
      window.requestAnimationFrame(() => {
        const el = textareaRef.current
        if (el) {
          el.focus()
          const pos = startIndex + opt.insertText.length
          el.setSelectionRange(pos, pos)
        }
      })
    } else {
      const nextValue = input.trim()
        ? `${input.trimEnd()} ${opt.insertText}`
        : opt.insertText
      setInput(nextValue)
      window.requestAnimationFrame(() => {
        const el = textareaRef.current
        if (el) {
          el.focus()
          el.setSelectionRange(nextValue.length, nextValue.length)
        }
      })
    }
  }

  function copyReply(id: string, text: string) {
    void navigator.clipboard?.writeText(text)
    setCopiedId(id)
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500)
  }

  function stopGeneration() {
    abortRef.current?.abort()
    abortRef.current = null
    setPending(false)
  }

  function copyCommand(key: string, cmd: string) {
    void navigator.clipboard?.writeText(cmd)
    setCopiedCmd(key)
    window.setTimeout(() => setCopiedCmd((prev) => (prev === key ? null : prev)), 1500)
  }

  async function submitPrompt(customPrompt?: string) {
    const text = (customPrompt ?? input).trim()
    if (!text || pending) return

    setActiveTab('chat')
    setPlusMenuOpen(false)
    setError(null)
    setPending(true)
    setLiveLabel('Pensando')
    setLiveDetail('Analizando intención y seleccionando herramientas…')
    setLiveSteps([])
    setStepsExpanded(false)
    setStreamedText('')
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
      updateThreads((prev) => [created, ...prev])
      selectThread(threadId)
    } else {
      const targetId = threadId
      updateThreads((prev) =>
        prev.map((t) =>
          t.id === targetId
            ? { ...t, updatedAt: Date.now(), messages: [...t.messages, userMsg] }
            : t,
        ),
      )
    }

    const controller = new AbortController()
    abortRef.current = controller
    const currentThreadId = threadId

    const handleStreamEvent = (ev: AgentStreamEvent) => {
      if (ev.type === 'status') {
        setLiveLabel(ev.label)
        if (ev.detail) setLiveDetail(ev.detail)
        setLiveSteps((prev) => [...prev, { label: ev.label, detail: ev.detail, done: false }])
      } else if (ev.type === 'tool_start') {
        setLiveLabel(ev.label)
        setLiveDetail(`Ejecutando herramienta ${ev.tool}…`)
        setLiveSteps((prev) => [...prev, { label: ev.label, detail: ev.tool, done: false }])
      } else if (ev.type === 'tool_done') {
        setLiveSteps((prev) =>
          prev.map((s, idx) =>
            idx === prev.length - 1 ? { ...s, done: true, durationMs: ev.duration_ms } : s,
          ),
        )
      } else if (ev.type === 'delta') {
        setStreamedText((prev) => prev + ev.text)
      }
    }

    try {
      const res = await runAgentStream(text, history, handleStreamEvent, controller.signal)
      const assistantMsg: ChatItem = {
        id: res.run_id || `a-${Date.now()}`,
        role: 'assistant',
        text: res.answer,
        response: res,
      }
      updateThreads((prev) =>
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
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (streamedText.trim()) {
          updateThreads((prev) =>
            prev.map((t) =>
              t.id === currentThreadId
                ? {
                    ...t,
                    messages: [
                      ...t.messages,
                      { id: `a-stop-${Date.now()}`, role: 'assistant', text: streamedText },
                    ],
                  }
                : t,
            ),
          )
        }
      } else {
        const msg =
          err instanceof ApiError
            ? err.message
            : 'Ocurrió un error inesperado al consultar el agente.'
        setError(msg)
      }
    } finally {
      abortRef.current = null
      setStreamedText('')
      setPending(false)
    }
  }

  const isEmptyChat = messages.length === 0 && !pending

  const renderComposer = (centered: boolean) => {
    const popoverPosClass = centered ? 'is-below' : 'is-above'

    return (
      <form
        ref={composerRef}
        className={`gpt-composer-form ${centered ? 'is-centered' : 'is-docked'}`}
        onSubmit={(e) => {
          e.preventDefault()
          void submitPrompt()
        }}
      >
        <div className="gpt-pill-box">
          <button
            type="button"
            className={`gpt-pill-plus ${plusMenuOpen ? 'is-open' : ''}`}
            title="Pruebas reproducibles, comandos / y herramientas @"
            aria-label="Abrir menú de pruebas, comandos y herramientas"
            aria-expanded={plusMenuOpen}
            onClick={() => {
              setPlusMenuOpen((v) => !v)
              setMenuDismissed(true)
            }}
          >
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="2">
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
              setPlusMenuOpen(false)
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
                  if (chosen) insertTextOption(chosen)
                  return
                }
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setMenuDismissed(true)
                  return
                }
              }
              if (e.key === 'Escape' && plusMenuOpen) {
                e.preventDefault()
                setPlusMenuOpen(false)
                return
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
              title="Comandos rápidos (/)"
              onClick={() => {
                setPlusTab('slash')
                setPlusMenuOpen(true)
                setMenuDismissed(true)
              }}
            >
              /
            </button>
            <button
              type="button"
              className="gpt-tool-trigger"
              title="Herramientas del agente (@)"
              onClick={() => {
                setPlusTab('tools')
                setPlusMenuOpen(true)
                setMenuDismissed(true)
              }}
            >
              @
            </button>

            {pending ? (
              <button
                type="button"
                className="gpt-send-blue is-ready"
                onClick={stopGeneration}
                aria-label="Detener respuesta"
                title="Detener"
              >
                <span className="gpt-stop-square" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                className={`gpt-send-blue ${input.trim() ? 'is-ready' : ''}`}
                disabled={!input.trim()}
                aria-label="Enviar a ReviewIQ-Agent"
                title="Enviar"
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4">
                  <path d="M12 19V5M5 12l7-7 7 7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {/* Menú rico del botón + (Pruebas reproducibles · Comandos / · Tools @) */}
        {plusMenuOpen && !activeAutocomplete && (
          <div className={`gpt-plus-menu ${popoverPosClass}`} role="menu" aria-label="Menú rápido ReviewIQ">
            <div className="gpt-plus-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={plusTab === 'tests'}
                className={plusTab === 'tests' ? 'is-active' : ''}
                onClick={() => setPlusTab('tests')}
              >
                Pruebas reproducibles
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={plusTab === 'slash'}
                className={plusTab === 'slash' ? 'is-active' : ''}
                onClick={() => setPlusTab('slash')}
              >
                Comandos /
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={plusTab === 'tools'}
                className={plusTab === 'tools' ? 'is-active' : ''}
                onClick={() => setPlusTab('tools')}
              >
                Herramientas @
              </button>
            </div>

            <div className="gpt-plus-list">
              {plusTab === 'tests' &&
                REPRODUCIBLE_TESTS.map((tc) => (
                  <button
                    key={tc.id}
                    type="button"
                    role="menuitem"
                    className="gpt-plus-row"
                    disabled={pending}
                    onClick={() => {
                      if (tc.opensTutorial === 'caso-5') {
                        setPlusMenuOpen(false)
                        setFailureTutorialOpen(true)
                        return
                      }
                      void submitPrompt(tc.prompt)
                    }}
                  >
                    <span
                      className="gpt-plus-badge"
                      style={{ color: tc.color, borderColor: `${tc.color}44`, background: `${tc.color}18` }}
                    >
                      {tc.badge}
                    </span>
                    <span className="gpt-plus-row-text">
                      <strong>{tc.title}</strong>
                      <span>{tc.desc}</span>
                    </span>
                  </button>
                ))}

              {plusTab === 'slash' &&
                SLASH_COMMANDS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitem"
                    className="gpt-plus-row"
                    onClick={() => insertTextOption(opt)}
                  >
                    <span className="gpt-plus-badge is-cmd">/</span>
                    <span className="gpt-plus-row-text">
                      <strong>{opt.label}</strong>
                      <span>{opt.desc}</span>
                    </span>
                  </button>
                ))}

              {plusTab === 'tools' &&
                AT_TOOLS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitem"
                    className="gpt-plus-row"
                    onClick={() => insertTextOption(opt)}
                  >
                    <span className="gpt-plus-badge is-tool">@</span>
                    <span className="gpt-plus-row-text">
                      <strong>{opt.label}</strong>
                      <span>{opt.desc}</span>
                    </span>
                  </button>
                ))}
            </div>
          </div>
        )}

        {/* Autocompletado instantáneo al escribir / o @ */}
        {activeAutocomplete && (
          <div
            className={`gpt-plus-menu ${popoverPosClass}`}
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
                  : 'Invocar herramienta (@)'}
              </span>
              <span className="gpt-muted">↑↓ · Enter · Esc</span>
            </div>
            <div className="gpt-plus-list">
              {activeAutocomplete.items.map((opt, idx) => (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={idx === menuIndex}
                  className={`gpt-plus-row ${idx === menuIndex ? 'is-selected' : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    insertTextOption(opt)
                  }}
                >
                  <span className={`gpt-plus-badge ${opt.trigger === '/' ? 'is-cmd' : 'is-tool'}`}>
                    {opt.trigger}
                  </span>
                  <span className="gpt-plus-row-text">
                    <strong>{opt.label}</strong>
                    <span>{opt.desc}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </form>
    )
  }

  return (
    <div className="gpt-agent-canvas">
      {/* Estado accesible oculto para lectores de pantalla y pruebas */}
      <span className="sr-only">
        {agentHealth
          ? agentHealth.status === 'ok'
            ? 'Agente operativo'
            : 'Agente en modo degradado'
          : 'Comprobando agente'}
      </span>

      {/* ÚNICA barra superior minimalista estilo ChatGPT */}
      <header className="gpt-single-topbar">
        <div className="gpt-subbar-left">
          {!drawerOpen && onOpenDrawer && (
            <button
              type="button"
              className="cgpt-icon-btn"
              title="Mostrar historial de chats"
              aria-label="Mostrar historial de chats"
              onClick={onOpenDrawer}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M9 4v16" />
              </svg>
            </button>
          )}
          <span className="gpt-chat-title-bar">
            {activeThread ? activeThread.title : 'ReviewIQ'}
          </span>
        </div>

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

        <div className="gpt-subbar-right" ref={chatMenuRef}>
          {isGuest && onOpenAuth ? (
            <div className="cgpt-auth-actions">
              <button
                type="button"
                className="cgpt-btn-white"
                onClick={() => onOpenAuth(false)}
              >
                Iniciar sesión
              </button>
              <button
                type="button"
                className="cgpt-btn-outline"
                onClick={() => onOpenAuth(true)}
              >
                Regístrate gratis
              </button>
            </div>
          ) : (
            <div className="gpt-more-wrap">
              <button
                type="button"
                className="cgpt-icon-btn"
                title="Opciones del chat"
                aria-label="Opciones del chat"
                onClick={() => setChatMenuOpen((v) => !v)}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
                  <circle cx="5" cy="12" r="1.7" />
                  <circle cx="12" cy="12" r="1.7" />
                  <circle cx="19" cy="12" r="1.7" />
                </svg>
              </button>
              {chatMenuOpen && (
                <div className="gpt-more-menu" role="menu">
                  {activeThread && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        updateThreads((prev) =>
                          prev.map((x) =>
                            x.id === activeThread.id ? { ...x, pinned: !x.pinned } : x,
                          ),
                        )
                        setChatMenuOpen(false)
                      }}
                    >
                      {activeThread.pinned ? 'Desfijar chat' : 'Fijar chat'}
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      startNewChat()
                      setChatMenuOpen(false)
                    }}
                  >
                    Chat nuevo
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setActiveTab(activeTab === 'activity' ? 'chat' : 'activity')
                      void refreshLogs()
                      setChatMenuOpen(false)
                    }}
                  >
                    {activeTab === 'activity' ? 'Volver al chat' : 'Ver trazas y actividad'}
                  </button>
                  {activeThread && (
                    <button
                      type="button"
                      role="menuitem"
                      className="is-danger"
                      onClick={() => {
                        updateThreads((prev) => prev.filter((x) => x.id !== activeThread.id))
                        selectThread(null)
                        setChatMenuOpen(false)
                      }}
                    >
                      Eliminar chat
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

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
                  <div className="gpt-sidebar-empty">
                    Selecciona una ejecución para inspeccionar su traza.
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      ) : isEmptyChat ? (
        <section className="gpt-empty-stage" aria-label="Nuevo chat de ReviewIQ">
          <div className="gpt-empty-box">
            <h1 className="gpt-empty-title">¿Por dónde empezamos?</h1>

            {renderComposer(true)}

            {!plusMenuOpen && !activeAutocomplete && (
              <div className="gpt-empty-hint-row">
                <button
                  type="button"
                  className="gpt-what-btn"
                  onClick={() => {
                    setPlusTab('tests')
                    setPlusMenuOpen(true)
                  }}
                >
                  Pruebas reproducibles y comandos
                </button>
              </div>
            )}
          </div>
        </section>
      ) : (
        <section className="gpt-chat-stage" aria-label="Conversación activa">
          <div className="gpt-thread-scroll" aria-live="polite">
            <div className="gpt-thread-column">
              {messages.map((item) =>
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
                          animate={false}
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
                              {item.response.playstore_search.apps.slice(0, 5).map((app, idx) => (
                                <span key={app.package_id || `${app.title}-${idx}`} className="gpt-micro-pill">
                                  {app.title}
                                  {app.package_id ? (
                                    <>
                                      {' '}(<code>{app.package_id}</code>)
                                    </>
                                  ) : null}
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
                <div className="gpt-live-stream-block" role="status" aria-live="polite">
                  <button
                    type="button"
                    className="gpt-shimmer-toggle"
                    onClick={() => setStepsExpanded((v) => !v)}
                  >
                    <span className="gpt-shimmer-text">{liveLabel}</span>
                    {liveSteps.length > 0 && (
                      <span className={`gpt-chevron ${stepsExpanded ? 'is-up' : ''}`}>⌄</span>
                    )}
                  </button>

                  {!streamedText && liveDetail && (
                    <p className="gpt-live-detail">{liveDetail}</p>
                  )}

                  {stepsExpanded && liveSteps.length > 0 && (
                    <ul className="gpt-live-steps-list">
                      {liveSteps.map((st, i) => (
                        <li key={`${st.label}-${i}`}>
                          <span>{st.done ? '✓' : '•'}</span>
                          <span>{st.label}</span>
                          {st.durationMs !== undefined && <code>{st.durationMs} ms</code>}
                        </li>
                      ))}
                    </ul>
                  )}

                  {streamedText && (
                    <div className="gpt-prose gpt-streaming-prose">
                      <MarkdownMessage text={streamedText} animate={false} />
                    </div>
                  )}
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

      {failureTutorialOpen && (
        <div
          className="gpt-auth-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="caso5-tutorial-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFailureTutorialOpen(false)
          }}
        >
          <div className="gpt-tutorial-card">
            <button
              type="button"
              className="gpt-auth-close"
              onClick={() => setFailureTutorialOpen(false)}
              aria-label="Cerrar guía"
            >
              ✕
            </button>

            <div className="gpt-tutorial-header">
              <span className="gpt-tutorial-pill">Caso 5 · Prueba real sin simulación</span>
              <h2 id="caso5-tutorial-title">Reproducir fallo real del servicio de predicción</h2>
              <p>
                Para comprobar que el agente captura una caída auténtica del clasificador ML (sin mensajes
                hardcodeados), retira temporalmente el artefacto del modelo antes de enviar la reseña:
              </p>
            </div>

            <ol className="gpt-tutorial-steps">
              <li>
                <div className="gpt-tutorial-step-head">
                  <strong>1. Oculta temporalmente el artefacto del modelo ML</strong>
                  <span>Ejecuta esto en PowerShell dentro de <code>ReviewIQ/</code>:</span>
                </div>
                <div className="gpt-tutorial-code">
                  <code>Rename-Item .\ml\artifacts\full\pipeline.joblib pipeline.joblib.bak</code>
                  <button
                    type="button"
                    className="gpt-copy-btn"
                    onClick={() =>
                      copyCommand(
                        'hide',
                        'Rename-Item .\\ml\\artifacts\\full\\pipeline.joblib pipeline.joblib.bak',
                      )
                    }
                  >
                    {copiedCmd === 'hide' ? 'Copiado' : 'Copiar'}
                  </button>
                </div>
              </li>

              <li>
                <div className="gpt-tutorial-step-head">
                  <strong>2. Reinicia el servidor backend y envía la reseña</strong>
                  <span>
                    Reinicia <code>run.bat</code> (Django intentará cargar el modelo al arrancar y fallará
                    realmente con <code>model_unavailable</code>). Luego presiona{' '}
                    <strong>Probar reseña real ahora</strong>: el agente devolverá <code>HTTP 503</code> y{' '}
                    <code>prediction_error</code> sin inventar estrellas.
                  </span>
                </div>
              </li>

              <li>
                <div className="gpt-tutorial-step-head">
                  <strong>3. Restaura el modelo al terminar la verificación</strong>
                  <span>Devuelve el archivo original y vuelve a reiniciar <code>run.bat</code>:</span>
                </div>
                <div className="gpt-tutorial-code">
                  <code>Rename-Item .\ml\artifacts\full\pipeline.joblib.bak pipeline.joblib</code>
                  <button
                    type="button"
                    className="gpt-copy-btn"
                    onClick={() =>
                      copyCommand(
                        'restore',
                        'Rename-Item .\\ml\\artifacts\\full\\pipeline.joblib.bak pipeline.joblib',
                      )
                    }
                  >
                    {copiedCmd === 'restore' ? 'Copiado' : 'Copiar'}
                  </button>
                </div>
              </li>
            </ol>

            <div className="gpt-tutorial-actions">
              <button
                type="button"
                className="gpt-tutorial-secondary"
                onClick={() => setFailureTutorialOpen(false)}
              >
                Cerrar
              </button>
              <button
                type="button"
                className="gpt-tutorial-primary"
                onClick={() => {
                  const caso5 = REPRODUCIBLE_TESTS.find((t) => t.id === 'caso-5')
                  setFailureTutorialOpen(false)
                  if (caso5) void submitPrompt(caso5.prompt)
                }}
              >
                Probar reseña real ahora
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
