import type { AnalyticsEvidenceItem } from '../../types/agent'

interface Props {
  title?: string
  items: AnalyticsEvidenceItem[]
}

export function EvidencePanel({ title = 'Evidencia de reseñas reales', items }: Props) {
  if (!items || items.length === 0) return null

  return (
    <details className="intel-evidence-panel">
      <summary>
        {title} ({items.length})
      </summary>
      <ul className="intel-evidence-list">
        {items.map((item) => (
          <li key={`${item.review_id}-${item.entity_id ?? ''}`} className="intel-evidence-item">
            <div className="intel-evidence-head">
              {item.entity_name && <strong>{item.entity_name}</strong>}
              <span className="intel-star-pill">{item.predicted_stars}★ IA</span>
              {item.source_stars !== null && item.source_stars !== undefined && (
                <span className="intel-muted-pill">{item.source_stars}★ origen</span>
              )}
              <code className="intel-id-tag">{item.review_id.slice(0, 8)}</code>
            </div>
            <p className="intel-evidence-text">“{item.excerpt}”</p>
          </li>
        ))}
      </ul>
    </details>
  )
}
