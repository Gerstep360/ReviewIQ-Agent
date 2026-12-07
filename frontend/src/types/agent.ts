import type { Prediction } from './reviewiq'

export interface AgentHistoryTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface AgentLlmCall {
  step: string
  model: string
  duration_ms: number
  summary: string
}

export interface AgentToolCall {
  step: number
  tool: string
  arguments: Record<string, unknown>
  status: 'ok' | 'error' | 'validation_error'
  duration_ms: number
  result: Record<string, unknown> | null
  error: string | null
}

export interface AgentErrorRecord {
  stage: string
  code: string
  message: string
}

export interface AgentTrace {
  run_id: string
  timestamp_utc: string
  input_message: string
  route: string | null
  decision_reason: string
  patterns_activated: string[]
  llm_calls: AgentLlmCall[]
  tool_calls: AgentToolCall[]
  tool_calls_count: number
  max_tool_calls: number
  errors: AgentErrorRecord[]
  analytics_meta?: {
    kind?: string
    status?: string
    model_id?: string | null
    dimension_version?: string | null
    sample_hash?: string | null
    n_used?: number
    n_eligible?: number
    n_total?: number
  } | null
  final_status: string
  total_ms: number
}

export interface AnalyticsDimensionMetric {
  dimension: string
  mentions: number
  negative_count: number
  score_100: number | null
  badge: 'verde' | 'amarillo' | 'rojo' | 'gris'
  negative_rate_pct: number | null
  complaint_share_pct: number | null
  severity: number | null
  low_sample: boolean
}

export interface AnalyticsEntitySummaryMetrics {
  n_used: number
  avg_predicted_stars: number | null
  avg_source_stars: number | null
  negative_count: number
  negative_rate_pct: number | null
  neutral_count: number
  positive_count: number
  low_sample: boolean
  dimensions: AnalyticsDimensionMetric[]
}

export interface AnalyticsEvidenceItem {
  review_id: string
  entity_id?: string
  entity_name?: string
  predicted_stars: number
  source_stars: number | null
  dimensions_detected?: string[]
  excerpt: string
}

export interface AnalyticsProvenance {
  model_id: string | null
  dimension_version: string | null
  sample_hash: string | null
  sample_seed?: number
  generated_at: string
  algorithm_version?: string
  priority_formula?: string
}

export interface AnalyticsQuality {
  n_total: number
  n_eligible: number
  n_used: number
  coverage: number
  date_missing_count: number
  excluded_legacy_count: number
  excluded_other_cohort_count: number
  warnings: string[]
}

export interface AnalyticsEnvelopeBase<K extends string, D> {
  schema_version: string
  methodology_version: string
  kind: K
  status: 'ok' | 'partial_data' | 'insufficient_data'
  filters: Record<string, unknown>
  provenance: AnalyticsProvenance
  quality: AnalyticsQuality
  data: D
}

export interface ComparisonEntityItem {
  id: string
  nombre: string
  categoria: string
  categoria_label: string
  fuente: string
  counts: {
    n_total: number
    n_eligible: number
    n_used: number
    low_sample: boolean
  }
  metrics: AnalyticsEntitySummaryMetrics
}

export interface ComparisonDifference {
  entity_a_id: string
  entity_a_name: string
  entity_b_id: string
  entity_b_name: string
  dimension: string
  dimension_label: string
  metric: string
  unit: string
  value_a: number
  value_b: number
  delta_a_minus_b: number
  mentions_a?: number
  mentions_b?: number
  comparable_sample: boolean
}

export type ComparisonAnalyticsResult = AnalyticsEnvelopeBase<
  'comparison',
  {
    entities: ComparisonEntityItem[]
    differences: ComparisonDifference[]
    evidence: AnalyticsEvidenceItem[]
    comparability_notes: string[]
  }
>

export interface RecurringIssueGroup {
  issue_id: string
  dimension: string
  dimension_label: string
  label_hint: string
  terms: string[]
  count: number
  share_of_all_reviews_pct?: number
  share_of_negative_reviews_pct?: number
  share_of_total_pct?: number
  share_of_negative_pct?: number
  avg_predicted_stars?: number | null
  severity: number
  examples: AnalyticsEvidenceItem[]
}

export type RecurringIssuesAnalyticsResult = AnalyticsEnvelopeBase<
  'recurring_issues',
  {
    entity: { id: string; nombre: string; categoria: string; categoria_label: string }
    groups: RecurringIssueGroup[]
    n_negative: number
    n_clustered_unique: number
    n_unclustered: number
    min_occurrences: number
    algorithm_version: string
    threshold: number
    truncated_groups: number
    limitations: string
  }
>

