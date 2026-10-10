/**
 * Memory API: manual/auto memory entries + master on/off setting. Thin
 * apiFetch wrappers, no extra state/caching here, mirroring usage.ts's style.
 */
import { apiFetch } from './api'

export interface Memory {
  id: string
  content: string
  source: 'manual' | 'auto'
  agent_id?: string | null
  created_at: string
}

export interface MemoryBucketUsage {
  used_chars: number
  cap_chars: number
  /** This bucket's slice of the whole allowance. */
  share_pct: number
  /** How full the bucket itself is, 0-100. */
  fill_pct: number
}

export interface MemoryUsage {
  budget_chars: number
  used_chars: number
  used_pct: number
  manual: MemoryBucketUsage
  auto: MemoryBucketUsage
}

export interface MemorySettings {
  enabled: boolean
}

/** No agentId = every memory; an agent's id = only that agent's own. */
export function listMemories(agentId?: string): Promise<Memory[]> {
  return apiFetch<Memory[]>(agentId ? `/api/v1/memory?agent_id=${encodeURIComponent(agentId)}` : '/api/v1/memory')
}

export function addMemory(content: string, agentId?: string): Promise<Memory> {
  return apiFetch<Memory>('/api/v1/memory', {
    method: 'POST',
    body: JSON.stringify(agentId ? { content, agent_id: agentId } : { content }),
  })
}

export function deleteMemory(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/memory/${id}`, { method: 'DELETE' })
}

export function getMemoryUsage(): Promise<MemoryUsage> {
  return apiFetch<MemoryUsage>('/api/v1/memory/usage')
}

export function clearAutoMemories(): Promise<void> {
  return apiFetch<void>('/api/v1/memory?source=auto', { method: 'DELETE' })
}

export function getMemorySettings(): Promise<MemorySettings> {
  return apiFetch<MemorySettings>('/api/v1/memory/settings')
}

export function updateMemorySettings(enabled: boolean): Promise<MemorySettings> {
  return apiFetch<MemorySettings>('/api/v1/memory/settings', {
    method: 'PATCH',
    body: JSON.stringify({ enabled }),
  })
}
