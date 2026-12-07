import type { ComparisonAnalyticsResult } from '../../types/agent'
import { DataQualityNotice } from './DataQualityNotice'
import { EvidencePanel } from './EvidencePanel'

const DIM_LABELS: Record<string, string> = {
  atencion_cliente: 'Atención',
  envio_logistica: 'Envío',
  calidad_producto: 'Calidad',
  precio_valor: 'Precio',
  ux_bugs: 'UX / Bugs',
}

interface Props {
  result: ComparisonAnalyticsResult
}

export function ComparisonResult({ result }: Props) {
  const { entities, differences, evidence, comparability_notes } = result.data
  const dimKeys =
    entities[0]?.metrics.dimensions.map((d) => d.dimension) ?? [
      'atencion_cliente',
      'envio_logistica',
      'calidad_producto',
      'precio_valor',
      'ux_bugs',
    ]

  return (
    <section className="intel-card" aria-label="Comparación competitiva">
      <header className="intel-card-head">
        <span className="eyebrow">CU-26 · BENCHMARKING COMPETITIVO</span>
        <h4>Comparación de reputación ({entities.length} entidades)</h4>
      </header>

      <DataQualityNotice
        status={result.status}
        quality={result.quality}
        provenance={result.provenance}
        filters={result.filters}
      />

      {comparability_notes.length > 0 && (
        <div className="intel-note-box">
          {comparability_notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      )}

      <div className="intel-table-wrap">
        <table className="intel-table">
          <thead>
            <tr>
              <th>Entidad</th>
              <th>n</th>
              <th>Estrellas IA</th>
              <th>Negativas</th>
              {dimKeys.map((dk) => (
                <th key={dk}>{DIM_LABELS[dk] ?? dk}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {entities.map((ent) => {
              const dimMap = Object.fromEntries(
                ent.metrics.dimensions.map((d) => [d.dimension, d]),
              )
              return (
                <tr key={ent.id}>
                  <td>
                    <strong>{ent.nombre}</strong>
                    <div className="intel-sub">{ent.categoria_label}</div>
                  </td>
                  <td>
                    {ent.counts.n_used}
                    {ent.counts.low_sample && (
                      <span className="intel-tiny-warn" title="Muestra menor al umbral">
                        baja
                      </span>
                    )}
                  </td>
                  <td>
                    {ent.metrics.avg_predicted_stars !== null
                      ? `${ent.metrics.avg_predicted_stars.toFixed(2)}★`
                      : 'Sin datos'}
                  </td>
                  <td>
                    {ent.metrics.negative_rate_pct !== null
                      ? `${ent.metrics.negative_rate_pct.toFixed(1)}%`
                      : 'Sin datos'}
                  </td>
                  {dimKeys.map((dk) => {
                    const d = dimMap[dk]
                    if (!d || d.score_100 === null) {
                      return (
                        <td key={dk} className="intel-cell-muted">
                          Sin datos
                        </td>
                      )
                    }
                    return (
                      <td key={dk}>
                        <span className={`intel-dot-badge badge-${d.badge}`}>
                          {d.score_100.toFixed(0)}/100
                        </span>
                        <div className="intel-sub">{d.mentions} menc.</div>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {differences.length > 0 && (
        <div className="intel-deltas-block">
          <h5>Brechas principales</h5>
          <div className="intel-delta-grid">
            {differences.slice(0, 6).map((diff, idx) => {
              const sign = diff.delta_a_minus_b > 0 ? '+' : ''
              return (
                <div
                  key={`${diff.entity_a_id}-${diff.entity_b_id}-${diff.dimension}-${idx}`}
                  className="intel-delta-chip"
                >
                  <span className="intel-sub">{diff.dimension_label}</span>
                  <strong>
                    {diff.entity_a_name} vs {diff.entity_b_name}: {sign}
                    {diff.delta_a_minus_b} {diff.unit}
                  </strong>
                  {!diff.comparable_sample && (
                    <span className="intel-tiny-warn">muestra limitada</span>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      <EvidencePanel title="Extractos reales por entidad" items={evidence} />
    </section>
  )
}
