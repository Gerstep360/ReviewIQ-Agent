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
  final_status: string
  total_ms: number
}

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
