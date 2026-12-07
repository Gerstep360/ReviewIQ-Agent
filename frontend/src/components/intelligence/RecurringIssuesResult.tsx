import type { RecurringIssuesAnalyticsResult } from '../../types/agent'
import { DataQualityNotice } from './DataQualityNotice'
import { EvidencePanel } from './EvidencePanel'

interface Props {
  result: RecurringIssuesAnalyticsResult
}

export function RecurringIssuesResult({ result }: Props) {
  const {
    entity,
    groups,
    n_negative,
    n_clustered_unique,
    n_unclustered,
    min_occurrences,
    limitations,
  } = result.data

  return (
    <section className="intel-card" aria-label="Problemas recurrentes detectados">
      <header className="intel-card-head">
        <span className="eyebrow">CU-28 · PROBLEMAS RECURRENTES</span>
        <h4>{entity.nombre} — Patrones frecuentes en reseñas negativas</h4>
      </header>

      <DataQualityNotice
        status={result.status}
        quality={result.quality}
        provenance={result.provenance}
        filters={result.filters}
      />

      <div className="intel-kpi-row">
        <div className="intel-kpi">
          <span>Negativas (1–2★)</span>
          <strong>{n_negative}</strong>
        </div>
        <div className="intel-kpi">
          <span>Grupos (≥{min_occurrences})</span>
          <strong>{groups.length}</strong>
        </div>
        <div className="intel-kpi">
          <span>Agrupadas</span>
          <strong>{n_clustered_unique}</strong>
        </div>
        <div className="intel-kpi">
          <span>Sin agrupar</span>
          <strong>{n_unclustered}</strong>
        </div>
      </div>

      {groups.length === 0 ? (
        <div className="intel-empty-state">
          Sin problemas recurrentes detectados con al menos {min_occurrences} menciones similares en la muestra.
        </div>
      ) : (
        <div className="intel-list-grid">
          {groups.map((grp, idx) => {
            const shareNeg =
              typeof grp.share_of_negative_reviews_pct === 'number'
                ? grp.share_of_negative_reviews_pct
                : typeof grp.share_of_negative_pct === 'number'
                  ? grp.share_of_negative_pct
                  : null
            const shareTotal =
              typeof grp.share_of_all_reviews_pct === 'number'
                ? grp.share_of_all_reviews_pct
                : typeof grp.share_of_total_pct === 'number'
                  ? grp.share_of_total_pct
                  : null
            const avgStars =
              typeof grp.avg_predicted_stars === 'number' ? grp.avg_predicted_stars : null
            const severityPct =
              typeof grp.severity === 'number' ? (grp.severity * 100).toFixed(0) : null

            return (
              <article key={grp.issue_id} className="intel-issue-card">
                <div className="intel-issue-top">
                  <span className="intel-rank-pill">#{idx + 1}</span>
                  <span className="intel-dim-tag">{grp.dimension_label}</span>
                  <span className="intel-count-pill">
                    {grp.count} reseñas
                    {shareNeg !== null ? ` (${shareNeg.toFixed(1)}% de negativas` : ''}
                    {shareNeg !== null && shareTotal !== null
                      ? ` · ${shareTotal.toFixed(1)}% total)`
                      : shareNeg !== null
                        ? ')'
                        : shareTotal !== null
                          ? ` (${shareTotal.toFixed(1)}% total)`
                          : ''}
                  </span>
                </div>
                <p className="intel-issue-title">{grp.label_hint}</p>
                <div className="intel-terms-row">
                  {(grp.terms ?? []).map((t) => (
                    <code key={t} className="intel-term-chip">
                      {t}
                    </code>
                  ))}
                  <span className="intel-sub">
                    {avgStars !== null ? `Promedio ${avgStars.toFixed(2)}★` : 'Grupo recurrente'}
                    {severityPct !== null ? ` · Severidad ${severityPct}%` : ''}
                  </span>
                </div>
                <EvidencePanel title="Ejemplos del grupo" items={grp.examples ?? []} />
              </article>
            )
          })}
        </div>
      )}

      <p className="intel-footnote">{limitations}</p>
    </section>
  )
}
