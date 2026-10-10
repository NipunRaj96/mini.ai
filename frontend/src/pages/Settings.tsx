import { useEffect, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { Check } from 'lucide-react'
import { useBack } from '../components/PageShell'
import { McpServersSection } from '../components/settings/McpServersSection'
import { SkillsSection } from '../components/settings/SkillsSection'
import {
  bannerClasses,
  deleteButtonClasses,
  fieldLabelClasses,
  textButtonClasses,
} from '../components/settings/styles'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Pill } from '../components/ui/Pill'
import { Select } from '../components/ui/Select'
import { ApiError } from '../lib/api'
import { PROVIDER_LABELS } from '../lib/chat'
import {
  addKey,
  checkKey,
  checkSavedKey,
  deleteKey,
  listKeys,
  setKeyActive,
  type ApiKey,
  type KeyCheck,
  type Provider,
} from '../lib/keys'
import {
  addMemory,
  clearAutoMemories,
  deleteMemory,
  getMemorySettings,
  getMemoryUsage,
  listMemories,
  updateMemorySettings,
  type Memory,
  type MemoryBucketUsage,
  type MemoryUsage,
} from '../lib/memory'
import { getUsageEvents, getUsageSummary, type UsageEvent, type UsageSummary } from '../lib/usage'

const PROVIDERS = Object.keys(PROVIDER_LABELS) as Provider[]

const EVENTS_FIRST_PAGE = 15
const EVENTS_NEXT_PAGE = 25

const KEY_PAGES: Record<Provider, string> = {
  groq: 'https://console.groq.com/keys',
  google_ai_studio: 'https://aistudio.google.com/apikey',
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://console.anthropic.com/settings/keys',
  openrouter: 'https://openrouter.ai/keys',
  huggingface: 'https://huggingface.co/settings/tokens',
  tavily: 'https://app.tavily.com',
}

function formatUsd(value: number | null): string {
  if (value === null) return '—'
  return `$${value.toFixed(4)}`
}

function formatEventDate(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}

function describeWorkingKey(check: KeyCheck): string {
  if (check.model_count === null) return 'Key works'
  return `Key works — ${check.model_count} model${check.model_count === 1 ? '' : 's'} available`
}

async function runKeyCheck(request: () => Promise<KeyCheck>): Promise<KeyCheck> {
  try {
    return await request()
  } catch (err) {
    return { ok: false, model_count: null, error: err instanceof ApiError ? err.message : "Couldn't check the key right now." }
  }
}

