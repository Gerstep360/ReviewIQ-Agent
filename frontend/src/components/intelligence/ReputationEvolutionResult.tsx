import { useState } from 'react'
import type { EvolutionAnalyticsResult } from '../../types/agent'
import { DataQualityNotice } from './DataQualityNotice'

interface Props {
  result: EvolutionAnalyticsResult
}

type MetricKey = 'stars' | 'negative'

export function ReputationEvolutionResult({ result }: Props) {
  const { entity, granularity, periods, change, notice } = result.data
  const [metric, setMetric] = useState<MetricKey>('stars')

  const width = 560
  const height = 190
  const padX = 36
  const padTop = 18
  const padBottom = 34
  const plotW = width - padX * 2
  const plotH = height - padTop - padBottom

  const maxVol = Math.max(1, ...periods.map((p) => p.n_used))
  const stepX = periods.length > 1 ? plotW / (periods.length - 1) : 0

  const coords = periods.map((p, idx) => {
    const x = periods.length > 1 ? padX + idx * stepX : padX + plotW / 2
    const val = metric === 'stars' ? p.avg_predicted_stars : p.negative_rate_pct
    let y: number | null = null
    if (val !== null) {
      const ratio = metric === 'stars' ? (val - 1) / 4 : val / 100
      y = padTop + plotH * (1 - Math.max(0, Math.min(1, ratio)))
    }
    const barH = (p.n_used / maxVol) * (plotH * 0.35)
    return { period: p, x, y, val, barH }
  })

  // Segmentos continuos SIN interpolar periodos null
  const segments: string[] = []
  let currentPts: string[] = []
  for (const pt of coords) {
    if (pt.y === null) {
      if (currentPts.length >= 2) {
        segments.push(currentPts.join(' '))
      }
      currentPts = []
    } else {
      currentPts.push(`${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    }
  }
  if (currentPts.length >= 2) {
    segments.push(currentPts.join(' '))
  }

  return (
    <section className="intel-card" aria-label="Evolución temporal de reputación">
      <header className="intel-card-head intel-card-head-row">
        <div>
          <span className="eyebrow">
            CU-29 · EVOLUCIÓN TEMPORAL ({granularity === 'week' ? 'SEMANAL' : 'MENSUAL'})
          </span>
          <h4>{entity.nombre} — Serie histórica de reputación</h4>
        </div>
        <div className="intel-filter-row" role="group" aria-label="Métrica del gráfico">
          <button
            type="button"
            className={`intel-filter-btn ${metric === 'stars' ? 'is-active' : ''}`}
            onClick={() => setMetric('stars')}
          >
            Estrellas (1–5★)
          </button>
          <button
            type="button"
            className={`intel-filter-btn ${metric === 'negative' ? 'is-active' : ''}`}
            onClick={() => setMetric('negative')}
          >
            Tasa negativa (%)
          </button>
        </div>
      </header>

      <DataQualityNotice
        status={result.status}
        quality={result.quality}
        provenance={result.provenance}
        filters={result.filters}
      />

      {change.comparable ? (
        <div className="intel-kpi-row">
          <div className="intel-kpi">
            <span>Tramo comparable</span>
            <strong>
              {change.from_period} → {change.to_period}
            </strong>
          </div>
          <div className="intel-kpi">
            <span>Δ Estrellas IA</span>
            <strong>
              {change.avg_predicted_stars_delta !== null
                ? `${change.avg_predicted_stars_delta > 0 ? '+' : ''}${change.avg_predicted_stars_delta.toFixed(2)}★`
                : 'N/A'}
            </strong>
          </div>
          <div className="intel-kpi">
            <span>Δ Tasa negativa</span>
            <strong>
              {change.negative_rate_delta_pp !== null
                ? `${change.negative_rate_delta_pp > 0 ? '+' : ''}${change.negative_rate_delta_pp.toFixed(1)} pp`
                : 'N/A'}
            </strong>
          </div>
        </div>
      ) : (
        <div className="intel-note-box">
          <p>
            No existen al menos dos periodos completos con muestra suficiente para calcular variación
            neta comparable.
          </p>
        </div>
      )}

      {periods.length > 0 && (
        <div className="intel-chart-wrap">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="intel-svg-chart"
            role="img"
            aria-label={`Serie temporal de ${metric === 'stars' ? 'estrellas promedio' : 'tasa negativa'} para ${entity.nombre}`}
          >
            {/* Guías horizontales */}
            {[0, 0.5, 1].map((r) => {
              const gy = padTop + plotH * r
              const label =
                metric === 'stars'
                  ? `${(5 - r * 4).toFixed(0)}★`
                  : `${((1 - r) * 100).toFixed(0)}%`
              return (
                <g key={r}>
                  <line
                    x1={padX}
                    y1={gy}
                    x2={width - padX}
                    y2={gy}
                    stroke="rgba(255,255,255,0.09)"
                    strokeDasharray="3 4"
                  />
                  <text x={6} y={gy + 4} fill="rgba(255,255,255,0.52)" fontSize="10">
                    {label}
                  </text>
                </g>
              )
            })}

            {/* Barras de volumen */}
            {coords.map((pt) => (
              <rect
                key={`bar-${pt.period.period_start}`}
                x={pt.x - 8}
                y={padTop + plotH - pt.barH}
                width={16}
                height={pt.barH}
                rx={3}
                fill="rgba(129, 140, 248, 0.22)"
              />
            ))}

            {/* Segmentos de línea sin interpolación */}
            {segments.map((pts, idx) => (
              <polyline
                key={`seg-${idx}`}
                fill="none"
                stroke={metric === 'stars' ? '#818cf8' : '#f87171'}
                strokeWidth="2.4"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={pts}
              />
            ))}

            {/* Puntos y etiquetas X */}
            {coords.map((pt, idx) => (
              <g key={`pt-${pt.period.period_start}`}>
                {pt.y !== null && (
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={pt.period.is_partial ? 4.5 : 4}
                    fill={pt.period.is_partial ? '#fbbf24' : metric === 'stars' ? '#a5b4fc' : '#fca5a5'}
                    stroke="#0b0e18"
                    strokeWidth="1.5"
                  >
                    <title>
                      {pt.period.label}: {pt.val} ({pt.period.n_used} reseñas)
                    </title>
                  </circle>
                )}
                {(periods.length <= 8 || idx % Math.ceil(periods.length / 8) === 0 || idx === periods.length - 1) && (
                  <text
                    x={pt.x}
                    y={height - 10}
                    textAnchor="middle"
                    fill="rgba(255,255,255,0.58)"
                    fontSize="10"
                  >
                    {pt.period.label}
                  </text>
                )}
              </g>
            ))}
          </svg>
        </div>
      )}

      <div className="intel-table-wrap">
        <table className="intel-table">
          <thead>
            <tr>
              <th>Periodo</th>
              <th>Reseñas (n)</th>
              <th>Estrellas IA</th>
              <th>Negativas</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {periods.map((p) => (
              <tr key={p.period_start}>
                <td>
                  <code>{p.label}</code>
                </td>
                <td>{p.n_used}</td>
                <td>
                  {p.avg_predicted_stars !== null ? `${p.avg_predicted_stars.toFixed(2)}★` : 'Sin datos'}
                </td>
                <td>
                  {p.negative_rate_pct !== null ? `${p.negative_rate_pct.toFixed(1)}%` : 'Sin datos'}
                </td>
                <td>
                  <span className={`intel-period-tag quality-${p.quality}`}>
                    {p.quality === 'ok'
                      ? 'Completo'
                      : p.quality === 'partial_period'
                        ? 'Parcial'
                        : p.quality === 'low_sample'
                          ? 'Muestra baja'
                          : 'Vacío'}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="intel-footnote">{notice}</p>
    </section>
  )
}
