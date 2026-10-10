/**
 * Routines API: prompts that run on a schedule, on a webhook, or on demand
 * and post into their own inbox conversation. Thin apiFetch wrappers plus the
 * plain-English schedule summary the Routines page shows.
 */
import { API_BASE, apiFetch } from './api'
import type { Provider } from './chat'

/** Days are 0 = Monday … 6 = Sunday. */
export type Schedule =
  | { kind: 'interval'; minutes: number }
  | { kind: 'daily'; time: string; days: number[] }
  | { kind: 'manual' }

export interface Routine {
  id: string
  name: string
  prompt: string
  agent_id: string | null
  provider: Provider
  model: string
  use_web_search: boolean
  use_docs: boolean
  schedule: Schedule
  timezone: string
  enabled: boolean
  next_run_at: string | null
  last_run_at: string | null
  last_status: 'ok' | 'failed' | null
  last_error: string | null
  conversation_id: string | null
  webhook_enabled: boolean
  /** Only set in the enable/rotate response: the token is stored hashed, so this is the one chance to see it. */
  webhook_url_path: string | null
  created_at: string
  updated_at: string
}

export interface RoutineInput {
  name: string
  prompt: string
  provider: Provider
  model: string
  schedule: Schedule
  agent_id?: string | null
  use_web_search?: boolean
  use_docs?: boolean
  timezone?: string
  enabled?: boolean
}

export function listRoutines(): Promise<Routine[]> {
  return apiFetch<Routine[]>('/api/v1/routines')
}

export function createRoutine(input: RoutineInput): Promise<Routine> {
  return apiFetch<Routine>('/api/v1/routines', { method: 'POST', body: JSON.stringify(input) })
}

export function updateRoutine(id: string, input: Partial<RoutineInput>): Promise<Routine> {
  return apiFetch<Routine>(`/api/v1/routines/${id}`, { method: 'PATCH', body: JSON.stringify(input) })
}

export function deleteRoutine(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/routines/${id}`, { method: 'DELETE' })
}

/** Starts a run in the background (202); poll listRoutines for the result. 429 = one is already going. */
export function runRoutine(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/routines/${id}/run`, { method: 'POST' })
}

/** Turns the webhook on, or replaces its URL (the old one stops working). */
export function enableWebhook(id: string): Promise<Routine> {
  return apiFetch<Routine>(`/api/v1/routines/${id}/webhook`, { method: 'POST' })
}

export function disableWebhook(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/routines/${id}/webhook`, { method: 'DELETE' })
}

/** The webhook is served by the API, not the SPA, so it hangs off the same base apiFetch uses. */
export function webhookUrl(path: string): string {
  return `${API_BASE || window.location.origin}${path}`
}

export const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function plural(n: number, unit: string): string {
  return n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`
}

function daysText(days: number[]): string {
  const set = [...new Set(days)].sort((a, b) => a - b)
  if (set.length === 7 || set.length === 0) return 'Every day'
  if (set.join() === '0,1,2,3,4') return 'Every weekday'
  if (set.join() === '5,6') return 'Every weekend'
  return `Every ${set.map((d) => DAY_NAMES[d]).join(', ')}`
}

export function scheduleSummary(schedule: Schedule, timezone: string): string {
  if (schedule.kind === 'manual') return 'Only when triggered'
  if (schedule.kind === 'daily') return `${daysText(schedule.days)} at ${schedule.time} (${timezone})`
  const m = schedule.minutes
  if (m % 1440 === 0) return plural(m / 1440, 'day')
  if (m % 60 === 0) return plural(m / 60, 'hour')
  return plural(m, 'minute')
}
