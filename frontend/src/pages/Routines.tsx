import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { MoreHorizontal } from 'lucide-react'
import { PageShell } from '../components/PageShell'
import { ModelField } from '../components/chat/TargetPicker'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Pill } from '../components/ui/Pill'
import { Select } from '../components/ui/Select'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu'
import { listAgents, type Agent } from '../lib/agents'
import { ApiError } from '../lib/api'
import { listKeys, PROVIDER_LABELS, type ApiKey, type Provider } from '../lib/chat'
import { pickDefaultProvider } from '../lib/providers'
import {
  createRoutine,
  DAY_NAMES,
  deleteRoutine,
  disableWebhook,
  enableWebhook,
  listRoutines,
  runRoutine,
  scheduleSummary,
  updateRoutine,
  webhookUrl,
  type Routine,
  type RoutineInput,
  type Schedule,
} from '../lib/routines'
import { formatRelativeTime } from '../lib/utils'

const POLL_MS = 5000
const POLL_TRIES = 12

const fieldClass =
  'w-full rounded-sm border border-rail-border bg-input px-3 py-2 font-body text-sm text-on-surface ' +
  'placeholder:text-on-surface-low transition-colors duration-150 focus-visible:border-rail-border-strong'
const labelClass = 'mb-1.5 block font-display text-[11px] font-medium uppercase tracking-[0.03em] text-on-surface-mid'
const segmentClass = (active: boolean) =>
  clsx(
    'rounded-sm px-3 py-1.5 font-display text-xs font-medium transition-colors duration-150',
    active ? 'bg-rail-hover text-on-surface' : 'text-on-surface-mid hover:text-on-surface',
  )

const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const allTimezones = Intl.supportedValuesOf?.('timeZone') ?? []

interface FormState {
  name: string
  prompt: string
  runner: 'model' | 'agent'
  agentId: string
  provider: Provider | ''
  model: string
  kind: Schedule['kind']
  every: number
  unit: 'minutes' | 'hours'
  time: string
  days: number[]
  timezone: string
  useWebSearch: boolean
  useDocs: boolean
}

function emptyForm(): FormState {
  return {
    name: '',
    prompt: '',
    runner: 'model',
    agentId: '',
    provider: '',
    model: '',
    kind: 'daily',
    every: 1,
    unit: 'hours',
    time: '09:00',
    days: [0, 1, 2, 3, 4],
    timezone: browserTimezone,
    useWebSearch: false,
    useDocs: false,
  }
}

function formFromRoutine(r: Routine): FormState {
  const s = r.schedule
  const minutes = s.kind === 'interval' ? s.minutes : 60
  return {
    ...emptyForm(),
    name: r.name,
    prompt: r.prompt,
    runner: r.agent_id ? 'agent' : 'model',
    agentId: r.agent_id ?? '',
    provider: r.provider,
    model: r.model,
    kind: s.kind,
    every: minutes % 60 === 0 ? minutes / 60 : minutes,
    unit: minutes % 60 === 0 ? 'hours' : 'minutes',
    time: s.kind === 'daily' ? s.time : '09:00',
    days: s.kind === 'daily' ? s.days : [0, 1, 2, 3, 4],
    timezone: r.timezone,
    useWebSearch: r.use_web_search,
    useDocs: r.use_docs,
  }
}

const TEMPLATES: Array<{ title: string; blurb: string; form: Partial<FormState> }> = [
  {
    title: 'Morning news brief',
    blurb: 'Weekdays at 08:00, searches the web',
    form: {
      name: 'Morning news brief',
      prompt: "Give me a short brief of today's most important news in tech and business, with a link for each story.",
      kind: 'daily',
      time: '08:00',
      days: [0, 1, 2, 3, 4],
      useWebSearch: true,
    },
  },
  {
    title: 'Keep an eye on a topic',
    blurb: 'Every 6 hours, searches the web',
    form: {
      name: 'Topic watch',
      prompt: 'Check for anything new about <topic> since the last run. Only tell me what changed.',
      kind: 'interval',
      every: 6,
      unit: 'hours',
      useWebSearch: true,
    },
  },
  {
    title: 'Summarise incoming events',
    blurb: 'Runs when another app sends a webhook',
    form: {
      name: 'Summarise this event',
      prompt: 'Summarise this event in two or three sentences and tell me if I need to do anything.',
      kind: 'manual',
    },
  },
]

