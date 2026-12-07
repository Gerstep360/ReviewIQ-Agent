import { useEffect, useMemo, useState } from 'react'
import { getHealth, getMetrics, predict, traceNlp } from './api/client'
import { Icon, type IconName } from './components/Icon'
import { AuthModal } from './components/reviewComponents/AuthModal'
import { useAnalysis, useRemote } from './hooks/useRemote'
import {
  loadStoredThreads,
  saveStoredThreads,
  type ChatThread,
} from './lib/agentThreads'
import { reviewProblem } from './lib/format'
import { AboutPage } from './pages/AboutPage'
import { AgentPage } from './pages/AgentPage'
import { ModelsPage } from './pages/ModelsPage'
import { NlpLabPage } from './pages/NlpLabPage'
import { PredictPage } from './pages/PredictPage'
import { ReputationPage } from './pages/reviewPage'
import { VersusPage } from './pages/vsPage'
import { WelcomePage } from './pages/WelcomePage'
import type { UserSession } from './types/reviewHome'
import './App.css'
import './styles/chatgpt-theme.css'

interface NavItem {
  id: string
  name: string
  icon: IconName
  adminOnly?: boolean
}

const navigation: NavItem[] = [
  { id: 'agente', name: 'Agente IA', icon: 'agent' },
  { id: 'welcome', name: 'Inicio', icon: 'star' },
  { id: 'reputacion', name: 'Reputación', icon: 'chart' },
  { id: 'versus', name: 'Versus', icon: 'analyze' },
  { id: 'prediccion', name: 'Predicción', icon: 'star', adminOnly: true },
  { id: 'laboratorio', name: 'Laboratorio NLP', icon: 'nlp', adminOnly: true },
  { id: 'modelos', name: 'Modelos', icon: 'chart', adminOnly: true },
  { id: 'metodologia', name: 'Metodología', icon: 'book', adminOnly: true },
]