export interface ImprovementPriorityItem {
  priority_id: string
  issue_id: string | null
  dimension: string
  dimension_label: string
  specificity: 'recurring_cluster' | 'dimension_level'
  problem_summary: string
  count: number
  frequency_pct: number
  severity: number
  priority_score: number
  suggested_owner: string
  suggested_horizon: string
  tracking_indicator: string
  baseline_value: number
  baseline_unit: string
  proposed_target: {
    value: number
    unit: string
    label: string
  }
  playbook_section_ids: string[]
  suggested_actions: string[]
  examples: AnalyticsEvidenceItem[]
}

export type ImprovementPlanAnalyticsResult = AnalyticsEnvelopeBase<
  'improvement_plan',
  {
    entity: { id: string; nombre: string; categoria: string; categoria_label: string }
    goal: string | null
    baseline_metrics: AnalyticsEntitySummaryMetrics
    priorities: ImprovementPriorityItem[]
    unclassified_priorities: ImprovementPriorityItem[]
    protocols: Array<Record<string, unknown>>
    notice: string
  }
>

export interface EvolutionPeriodItem {
  period_start: string
  period_end_exclusive: string
  label: string
  is_partial: boolean
  n_used: number
  avg_predicted_stars: number | null
  avg_source_stars: number | null
  negative_rate_pct: number | null
  dimensions: AnalyticsDimensionMetric[]
  quality: 'ok' | 'low_sample' | 'partial_period' | 'empty'
}

export type EvolutionAnalyticsResult = AnalyticsEnvelopeBase<
  'evolution',
  {
    entity: { id: string; nombre: string; categoria: string; categoria_label: string }
    granularity: 'week' | 'month'
    periods: EvolutionPeriodItem[]
    change: {
      comparable: boolean
      from_period: string | null
      to_period: string | null
      from_n_used: number | null
      to_n_used: number | null
      avg_predicted_stars_delta: number | null
      negative_rate_delta_pp: number | null
      dimension_changes: Array<{
        dimension: string
        complaint_share_delta_pp: number | null
        score_100_delta_pp: number | null
      }>
    }
    notice: string
  }
>

export type AnalyticsResult =
  | ComparisonAnalyticsResult
  | RecurringIssuesAnalyticsResult
  | ImprovementPlanAnalyticsResult
  | EvolutionAnalyticsResult

export interface AgentDimensions {
  sentimiento_global: 'positivo' | 'neutro' | 'negativo'
  dimensiones_detectadas: string[]
  dimensiones_detalle: Array<{ key: string; label: string }>
  scores: Record<string, number>
}

export interface AgentPlaybook {
  severity_level: 'critico' | 'neutro' | 'positivo'
  severity_protocol: {
    section_id: string
    title: string
    sla_hours: number
    tone: string
    guidelines: string[]
  }
  dimension_protocols: Array<{
    section_id: string
    title: string
    owner: string
    actions: string[]
  }>
  cited_sections: string[]
}

export interface AgentRunResponse {
  run_id: string
  status: 'ok' | 'need_more_info' | 'out_of_scope' | 'prediction_error' | 'llm_error'
  route: string | null
  patterns_activated: string[]
  answer: string
  prediction: Prediction | null
  dimensions: AgentDimensions | null
  playbook: AgentPlaybook | null
  metrics: Record<string, unknown> | null
  entity_reputation: Record<string, unknown> | null
  playstore_search?: {
    query: string
    count: number
    apps: Array<{
      package_id: string
      title: string
      genre: string
      score: number | null
      developer: string
      installs?: string
    }>
  } | null
  playstore_reviews?: {
    saved_to_catalog: boolean
    package_id?: string
    app_title?: string
    total_analyzed?: number
    total_processed?: number
    average_predicted_stars?: number | null
    entity?: {
      id: string
      nombre: string
      package_id: string
      categoria: string
      categoria_label: string
    }
    sample_reviews?: Array<{
      texto: string
      estrellas_origen?: number
      estrellas_playstore?: number
      estrellas_reviewiq: number | null
      sentimiento: string | null
    }>
  } | null
  catalog_reviews?: {
    found: boolean
    count?: number
    reviews?: Array<{
      texto: string
      estrellas_origen?: number
      estrellas_reviewiq: number | null
      sentimiento: string | null
    }>
  } | null
  analytics?: AnalyticsResult | null
  trace: AgentTrace
}

export interface AgentHealth {
  status: 'ok' | 'degraded'
  llm_configured: boolean
  llm_base_url: string
  llm_model: string
  router_model: string
  max_tool_calls: number
  predictor_ready: boolean
  model_id: string | null
}

export interface AgentLogsResponse {
  count: number
  logs: AgentTrace[]
}
