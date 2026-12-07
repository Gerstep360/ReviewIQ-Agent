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
    <div
      className="gpt-auth-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Acceso ReviewIQ"
    >
      <div className="gpt-auth-card" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="gpt-auth-close"
          onClick={onClose}
          aria-label="Cerrar ventana de acceso"
        >
          ✕
        </button>

        <div className="gpt-auth-header">
          <h2>{isRegister ? 'Crear cuenta en ReviewIQ' : 'Iniciar sesión o registrarse'}</h2>
          <p>
            {isRegister
              ? 'Guarda tus análisis, compara apps de Google Play y usa ReviewIQ-Agent.'
              : 'Obtendrás respuestas personalizadas, análisis de Google Play y acceso a tu catálogo.'}
          </p>
        </div>

        <form
          key={isRegister ? 'register-form' : 'login-form'}
          className="gpt-auth-form"
          onSubmit={isRegister ? handleRegister : handleLogin}
        >
          {error && (
            <div className="gpt-auth-error" role="alert">
              {error}
            </div>
          )}

          {isRegister && (
            <input
              type="text"
              required
              className="gpt-auth-input"
              value={nombre}
              onChange={(e) => setNombre(e.target.value)}
              placeholder="Nombre completo (ej. Ana García)"
              aria-label="Nombre completo"
            />
          )}

          <input
            type="text"
            required
            autoFocus
            className="gpt-auth-input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={isRegister ? 'Usuario (ej. ana_garcia)' : 'Nombre de usuario'}
            aria-label="Usuario"
          />

          <input
            type="password"
            required
            className="gpt-auth-input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Contraseña"
            aria-label="Contraseña"
          />

          <button type="submit" className="gpt-auth-submit" disabled={loading}>
            {loading ? 'Procesando…' : isRegister ? 'Crear cuenta' : 'Continuar'}
          </button>
        </form>

        <div className="gpt-auth-divider">
          <span>o</span>
        </div>

        <button
          type="button"
          className="gpt-auth-secondary"
          onClick={() => {
            setIsRegister(!isRegister)
            setError(null)
          }}
        >
          {isRegister ? '¿Ya tienes una cuenta? Iniciar sesión' : '¿Primera vez? Regístrate gratis'}
        </button>
      </div>
    </div>
  )
}
