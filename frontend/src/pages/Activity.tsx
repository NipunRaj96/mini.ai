import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageShell } from '../components/PageShell'
import { serverNameMap, StatusIcon, toolName, type ServerNames } from '../components/chat/ToolTrace'
import { listActivity, type ActivityEvent } from '../lib/actions'
import { listMcpServers } from '../lib/mcpServers'

const STATUS_TEXT: Record<string, string> = {
  ok: 'done',
  done: 'done',
  running: 'in progress',
  pending: 'waiting for you',
  failed: 'failed',
  denied: 'denied',
  expired: 'expired',
}

function dayHeading(d: Date): string {
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}

function groupByDay(events: ActivityEvent[]): Array<[string, ActivityEvent[]]> {
  const groups = new Map<string, ActivityEvent[]>()
  for (const e of events) {
    const key = dayHeading(new Date(e.at))
    groups.set(key, [...(groups.get(key) ?? []), e])
  }
  return [...groups]
}

export function Activity() {
  const [events, setEvents] = useState<ActivityEvent[] | null>(null)
  const [serverNames, setServerNames] = useState<ServerNames>({})
  const [error, setError] = useState(false)

  useEffect(() => {
    listActivity()
      .then(setEvents)
      .catch(() => {
        setEvents([])
        setError(true)
      })
    listMcpServers()
      .then((servers) => setServerNames(serverNameMap(servers)))
      .catch(() => setServerNames({}))
  }, [])

  return (
    <PageShell title="Activity" intro="Everything your chats, agents and routines did with tools, newest first.">
      {error && (
        <p role="alert" className="mb-[var(--space-md)] rounded-sm bg-error-container px-3 py-2 font-body text-sm text-error">
          Couldn't load activity. Refresh to try again.
        </p>
      )}
      {events === null ? (
        <p className="font-body text-sm text-on-surface-mid">Loading…</p>
      ) : events.length === 0 ? (
        !error && <p className="font-body text-sm text-on-surface-mid">Nothing yet. Tool use from chats and routines will show up here.</p>
      ) : (
        groupByDay(events).map(([day, items]) => (
          <section key={day} aria-label={day} className="mb-[var(--space-lg)]">
            <h2 className="mb-2 font-display text-[11px] font-medium uppercase tracking-[0.03em] text-on-surface-low">{day}</h2>
            <ol className="flex flex-col">
              {items.map((e, i) => {
                const label = toolName(e.name, serverNames)
                const body = (
                  <>
                    <span className="w-12 shrink-0 font-mono text-[11px] text-on-surface-low">
                      {new Date(e.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                    </span>
                    <StatusIcon status={e.status} />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-on-surface">
                        {e.kind === 'approval' ? `Asked for your OK: ${label}` : label}
                        <span className="sr-only"> ({STATUS_TEXT[e.status] ?? e.status})</span>
                      </span>
                      {e.conversation_id && (
                        <span className="block truncate text-xs text-on-surface-low">in {e.conversation_title ?? 'Untitled'}</span>
                      )}
                    </span>
                  </>
                )
                const row = 'flex items-start gap-2.5 rounded-sm px-2 py-2 font-body text-sm text-on-surface-mid'
                return (
                  <li key={`${e.at}-${i}`}>
                    {e.conversation_id ? (
                      <Link to={`/c/${e.conversation_id}`} className={`${row} transition-colors duration-150 hover:bg-rail-elevated`}>
                        {body}
                      </Link>
                    ) : (
                      <div className={row}>{body}</div>
                    )}
                  </li>
                )
              })}
            </ol>
          </section>
        ))
      )}
    </PageShell>
  )
}
