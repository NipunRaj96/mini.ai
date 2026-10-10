import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Sparkles } from 'lucide-react'
import { Button } from '../ui/Button'
import { ModelField, useProviderModels } from '../chat/TargetPicker'
import { ApiError } from '../../lib/api'
import { draftAgent, type AgentDraft } from '../../lib/agents'
import { PROVIDER_LABELS, type Provider } from '../../lib/chat'
import { pickDefaultModel } from '../../lib/providers'

const STORAGE_KEY = 'mini_ai_agent_draft_model'

function readStoredChoice(): { provider: string; model: string } {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (parsed && typeof parsed.provider === 'string' && typeof parsed.model === 'string') return parsed
  } catch {
    // unreadable storage just means no remembered choice
  }
  return { provider: '', model: '' }
}

function storeChoice(provider: Provider, model: string) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ provider, model }))
  } catch {
    // private mode / blocked storage: remembering is a nicety, drafting still works
  }
}

function draftErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return "Couldn't reach the server. Check your connection and try again."
  if (err.status === 429) return 'Too many drafts in a minute, try again shortly.'
  if (err.status === 502) return 'The model provider returned an error. Try again, or pick a different model.'
  if (err.status === 400) return `${err.message}. Try a different provider.`
  return err.message
}

interface DraftAgentPanelProps {
  /** Chat-capable providers the user has an active key for. */
  providers: Provider[]
  onDrafted: (draft: AgentDraft, provider: Provider, model: string) => void
  initialDescription?: string
  autoFocus?: boolean
}

/** "Describe what you want" entry point: turns a sentence into a prefilled,
 * unsaved agent form. */
export function DraftAgentPanel({ providers, onDrafted, initialDescription = '', autoFocus = false }: DraftAgentPanelProps) {
  const [description, setDescription] = useState(initialDescription)
  const [choice, setChoice] = useState(readStoredChoice)
  const [drafting, setDrafting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const provider = (providers.includes(choice.provider as Provider) ? choice.provider : providers[0] ?? '') as
    | Provider
    | ''
  const remembered = provider === choice.provider ? choice.model : ''
  // ModelField fetches the same list; this copy only resolves which model is effectively picked.
  const { models, status } = useProviderModels(provider)
  // Derived rather than synced in an effect: a stale list from the previous provider can't leak into the choice.
  const model =
    status === 'ready'
      ? models.some((m) => m.id === remembered)
        ? remembered
        : (pickDefaultModel(provider as Provider, models.map((m) => m.id)) ?? models[0].id)
      : status === 'loading'
        ? ''
        : remembered

  async function handleDraft() {
    if (!provider || !model.trim()) return
    setDrafting(true)
    setError(null)
    try {
      const draft = await draftAgent({ description: description.trim(), provider, model: model.trim() })
      storeChoice(provider, model.trim())
      onDrafted(draft, provider, model.trim())
    } catch (err) {
      setError(draftErrorMessage(err))
    } finally {
      setDrafting(false)
    }
  }

  return (
    <section
      aria-labelledby="draft-agent-heading"
      className="rounded-xl border border-rail-border bg-surface p-4"
    >
      <h3 id="draft-agent-heading" className="flex items-center gap-1.5 font-display text-[13px] font-medium text-on-surface">
        <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
        Describe your agent
      </h3>
      <p className="mt-0.5 font-body text-[12px] text-on-surface-mid">
        Say what it should do in plain words and we'll fill in the form below for you to review.
      </p>
      {providers.length === 0 ? (
        <p className="mt-3 font-body text-[12px] text-on-surface-low">
          Add a model key in{' '}
          <Link to="/settings" className="text-on-surface underline">
            Settings
          </Link>{' '}
          to draft agents from a description.
        </p>
      ) : (
        <>
          <label htmlFor="agent-description" className="sr-only">
            What should this agent do?
          </label>
          <textarea
            id="agent-description"
            rows={3}
            autoFocus={autoFocus}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Every morning, check Hacker News for AI launches and give me a 5-bullet brief"
            className="mt-3 w-full resize-none rounded-sm border border-[#22242b] bg-input px-3.5 py-2 font-body text-[13px] leading-relaxed text-on-surface placeholder-on-surface-low transition focus:border-[#383b45]"
          />
          <div className="mt-2 flex flex-wrap items-start gap-2">
            <select
              aria-label="Drafting provider"
              value={provider}
              onChange={(e) => setChoice({ provider: e.target.value, model: '' })}
              className="rounded-sm border border-rail-border bg-input px-2 py-1.5 font-body text-sm text-on-surface"
            >
              {providers.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_LABELS[p]}
                </option>
              ))}
            </select>
            <ModelField provider={provider} model={model} onChange={(m) => setChoice({ provider, model: m })} />
            <Button
              variant="primary"
              loading={drafting}
              disabled={description.trim().length < 3 || !model.trim()}
              onClick={() => void handleDraft()}
            >
              Draft agent
            </Button>
          </div>
          {error && (
            <p role="alert" className="mt-2 rounded-sm bg-error-container px-3 py-2 font-body text-[12px] text-error">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  )
}
