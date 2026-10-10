import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import { PageShell } from '../components/PageShell'
import { Button } from '../components/ui/Button'
import { Pill } from '../components/ui/Pill'
import { approveAction, denyAction, listActions, type PendingAction } from '../lib/actions'
import { listRoutines } from '../lib/routines'
import { formatRelativeTime } from '../lib/utils'

const PREVIEW = 120

function argsPreview(args: Record<string, unknown>): string {
  const text = Object.entries(args ?? {})
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
    .join(' · ')
  return text.length > PREVIEW ? `${text.slice(0, PREVIEW - 1)}…` : text
}

const STATUS_LABEL: Record<string, string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  denied: 'Denied',
  expired: 'Expired',
}

export function Inbox() {
  const [actions, setActions] = useState<PendingAction[] | null>(null)
  const [routineNames, setRoutineNames] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)

  function refresh() {
    return listActions()
      .then(setActions)
      .catch(() => {
        setActions((prev) => prev ?? [])
        setNotice({ text: "Couldn't load your inbox. Refresh to try again.", error: true })
      })
  }

  useEffect(() => {
    void refresh()
    listRoutines()
      .then((all) => setRoutineNames(Object.fromEntries(all.map((r) => [r.id, r.name]))))
      .catch(() => setRoutineNames({}))
  }, [])

  async function decide(a: PendingAction, approve: boolean) {
    setBusy(a.id)
    setNotice(null)
    try {
      await (approve ? approveAction(a.id) : denyAction(a.id))
      setNotice({ text: approve ? 'Approved — the result will show up in its conversation.' : 'Denied — it won’t run.' })
    } catch (err) {
      setNotice(
        (err as { status?: number }).status === 404
          ? { text: 'That request was already answered or has expired.' }
          : { text: "Couldn't send your answer. Please try again.", error: true },
      )
    } finally {
      setBusy(null)
      await refresh()
    }
  }

  const pending = (actions ?? []).filter((a) => a.status === 'pending')
  const history = (actions ?? []).filter((a) => a.status !== 'pending')

  function source(a: PendingAction) {
    const from = a.routine_id ? routineNames[a.routine_id] : null
    return (
      <p className="font-body text-xs text-on-surface-low">
        {from ? `From ${from} · ` : ''}
        {formatRelativeTime(a.created_at)}
        {a.conversation_id && (
          <>
            {' · '}
            <Link to={`/c/${a.conversation_id}`} className="text-on-surface-mid underline underline-offset-2 hover:text-on-surface">
              Open conversation
            </Link>
          </>
        )}
      </p>
    )
  }

  return (
    <PageShell title="Inbox" intro="When a routine wants to do something that needs your OK, it waits here.">
      {notice && (
        <p
          role={notice.error ? 'alert' : 'status'}
          className={clsx(
            'mb-[var(--space-md)] rounded-sm px-3 py-2 font-body text-sm',
            notice.error ? 'bg-error-container text-error' : 'border border-rail-border text-on-surface',
          )}
        >
          {notice.text}
        </p>
      )}

      <section aria-labelledby="inbox-waiting">
        <h2 id="inbox-waiting" className="mb-2 font-display text-[11px] font-medium uppercase tracking-[0.03em] text-on-surface-low">
          Waiting for you
        </h2>
        {actions === null ? (
          <p className="font-body text-sm text-on-surface-mid">Loading…</p>
        ) : pending.length === 0 ? (
          <p className="font-body text-sm text-on-surface-mid">Nothing needs your OK right now.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {pending.map((a) => {
              const preview = argsPreview(a.arguments)
              return (
                <li key={a.id} className="flex flex-col gap-2 rounded-lg border border-rail-border bg-surface p-[var(--space-md)]">
                  <p className="font-display text-sm font-medium text-on-surface">
                    {a.server_name} · {a.tool_name}
                  </p>
                  {source(a)}
                  {preview && (
                    <details className="font-mono text-[11px] text-on-surface-mid">
                      <summary className="cursor-pointer break-words">{preview}</summary>
                      <pre className="mt-1 whitespace-pre-wrap break-words">{JSON.stringify(a.arguments, null, 2)}</pre>
                    </details>
                  )}
                  <div className="flex gap-2">
                    <Button type="button" loading={busy === a.id} disabled={busy !== null} onClick={() => void decide(a, true)}>
                      Approve
                    </Button>
                    <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => void decide(a, false)}>
                      Deny
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {history.length > 0 && (
        <section aria-labelledby="inbox-history" className="mt-[var(--space-xl)]">
          <h2 id="inbox-history" className="mb-2 font-display text-[11px] font-medium uppercase tracking-[0.03em] text-on-surface-low">
            History
          </h2>
          <ul className="flex flex-col gap-2">
            {history.map((a) => (
              <li key={a.id} className="flex flex-col gap-1 rounded-lg border border-rail-border p-[var(--space-md)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 break-words font-body text-sm text-on-surface">
                    {a.server_name} · {a.tool_name}
                  </p>
                  <Pill live={a.status === 'done'} className={clsx(a.status === 'failed' && 'text-error!')}>
                    {STATUS_LABEL[a.status] ?? a.status}
                  </Pill>
                </div>
                {source(a)}
                {a.result && <p className="line-clamp-2 break-words font-body text-xs text-on-surface-mid">{a.result}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </PageShell>
  )
}
