import { useMemo, useState } from 'react'
import type { ImprovementPlanAnalyticsResult } from '../../types/agent'
import { DataQualityNotice } from './DataQualityNotice'
import { EvidencePanel } from './EvidencePanel'

interface Props {
  result: ImprovementPlanAnalyticsResult
}

export function ImprovementPlanResult({ result }: Props) {
  const { entity, goal, priorities, unclassified_priorities, notice } = result.data
  const [filterMode, setFilterMode] = useState<string>('all')

  const availableDims = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of priorities) {
      map.set(p.dimension, p.dimension_label)
    }
    return Array.from(map.entries())
  }, [priorities])

  const filteredPriorities = useMemo(() => {
    if (filterMode === 'all') return priorities
    if (filterMode === 'top') return priorities.slice(0, 2)
    return priorities.filter((p) => p.dimension === filterMode)
  }, [priorities, filterMode])

  return (
    <section className="intel-card" aria-label="Plan de mejora comercial priorizado">
      <header className="intel-card-head">
        <span className="eyebrow">CU-27 · PLAN DE MEJORA COMERCIAL</span>
        <h4>{entity.nombre} — Acciones priorizadas basadas en evidencia</h4>
        {goal && <p className="intel-sub">Objetivo indicado: {goal}</p>}
      </header>

      <DataQualityNotice
        status={result.status}
        quality={result.quality}
        provenance={result.provenance}
        filters={result.filters}
      />

      {priorities.length > 0 && (
        <div className="intel-filter-row" role="group" aria-label="Filtrar prioridades">
          <button
            type="button"
            className={`intel-filter-btn ${filterMode === 'all' ? 'is-active' : ''}`}
            onClick={() => setFilterMode('all')}
          >
            Todos ({priorities.length})
          </button>
          <button
            type="button"
            className={`intel-filter-btn ${filterMode === 'top' ? 'is-active' : ''}`}
            onClick={() => setFilterMode('top')}
          >
            Mayor prioridad
          </button>
          {availableDims.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`intel-filter-btn ${filterMode === key ? 'is-active' : ''}`}
              onClick={() => setFilterMode(key)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {filteredPriorities.length === 0 ? (
        <div className="intel-empty-state">
          No hay evidencia negativa suficiente para generar prioridades de mejora en el rango actual.
        </div>
      ) : (
        <div className="intel-list-grid">
          {filteredPriorities.map((pri, idx) => (
            <article key={pri.priority_id} className="intel-priority-card">
              <div className="intel-issue-top">
                <span className="intel-rank-pill">P{idx + 1}</span>
                <span className="intel-dim-tag">{pri.dimension_label}</span>
                <span className="intel-score-pill">
                  Score: <strong>{pri.priority_score.toFixed(2)}</strong>
                </span>
                <span className="intel-sub">
                  {pri.count} casos ({pri.frequency_pct.toFixed(1)}%) · sev.{' '}
                  {(pri.severity * 100).toFixed(0)}%
                </span>
              </div>

              <p className="intel-issue-title">{pri.problem_summary}</p>

              <div className="intel-plan-meta">
                <span>
                  <strong>Responsable:</strong> {pri.suggested_owner}
                </span>
                <span>
                  <strong>Horizonte:</strong> {pri.suggested_horizon}
                </span>
              </div>

              <div className="intel-kpi-target">
                <strong>{pri.tracking_indicator}:</strong> línea base{' '}
                <code>
                  {pri.baseline_value}% ({pri.baseline_unit})
                </code>{' '}
                → <span className="intel-target-label">{pri.proposed_target.label}</span>
              </div>

              {pri.suggested_actions.length > 0 && (
                <ul className="intel-actions-list">
                  {pri.suggested_actions.map((act) => (
                    <li key={act}>{act}</li>
                  ))}
                </ul>
              )}

              <div className="intel-terms-row">
                {pri.playbook_section_ids.map((sec) => (
                  <code key={sec} className="agent-section-code">
                    {sec}
                  </code>
                ))}
              </div>

              <EvidencePanel title="Evidencia vinculada" items={pri.examples} />
            </article>
          ))}
        </div>
      )}

      {unclassified_priorities.length > 0 && (
        <p className="intel-footnote">
          Además existen {unclassified_priorities.length} grupo(s) recurrentes sin dimensión explícita
          clasificada que requieren revisión manual.
        </p>
      )}

      <p className="intel-footnote">{notice}</p>
    </section>
  )
}