const currentPage = () => {
  const hash = window.location.hash.replace(/^#\/?/, '')
  return navigation.some((item) => item.id === hash) ? hash : 'agente'
}

function App() {
  const [page, setPage] = useState(currentPage)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [threads, setThreads] = useState<ChatThread[]>(loadStoredThreads)
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [text, setText] = useState('')

  const health = useRemote(getHealth)
  const metrics = useRemote(getMetrics)
  const prediction = useAnalysis(predict)
  const trace = useAnalysis(traceNlp)
  const reloadHealth = health.reload

  const [user, setUser] = useState<UserSession | null>(() => {
    const guardada = localStorage.getItem('reviewiq_session')
    return guardada ? JSON.parse(guardada) : null
  })
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register'>('login')

  const openAuth = (registerMode = false) => {
    setAuthInitialMode(registerMode ? 'register' : 'login')
    setAuthModalOpen(true)
  }

  const navigateTo = (pageId: string) => {
    window.location.hash = `/${pageId}`
  }

  const handleThreadsChange = (updater: (prev: ChatThread[]) => ChatThread[]) => {
    setThreads((prev) => {
      const next = updater(prev)
      saveStoredThreads(next)
      return next
    })
  }

  const handleNewChat = () => {
    setActiveThreadId(null)
    navigateTo('agente')
  }

  const handleAuthSuccess = (u: UserSession) => {
    setUser(u)
    localStorage.setItem('reviewiq_session', JSON.stringify(u))
  }

  const handleLogout = () => {
    setUser(null)
    localStorage.removeItem('reviewiq_session')
    const activeItem = navigation.find((item) => item.id === page)
    if (activeItem?.adminOnly) {
      window.location.hash = '/agente'
    }
  }

  useEffect(() => {
    const activeItem = navigation.find((item) => item.id === page)
    if (activeItem?.adminOnly && user?.role !== 'admin') {
      window.location.hash = '/agente'
    }
  }, [page, user])

  useEffect(() => {
    const sync = () => setPage(currentPage())
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  const changeText = (value: string) => {
    setText(value)
    prediction.reset()
    trace.reset()
  }

  const refreshIdentity = (modelId: string) => {
    if (health.data && health.data.model_id !== modelId) void reloadHealth()
    if (metrics.data && metrics.data.model_id !== modelId) void metrics.reload()
  }

  const analyze = async () => {
    if (reviewProblem(text)) return
    const result = await prediction.run(text)
    if (result) {
      refreshIdentity(result.model_id)
      requestAnimationFrame(() => document.getElementById('prediction-result-title')?.focus())
    } else void health.reload()
  }

  const analyzeTrace = async () => {
    if (reviewProblem(text)) return
    const result = await trace.run(text)
    if (result) {
      refreshIdentity(result.model_id)
      requestAnimationFrame(() => document.getElementById('trace-result-title')?.focus())
    } else void health.reload()
  }

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = q ? threads.filter((t) => t.title.toLowerCase().includes(q)) : threads
    return {
      pinned: list.filter((t) => t.pinned),
      recent: list.filter((t) => !t.pinned),
    }
  }, [threads, searchQuery])

  const online = Boolean(health.data)
  const visibleNav = navigation.filter((item) => !item.adminOnly || user?.role === 'admin')

  return (
    <div className={`cgpt-app ${sidebarOpen ? 'is-sb-open' : 'is-sb-closed'}`}>
      <a className="skip-link" href="#main-content">
        Saltar al contenido
      </a>

      {/* Sidebar unificada estilo ChatGPT para TODA la app */}
      <aside className="cgpt-sidebar" aria-label="Navegación principal ReviewIQ">
        <div className="cgpt-sb-top">
          <button
            type="button"
            className="cgpt-sb-brand"
            onClick={() => navigateTo('agente')}
          >
            ReviewIQ
          </button>
          <div className="cgpt-sb-top-icons">
            <button
              type="button"
              className={`cgpt-icon-btn ${searchOpen ? 'is-active' : ''}`}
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
              className="cgpt-icon-btn"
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

        <button type="button" className="cgpt-nav-item cgpt-new-chat" onClick={handleNewChat}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9">
            <path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>Chat nuevo</span>
        </button>

        <nav className="cgpt-nav-list" aria-label="Secciones">
          {visibleNav.map((item) => {
            const active = page === item.id
            return (
              <a
                key={item.id}
                href={`#/${item.id}`}
                aria-current={active ? 'page' : undefined}
                className={`cgpt-nav-item ${active ? 'is-active' : ''}`}
              >
                <Icon name={item.icon} />
                <span>{item.name}</span>
              </a>
            )
          })}
        </nav>

        {searchOpen && (
          <div className="cgpt-search-wrap">
            <input
              type="text"
              className="cgpt-search-input"
              placeholder="Buscar conversaciones…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        )}

        {/* Historial de chats estilo ChatGPT */}
        <div className="cgpt-threads-scroll">
          {filteredThreads.pinned.length > 0 && (
            <div className="cgpt-thread-group">
              <div className="cgpt-group-title">Fijados</div>
              {filteredThreads.pinned.map((t) => (
                <div
                  key={t.id}
                  className={`cgpt-thread-row ${page === 'agente' && activeThreadId === t.id ? 'is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="cgpt-thread-btn"
                    onClick={() => {
                      setActiveThreadId(t.id)
                      navigateTo('agente')
                    }}
                  >
                    {t.title}
                  </button>
                  <div className="cgpt-thread-acts">
                    <button
                      type="button"
                      title="Desfijar"
                      onClick={() =>
                        handleThreadsChange((prev) =>
                          prev.map((x) => (x.id === t.id ? { ...x, pinned: false } : x)),
                        )
                      }
                    >
                      ★
                    </button>
                    <button
                      type="button"
                      title="Eliminar"
                      onClick={() => {
                        handleThreadsChange((prev) => prev.filter((x) => x.id !== t.id))
                        if (activeThreadId === t.id) setActiveThreadId(null)
                      }}
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="cgpt-thread-group">
            <div className="cgpt-group-title">Recientes</div>
            {filteredThreads.recent.length === 0 ? (
              <div className="cgpt-empty-note">Tus chats aparecerán aquí</div>
            ) : (
              filteredThreads.recent.map((t) => (
                <div
                  key={t.id}
                  className={`cgpt-thread-row ${page === 'agente' && activeThreadId === t.id ? 'is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="cgpt-thread-btn"
                    onClick={() => {
                      setActiveThreadId(t.id)
                      navigateTo('agente')
                    }}
                  >
                    {t.title}
                  </button>
                  <div className="cgpt-thread-acts">
                    <button
                      type="button"
                      title="Fijar"
                      onClick={() =>
                        handleThreadsChange((prev) =>
                          prev.map((x) => (x.id === t.id ? { ...x, pinned: true } : x)),
                        )
                      }
                    >
                      ☆
                    </button>
                    <button
                      type="button"
                      title="Eliminar"
                      onClick={() => {
                        handleThreadsChange((prev) => prev.filter((x) => x.id !== t.id))
                        if (activeThreadId === t.id) setActiveThreadId(null)
                      }}
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Pie de sidebar idéntico a ChatGPT */}
        <div className="cgpt-sb-footer">
          {user ? (
            <div className="cgpt-user-card">
              <div className="cgpt-user-avatar" aria-hidden="true">
                {(user.nombre || 'U').slice(0, 2).toUpperCase()}
              </div>
              <div className="cgpt-user-info">
                <strong>{user.nombre}</strong>
                <span>{user.role === 'admin' ? 'Administrador' : 'Usuario'}</span>
              </div>
              <button type="button" className="cgpt-logout-mini" onClick={handleLogout}>
                Salir
              </button>
            </div>
          ) : (
            <div className="cgpt-guest-cta">
              <strong>Obtén respuestas personalizadas</strong>
              <p>Inicia sesión para guardar reseñas, desbloquear herramientas y administrar el catálogo.</p>
              <button
                type="button"
                className="cgpt-guest-btn"
                onClick={() => openAuth(false)}
              >
                Iniciar sesión
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Área derecha full-bleed 100% pantalla */}
      <div className="cgpt-stage">
        <header className="cgpt-header">
          <div className="cgpt-header-left">
            {!sidebarOpen && (
              <>
                <button
                  type="button"
                  className="cgpt-icon-btn"
                  title="Mostrar barra lateral"
                  aria-label="Mostrar barra lateral"
                  onClick={() => setSidebarOpen(true)}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <rect x="3" y="4" width="18" height="16" rx="2" />
                    <path d="M9 4v16" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="cgpt-icon-btn"
                  title="Chat nuevo"
                  aria-label="Chat nuevo"
                  onClick={handleNewChat}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <path d="M12 20h9M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <span className="cgpt-header-brand">ReviewIQ</span>
              </>
            )}
          </div>

          <div className="cgpt-header-right">
            <button
              type="button"
              className="cgpt-api-pill"
              disabled={health.pending}
              onClick={() => {
                void health.reload()
                void metrics.reload()
              }}
              title="Comprobar estado de la API"
            >
              <span
                className={`connection-indicator ${health.pending ? 'checking' : online ? 'connected' : 'disconnected'}`}
                aria-hidden="true"
              />
              <span role="status">
                {online ? 'API Activa' : health.pending ? 'Conectando' : 'Sin conexión'}
              </span>
            </button>

            {user ? (
              <div className="cgpt-header-user">
                <span className="cgpt-role-chip">
                  {user.role === 'admin' ? 'Admin' : 'Usuario'}
                </span>
                <span className="cgpt-header-uname">{user.nombre}</span>
              </div>
            ) : (
              <div className="cgpt-auth-actions">
                <button
                  type="button"
                  className="cgpt-btn-white"
                  onClick={() => openAuth(false)}
                >
                  Iniciar sesión
                </button>
                <button
                  type="button"
                  className="cgpt-btn-outline"
                  onClick={() => openAuth(true)}
                >
                  Regístrate gratis
                </button>
              </div>
            )}
          </div>
        </header>

        <main
          className={`cgpt-content ${page === 'agente' ? 'is-agent' : ''}`}
          id="main-content"
          tabIndex={-1}
        >
          {page === 'agente' && (
            <AgentPage
              threads={threads}
              activeThreadId={activeThreadId}
              onThreadsChange={handleThreadsChange}
              onActiveThreadChange={setActiveThreadId}
            />
          )}

          {page === 'welcome' && (
            <WelcomePage
              metrics={metrics.data}
              user={user}
              onNavigate={navigateTo}
              onOpenAuth={openAuth}
            />
          )}

          {page === 'reputacion' && (
            <div className="cgpt-page-inner">
              <ReputationPage user={user} onAuthSuccess={handleAuthSuccess} />
            </div>
          )}

          {page === 'versus' && (
            <div className="cgpt-page-inner">
              <VersusPage />
            </div>
          )}

          {page === 'prediccion' && (
            <div className="cgpt-page-inner">
              <PredictPage
                text={text}
                onChange={changeText}
                onSubmit={() => void analyze()}
                pending={prediction.pending}
                result={prediction.data}
                error={prediction.error}
                inspect={() => {
                  window.location.hash = '/laboratorio'
                  if (!trace.data || trace.data.model_id !== prediction.data?.model_id)
                    void analyzeTrace()
                }}
              />
            </div>
          )}

          {page === 'laboratorio' && (
            <div className="cgpt-page-inner">
              <NlpLabPage
                text={text}
                onChange={changeText}
                onSubmit={() => void analyzeTrace()}
                pending={trace.pending}
                result={trace.data}
                error={trace.error}
                metrics={metrics.data}
              />
            </div>
          )}

          {page === 'modelos' && (
            <div className="cgpt-page-inner">
              <ModelsPage
                key={metrics.data?.model_id || 'metrics'}
                data={metrics.data}
                pending={metrics.pending}
                error={metrics.error}
                reload={() => void metrics.reload()}
              />
            </div>
          )}

          {page === 'metodologia' && (
            <div className="cgpt-page-inner">
              <AboutPage />
            </div>
          )}
        </main>
      </div>

      <AuthModal
        isOpen={authModalOpen}
        initialMode={authInitialMode}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
      />
    </div>
  )
}

export default App