const PROMPT_PLACEHOLDER =
  'e.g. "Summarise the top 5 Hacker News stories" or "Check my competitors\' pricing pages and tell me what changed"'

function buildSchedule(f: FormState): Schedule | string {
  if (f.kind === 'manual') return { kind: 'manual' }
  if (f.kind === 'daily') {
    if (f.days.length === 0) return 'Pick at least one day.'
    return { kind: 'daily', time: f.time, days: [...f.days].sort((a, b) => a - b) }
  }
  const minutes = f.every * (f.unit === 'hours' ? 60 : 1)
  if (!(minutes >= 5 && minutes <= 10080)) return 'Pick a gap between 5 minutes and 7 days.'
  return { kind: 'interval', minutes }
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback
}

export function Routines() {
  const [routines, setRoutines] = useState<Routine[] | null>(null)
  const [keys, setKeys] = useState<ApiKey[]>([])
  const [agents, setAgents] = useState<Agent[]>([])
  const [listError, setListError] = useState<string | null>(null)
  const [running, setRunning] = useState<string[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const [webhookFor, setWebhookFor] = useState<string | null>(null)
  // The full URL comes back only from enable/rotate; keep it until the panel closes.
  const [freshUrl, setFreshUrl] = useState<{ id: string; url: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const [form, setForm] = useState<FormState | null>(null)
  const [editing, setEditing] = useState<Routine | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const formHeading = useRef<HTMLHeadingElement>(null)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    listRoutines()
      .then(setRoutines)
      .catch(() => {
        setRoutines([])
        setListError("Couldn't load your routines. Refresh to try again.")
      })
    listKeys()
      .then(setKeys)
      .catch(() => setKeys([]))
    listAgents()
      .then(setAgents)
      .catch(() => setAgents([]))
    return () => {
      alive.current = false
    }
  }, [])

  const formOpen = form !== null
  useEffect(() => {
    if (formOpen) formHeading.current?.focus()
  }, [formOpen])

  const chatProviders: Provider[] = [...new Set(keys.filter((k) => k.is_active).map((k) => k.provider))].filter((p) => p !== 'tavily')
  const runnableAgents = agents.filter((a) => a.is_deployed && a.default_provider && a.default_model)

  function openForm(next: FormState, routine: Routine | null = null) {
    setEditing(routine)
    setFormError(null)
    setForm(next)
  }

  function patch(p: Partial<FormState>) {
    setForm((f) => (f ? { ...f, ...p } : f))
  }

  function replace(r: Routine) {
    setRoutines((prev) => (prev ?? []).map((x) => (x.id === r.id ? r : x)))
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    const schedule = buildSchedule(form)
    const agent = form.runner === 'agent' ? runnableAgents.find((a) => a.id === form.agentId) : undefined
    const provider = agent ? agent.default_provider : form.provider || pickDefaultProvider(chatProviders)
    const model = agent ? agent.default_model : form.model.trim()
    const problem = !form.name.trim()
      ? 'Give it a name.'
      : !form.prompt.trim()
        ? 'Tell it what to do.'
        : form.runner === 'agent' && !agent
          ? 'Pick an agent.'
          : !provider || !model
            ? 'Pick a model to run it.'
            : typeof schedule === 'string'
              ? schedule
              : null
    if (problem || typeof schedule === 'string' || !provider || !model) {
      setFormError(problem)
      return
    }
    const body: RoutineInput = {
      name: form.name.trim(),
      prompt: form.prompt.trim(),
      provider,
      model,
      agent_id: agent?.id ?? null,
      schedule,
      timezone: form.timezone.trim() || 'UTC',
      use_web_search: form.useWebSearch,
      use_docs: form.useDocs,
    }
    setSaving(true)
    setFormError(null)
    try {
      const saved = editing ? await updateRoutine(editing.id, body) : await createRoutine(body)
      setRoutines((prev) => (editing ? (prev ?? []).map((x) => (x.id === saved.id ? saved : x)) : [saved, ...(prev ?? [])]))
      setForm(null)
    } catch (err) {
      setFormError(errorText(err, "Couldn't save the routine. Please try again."))
    } finally {
      setSaving(false)
    }
  }

  async function toggleEnabled(r: Routine) {
    setListError(null)
    try {
      replace(await updateRoutine(r.id, { enabled: !r.enabled }))
    } catch (err) {
      setListError(errorText(err, `Couldn't ${r.enabled ? 'pause' : 'resume'} "${r.name}".`))
    }
  }

  async function runNow(r: Routine) {
    setListError(null)
    setNotice(null)
    try {
      await runRoutine(r.id)
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) setNotice(`"${r.name}" is already running — give it a minute.`)
      else setListError(errorText(err, `Couldn't start "${r.name}".`))
      return
    }
    setRunning((ids) => [...ids, r.id])
    for (let i = 0; i < POLL_TRIES && alive.current; i++) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS))
      const all = await listRoutines().catch(() => null)
      if (!all || !alive.current) continue
      setRoutines(all)
      const now = all.find((x) => x.id === r.id)
      if (!now || now.last_run_at !== r.last_run_at) break
    }
    setRunning((ids) => ids.filter((id) => id !== r.id))
  }

  async function handleDelete(r: Routine) {
    if (!window.confirm(`Delete "${r.name}"? It won't run again.`)) return
    setListError(null)
    try {
      await deleteRoutine(r.id)
      setRoutines((prev) => (prev ?? []).filter((x) => x.id !== r.id))
    } catch (err) {
      setListError(errorText(err, `Couldn't delete "${r.name}".`))
    }
  }

  async function webhookOn(r: Routine) {
    setListError(null)
    setCopied(false)
    try {
      const updated = await enableWebhook(r.id)
      replace({ ...updated, webhook_enabled: true })
      if (updated.webhook_url_path) setFreshUrl({ id: r.id, url: webhookUrl(updated.webhook_url_path) })
    } catch (err) {
      setListError(errorText(err, "Couldn't set up the webhook."))
    }
  }

  async function webhookOff(r: Routine) {
    setListError(null)
    try {
      await disableWebhook(r.id)
      replace({ ...r, webhook_enabled: false, webhook_url_path: null })
      setFreshUrl(null)
    } catch (err) {
      setListError(errorText(err, "Couldn't turn the webhook off."))
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      setListError("Couldn't copy automatically — select the address and copy it.")
    }
  }

  function renderForm(f: FormState) {
    // Keys can arrive after the form opens, so the default provider is derived, not stored.
    const provider = f.provider || pickDefaultProvider(chatProviders) || ''
    const providerOptions = f.provider && !chatProviders.includes(f.provider) ? [...chatProviders, f.provider] : chatProviders
    const selectedAgent = runnableAgents.find((a) => a.id === f.agentId)
    return (
      <form
        onSubmit={(e) => void handleSave(e)}
        className="mb-[var(--space-lg)] flex flex-col gap-5 rounded-lg border border-rail-border bg-surface p-[var(--space-md)] sm:p-[var(--space-lg)]"
        noValidate
      >
        <h2 ref={formHeading} tabIndex={-1} className="font-display text-base font-medium text-on-surface">
          {editing ? `Edit ${editing.name}` : 'New routine'}
        </h2>

        <Input label="Name" value={f.name} maxLength={100} onChange={(e) => patch({ name: e.target.value })} />

        <div>
          <label htmlFor="routine-prompt" className={labelClass}>
            What should it do?
          </label>
          <textarea
            id="routine-prompt"
            rows={4}
            maxLength={20000}
            placeholder={PROMPT_PLACEHOLDER}
            className={clsx(fieldClass, 'resize-y leading-relaxed')}
            value={f.prompt}
            onChange={(e) => patch({ prompt: e.target.value })}
          />
        </div>

        <fieldset>
          <legend className={labelClass}>Who runs it</legend>
          {runnableAgents.length > 0 && (
            <div role="group" aria-label="Who runs it" className="mb-2 inline-flex rounded-sm border border-rail-border p-0.5">
              <button type="button" aria-pressed={f.runner === 'model'} onClick={() => patch({ runner: 'model' })} className={segmentClass(f.runner === 'model')}>
                A model
              </button>
              <button type="button" aria-pressed={f.runner === 'agent'} onClick={() => patch({ runner: 'agent' })} className={segmentClass(f.runner === 'agent')}>
                One of my agents
              </button>
            </div>
          )}
          {f.runner === 'agent' ? (
            <div className="flex flex-col gap-1">
              <Select aria-label="Agent" value={f.agentId} onChange={(e) => patch({ agentId: e.target.value })}>
                <option value="">Select agent…</option>
                {runnableAgents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
              {selectedAgent?.default_provider && (
                <span className="font-body text-xs text-on-surface-low">
                  Runs on {PROVIDER_LABELS[selectedAgent.default_provider]} · {selectedAgent.default_model}
                </span>
              )}
            </div>
          ) : providerOptions.length === 0 ? (
            <p className="font-body text-sm text-on-surface-mid">
              Add a provider key in{' '}
              <Link to="/settings" className="underline underline-offset-2 hover:text-on-surface">
                Settings
              </Link>{' '}
              first.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Select
                aria-label="Provider"
                value={provider}
                onChange={(e) => patch({ provider: e.target.value as Provider, model: '' })}
              >
                {providerOptions.map((p) => (
                  <option key={p} value={p}>
                    {PROVIDER_LABELS[p]}
                  </option>
                ))}
              </Select>
              <ModelField provider={provider} model={f.model} onChange={(model) => patch({ model })} />
            </div>
          )}
        </fieldset>

        <fieldset>
          <legend className={labelClass}>When</legend>
          <div role="group" aria-label="When" className="mb-3 inline-flex flex-wrap rounded-sm border border-rail-border p-0.5">
            {(
              [
                ['interval', 'Every…'],
                ['daily', 'Daily'],
                ['manual', 'Only when triggered'],
              ] as const
            ).map(([kind, label]) => (
              <button key={kind} type="button" aria-pressed={f.kind === kind} onClick={() => patch({ kind })} className={segmentClass(f.kind === kind)}>
                {label}
              </button>
            ))}
          </div>

          {f.kind === 'interval' && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-body text-sm text-on-surface-mid">Every</span>
              <input
                type="number"
                aria-label="How often"
                min={1}
                className={clsx(fieldClass, 'w-24')}
                value={Number.isFinite(f.every) ? f.every : ''}
                onChange={(e) => patch({ every: e.target.valueAsNumber })}
              />
              <Select aria-label="Unit" value={f.unit} onChange={(e) => patch({ unit: e.target.value as FormState['unit'] })}>
                <option value="minutes">minutes</option>
                <option value="hours">hours</option>
              </Select>
              <span className="font-body text-xs text-on-surface-low">At least 5 minutes.</span>
            </div>
          )}

          {f.kind === 'daily' && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-body text-sm text-on-surface-mid">At</span>
                <input type="time" aria-label="Time" className={clsx(fieldClass, 'w-auto')} value={f.time} onChange={(e) => patch({ time: e.target.value })} />
              </div>
              <div role="group" aria-label="Days" className="flex flex-wrap gap-1.5">
                {DAY_NAMES.map((day, i) => {
                  const on = f.days.includes(i)
                  return (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={on}
                      onClick={() => patch({ days: on ? f.days.filter((d) => d !== i) : [...f.days, i] })}
                      className={clsx(
                        'h-8 min-w-11 rounded-pill border px-2 font-display text-xs transition-colors duration-150',
                        on ? 'border-on-surface-mid bg-rail-hover text-on-surface' : 'border-rail-border text-on-surface-mid hover:text-on-surface',
                      )}
                    >
                      {day}
                    </button>
                  )
                })}
                <button type="button" onClick={() => patch({ days: [0, 1, 2, 3, 4] })} className="px-2 font-body text-xs text-on-surface-mid underline underline-offset-2 hover:text-on-surface">
                  Weekdays
                </button>
                <button type="button" onClick={() => patch({ days: [0, 1, 2, 3, 4, 5, 6] })} className="px-2 font-body text-xs text-on-surface-mid underline underline-offset-2 hover:text-on-surface">
                  Every day
                </button>
              </div>
              <div>
                <label htmlFor="routine-timezone" className={labelClass}>
                  Time zone
                </label>
                <input
                  id="routine-timezone"
                  list="routine-timezones"
                  className={clsx(fieldClass, 'sm:max-w-xs')}
                  value={f.timezone}
                  onChange={(e) => patch({ timezone: e.target.value })}
                />
                <datalist id="routine-timezones">
                  {allTimezones.map((tz) => (
                    <option key={tz} value={tz} />
                  ))}
                </datalist>
              </div>
            </div>
          )}

          {f.kind === 'manual' && (
            <p className="font-body text-sm text-on-surface-mid">
              It only runs when you press “Run now” or another app calls its webhook (set that up from the routine’s menu after saving).
            </p>
          )}
        </fieldset>

        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 font-body text-sm text-on-surface-mid">
            <input type="checkbox" className="size-4" checked={f.useWebSearch} onChange={(e) => patch({ useWebSearch: e.target.checked })} />
            Can search the web
          </label>
          <label className="flex items-center gap-2 font-body text-sm text-on-surface-mid">
            <input type="checkbox" className="size-4" checked={f.useDocs} onChange={(e) => patch({ useDocs: e.target.checked })} />
            Can read my documents
          </label>
        </div>

        {formError && (
          <p role="alert" className="rounded-sm bg-error-container px-3 py-2 font-body text-sm text-error">
            {formError}
          </p>
        )}

        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="secondary" onClick={() => setForm(null)}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {editing ? 'Save changes' : 'Create routine'}
          </Button>
        </div>
      </form>
    )
  }

  function renderCard(r: Routine) {
    const isRunning = running.includes(r.id)
    const url = freshUrl?.id === r.id ? freshUrl.url : null
    return (
      <li key={r.id} className="flex flex-col gap-3 rounded-lg border border-rail-border bg-surface p-[var(--space-md)]">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate font-display text-sm font-medium text-on-surface">{r.name}</h2>
            <p className="mt-0.5 font-body text-xs text-on-surface-mid">{scheduleSummary(r.schedule, r.timezone)}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              role="switch"
              aria-checked={r.enabled}
              aria-label={`${r.name} active`}
              onClick={() => void toggleEnabled(r)}
              className={clsx(
                'relative h-5 w-9 rounded-pill border transition-colors duration-150',
                r.enabled ? 'border-accent/50 bg-accent/30' : 'border-rail-border bg-input',
              )}
            >
              <span
                aria-hidden="true"
                className={clsx(
                  'absolute top-0.5 h-3.5 w-3.5 rounded-full transition-[left] duration-150',
                  r.enabled ? 'left-[18px] bg-accent' : 'left-0.5 bg-on-surface-low',
                )}
              />
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={`More options for ${r.name}`}
                className="flex h-8 w-8 items-center justify-center rounded-sm text-on-surface-mid transition-colors duration-150 hover:bg-rail-elevated hover:text-on-surface"
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => openForm(formFromRoutine(r), r)}>Edit</DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    setCopied(false)
                    setFreshUrl(null)
                    setWebhookFor(webhookFor === r.id ? null : r.id)
                  }}
                >
                  Webhook
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => void handleDelete(r)}>
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-body text-xs text-on-surface-low">
          {isRunning ? (
            <Pill live>Running…</Pill>
          ) : r.last_status === 'ok' ? (
            <Pill live>Last run OK · {formatRelativeTime(r.last_run_at)}</Pill>
          ) : r.last_status === 'failed' ? (
            <span className="inline-flex items-center rounded-pill border border-error/40 px-3 py-1 font-display text-[11px] font-medium uppercase tracking-[0.03em] text-error">
              Failed · {formatRelativeTime(r.last_run_at)}
            </span>
          ) : (
            <span>Hasn't run yet</span>
          )}
          {!r.enabled ? <span>Paused</span> : r.next_run_at && <span>Next run {formatRelativeTime(r.next_run_at)}</span>}
        </div>

        {r.last_status === 'failed' && r.last_error && !isRunning && (
          <details className="font-body text-xs text-on-surface-mid">
            <summary className="cursor-pointer text-error">Why it failed</summary>
            <p className="mt-1 whitespace-pre-wrap break-words">{r.last_error}</p>
          </details>
        )}

        {webhookFor === r.id && (
          <section aria-label={`Webhook for ${r.name}`} className="flex flex-col gap-2 rounded-sm border border-rail-border bg-input p-[var(--space-sm)]">
            <p className="font-body text-xs text-on-surface-mid">
              Any app that can send a webhook — GitHub, Zapier, Stripe — can start this routine; the payload is added to the prompt.
            </p>
            {url && (
              <>
                <div className="flex flex-wrap gap-2">
                  <input
                    readOnly
                    aria-label="Webhook URL"
                    value={url}
                    onFocus={(e) => e.target.select()}
                    className={clsx(fieldClass, 'min-w-0 flex-1 font-mono text-xs')}
                  />
                  <Button type="button" variant="secondary" onClick={() => void copy(url)}>
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                </div>
                <p role="status" className="font-body text-[11px] text-on-surface">
                  Copy it now — for security it won't be shown again. Anyone with this address can start the routine.
                </p>
              </>
            )}
            {r.webhook_enabled ? (
              <div className="flex flex-col gap-1.5">
                <p className="flex items-center gap-1.5 font-body text-xs text-on-surface">
                  <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
                  Webhook on
                </p>
                <div className="flex flex-wrap gap-3 font-body text-xs">
                  <button type="button" onClick={() => void webhookOn(r)} className="text-on-surface-mid underline underline-offset-2 hover:text-on-surface">
                    Get a new URL
                  </button>
                  <button type="button" onClick={() => void webhookOff(r)} className="text-on-surface-mid underline underline-offset-2 hover:text-error">
                    Turn off
                  </button>
                </div>
                {!url && <p className="font-body text-[11px] text-on-surface-low">A new URL replaces the old one — the old URL stops working.</p>}
              </div>
            ) : (
              <Button type="button" variant="secondary" className="self-start" onClick={() => void webhookOn(r)}>
                Turn on webhook
              </Button>
            )}
          </section>
        )}

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" loading={isRunning} onClick={() => void runNow(r)}>
            Run now
          </Button>
          {r.conversation_id && (
            <Link
              to={`/c/${r.conversation_id}`}
              className="inline-flex items-center rounded-sm border border-rail-border px-4 py-2 font-display text-sm font-medium text-on-surface-mid transition-colors duration-150 hover:bg-rail-elevated hover:text-on-surface"
            >
              Open inbox
            </Link>
          )}
        </div>
      </li>
    )
  }

  return (
    <PageShell
      title="Routines"
      intro="Prompts that run on their own — on a schedule, or when another app pings them — and post results to their own chat."
      actions={
        !form && (
          <Button onClick={() => openForm(emptyForm())}>+ New routine</Button>
        )
      }
    >
      {listError && (
        <p role="alert" className="mb-[var(--space-md)] rounded-sm bg-error-container px-3 py-2 font-body text-sm text-error">
          {listError}
        </p>
      )}

      {notice && (
        <p role="status" className="mb-[var(--space-md)] rounded-sm border border-rail-border px-3 py-2 font-body text-sm text-on-surface">
          {notice}
        </p>
      )}

      {form && renderForm(form)}

      {routines === null ? (
        <p className="font-body text-sm text-on-surface-mid">Loading…</p>
      ) : routines.length === 0 ? (
        !form && (
          <div className="flex flex-col gap-3">
            <p className="font-body text-sm text-on-surface-mid">No routines yet. Start from one of these:</p>
            <ul className="grid gap-2 sm:grid-cols-3">
              {TEMPLATES.map((t) => (
                <li key={t.title}>
                  <button
                    type="button"
                    onClick={() => openForm({ ...emptyForm(), ...t.form })}
                    className="h-full w-full rounded-lg border border-rail-border bg-surface p-[var(--space-md)] text-left transition-colors duration-150 hover:bg-rail-elevated"
                  >
                    <span className="block font-display text-sm font-medium text-on-surface">{t.title}</span>
                    <span className="mt-1 block font-body text-xs text-on-surface-mid">{t.blurb}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )
      ) : (
        <ul className="flex flex-col gap-2">{routines.map(renderCard)}</ul>
      )}
    </PageShell>
  )
}
