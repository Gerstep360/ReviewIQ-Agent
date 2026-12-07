import { ApiError } from './client'
import type {
  AgentHealth,
  AgentHistoryTurn,
  AgentLogsResponse,
  AgentRunResponse,
} from '../types/agent'

const base = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '')
const AGENT_TIMEOUT_MS = 60_000

async function fetchJson<T>(path: string, init: RequestInit = {}, accept503 = false): Promise<T> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), AGENT_TIMEOUT_MS)

  try {
    const response = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
      signal: controller.signal,
    })

    const data = await response.json().catch(() => null)
    if (response.ok || (accept503 && response.status === 503 && data && typeof data.run_id === 'string')) {
      return data as T
    }

    const detail =
      data && typeof data === 'object' && 'error' in data && data.error && typeof data.error.message === 'string'
        ? data.error.message
        : `Error del servidor (${response.status}).`
    const code =
      data && typeof data === 'object' && 'error' in data && data.error && typeof data.error.code === 'string'
        ? data.error.code
        : 'agent_request_error'
    throw new ApiError(detail, code, response.status)
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('El agente tardó demasiado en responder.', 'timeout', 0)
    }
    throw new ApiError('No fue posible conectar con la API del agente.', 'network_error', 0)
  } finally {
    clearTimeout(timer)
  }
}

export type AgentStreamEvent =
  | { type: 'status'; label: string; detail?: string; route?: string }
  | { type: 'tool_start'; tool: string; label: string }
  | { type: 'tool_done'; tool: string; label: string; status: string; duration_ms: number }
  | { type: 'delta'; text: string }
  | { type: 'done'; response: AgentRunResponse }

export interface RunAgentOptions {
  simulatePredictionFailure?: boolean
}

export function runAgent(
  message: string,
  history: AgentHistoryTurn[] = [],
  options?: RunAgentOptions,
): Promise<AgentRunResponse> {
  const payload: Record<string, unknown> = { message, history }
  if (options?.simulatePredictionFailure) {
    payload.simulate_prediction_failure = true
  }
  return fetchJson<AgentRunResponse>(
    '/agent/run/',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    true,
  )
}

export async function runAgentStream(
  message: string,
  history: AgentHistoryTurn[],
  onEvent: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
  options?: RunAgentOptions,
): Promise<AgentRunResponse> {
  const payload: Record<string, unknown> = { message, history }
  if (options?.simulatePredictionFailure) {
    payload.simulate_prediction_failure = true
  }
  try {
    const response = await fetch(`${base}/agent/run/stream/`, {
      method: 'POST',
      headers: {
        Accept: 'text/event-stream, application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    })

    const ctype = response.headers.get('content-type') || ''
    if (!response.ok || !ctype.includes('text/event-stream') || !response.body) {
      // Fallback transparente (ej. mocks de pruebas o respuesta JSON directa)
      return await runAgent(message, history, options)
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    let finalResponse: AgentRunResponse | null = null

    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      let sepIndex = buffer.indexOf('\n\n')
      while (sepIndex !== -1) {
        const frame = buffer.slice(0, sepIndex).trim()
        buffer = buffer.slice(sepIndex + 2)
        for (const line of frame.split('\n')) {
          if (!line.startsWith('data:')) continue
          const jsonStr = line.slice(5).trim()
          if (!jsonStr) continue
          try {
            const ev = JSON.parse(jsonStr) as AgentStreamEvent
            onEvent(ev)
            if (ev.type === 'done') {
              finalResponse = ev.response
            }
          } catch {
            // Ignora frames malformados parciales
          }
        }
        sepIndex = buffer.indexOf('\n\n')
      }
    }

    if (finalResponse) {
      return finalResponse
    }
    throw new ApiError('La conexión de streaming finalizó sin respuesta completa.', 'stream_incomplete', 0)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error
    }
    if (error instanceof ApiError) {
      throw error
    }
    return await runAgent(message, history, options)
  }
}

export function getAgentHealth(): Promise<AgentHealth> {
  return fetchJson<AgentHealth>('/agent/health/')
}

export function getAgentLogs(limit = 10): Promise<AgentLogsResponse> {
  return fetchJson<AgentLogsResponse>(`/agent/logs/?limit=${limit}`)
}
