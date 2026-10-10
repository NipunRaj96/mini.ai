import { useState } from 'react'
import clsx from 'clsx'
import { Ban, Check, ChevronRight, Clock, LoaderCircle, Wrench, X } from 'lucide-react'
import { decideApproval } from '../../lib/chat'

/** A live tool_call (status updated by tool_result) or a persisted tool_trace entry. */
export interface TraceStep {
  name: string
  arguments: Record<string, unknown>
  status?: string
  call_id?: string
  approval_id?: string | null
}

/** Maps the 6-char server-id prefix in `mcp_<prefix>_<tool>` to the server's name. */
export type ServerNames = Record<string, string>

/** MCP tool names carry the first 6 hex chars of their server's id. */
export function serverNameMap(servers: Array<{ id: string; name: string }>): ServerNames {
  return Object.fromEntries(servers.map((m) => [m.id.replace(/-/g, '').slice(0, 6), m.name]))
}

const MCP_NAME_RE = /^mcp_([0-9a-f]{6})_(.+)$/

const VERBS: Record<string, string> = {
  web_search: 'Searching the web',
  search_docs: 'Searching your documents',
  deep_research: 'Researching',
}

const TOOL_NAMES: Record<string, string> = {
  web_search: 'Web search',
  search_docs: 'Document search',
  deep_research: 'Deep research',
  load_skill: 'A skill',
  delegate_to_agent: 'An agent handoff',
}

