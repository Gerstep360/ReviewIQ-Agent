import { percent } from '../lib/format'
import type { UserSession } from '../types/reviewHome'
import type { Metrics } from '../types/reviewiq'

interface WelcomePageProps {
  metrics: Metrics | null
  user: UserSession | null
  onNavigate: (pageId: string) => void
  onOpenAuth: (registerMode?: boolean) => void
}

export function WelcomePage({
  metrics,
  user,
  onNavigate,
  onOpenAuth,
}: WelcomePageProps) {
  const accuracyLabel = metrics ? percent(metrics.metrics.accuracy) : '54.4 %'
  const macroF1Label = metrics ? metrics.metrics.macro_f1.toFixed(4) : '0.5449'
  const maeLabel = metrics ? metrics.metrics.mae_stars.toFixed(4) : '0.5456'

  const cards = [
    {
      title: 'Agente IA',
      subtitle: 'Diagnóstico agéntico en lenguaje natural',
      metric: '9 CUs',
      unit: 'CU-21..CU-29',
      cta: 'Abrir Agente IA',
      action: () => onNavigate('agente'),
      features: [
        'Patrón 7 Router + Patrón 1 Tool Use + Patrón 4 Prompt Chaining',
        'Streaming en tiempo real con trazas auditables',
        'Pruebas reproducibles y atajos / y @ integrados',
        'Respuestas públicas sugeridas para Google Play',
      ],
    },
    {
      title: 'Clasificador ML',
      subtitle: 'Modelo clásico OrdinalLogisticRegression',
      metric: macroF1Label,
      unit: 'Macro-F1 test',
      cta: 'Probar diagnóstico',
      action: () => onNavigate('agente'),
      features: [
        `Accuracy ${accuracyLabel} en 5 clases (1–5★)`,
        `Error medio absoluto (MAE): ${maeLabel}★`,
        'TF-IDF híbrido Word (1,3) + Char_wb (3,5)',
        'Inferencia local reproducible sin LLMs en predicción',
      ],
    },
    {
      title: 'Reputación 5D',
      subtitle: 'Catálogo y sincronización de Google Play',
      metric: '5 Dim.',
      unit: 'Semáforo real',
      cta: 'Explorar Reputación',
      action: () => onNavigate('reputacion'),
      features: [
        'Importación en vivo de apps y juegos de Google Play',
        'Atención, Envío, Calidad, Precio y Estabilidad UX',
        'Filtro por categoría y calificación predicha',
        'Reseñas con procedencia y versión de modelo',
      ],
    },
    {
      title: 'Inteligencia',
      subtitle: 'Benchmarking, clusters y evolución',
      metric: '2–4',
      unit: 'Competidores',
      cta: 'Abrir Versus',
      action: () => onNavigate('versus'),
      features: [
        'Comparativa competitiva sobre cohorte homogénea',
        'Detección de quejas recurrentes con TF-IDF',
        'Planes de mejora priorizados con playbook SEC-*',
        'Evolución semanal y mensual sin interpolación',
      ],
    },
  ]

  return (
    <div className="cgpt-welcome">
      <section className="cgpt-welcome-hero" aria-label="Bienvenida a ReviewIQ">
        <span className="cgpt-welcome-kicker">ReviewIQ</span>
        <h1>Inteligencia de reseñas para Google Play</h1>
        <p className="cgpt-welcome-sub">
          Clasificación real de 1 a 5 estrellas, sincronización en vivo con Google Play Store,
          detección de problemas recurrentes y diagnóstico agéntico verificable.
        </p>

        <div className="cgpt-welcome-actions">
          <button
            type="button"
            className="cgpt-btn-white cgpt-btn-lg"
            onClick={() => onNavigate('agente')}
          >
            Abrir Agente IA →
          </button>
          <button
            type="button"
            className="cgpt-btn-outline cgpt-btn-lg"
            onClick={() => (user ? onNavigate('reputacion') : onOpenAuth(false))}
          >
            {user ? 'Ver catálogo de apps' : 'Iniciar sesión'}
          </button>
        </div>
      </section>

      <section className="cgpt-welcome-grid" aria-label="Capacidades de ReviewIQ">
        {cards.map((card) => (
          <article key={card.title} className="cgpt-plan-card">
            <div className="cgpt-plan-head">
              <h2>{card.title}</h2>
              <p>{card.subtitle}</p>
            </div>

            <div className="cgpt-plan-metric">
              <strong>{card.metric}</strong>
              <span>{card.unit}</span>
            </div>

            <button type="button" className="cgpt-plan-cta" onClick={card.action}>
              {card.cta} →
            </button>

            <ul className="cgpt-plan-features">
              {card.features.map((feat) => (
                <li key={feat}>
                  <span className="cgpt-check" aria-hidden="true">
                    ✓
                  </span>
                  <span>{feat}</span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </section>
    </div>
  )
}