function KeysSection() {
  const [keys, setKeys] = useState<ApiKey[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  // The onboarding card links here with ?add=key; open the form straight away.
  const [formOpen, setFormOpen] = useState(() => new URLSearchParams(window.location.search).get('add') === 'key')
  const [provider, setProvider] = useState<Provider>(PROVIDERS[0])
  const [label, setLabel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [checking, setChecking] = useState(false)
  const [checkError, setCheckError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [savedNote, setSavedNote] = useState<string | null>(null)
  const [rowChecks, setRowChecks] = useState<Partial<Record<string, 'pending' | KeyCheck>>>({})

  useEffect(() => {
    listKeys()
      .then(setKeys)
      .catch(() => setKeys([]))
  }, [])

  async function handleToggle(key: ApiKey) {
    setListError(null)
    try {
      const updated = await setKeyActive(key.id, !key.is_active)
      setKeys((prev) => (prev ?? []).map((k) => (k.id === key.id ? updated : k)))
    } catch (err) {
      setListError(err instanceof ApiError ? err.message : 'Failed to update key. Please try again.')
    }
  }

  async function handleDelete(key: ApiKey) {
    if (!window.confirm(`Delete "${key.label}"? This can't be undone.`)) return
    setListError(null)
    try {
      await deleteKey(key.id)
    } catch (err) {
      setListError(err instanceof ApiError ? err.message : 'Failed to delete key. Please try again.')
      return
    }
    setKeys((prev) => (prev ?? []).filter((k) => k.id !== key.id))
  }

  async function handleTest(key: ApiKey) {
    setRowChecks((prev) => ({ ...prev, [key.id]: 'pending' }))
    const check = await runKeyCheck(() => checkSavedKey(key.id))
    setRowChecks((prev) => ({ ...prev, [key.id]: check }))
    // Success fades on its own; a failure stays until the next test so it can be read.
    if (check.ok) {
      setTimeout(() => setRowChecks((prev) => (prev[key.id] === check ? { ...prev, [key.id]: undefined } : prev)), 4000)
    }
  }

  async function save(note: string | null) {
    setSaving(true)
    setSaveError(null)
    try {
      const created = await addKey(provider, label, apiKey)
      setKeys((prev) => [...(prev ?? []), created])
      setSavedNote(note ? `${note}. Saved “${created.label}”.` : `Saved “${created.label}”.`)
      setLabel('')
      setApiKey('')
      setCheckError(null)
      setFormOpen(false)
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Failed to add key. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  async function handleSave() {
    setSaveError(null)
    setCheckError(null)
    setSavedNote(null)
    setChecking(true)
    const check = await runKeyCheck(() => checkKey(provider, apiKey))
    setChecking(false)
    if (!check.ok) {
      setCheckError(check.error ?? "This key didn't work.")
      return
    }
    await save(describeWorkingKey(check))
  }

  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-display text-[15px] font-medium text-on-surface">Provider Keys</h2>
        <Button
          variant="secondary"
          onClick={() => {
            setFormOpen((v) => !v)
            setSavedNote(null)
          }}
        >
          + Add Key
        </Button>
      </div>
      {keys?.length === 0 && (
        <p className="-mt-1 mb-3 font-body text-xs text-on-surface-low">Groq and Google AI Studio both have free tiers.</p>
      )}

      {listError && (
        <p role="alert" className={bannerClasses}>
          {listError}
        </p>
      )}

      {savedNote && (
        <p role="status" className="mb-3 flex items-center gap-1.5 font-body text-xs text-on-surface">
          <Check className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          {savedNote}
          {keys?.length === 1 && (
            <Link to="/" className="ml-1 font-medium text-on-surface underline underline-offset-2">
              Start chatting →
            </Link>
          )}
        </p>
      )}

      {formOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (apiKey) void handleSave()
          }}
          className="mb-4 flex flex-col gap-3 rounded-lg border border-rail-border/70 bg-surface p-4"
        >
          <div>
            <label htmlFor="key-provider" className={fieldLabelClasses}>
              Provider
            </label>
            <Select
              id="key-provider"
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value as Provider)
                setCheckError(null)
              }}
            >
              {PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_LABELS[p]}
                </option>
              ))}
            </Select>
          </div>
          <Input label="Label" placeholder="Optional — e.g. Work" value={label} onChange={(e) => setLabel(e.target.value)} />
          <div>
            <Input
              label="API Key"
              type="password"
              autoFocus
              value={apiKey}
              error={checkError ?? undefined}
              onChange={(e) => {
                setApiKey(e.target.value)
                setCheckError(null)
              }}
            />
            <a
              href={KEY_PAGES[provider]}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1.5 inline-block rounded-sm font-body text-xs text-on-surface-mid underline underline-offset-2 hover:text-on-surface"
            >
              Get a {PROVIDER_LABELS[provider]} key<span className="sr-only"> (opens in a new tab)</span>
            </a>
            {checkError && (
              <button
                type="button"
                onClick={() => void save(null)}
                disabled={saving}
                className={`mt-1.5 block ${textButtonClasses}`}
              >
                Save anyway
              </button>
            )}
          </div>
          {saveError && (
            <p role="alert" className="font-body text-xs text-error">
              {saveError}
            </p>
          )}
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={!apiKey} loading={checking || saving}>
              Save
            </Button>
            {checking && (
              <p role="status" className="font-body text-xs text-on-surface-mid">
                Checking your key…
              </p>
            )}
          </div>
        </form>
      )}

      {keys === null ? (
        <p className="font-body text-sm text-on-surface-mid">Loading…</p>
      ) : keys.length === 0 ? (
        <p className="font-body text-sm text-on-surface-mid">No provider keys yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {keys.map((k) => {
            const check = rowChecks[k.id]
            return (
              <li
                key={k.id}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-rail-border/70 bg-surface px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="shrink-0 font-display text-sm font-medium text-on-surface">{PROVIDER_LABELS[k.provider]}</span>
                  <span className="min-w-0 truncate font-body text-xs text-on-surface-mid">{k.label}</span>
                  <span className="shrink-0 font-mono text-xs text-on-surface-low">{k.masked_key}</span>
                  <Pill live={k.is_active} className="shrink-0">{k.is_active ? 'Active' : 'Inactive'}</Pill>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <button
                    type="button"
                    aria-label={`Test ${k.label}`}
                    disabled={check === 'pending'}
                    onClick={() => void handleTest(k)}
                    className={textButtonClasses}
                  >
                    {check === 'pending' ? 'Testing…' : 'Test'}
                  </button>
                  <button type="button" onClick={() => void handleToggle(k)} className={textButtonClasses}>
                    {k.is_active ? 'Deactivate' : 'Activate'}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${k.label}`}
                    onClick={() => void handleDelete(k)}
                    className={deleteButtonClasses}
                  >
                    ×
                  </button>
                </div>
                {check && check !== 'pending' &&
                  (check.ok ? (
                    <p role="status" className="flex basis-full items-center gap-1.5 font-body text-xs text-on-surface">
                      <Check className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                      {describeWorkingKey(check)}
                    </p>
                  ) : (
                    <p role="alert" className="basis-full font-body text-xs text-error">
                      This key didn't work: {check.error ?? 'no details from the provider.'}
                    </p>
                  ))}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function UsageSection() {
  const [summary, setSummary] = useState<UsageSummary | null>(null)
  const [summaryError, setSummaryError] = useState<string | null>(null)
  const [events, setEvents] = useState<UsageEvent[] | null>(null)
  const [eventsError, setEventsError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)

  useEffect(() => {
    getUsageSummary()
      .then(setSummary)
      .catch((err) => setSummaryError(err instanceof ApiError ? err.message : 'Failed to load usage summary.'))
    getUsageEvents(EVENTS_FIRST_PAGE)
      .then((page) => {
        setEvents(page)
        setHasMore(page.length === EVENTS_FIRST_PAGE)
      })
      .catch((err) => setEventsError(err instanceof ApiError ? err.message : 'Failed to load usage events.'))
  }, [])

  async function handleShowMore() {
    setLoadingMore(true)
    setEventsError(null)
    try {
      const page = await getUsageEvents(EVENTS_NEXT_PAGE, events?.length ?? 0)
      setEvents((prev) => [...(prev ?? []), ...page])
      setHasMore(page.length === EVENTS_NEXT_PAGE)
    } catch (err) {
      setEventsError(err instanceof ApiError ? err.message : 'Failed to load usage events.')
    } finally {
      setLoadingMore(false)
    }
  }

  return (
    <section>
      <h2 className="mb-3 font-display text-[15px] font-medium text-on-surface">Usage</h2>

      {summaryError && (
        <p role="alert" className={bannerClasses}>
          {summaryError}
        </p>
      )}

      {summary === null ? (
        !summaryError && <p className="font-body text-sm text-on-surface-mid">Loading…</p>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-3 gap-3">
            <div className="rounded-lg border border-rail-border/70 bg-surface p-4">
              <p className="font-body text-xs text-on-surface-mid">Input Tokens</p>
              <p className="mt-1 font-display text-lg font-medium text-on-surface">
                {summary.total_input_tokens.toLocaleString()}
              </p>
            </div>
            <div className="rounded-lg border border-rail-border/70 bg-surface p-4">
              <p className="font-body text-xs text-on-surface-mid">Output Tokens</p>
              <p className="mt-1 font-display text-lg font-medium text-on-surface">
                {summary.total_output_tokens.toLocaleString()}
              </p>
            </div>
            <div className="rounded-lg border border-rail-border/70 bg-surface p-4">
              <p className="font-body text-xs text-on-surface-mid">Estimated Cost</p>
              <p className="mt-1 font-display text-lg font-medium text-on-surface">
                {formatUsd(summary.estimated_cost_usd)}
              </p>
            </div>
          </div>

          {summary.by_provider.length > 0 && (
            <table className="mb-6 w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-rail-border/60">
                  <th className="py-1.5 font-body text-xs font-medium text-on-surface-mid">Provider</th>
                  <th className="py-1.5 font-body text-xs font-medium text-on-surface-mid">Input</th>
                  <th className="py-1.5 font-body text-xs font-medium text-on-surface-mid">Output</th>
                  <th className="py-1.5 font-body text-xs font-medium text-on-surface-mid">Cost</th>
                </tr>
              </thead>
              <tbody>
                {summary.by_provider.map((row) => (
                  <tr key={row.provider} className="border-b border-rail-border/60">
                    <td className="py-1.5 font-body text-sm text-on-surface">{PROVIDER_LABELS[row.provider]}</td>
                    <td className="py-1.5 font-body text-sm text-on-surface-mid">{row.input_tokens.toLocaleString()}</td>
                    <td className="py-1.5 font-body text-sm text-on-surface-mid">{row.output_tokens.toLocaleString()}</td>
                    <td className="py-1.5 font-body text-sm text-on-surface-mid">{formatUsd(row.estimated_cost_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      {eventsError && (
        <p role="alert" className={bannerClasses}>
          {eventsError}
        </p>
      )}

      {events === null ? (
        !eventsError && <p className="font-body text-sm text-on-surface-mid">Loading…</p>
      ) : events.length === 0 ? (
        <p className="font-body text-sm text-on-surface-mid">No usage events yet.</p>
      ) : (
        <>
          <p className="mb-2 font-body text-xs text-on-surface-mid">
            Latest {events.length} request{events.length === 1 ? '' : 's'}
          </p>
          <div
            role="region"
            aria-label="Recent requests"
            tabIndex={0}
            className="max-h-[22rem] overflow-auto rounded-lg border border-rail-border/70"
          >
            <table className="w-full border-collapse text-left">
              <thead>
                <tr>
                  {['Provider', 'Model', 'Latency', 'Cost', 'Date'].map((h) => (
                    <th
                      key={h}
                      className="sticky top-0 border-b border-rail-border/60 bg-surface px-3 py-1.5 font-body text-xs font-medium text-on-surface-mid"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id} className="border-b border-rail-border/60 last:border-b-0">
                    <td className="px-3 py-1.5 font-body text-sm text-on-surface">{PROVIDER_LABELS[event.provider]}</td>
                    <td className="px-3 py-1.5 font-mono text-xs text-on-surface-mid">{event.model}</td>
                    <td className="px-3 py-1.5 font-body text-sm tabular-nums text-on-surface-mid">{event.latency_ms}ms</td>
                    <td className="px-3 py-1.5 font-body text-sm tabular-nums text-on-surface-mid">{formatUsd(event.cost_estimate_usd)}</td>
                    <td
                      title={new Date(event.created_at).toLocaleString()}
                      className="whitespace-nowrap px-3 py-1.5 font-body text-sm text-on-surface-mid"
                    >
                      {formatEventDate(event.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {hasMore && (
            <div className="mt-3">
              <Button variant="secondary" onClick={() => void handleShowMore()} loading={loadingMore}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

const NEARLY_FULL_PCT = 90

function MemoryMeter({ usage }: { usage: MemoryUsage }) {
  const buckets: { key: 'manual' | 'auto'; label: string; bucket: MemoryBucketUsage }[] = [
    { key: 'manual', label: 'Written by you', bucket: usage.manual },
    { key: 'auto', label: 'Learned automatically', bucket: usage.auto },
  ]
  const nearlyFull = (b: MemoryBucketUsage) => b.fill_pct >= NEARLY_FULL_PCT

  return (
    <div className="mb-4 rounded-lg border border-rail-border/70 bg-surface p-4">
      <p className="mb-2 font-body text-xs text-on-surface-mid">Memory {Math.round(usage.used_pct)}% used</p>
      <div
        role="progressbar"
        aria-label="Memory used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(usage.used_pct)}
        className="mb-3 flex h-2 overflow-hidden rounded-pill bg-rail-elevated"
      >
        {buckets.map(({ key, bucket }) => (
          <div
            key={key}
            data-testid={`memory-segment-${key}`}
            style={{ width: `${(bucket.share_pct * bucket.fill_pct) / 100}%` }}
            className={nearlyFull(bucket) ? 'bg-error' : key === 'manual' ? 'bg-on-surface' : 'bg-on-surface-mid'}
          />
        ))}
      </div>
      <div className="flex flex-col gap-2.5">
        {buckets.map(({ key, label, bucket }) => (
          <div key={key}>
            <p className="mb-1 font-body text-xs text-on-surface-mid">
              {label} · {Math.round(bucket.fill_pct)}% full (of your {Math.round(bucket.share_pct)}% share)
            </p>
            <div
              role="progressbar"
              aria-label={label}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(bucket.fill_pct)}
              className="h-1.5 overflow-hidden rounded-pill bg-rail-elevated"
            >
              <div
                data-testid={`memory-fill-${key}`}
                style={{ width: `${bucket.fill_pct}%` }}
                className={clsx('h-full', nearlyFull(bucket) ? 'bg-error' : 'bg-on-surface-mid')}
              />
            </div>
            {nearlyFull(bucket) && (
              <p className="mt-1 font-body text-xs text-error">Delete a few, or clear automatic ones</p>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/** Longest single note the server accepts. */
const MEMORY_MAX_CHARS = 300

function MemorySection() {
  const [memories, setMemories] = useState<Memory[] | null>(null)
  const [usage, setUsage] = useState<MemoryUsage | null>(null)
  const [confirmingClear, setConfirmingClear] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [content, setContent] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  // A failed usage fetch just hides the meter; the list still works.
  const refreshUsage = () =>
    getMemoryUsage()
      .then(setUsage)
      .catch(() => setUsage(null))

  useEffect(() => {
    listMemories()
      .then(setMemories)
      .catch(() => setMemories([]))
    void refreshUsage()
    getMemorySettings()
      .then((s) => setEnabled(s.enabled))
      .catch((err) => setSettingsError(err instanceof ApiError ? err.message : 'Failed to load memory settings.'))
  }, [])

  async function handleToggleEnabled(e: ChangeEvent<HTMLInputElement>) {
    const next = e.target.checked
    setSettingsError(null)
    setEnabled(next)
    try {
      const updated = await updateMemorySettings(next)
      setEnabled(updated.enabled)
      void refreshUsage()
    } catch (err) {
      setEnabled(!next)
      setSettingsError(err instanceof ApiError ? err.message : 'Failed to update memory settings. Please try again.')
    }
  }

  async function handleDelete(memory: Memory) {
    if (!window.confirm('Delete this memory? This can\'t be undone.')) return
    setListError(null)
    try {
      await deleteMemory(memory.id)
    } catch (err) {
      setListError(err instanceof ApiError ? err.message : 'Failed to delete memory. Please try again.')
      return
    }
    setMemories((prev) => (prev ?? []).filter((m) => m.id !== memory.id))
    void refreshUsage()
  }

  async function handleClearAuto() {
    setConfirmingClear(false)
    setListError(null)
    try {
      await clearAutoMemories()
    } catch (err) {
      setListError(err instanceof ApiError ? err.message : 'Failed to clear automatic memories. Please try again.')
      return
    }
    listMemories()
      .then(setMemories)
      .catch(() => undefined)
    void refreshUsage()
  }

  async function handleAdd() {
    setSaving(true)
    setSaveError(null)
    try {
      const created = await addMemory(content)
      setMemories((prev) => [created, ...(prev ?? [])])
      setContent('')
      setFormOpen(false)
      void refreshUsage()
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Failed to add memory. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-display text-[15px] font-medium text-on-surface">Memory</h2>
        <Button variant="secondary" onClick={() => setFormOpen((v) => !v)}>
          + Add Memory
        </Button>
      </div>

      <p className="mb-3 font-body text-sm text-on-surface-mid">
        mini.ai can remember useful facts about you across conversations.
      </p>

      {settingsError && (
        <p role="alert" className={bannerClasses}>
          {settingsError}
        </p>
      )}

      <label className="mb-4 flex items-center gap-2 font-body text-xs text-on-surface-mid">
        <input type="checkbox" checked={enabled} onChange={(e) => void handleToggleEnabled(e)} />
        Remember things about me across conversations
      </label>

      {usage && <MemoryMeter usage={usage} />}

      {listError && (
        <p role="alert" className={bannerClasses}>
          {listError}
        </p>
      )}

      {formOpen && (
        <div className="mb-4 flex flex-col gap-3 rounded-lg border border-rail-border/70 bg-surface p-4">
          <Input label="Memory" value={content} maxLength={MEMORY_MAX_CHARS} onChange={(e) => setContent(e.target.value)} />
          <p className="m-0 text-right font-body text-[11px] tabular-nums text-on-surface-low" aria-live="polite">
            {content.length}/{MEMORY_MAX_CHARS}
          </p>
          {saveError && (
            <p role="alert" className="font-body text-xs text-error">
              {saveError}
            </p>
          )}
          <div>
            <Button onClick={() => void handleAdd()} disabled={!content} loading={saving}>
              Add
            </Button>
          </div>
        </div>
      )}

      {memories?.some((m) => m.source === 'auto') && (
        <div className="mb-2 flex items-center justify-end gap-3">
          {confirmingClear ? (
            <>
              <span className="font-body text-xs text-on-surface-mid">Are you sure?</span>
              <button type="button" onClick={() => void handleClearAuto()} className={textButtonClasses}>
                Yes, clear
              </button>
              <button type="button" onClick={() => setConfirmingClear(false)} className={textButtonClasses}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmingClear(true)} className={textButtonClasses}>
              Clear automatic memories
            </button>
          )}
        </div>
      )}

      {memories === null ? (
        <p className="font-body text-sm text-on-surface-mid">Loading…</p>
      ) : memories.length === 0 ? (
        <p className="font-body text-sm text-on-surface-mid">No memories yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {memories.map((m) => (
            <li
              key={m.id}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-rail-border/70 bg-surface px-4 py-3"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="min-w-0 truncate font-body text-sm text-on-surface">{m.content}</span>
                <Pill className="shrink-0">{m.source === 'manual' ? 'You' : 'Auto'}</Pill>
              </div>
              <button
                type="button"
                aria-label={`Delete memory: ${m.content}`}
                onClick={() => void handleDelete(m)}
                className={deleteButtonClasses}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function Settings() {
  const back = useBack()

  return (
    <div className="h-screen overflow-y-auto bg-canvas">
      <div className="mx-auto max-w-4xl px-[var(--space-lg)] py-[var(--space-xl)]">
        <div className="mb-[var(--space-lg)] flex items-center justify-between">
          <h1 className="font-display text-xl font-medium text-on-surface">Settings</h1>
          <Button variant="secondary" onClick={back.go}>
            {back.label}
          </Button>
        </div>

        <div className="flex flex-col gap-[var(--space-xl)]">
          <KeysSection />
          <McpServersSection />
          <SkillsSection />
          <MemorySection />
          <UsageSection />
        </div>
      </div>
    </div>
  )
}
