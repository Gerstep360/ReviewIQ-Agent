import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AnalyticsRenderer } from '../components/intelligence/AnalyticsRenderer'
import type {
  ComparisonAnalyticsResult,
  EvolutionAnalyticsResult,
  ImprovementPlanAnalyticsResult,
  RecurringIssuesAnalyticsResult,
} from '../types/agent'

afterEach(cleanup)

const BASE_PROVENANCE = {
  model_id: 'reviewiq-cf7664b1af02185f',
  dimension_version: 'dimensions-v1',
  sample_hash: 'abcdef1234567890',
  generated_at: '2026-05-01T12:00:00Z',
}

const BASE_QUALITY = {
  n_total: 20,
  n_eligible: 20,
  n_used: 20,
  coverage: 1.0,
  date_missing_count: 0,
  excluded_legacy_count: 0,
  excluded_other_cohort_count: 0,
  warnings: [],
}

describe('Intelligence UI components (CU-26..CU-29)', () => {
  it('renders CU-26 ComparisonResult with explicit Sin datos on null score', () => {
    const payload: ComparisonAnalyticsResult = {
      schema_version: '1.0',
      methodology_version: 'analytics-v1',
      kind: 'comparison',
      status: 'ok',
      filters: { start_date: '2026-04-01', end_date: '2026-05-01' },
      provenance: BASE_PROVENANCE,
      quality: BASE_QUALITY,
      data: {
        entities: [
          {
            id: 'e1',
            nombre: 'AlphaDelivery',
            categoria: 'delivery',
            categoria_label: 'Delivery',
            fuente: 'playstore',
            counts: { n_total: 10, n_eligible: 10, n_used: 10, low_sample: false },
            metrics: {
              n_used: 10,
              avg_predicted_stars: 4.5,
              avg_source_stars: 4.6,
              negative_count: 1,
              negative_rate_pct: 10.0,
              neutral_count: 1,
              positive_count: 8,
              low_sample: false,
              dimensions: [
                {
                  dimension: 'envio_logistica',
                  mentions: 5,
                  negative_count: 1,
                  score_100: 80,
                  badge: 'verde',
                  negative_rate_pct: 20,
                  complaint_share_pct: 10,
                  severity: 0.2,
                  low_sample: false,
                },
                {
                  dimension: 'precio_valor',
                  mentions: 0,
                  negative_count: 0,
                  score_100: null,
                  badge: 'gris',
                  negative_rate_pct: null,
                  complaint_share_pct: null,
                  severity: null,
                  low_sample: true,
                },
              ],
            },
          },
        ],
        differences: [],
        evidence: [],
        comparability_notes: [],
      },
    }

    render(<AnalyticsRenderer analytics={payload} />)
    expect(screen.getByText('AlphaDelivery')).toBeTruthy()
    expect(screen.getByText('80/100')).toBeTruthy()
    expect(screen.getByText('Sin datos')).toBeTruthy()
  })

  it('renders CU-28 RecurringIssuesResult empty state when no groups detected', () => {
    const payload: RecurringIssuesAnalyticsResult = {
      schema_version: '1.0',
      methodology_version: 'analytics-v1',
      kind: 'recurring_issues',
      status: 'partial_data',
      filters: {},
      provenance: BASE_PROVENANCE,
      quality: BASE_QUALITY,
      data: {
        entity: { id: 'e1', nombre: 'DemoApp', categoria: 'delivery', categoria_label: 'Delivery' },
        groups: [],
        n_negative: 2,
        n_clustered_unique: 0,
        n_unclustered: 2,
        min_occurrences: 3,
        algorithm_version: 'tfidf-agglom-v1',
        threshold: 0.45,
        truncated_groups: 0,
        limitations: 'Limitaciones TF-IDF.',
      },
    }
    render(<AnalyticsRenderer analytics={payload} />)
    expect(screen.getByText(/Sin problemas recurrentes detectados/i)).toBeTruthy()
  })

  it('renders CU-28 RecurringIssuesResult groups using backend field names without throwing', () => {
    const payload: RecurringIssuesAnalyticsResult = {
      schema_version: '1.0',
      methodology_version: 'analytics-v1',
      kind: 'recurring_issues',
      status: 'ok',
      filters: {},
      provenance: BASE_PROVENANCE,
      quality: BASE_QUALITY,
      data: {
        entity: { id: 'e1', nombre: 'DemoDelivery Norte', categoria: 'delivery', categoria_label: 'Delivery' },
        groups: [
          {
            issue_id: 'iss-abc123',
            dimension: 'envio_logistica',
            dimension_label: 'Envío y Logística',
            label_hint: 'Envío y Logística: pedido, tardó, horas',
            terms: ['pedido', 'tardó', 'horas'],
            count: 6,
            share_of_all_reviews_pct: 30.0,
            share_of_negative_reviews_pct: 60.0,
            avg_predicted_stars: 1.17,
            severity: 0.72,
            examples: [],
          },
          {
            issue_id: 'iss-legacy',
            dimension: 'ux_bugs',
            dimension_label: 'Estabilidad y UX/Bugs',
            label_hint: 'Estabilidad y UX/Bugs: pago, falla',
            terms: ['pago', 'falla'],
            count: 3,
            share_of_all_reviews_pct: 15.0,
            share_of_negative_reviews_pct: 30.0,
            severity: 0.65,
            examples: [],
          },
        ],
        n_negative: 10,
        n_clustered_unique: 9,
        n_unclustered: 1,
        min_occurrences: 3,
        algorithm_version: 'tfidf-agglom-v1',
        threshold: 0.45,
        truncated_groups: 0,
        limitations: 'Limitaciones TF-IDF.',
      },
    }
    render(<AnalyticsRenderer analytics={payload} />)
    expect(screen.getByText(/6 reseñas \(60\.0% de negativas · 30\.0% total\)/i)).toBeTruthy()
    expect(screen.getByText(/Promedio 1\.17★ · Severidad 72%/i)).toBeTruthy()
    expect(screen.getByText(/3 reseñas \(30\.0% de negativas · 15\.0% total\)/i)).toBeTruthy()
  })

  it('renders CU-27 ImprovementPlanResult and supports dimension filtering', () => {
    const payload: ImprovementPlanAnalyticsResult = {
      schema_version: '1.0',
      methodology_version: 'analytics-v1',
      kind: 'improvement_plan',
      status: 'ok',
      filters: {},
      provenance: BASE_PROVENANCE,
      quality: BASE_QUALITY,
      data: {
        entity: { id: 'e1', nombre: 'BetaDelivery', categoria: 'delivery', categoria_label: 'Delivery' },
        goal: 'Reducir demoras',
        baseline_metrics: {
          n_used: 20,
          avg_predicted_stars: 2.1,
          avg_source_stars: 2.0,
          negative_count: 14,
          negative_rate_pct: 70.0,
          neutral_count: 2,
          positive_count: 4,
          low_sample: false,
          dimensions: [],
        },
        priorities: [
          {
            priority_id: 'p1',
            issue_id: 'iss-1',
            dimension: 'envio_logistica',
            dimension_label: 'Envío y Logística',
            specificity: 'recurring_cluster',
            problem_summary: 'Entregas tardías',
            count: 8,
            frequency_pct: 40,
            severity: 0.9,
            priority_score: 36.0,
            suggested_owner: 'Operaciones',
            suggested_horizon: '2–4 semanas',
            tracking_indicator: 'Tasa de quejas en Envío',
            baseline_value: 40,
            baseline_unit: '%',
            proposed_target: { value: 20, unit: '%', label: 'Propuesta orientativa: 20% (no garantizado)' },
            playbook_section_ids: ['SEC-SEV-CRITICO', 'SEC-DIM-ENVIO'],
            suggested_actions: ['Auditar tiempos de despacho'],
            examples: [],
          },
          {
            priority_id: 'p2',
            issue_id: 'iss-2',
            dimension: 'ux_bugs',
            dimension_label: 'Estabilidad y UX/Bugs',
            specificity: 'recurring_cluster',
            problem_summary: 'Cierres al pagar',
            count: 5,
            frequency_pct: 25,
            severity: 0.8,
            priority_score: 20.0,
            suggested_owner: 'Ingeniería',
            suggested_horizon: '1–3 semanas',
            tracking_indicator: 'Tasa de crashes',
            baseline_value: 25,
            baseline_unit: '%',
            proposed_target: { value: 12.5, unit: '%', label: 'Propuesta orientativa: 12.5% (no garantizado)' },
            playbook_section_ids: ['SEC-DIM-UX'],
            suggested_actions: ['Corregir flujo de pago'],
            examples: [],
          },
        ],
        unclassified_priorities: [],
        protocols: [],
        notice: 'Plan orientativo.',
      },
    }

    render(<AnalyticsRenderer analytics={payload} />)
    expect(screen.getByText('Entregas tardías')).toBeTruthy()
    expect(screen.getByText('Cierres al pagar')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Estabilidad y UX/Bugs' }))
    expect(screen.queryByText('Entregas tardías')).toBeNull()
    expect(screen.getByText('Cierres al pagar')).toBeTruthy()
  })

  it('renders CU-29 ReputationEvolutionResult with null gap without interpolation', () => {
    const payload: EvolutionAnalyticsResult = {
      schema_version: '1.0',
      methodology_version: 'analytics-v1',
      kind: 'evolution',
      status: 'ok',
      filters: { start_date: '2026-01-01', end_date: '2026-04-01', granularity: 'month' },
      provenance: BASE_PROVENANCE,
      quality: BASE_QUALITY,
      data: {
        entity: { id: 'e1', nombre: 'TrendApp', categoria: 'delivery', categoria_label: 'Delivery' },
        granularity: 'month',
        periods: [
          {
            period_start: '2026-01-01',
            period_end_exclusive: '2026-02-01',
            label: '2026-01',
            is_partial: false,
            n_used: 10,
            avg_predicted_stars: 2.0,
            avg_source_stars: 2.0,
            negative_rate_pct: 80.0,
            dimensions: [],
            quality: 'ok',
          },
          {
            period_start: '2026-02-01',
            period_end_exclusive: '2026-03-01',
            label: '2026-02',
            is_partial: false,
            n_used: 0,
            avg_predicted_stars: null,
            avg_source_stars: null,
            negative_rate_pct: null,
            dimensions: [],
            quality: 'empty',
          },
          {
            period_start: '2026-03-01',
            period_end_exclusive: '2026-04-01',
            label: '2026-03',
            is_partial: false,
            n_used: 10,
            avg_predicted_stars: 4.5,
            avg_source_stars: 4.5,
            negative_rate_pct: 10.0,
            dimensions: [],
            quality: 'ok',
          },
        ],
        change: {
          comparable: true,
          from_period: '2026-01-01',
          to_period: '2026-03-01',
          from_n_used: 10,
          to_n_used: 10,
          avg_predicted_stars_delta: 2.5,
          negative_rate_delta_pp: -70.0,
          dimension_changes: [],
        },
        notice: 'Serie descriptiva sin interpolación.',
      },
    }

    const { container } = render(<AnalyticsRenderer analytics={payload} />)
    expect(screen.getByText('Vacío')).toBeTruthy()
    expect(screen.getAllByText('Sin datos').length).toBeGreaterThanOrEqual(2)
    // Con un hueco null en el medio entre dos puntos aislados, NO debe haber polyline conectándolos
    expect(container.querySelectorAll('polyline').length).toBe(0)
    expect(container.querySelectorAll('circle').length).toBe(2)
  })
})
