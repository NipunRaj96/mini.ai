import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { Check } from 'lucide-react'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { Pill } from '../ui/Pill'
import { ApiError } from '../../lib/api'
import {
  addMcpServer,
  deleteMcpServer,
  listMcpServers,
  testMcpServer,
  updateMcpServer,
  type McpServer,
  type McpTool,
  type McpTestResult,
  type ToolMode,
  type ToolPolicy,
} from '../../lib/mcpServers'
import { bannerClasses, deleteButtonClasses, textButtonClasses } from './styles'

type TestState = 'pending' | McpTestResult

const POLICY_OPTIONS: { value: ToolPolicy; label: string; hint: string }[] = [
  {
    value: 'ask',
    label: 'Ask before each action',
    hint: "mini.ai will pause and ask you before this server's tools do anything.",
  },
  {
    value: 'auto',
    label: 'Run automatically',
    hint: "This server's tools run without asking. Only choose this for servers you trust.",
  },
]

const TOOL_MODES: { value: ToolMode; label: string; aria: (tool: string) => string }[] = [
  { value: 'auto', label: 'Allow', aria: (t) => `Allow running ${t}` },
  { value: 'ask', label: 'Ask', aria: (t) => `Ask before running ${t}` },
  { value: 'deny', label: 'Block', aria: (t) => `Block ${t}` },
]

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

function TestResult({ test, server, onUpdated }: { test: TestState; server: McpServer; onUpdated: (s: McpServer) => void }) {
  const [open, setOpen] = useState(false)

  if (test === 'pending') {
    return (
      <p role="status" className="font-body text-xs text-on-surface-mid">
        Connecting…
      </p>
    )
  }
  if (!test.ok) {
    return (
      <p role="alert" className="font-body text-xs text-error">
        Couldn't connect: {test.error ?? 'no response from the server.'}
      </p>
    )
  }
  return (
    <div>
      <div className="flex items-center gap-3">
        <p role="status" className="flex items-center gap-1.5 font-body text-xs text-on-surface">
          <Check className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          Connected · {plural(test.tools.length, 'tool')}
        </p>
        {test.tools.length > 0 && (
          <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={textButtonClasses}>
            {open ? 'Hide tools' : 'Show tools'}
          </button>
        )}
      </div>
      {open && <ToolList tools={test.tools} server={server} onUpdated={onUpdated} />}
    </div>
  )
}

