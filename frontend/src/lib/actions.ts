/**
 * Pending actions: tool calls an unattended routine wants to make that need
 * the user's OK first. Approving runs the call in the background and posts
 * the result into the routine's conversation.
 */
import { apiFetch } from './api'

export interface PendingAction {
  id: string
  routine_id: string | null
  conversation_id: string | null
  server_id: string
  server_name: string
  tool_name: string
  arguments: Record<string, unknown>
  status: string
  result: string | null
  created_at: string
  decided_at: string | null
}

export function listActions(status?: 'pending'): Promise<PendingAction[]> {
  return apiFetch<PendingAction[]>(`/api/v1/actions${status ? `?status=${status}` : ''}`)
}

/** 404 means it was already decided or has expired. */
export function approveAction(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/actions/${id}/approve`, { method: 'POST' })
}

export function denyAction(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/actions/${id}/deny`, { method: 'POST' })
}

export interface ActivityEvent {
  at: string
  kind: 'tool' | 'approval'
  name: string
  status: string
  conversation_id: string | null
  conversation_title: string | null
}

export function listActivity(limit = 100): Promise<ActivityEvent[]> {
  return apiFetch<ActivityEvent[]>(`/api/v1/activity?limit=${limit}`)
}
