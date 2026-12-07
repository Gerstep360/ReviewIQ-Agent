import type { AnalyticsProvenance, AnalyticsQuality } from '../../types/agent'

interface Props {
  status: 'ok' | 'partial_data' | 'insufficient_data'
  quality: AnalyticsQuality
  provenance: AnalyticsProvenance
  filters?: Record<string, unknown>
}

const STATUS_LABELS: Record<Props['status'], string> = {
  ok: 'Muestra válida',
  partial_data: 'Datos parciales',
  insufficient_data: 'Datos insuficientes',
}

const WARNING_LABELS: Record<string, string> = {
  'partial_data:low_sample_below_threshold': 'Una o más entidades/periodos tienen menos reseñas que el umbral mínimo.',
  'partial_data:small_sample_for_clustering': 'Muestra reducida para agrupar quejas con alta estabilidad.',
  'insufficient_data:one_or_more_entities_empty': 'Alguna entidad no tiene reseñas elegibles en el rango seleccionado.',
  'insufficient_data:no_eligible_reviews': 'No se encontraron reseñas elegibles en el intervalo indicado.',
  'insufficient_data:no_negative_evidence_for_plan': 'Sin evidencia negativa suficiente para construir prioridades.',
  partial_periods_present: 'Existen periodos parciales (inicio/fin del rango o periodo en curso).',
  empty_periods_present: 'Existen periodos vacíos representados como "Sin datos" (sin interpolación).',
  insufficient_complete_periods_for_delta: 'Se requieren al menos 2 periodos completos con muestra suficiente para calcular variación.',
}

function formatWarning(w: string): string {
  if (WARNING_LABELS[w]) return WARNING_LABELS[w]
  if (w.startsWith('unknown_model_version:') || w.startsWith('legacy_excluded:')) {
    return `Se excluyeron ${w.split(':')[1]} diagnósticos heredados sin model_id (ejecuta backfill para incluirlos).`
  }
  if (w.startsWith('incompatible_cohort:')) {
    return `Se excluyeron ${w.split(':')[1]} reseñas de otro modelo/cohorte para preservar comparabilidad.`
  }
  if (w.startsWith('date_missing:')) {
    return `Se omitieron ${w.split(':')[1]} reseñas sin fecha de publicación.`
  }
  if (w.startsWith('sampled_deterministically:')) {
    return `Muestreo determinista aplicado sobre ${w.split(':')[1]} reseñas elegibles.`
  }
  return w
}

export function DataQualityNotice({ status, quality, provenance, filters }: Props) {
  const start = typeof filters?.start_date === 'string' ? filters.start_date : null
  const end = typeof filters?.end_date === 'string' ? filters.end_date : null

  return (
    <div className={`intel-quality-bar intel-status-${status}`}>
      <div className="intel-quality-top">
        <span className={`intel-badge intel-badge-${status}`}>{STATUS_LABELS[status]}</span>
        <span className="intel-meta-pill">
          Muestra: <strong>{quality.n_used}</strong> / {quality.n_eligible} elegibles ({quality.n_total} totales)
        </span>
        {start && end && (
          <span className="intel-meta-pill">
            Rango: <code>{start}</code> → <code>{end}</code>
          </span>
        )}
        {provenance.model_id && (
          <span className="intel-meta-pill">
            Modelo: <code>{provenance.model_id}</code>
          </span>
        )}
        {provenance.sample_hash && (
          <span className="intel-meta-pill" title={`Hash determinista de muestra: ${provenance.sample_hash}`}>
            Hash: <code>{provenance.sample_hash.slice(0, 10)}</code>
          </span>
        )}
      </div>
      {quality.warnings.length > 0 && (
        <ul className="intel-warnings-list">
          {quality.warnings.map((w) => (
            <li key={w}>{formatWarning(w)}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