function text(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

function mcpParts(name: string, serverNames: ServerNames): { server: string; tool: string } | null {
  const m = MCP_NAME_RE.exec(name)
  return m ? { server: serverNames[m[1]] ?? 'Connected app', tool: m[2] } : null
}

/** Noun-style name for a tool: "GitHub · create_issue", "Web search". */
export function toolName(name: string, serverNames: ServerNames): string {
  const mcp = mcpParts(name, serverNames)
  return mcp ? `${mcp.server} · ${mcp.tool}` : (TOOL_NAMES[name] ?? name)
}

export function stepLabel(step: TraceStep, serverNames: ServerNames): string {
  const args = step.arguments ?? {}
  const mcp = mcpParts(step.name, serverNames)
  if (mcp) return `${mcp.server} · ${mcp.tool}`
  if (step.name === 'load_skill') return text(args.name) ? `Using skill /${args.name}` : 'Using a skill'
  if (step.name === 'delegate_to_agent') {
    const agent = text(args.agent_name) ?? 'an agent'
    const task = text(args.task)
    return task ? `Asking ${agent}: ${truncate(task, 80)}` : `Asking ${agent}`
  }
  const verb = VERBS[step.name] ?? step.name
  const query = text(args.query)
  return query ? `${verb}: "${query}"` : verb
}

const STATUS_TEXT: Record<string, string> = {
  running: 'in progress',
  ok: 'done',
  failed: 'failed',
  denied: 'denied',
}

export function StatusIcon({ status }: { status: string }) {
  const cls = 'mt-0.5 size-3 shrink-0'
  if (status === 'running') return <LoaderCircle className={clsx(cls, 'animate-spin')} aria-hidden="true" />
  if (status === 'failed') return <X className={clsx(cls, 'text-error/80')} aria-hidden="true" />
  if (status === 'denied' || status === 'expired') return <Ban className={cls} aria-hidden="true" />
  if (status === 'pending') return <Clock className={cls} aria-hidden="true" />
  return <Check className={cls} aria-hidden="true" />
}

function argText(v: unknown): string {
  return typeof v === 'string' ? v : JSON.stringify(v)
}

const ARG_PREVIEW = 60

type Decision = 'idle' | 'sending' | 'approved' | 'denied' | 'expired' | 'error'

const DECISION_TEXT: Partial<Record<Decision, string>> = {
  approved: 'Approved',
  denied: 'Denied',
  expired: 'This request expired',
  error: "Couldn't send your answer — try again",
}

function ApprovalCard({
  approvalId,
  step,
  serverNames,
  status,
}: {
  approvalId: string
  step: TraceStep
  serverNames: ServerNames
  status: string
}) {
  const [decision, setDecision] = useState<Decision>('idle')
  const [showFull, setShowFull] = useState(false)
  const title = `${toolName(step.name, serverNames)} wants to run`
  const entries = Object.entries(step.arguments ?? {})
  const hasLong = entries.some(([, v]) => argText(v).length > ARG_PREVIEW)
  const settled = status !== 'running'
  const locked = settled || !(decision === 'idle' || decision === 'error')
  // The stream can settle the call without a click here (answered in another
  // tab, or the 5-minute wait ran out and the backend denied it).
  const shown: Decision = settled && (decision === 'idle' || decision === 'error') ? (status === 'denied' ? 'denied' : 'approved') : decision

  async function decide(approved: boolean) {
    setDecision('sending')
    try {
      await decideApproval(approvalId, approved)
      setDecision(approved ? 'approved' : 'denied')
    } catch (err) {
      setDecision((err as { status?: number }).status === 404 ? 'expired' : 'error')
    }
  }

  const btn =
    'rounded-sm px-3 py-1 font-display text-xs font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]'

  return (
    <div
      role="group"
      aria-label={title}
      className="ml-[18px] mt-1 flex flex-col gap-2 rounded-sm border border-rail-border bg-input p-[var(--space-sm)]"
    >
      <p className="font-body text-sm text-on-surface">{title}</p>
      {entries.length > 0 && (
        <dl className="flex flex-col gap-0.5 font-mono text-[11px]">
          {entries.map(([k, v]) => {
            const full = argText(v)
            return (
              <div key={k} className="flex min-w-0 gap-1.5">
                <dt className="shrink-0 text-on-surface-low">{k}:</dt>
                <dd className={clsx('min-w-0 text-on-surface-mid', showFull ? 'whitespace-pre-wrap break-words' : 'truncate')}>
                  {showFull ? full : truncate(full, ARG_PREVIEW)}
                </dd>
              </div>
            )
          })}
        </dl>
      )}
      {hasLong && (
        <button
          type="button"
          onClick={() => setShowFull((v) => !v)}
          className="self-start rounded-sm font-body text-[11px] text-on-surface-mid underline underline-offset-2 hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]"
        >
          {showFull ? 'Show less' : 'Show full details'}
        </button>
      )}
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={locked}
          onClick={() => void decide(true)}
          className={clsx(btn, 'bg-primary text-on-primary hover:bg-primary-hover')}
        >
          Approve
        </button>
        <button
          type="button"
          disabled={locked}
          onClick={() => void decide(false)}
          className={clsx(btn, 'border border-rail-border text-on-surface-mid hover:bg-rail-elevated hover:text-on-surface')}
        >
          Deny
        </button>
        {DECISION_TEXT[shown] && (
          <span role="status" className="font-body text-xs text-on-surface-mid">
            {DECISION_TEXT[shown]}
          </span>
        )}
      </div>
    </div>
  )
}

/** Collapsible "Used N tools" row. `live` = the turn still streaming: starts
 * expanded (so approval cards are seen), and a step with no status yet is running. */
export function ToolTrace({
  steps,
  serverNames = {},
  live = false,
}: {
  steps: TraceStep[]
  serverNames?: ServerNames
  live?: boolean
}) {
  const [open, setOpen] = useState(live)
  const statusOf = (s: TraceStep) => s.status ?? (live ? 'running' : 'ok')
  const busy = live && steps.some((s) => statusOf(s) === 'running')
  const summary = busy ? 'Using tools…' : `Used ${steps.length} tool${steps.length === 1 ? '' : 's'}`

  return (
    <div
      data-testid={live ? 'tool-call-trace' : 'tool-trace'}
      className={clsx(
        'flex flex-col gap-1 font-body text-xs text-on-surface-mid',
        live && 'rounded-lg border border-rail-border bg-surface px-[var(--space-md)] py-[var(--space-sm)]',
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 self-start rounded-sm transition-colors duration-150 hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]"
      >
        <Wrench className="size-3" aria-hidden="true" />
        <span>{summary}</span>
        <ChevronRight className={clsx('size-3 transition-transform duration-150', open && 'rotate-90')} aria-hidden="true" />
      </button>
      {open && (
        <ol className="flex flex-col gap-1 pl-[18px]">
          {steps.map((step, i) => {
            const status = statusOf(step)
            return (
              <li key={i} className="flex flex-col">
                <p className="flex items-start gap-1.5">
                  <StatusIcon status={status} />
                  <span className={clsx(status === 'failed' && 'text-error/80')}>{stepLabel(step, serverNames)}</span>
                  <span className="sr-only">({STATUS_TEXT[status] ?? status})</span>
                </p>
                {step.approval_id && (
                  <ApprovalCard
                    approvalId={step.approval_id}
                    step={step}
                    serverNames={serverNames}
                    status={status}
                  />
                )}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
