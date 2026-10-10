/**
 * Providers API: live model listing for a given provider's active key.
 * Thin apiFetch wrapper, mirrors agents.ts/usage.ts's style.
 */
import { apiFetch } from './api'
import type { Provider } from './chat'

export interface ModelInfo {
  id: string
  display_name: string
  context_window: number | null
}

export function listModels(provider: Provider): Promise<ModelInfo[]> {
  return apiFetch<ModelInfo[]>(`/api/v1/providers/${provider}/models`)
}

// Exact ids, best first; anthropic matches by prefix since its ids carry dates.
const PREFERRED_MODELS: Partial<Record<Provider, string[]>> = {
  groq: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b'],
  google_ai_studio: ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-pro'],
  openai: ['gpt-4.1-mini', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4o'],
  anthropic: ['claude-sonnet', 'claude-haiku'],
  openrouter: ['openai/gpt-oss-120b', 'google/gemini-2.5-flash'],
  huggingface: ['openai/gpt-oss-120b', 'meta-llama/Llama-3.3-70B-Instruct'],
}

/** A sensible starting model instead of whatever sorts first alphabetically. */
export function pickDefaultModel(provider: Provider, modelIds: string[]): string | undefined {
  for (const pref of PREFERRED_MODELS[provider] ?? []) {
    const hit = provider === 'anthropic' ? modelIds.find((id) => id.startsWith(pref)) : modelIds.find((id) => id === pref)
    if (hit) return hit
  }
  return modelIds.find((id) => !/allam/i.test(id)) ?? modelIds[0]
}

/** Most useful first: free, fast tiers lead, so a fresh form doesn't start on a provider
 * that merely sorts early alphabetically. */
export const PROVIDER_PREFERENCE: Provider[] = ['groq', 'google_ai_studio', 'openai', 'anthropic', 'openrouter', 'huggingface']

/** The provider a form should start on, out of the ones the user has keys for. */
export function pickDefaultProvider<T extends Provider>(available: T[]): T | undefined {
  return PROVIDER_PREFERENCE.find((p): p is T => (available as Provider[]).includes(p)) ?? available[0]
}
