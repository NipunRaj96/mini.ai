import { useEffect, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { ApiError } from '../../lib/api'
import { addMemory, deleteMemory, listMemories, type Memory } from '../../lib/memory'

/** What one agent remembers on its own (separate from the user's shared memory). */
export function AgentMemoryList({ agentId }: { agentId: string }) {
  const [memories, setMemories] = useState<Memory[] | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setMemories(null)
    listMemories(agentId)
      .then((m) => !cancelled && setMemories(m))
      .catch(() => !cancelled && setMemories([]))
    return () => {
      cancelled = true
    }
  }, [agentId])

  async function handleAdd(e: FormEvent) {
    e.preventDefault()
    const content = draft.trim()
    if (!content) return
    setError(null)
    try {
      const created = await addMemory(content, agentId)
      // At the cap the backend evicts its oldest auto memory; that row stays listed until the panel reopens.
      setMemories((prev) => [created, ...(prev ?? [])])
      setDraft('')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save that. Please try again.")
    }
  }

  async function handleDelete(id: string) {
    setError(null)
    try {
      await deleteMemory(id)
      setMemories((prev) => (prev ?? []).filter((m) => m.id !== id))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't delete that. Please try again.")
    }
  }

  return (
    <section aria-labelledby="agent-memory-heading">
      <h3 id="agent-memory-heading" className="mb-1.5 font-body text-[12px] font-medium text-on-surface-mid">
        What this agent remembers
      </h3>
      {memories === null ? (
        <p className="font-body text-[12px] text-on-surface-low">Loading…</p>
      ) : memories.length === 0 ? (
        <p className="font-body text-[12px] text-on-surface-low">Nothing yet.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {memories.map((m) => (
            <li
              key={m.id}
              className="flex items-start gap-2 rounded-lg border border-rail-border bg-surface px-2.5 py-1.5"
            >
              <span className="min-w-0 flex-1 break-words font-body text-[12px] text-on-surface">{m.content}</span>
              <button
                type="button"
                aria-label={`Forget "${m.content}"`}
                onClick={() => void handleDelete(m.id)}
                className="shrink-0 rounded-sm p-0.5 text-on-surface-low transition-colors hover:text-error"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void handleAdd(e)} className="mt-2 flex gap-2">
        <input
          aria-label="Add something for this agent to remember"
          placeholder="e.g. I prefer sources from the last 30 days"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          className="min-w-0 flex-1 rounded-sm border border-rail-border bg-input px-3 py-1.5 font-body text-[12px] text-on-surface placeholder-on-surface-low focus:border-rail-border-strong"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          className="rounded-lg border border-rail-border bg-rail-elevated px-3 py-1.5 text-[12px] font-medium text-on-surface-mid transition hover:bg-rail-hover hover:text-on-surface disabled:opacity-50"
        >
          Remember
        </button>
      </form>
      {error && <p role="alert" className="mt-1 font-body text-xs text-error">{error}</p>}
    </section>
  )
}
