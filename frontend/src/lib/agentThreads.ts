import type { AgentRunResponse } from '../types/agent'

export interface ChatItem {
  id: string
  role: 'user' | 'assistant'
  text: string
  response?: AgentRunResponse
}

export interface ChatThread {
  id: string
  title: string
  pinned: boolean
  updatedAt: number
  messages: ChatItem[]
}

export const THREADS_STORAGE_KEY = 'reviewiq_agent_threads_v2'

export function loadStoredThreads(): ChatThread[] {
  try {
    const raw = window.localStorage.getItem(THREADS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveStoredThreads(threads: ChatThread[]): void {
  try {
    window.localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(threads.slice(0, 30)))
  } catch {
    // noop
  }
}

export function makeTitleFromPrompt(prompt: string): string {
  const clean = prompt.replace(/\s+/g, ' ').trim()
  return clean.length > 34 ? `${clean.slice(0, 34)}…` : clean || 'Chat nuevo'
}
