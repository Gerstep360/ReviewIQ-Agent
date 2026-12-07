import { useEffect, useState } from 'react'
import { getHealth, getMetrics, predict, traceNlp } from './api/client'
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
  { id: 'welcome', name: 'Inicio', icon: 'star' },
  { id: 'agente', name: 'Agente IA', icon: 'agent' },
  { id: 'reputacion', name: 'Reputación', icon: 'chart' },
  { id: 'versus', name: 'Versus', icon: 'analyze' },
  { id: 'prediccion', name: 'Predicción', icon: 'star', adminOnly: true },
  { id: 'laboratorio', name: 'Laboratorio NLP', icon: 'nlp', adminOnly: true },
  { id: 'modelos', name: 'Modelos', icon: 'chart', adminOnly: true },
  { id: 'metodologia', name: 'Metodología', icon: 'book', adminOnly: true },
]

const currentPage = () => {
  const hash = window.location.hash.replace(/^#\/?/, '')
  return navigation.some((item) => item.id === hash) ? hash : 'welcome'
}

function BrandLogoSvg() {
  return (
    <svg className="liquid-brand-svg" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="brand-grad" x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#818cf8" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
      </defs>
      <circle cx="14" cy="14" r="11.5" stroke="url(#brand-grad)" strokeWidth="1.6" opacity="0.85" />
      <circle cx="14" cy="14" r="5" fill="url(#brand-grad)" />
      <path d="M14 2.5v4M14 21.5v4M2.5 14h4M21.5 14h4" stroke="url(#brand-grad)" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

function App() {
  const [page, setPage] = useState(currentPage)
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
    document.title = `${navigation.find((item) => item.id === page)?.name ?? 'Inicio'} · ReviewIQ`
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
  const visibleNav = navigation.filter((item) => !item.adminOnly || user?.role === 'admin')

  return (
    <div className="liquid-viewport">
      <a className="skip-link" href="#main-content">
        Saltar al contenido
      </a>

      <div className="liquid-frame">
        {/* Barra Superior estilo Liquid Brokers */}
        <header className="liquid-topbar">
          <a href="#/welcome" className="liquid-brand" aria-label="ReviewIQ, ir a inicio">
            <BrandLogoSvg />
            <span>ReviewIQ</span>
          </a>

          <nav className="liquid-nav" aria-label="Navegación principal">
            {visibleNav.map((item) => {
              const active = page === item.id
              return (
                <a
                  key={item.id}
                  href={`#/${item.id}`}
                  aria-current={active ? 'page' : undefined}
                  className={`liquid-nav-link ${active ? 'active' : ''}`}
                >
                  {item.name}
                </a>
              )
            })}
          </nav>

          <div className="liquid-topbar-right">
            <button
              type="button"
              className="liquid-conn-pill"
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
              <span role="status">{online ? 'API Activa' : health.pending ? 'Conectando' : 'Sin conexión'}</span>
            </button>

            {user ? (
              <div className="liquid-user-pill">
                <span className={`liquid-role ${user.role}`}>
                  {user.role === 'admin' ? 'Admin' : 'Usuario'}
                </span>
                <span className="liquid-username">{user.nombre}</span>
                <button type="button" className="liquid-logout-btn" onClick={handleLogout}>
                  Salir
                </button>
              </div>
            ) : (
              <div className="liquid-auth-btns">
                <button
                  type="button"
                  className="liquid-btn-login"
                  onClick={() => openAuth(false)}
                >
                  Login
                </button>
                <button
                  type="button"
                  className="liquid-btn-signup"
                  onClick={() => openAuth(true)}
                >
                  Sign up
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Área de Contenido */}
        <main
          className={`liquid-main ${page === 'welcome' ? 'is-welcome' : ''} ${page === 'agente' ? 'is-agent-shell' : ''}`}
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

      {/* Modal de Autenticación (Login / Sign up) */}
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