function ToolList({ tools, server, onUpdated }: { tools: McpTool[]; server: McpServer; onUpdated: (s: McpServer) => void }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function choose(tool: string, mode: ToolMode) {
    const { [tool]: _, ...rest } = server.tool_overrides
    const next = mode === server.tool_policy ? rest : { ...rest, [tool]: mode }
    setSaving(true)
    setError(null)
    onUpdated({ ...server, tool_overrides: next })
    try {
      onUpdated(await updateMcpServer(server.id, { tool_overrides: next }))
    } catch (err) {
      onUpdated(server)
      setError(err instanceof ApiError ? err.message : "Couldn't change this tool. Please try again.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-2">
      <p className="font-body text-xs text-on-surface-low">
        Blocked tools are never offered. Ask pauses for your OK — in scheduled routines the request waits in your Inbox.
      </p>
      {error && (
        <p role="alert" className="mt-1 font-body text-xs text-error">
          {error}
        </p>
      )}
      <ul className="mt-2 flex flex-col gap-1.5 border-l border-rail-border pl-3">
        {tools.map((tool) => {
          const mode = server.tool_overrides[tool.name] ?? server.tool_policy
          return (
            <li key={tool.name} className="flex items-start justify-between gap-3 font-body text-xs text-on-surface-mid">
              <span className="min-w-0">
                <span className="font-mono text-on-surface">{tool.name}</span>
                {tool.description && <> — {tool.description}</>}
              </span>
              <div role="group" aria-label={`Access for ${tool.name}`} className="inline-flex shrink-0 rounded-sm border border-rail-border p-0.5">
                {TOOL_MODES.map((m) => (
                  <button
                    key={m.value}
                    type="button"
                    aria-label={m.aria(tool.name)}
                    aria-pressed={mode === m.value}
                    disabled={saving}
                    onClick={() => mode !== m.value && void choose(tool.name, m.value)}
                    className={clsx(
                      'rounded-sm px-2 py-0.5 font-display text-[11px] font-medium transition-colors duration-150 disabled:opacity-50',
                      mode === m.value ? 'bg-rail-hover text-on-surface' : 'text-on-surface-mid hover:text-on-surface',
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function PolicyControl({ server, onUpdated }: { server: McpServer; onUpdated: (s: McpServer) => void }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const current = POLICY_OPTIONS.find((o) => o.value === server.tool_policy) ?? POLICY_OPTIONS[0]

  async function choose(policy: ToolPolicy) {
    if (policy === server.tool_policy) return
    setSaving(true)
    setError(null)
    try {
      onUpdated(await updateMcpServer(server.id, { tool_policy: policy }))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't change this setting. Please try again.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <div
        role="group"
        aria-label={`When ${server.name} can use its tools`}
        className="inline-flex rounded-sm border border-rail-border p-0.5"
      >
        {POLICY_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={server.tool_policy === o.value}
            disabled={saving}
            onClick={() => void choose(o.value)}
            className={clsx(
              'rounded-sm px-3 py-1 font-display text-xs font-medium transition-colors duration-150 disabled:opacity-50',
              server.tool_policy === o.value
                ? 'bg-rail-hover text-on-surface'
                : 'text-on-surface-mid hover:text-on-surface',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 font-body text-xs text-on-surface-mid">{current.hint}</p>
      {error && (
        <p role="alert" className="mt-1 font-body text-xs text-error">
          {error}
        </p>
      )}
    </div>
  )
}

export function McpServersSection() {
  const [servers, setServers] = useState<McpServer[] | null>(null)
  const [tests, setTests] = useState<Record<string, TestState>>({})
  const [listError, setListError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [name, setName] = useState('')
  const [connectionUrl, setConnectionUrl] = useState('')
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [urlError, setUrlError] = useState<string | null>(null)

  useEffect(() => {
    listMcpServers()
      .then(setServers)
      .catch(() => setServers([]))
  }, [])

  function replaceServer(updated: McpServer) {
    setServers((prev) => (prev ?? []).map((s) => (s.id === updated.id ? updated : s)))
  }

  async function runTest(id: string) {
    setTests((prev) => ({ ...prev, [id]: 'pending' }))
    let result: McpTestResult
    try {
      result = await testMcpServer(id)
    } catch (err) {
      result = { ok: false, tools: [], error: err instanceof ApiError ? err.message : 'Please try again.' }
    }
    setTests((prev) => ({ ...prev, [id]: result }))
    if (result.ok) {
      setServers((prev) => (prev ?? []).map((s) => (s.id === id ? { ...s, tool_count: result.tools.length } : s)))
    }
  }

  async function handleToggle(server: McpServer) {
    setListError(null)
    try {
      replaceServer(await updateMcpServer(server.id, { is_active: !server.is_active }))
    } catch (err) {
      setListError(err instanceof ApiError ? err.message : 'Failed to update server. Please try again.')
    }
  }

  async function handleDelete(server: McpServer) {
    if (!window.confirm(`Delete "${server.name}"? This can't be undone.`)) return
    setListError(null)
    try {
      await deleteMcpServer(server.id)
    } catch (err) {
      setListError(err instanceof ApiError ? err.message : 'Failed to delete server. Please try again.')
      return
    }
    setServers((prev) => (prev ?? []).filter((s) => s.id !== server.id))
  }

  async function handleAdd() {
    setSaving(true)
    setSaveError(null)
    setUrlError(null)
    try {
      const created = await addMcpServer(name, connectionUrl, token || undefined)
      setServers((prev) => [...(prev ?? []), created])
      setName('')
      setConnectionUrl('')
      setToken('')
      setFormOpen(false)
      void runTest(created.id)
    } catch (err) {
      // 400 here is the server-address safety check, so point at the URL field.
      if (err instanceof ApiError && err.status === 400) setUrlError(err.message)
      else setSaveError(err instanceof ApiError ? err.message : 'Failed to add server. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-display text-[15px] font-medium text-on-surface">MCP Servers</h2>
        <Button variant="secondary" onClick={() => setFormOpen((v) => !v)}>
          + Add MCP Server
        </Button>
      </div>

      {listError && (
        <p role="alert" className={bannerClasses}>
          {listError}
        </p>
      )}

      {formOpen && (
        <div className="mb-4 flex flex-col gap-3 rounded-lg border border-rail-border/70 bg-surface p-4">
          <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} />
          <Input
            label="Connection URL"
            placeholder="https://"
            value={connectionUrl}
            error={urlError ?? undefined}
            onChange={(e) => {
              setConnectionUrl(e.target.value)
              setUrlError(null)
            }}
          />
          <Input label="Token (optional)" type="password" value={token} onChange={(e) => setToken(e.target.value)} />
          {saveError && (
            <p role="alert" className="font-body text-xs text-error">
              {saveError}
            </p>
          )}
          <div>
            <Button onClick={() => void handleAdd()} disabled={!name || !connectionUrl} loading={saving}>
              Add
            </Button>
          </div>
        </div>
      )}

      {servers === null ? (
        <p className="font-body text-sm text-on-surface-mid">Loading…</p>
      ) : servers.length === 0 ? (
        <p className="font-body text-sm text-on-surface-mid">No MCP servers yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {servers.map((s) => {
            const test = tests[s.id]
            return (
              <li key={s.id} className="flex flex-col gap-3 rounded-lg border border-rail-border/70 bg-surface px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="min-w-0 shrink truncate font-display text-sm font-medium text-on-surface">{s.name}</span>
                    <span className="min-w-0 shrink truncate font-mono text-xs text-on-surface-mid">{s.connection_url}</span>
                    <span className="shrink-0 font-body text-xs text-on-surface-low">{s.has_token ? 'Token set' : 'No token'}</span>
                    <Pill live={s.is_active} className="shrink-0">{s.is_active ? 'Active' : 'Inactive'}</Pill>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <button
                      type="button"
                      disabled={test === 'pending'}
                      onClick={() => void runTest(s.id)}
                      className={textButtonClasses}
                    >
                      Test connection
                    </button>
                    <button type="button" onClick={() => void handleToggle(s)} className={textButtonClasses}>
                      {s.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${s.name}`}
                      onClick={() => void handleDelete(s)}
                      className={deleteButtonClasses}
                    >
                      ×
                    </button>
                  </div>
                </div>
                {test ? (
                  <TestResult test={test} server={s} onUpdated={replaceServer} />
                ) : (
                  s.tool_count !== null && (
                    <p className="font-body text-xs text-on-surface-low">{plural(s.tool_count, 'tool')} available</p>
                  )
                )}
                <PolicyControl server={s} onUpdated={replaceServer} />
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
