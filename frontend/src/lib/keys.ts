/**
 * Provider keys API: CRUD for saved keys. Mirrors agents.ts's style — thin
 * apiFetch wrappers, no extra state/caching here. `listKeys`/`ApiKey`/`Provider`
 * already live in chat.ts (used by the chat composer) — re-exported here so
 * Settings.tsx has a single import surface for everything keys-related.
 */
import { apiFetch } from './api'
import { listKeys, type ApiKey, type Provider } from './chat'
import { clearModelCache } from './providers'

export { listKeys }
export type { ApiKey, Provider }

// Any key change can change which models are available.
function afterKeyChange<T>(result: Promise<T>): Promise<T> {
  return result.finally(clearModelCache)
}

export function addKey(provider: Provider, label: string, apiKey: string): Promise<ApiKey> {
  return afterKeyChange(
    apiFetch<ApiKey>('/api/v1/keys', {
      method: 'POST',
      body: JSON.stringify({ provider, label, api_key: apiKey }),
    }),
  )
}

export interface KeyCheck {
  ok: boolean
  model_count: number | null
  error: string | null
}

export function checkKey(provider: Provider, apiKey: string): Promise<KeyCheck> {
  return apiFetch<KeyCheck>('/api/v1/keys/test', {
    method: 'POST',
    body: JSON.stringify({ provider, api_key: apiKey }),
  })
}

export function checkSavedKey(id: string): Promise<KeyCheck> {
  return apiFetch<KeyCheck>(`/api/v1/keys/${id}/test`, { method: 'POST' })
}

export function setKeyActive(id: string, isActive: boolean): Promise<ApiKey> {
  return afterKeyChange(
    apiFetch<ApiKey>(`/api/v1/keys/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: isActive }),
    }),
  )
}

export function deleteKey(id: string): Promise<void> {
  return afterKeyChange(apiFetch<void>(`/api/v1/keys/${id}`, { method: 'DELETE' }))
}
