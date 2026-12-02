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

export function runAgent(
  message: string,
  history: AgentHistoryTurn[] = [],
): Promise<AgentRunResponse> {
  return fetchJson<AgentRunResponse>(
    '/agent/run/',
    {
      method: 'POST',
      body: JSON.stringify({ message, history }),
    },
    true,
  )
}

export function getAgentHealth(): Promise<AgentHealth> {
  return fetchJson<AgentHealth>('/agent/health/')
}

export function getAgentLogs(limit = 10): Promise<AgentLogsResponse> {
  return fetchJson<AgentLogsResponse>(`/agent/logs/?limit=${limit}`)
}
