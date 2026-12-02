import { useEffect, useState } from 'react'
import { getHealth, getMetrics, predict, traceNlp } from './api/client'
import { Icon } from './components/Icon'
import type { IconName } from './components/Icon'
import { AuthModal } from './components/reviewComponents/AuthModal'
import { useAnalysis, useRemote } from './hooks/useRemote'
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

interface NavItem {
  id: string
  name: string
  icon: IconName
  adminOnly?: boolean
}

const navigation: NavItem[] = [
  { id: 'welcome', name: 'WELCOME', icon: 'star' },
  { id: 'agente', name: 'AGENTE IA', icon: 'agent' },
  { id: 'reputacion', name: 'REPUTACIÓN', icon: 'chart' },
  { id: 'versus', name: 'VERSUS', icon: 'analyze' },
  { id: 'prediccion', name: 'PREDICCIÓN', icon: 'star', adminOnly: true },
  { id: 'laboratorio', name: 'NLP LAB', icon: 'nlp', adminOnly: true },
  { id: 'modelos', name: 'MODELOS', icon: 'chart', adminOnly: true },
  { id: 'metodologia', name: 'METODOLOGÍA', icon: 'book', adminOnly: true },
]

const currentPage = () => {
  const hash = window.location.hash.replace(/^#\/?/, '')
  return navigation.some((item) => item.id === hash) ? hash : 'welcome'
}

function App() {
  const [page, setPage] = useState(currentPage)
  const [text, setText] = useState('')
  const health = useRemote(getHealth)
  const metrics = useRemote(getMetrics)
  const prediction = useAnalysis(predict)
  const trace = useAnalysis(traceNlp)
  const reloadHealth = health.reload

  // Control de sesión de Usuario y Administrador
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

  const handleAuthSuccess = (u: UserSession) => {
    setUser(u)
    localStorage.setItem('reviewiq_session', JSON.stringify(u))
  }

  const handleLogout = () => {
    setUser(null)
    localStorage.removeItem('reviewiq_session')
    const activeItem = navigation.find((item) => item.id === page)
    if (activeItem?.adminOnly) {
      window.location.hash = '/welcome'
    }
  }

  useEffect(() => {
    const activeItem = navigation.find((item) => item.id === page)
    if (activeItem?.adminOnly && user?.role !== 'admin') {
      window.location.hash = '/welcome'
    }
  }, [user, page])

  useEffect(() => {
    const navigate = () => setPage(currentPage())
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  useEffect(() => {
    document.title = `${navigation.find((item) => item.id === page)?.name ?? 'WELCOME'} · ReviewIQ-Agent`
    window.scrollTo({ top: 0 })
    document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true })
  }, [page])

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') void reloadHealth()
    }
    const timer = window.setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [reloadHealth])

  function changeText(value: string) {
    setText(value)
    prediction.reset()
    trace.reset()
  }

  function refreshIdentity(modelId: string) {
    if (health.data?.model_id !== modelId) void health.reload()
    if (metrics.data?.model_id !== modelId) void metrics.reload()
  }

  async function analyze() {
    if (reviewProblem(text)) return
    const result = await prediction.run(text)
    if (result) {
      refreshIdentity(result.model_id)
      requestAnimationFrame(() => document.getElementById('analysis-result-title')?.focus())
    } else void health.reload()
  }

  async function analyzeTrace() {
    if (reviewProblem(text)) return
    const result = await trace.run(text)
    if (result) {
      refreshIdentity(result.model_id)
      requestAnimationFrame(() => document.getElementById('trace-result-title')?.focus())
    } else void health.reload()
  }

  const online = Boolean(health.data)
  const statusLabel = health.pending
    ? 'COMPROBANDO'
    : online
      ? 'API CONECTADA'
      : health.error?.code === 'model_unavailable'
        ? 'MODELO CAÍDO'
        : 'SIN CONEXIÓN'

  const visibleNav = navigation.filter((item) => !item.adminOnly || user?.role === 'admin')

  return (
    <div className="opal-viewport">
      <a className="skip-link" href="#main-content">
        Saltar al contenido
      </a>

      <div className="opal-frame">
        {/* Barra Superior Minimalista estilo BlackOpal */}
        <header className="opal-topbar">
          <a href="#/welcome" className="opal-brand" aria-label="ReviewIQ-Agent, ir a bienvenida">
            <span className="opal-brand-mark" aria-hidden="true">
              ✳
            </span>
            <span className="opal-brand-name">REVIEWIQ</span>
          </a>

          <nav className="opal-nav" aria-label="Navegación principal">
            {visibleNav.map((item) => {
              const active = page === item.id
              return (
                <a
                  key={item.id}
                  href={`#/${item.id}`}
                  aria-current={active ? 'page' : undefined}
                  className={`opal-nav-link ${active ? 'active' : ''}`}
                >
                  {active && <span className="opal-nav-dot" aria-hidden="true">•</span>}
                  <span>{item.name}</span>
                </a>
              )
            })}
          </nav>

          <div className="opal-topbar-right">
            <div className="opal-conn" title="Estado de conexión con Django REST API">
              <span
                className={`connection-indicator ${health.pending ? 'checking' : online ? 'connected' : 'disconnected'}`}
                aria-hidden="true"
              />
              <span role="status">{statusLabel}</span>
              <button
                type="button"
                className="opal-icon-btn"
                disabled={health.pending}
                onClick={() => {
                  void health.reload()
                  void metrics.reload()
                }}
                aria-label="Comprobar conexión"
                title="Comprobar conexión"
              >
                <Icon name="refresh" />
              </button>
            </div>

            {user ? (
              <div className="opal-user-pill">
                <span className={`opal-role ${user.role}`}>
                  {user.role === 'admin' ? 'ADMIN' : 'USER'}
                </span>
                <span className="opal-username">{user.nombre}</span>
                <button type="button" className="opal-logout-btn" onClick={handleLogout}>
                  SALIR
                </button>
              </div>
            ) : (
              <div className="opal-auth-actions">
                <button
                  type="button"
                  className="opal-signin-link"
                  onClick={() => openAuth(false)}
                >
                  SIGN IN ↗
                </button>
                <button
                  type="button"
                  className="opal-register-btn"
                  onClick={() => openAuth(true)}
                >
                  REGISTER
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Área Principal */}
        <main
          className={`opal-main ${page === 'welcome' ? 'is-welcome' : ''}`}
          id="main-content"
          tabIndex={-1}
        >
          {page === 'welcome' && (
            <WelcomePage
              metrics={metrics.data}
              user={user}
              onNavigate={navigateTo}
              onOpenAuth={openAuth}
            />
          )}

          {page === 'agente' && <AgentPage />}

          {page === 'reputacion' && (
            <ReputationPage user={user} onAuthSuccess={handleAuthSuccess} />
          )}

          {page === 'versus' && <VersusPage />}

          {page === 'prediccion' && (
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
          )}

          {page === 'laboratorio' && (
            <NlpLabPage
              text={text}
              onChange={changeText}
              onSubmit={() => void analyzeTrace()}
              pending={trace.pending}
              result={trace.data}
              error={trace.error}
              metrics={metrics.data}
            />
          )}

          {page === 'modelos' && (
            <ModelsPage
              key={metrics.data?.model_id || 'metrics'}
              data={metrics.data}
              pending={metrics.pending}
              error={metrics.error}
              reload={() => void metrics.reload()}
            />
          )}

          {page === 'metodologia' && <AboutPage />}
        </main>
      </div>

      {/* Modal de Autenticación (Login / Register) */}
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
