import { useEffect, useState } from 'react'
import { loginApi, registerApi } from '../../api/reviewApi'
import type { UserSession } from '../../types/reviewHome'

interface AuthModalProps {
  isOpen: boolean
  initialMode?: 'login' | 'register'
  onClose: () => void
  onSuccess: (user: UserSession) => void
}

export function AuthModal({
  isOpen,
  initialMode = 'login',
  onClose,
  onSuccess,
}: AuthModalProps) {
  const [isRegister, setIsRegister] = useState(initialMode === 'register')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [nombre, setNombre] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (isOpen) {
      setIsRegister(initialMode === 'register')
      setError(null)
    }
  }, [isOpen, initialMode])

  if (!isOpen) return null

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const user = await loginApi(username, password)
      onSuccess(user)
      onClose()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Credenciales incorrectas')
    } finally {
      setLoading(false)
    }
  }

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const user = await registerApi(username, password, nombre)
      onSuccess(user)
      onClose()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al registrar la cuenta')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="auth-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Acceso ReviewIQ">
      <div className="auth-shell" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="auth-close-btn"
          onClick={onClose}
          aria-label="Cerrar ventana de acceso"
        >
          ✕
        </button>

        {/* Panel Izquierdo: Identidad Visual Motion Graphics */}
        <div className="auth-visual-panel">
          <div className="auth-visual-grid" aria-hidden="true" />
          <div className="auth-visual-orb" aria-hidden="true" />
          <div className="auth-visual-content">
            <span className="auth-kicker">REVIEWIQ // AGENT</span>
            <div className="auth-mini-emblem" aria-hidden="true">
              <svg viewBox="0 0 100 100">
                <g transform="translate(50,50)">
                  {[0, 45, 90, 135].map((deg) => (
                    <rect
                      key={deg}
                      x="-6"
                      y="-34"
                      width="12"
                      height="68"
                      rx="2"
                      transform={`rotate(${deg})`}
                      fill="rgba(255,255,255,0.18)"
                      stroke="rgba(255,255,255,0.42)"
                      strokeWidth="1"
                    />
                  ))}
                </g>
              </svg>
            </div>
            <h2>{isRegister ? 'Crea tu acceso al ecosistema' : 'Acceso al terminal analítico'}</h2>
            <p>
              {isRegister
                ? 'Regístrate para publicar reseñas verificadas, comparar entidades en modo Versus y operar con ReviewIQ-Agent.'
                : 'Inicia sesión como Analista o Administrador para desbloquear el Laboratorio NLP, métricas de validación y gestión de catálogo.'}
            </p>
            <div className="auth-feature-list">
              <span>• Router + Tool Use + Prompt Chaining</span>
              <span>• Clasificador real 1–5★ (TF-IDF + LogReg)</span>
              <span>• Logs auditables por ejecución</span>
            </div>
          </div>
        </div>

        {/* Panel Derecho: Formulario Login / Register */}
        <div className="auth-form-panel">
          <div className="auth-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={!isRegister}
              className={!isRegister ? 'active' : ''}
              onClick={() => {
                setIsRegister(false)
                setError(null)
              }}
            >
              SIGN IN
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isRegister}
              className={isRegister ? 'active' : ''}
              onClick={() => {
                setIsRegister(true)
                setError(null)
              }}
            >
              REGISTER
            </button>
          </div>

          <form
            key={isRegister ? 'register-form' : 'login-form'}
            className="auth-form-animate"
            onSubmit={isRegister ? handleRegister : handleLogin}
          >
            <div className="auth-form-header">
              <h3>{isRegister ? 'Crear cuenta nueva' : 'Iniciar sesión'}</h3>
              <p>
                {isRegister
                  ? 'Completa tus credenciales de acceso.'
                  : 'Ingresa con tu usuario de ReviewIQ o cuenta administrativa.'}
              </p>
            </div>

            {error && (
              <div className="auth-error-box" role="alert">
                {error}
              </div>
            )}

            {isRegister && (
              <label className="auth-field">
                <span>NOMBRE COMPLETO</span>
                <input
                  type="text"
                  required
                  value={nombre}
                  onChange={(e) => setNombre(e.target.value)}
                  placeholder="Ej. Ana García"
                />
              </label>
            )}

            <label className="auth-field">
              <span>USUARIO</span>
              <input
                type="text"
                required
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={isRegister ? 'ej. ana_garcia' : 'admin o tu usuario'}
              />
            </label>

            <label className="auth-field">
              <span>CONTRASEÑA</span>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
            </label>

            <button type="submit" className="auth-submit-btn" disabled={loading}>
              {loading
                ? 'PROCESANDO...'
                : isRegister
                  ? 'REGISTRAR CUENTA ↗'
                  : 'ENTRAR A REVIEWIQ ↗'}
            </button>

            <p className="auth-switch-hint">
              {isRegister ? '¿Ya tienes una cuenta?' : '¿Primera vez en ReviewIQ?'}{' '}
              <button
                type="button"
                onClick={() => {
                  setIsRegister(!isRegister)
                  setError(null)
                }}
              >
                {isRegister ? 'Inicia sesión aquí' : 'Regístrate gratis'}
              </button>
            </p>
          </form>
        </div>
      </div>
    </div>
  )
}
