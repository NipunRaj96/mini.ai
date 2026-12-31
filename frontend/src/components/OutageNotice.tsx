import { useEffect } from 'react'
import { Dialog } from 'radix-ui'
import { useLocation } from 'react-router-dom'
import { dismissOutage, reopenOutage, useOutage, type OutageKind } from '../lib/outage'
import { Button } from './ui/Button'

/** Hosting allowances reset on the 1st. Counted in UTC: by local time, a visitor in India
 * just after midnight on the 1st would be told to wait another whole month. */
function nextReset(): string {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  })
}

const COPY: Record<OutageKind, { title: string; body: () => string }> = {
  limit: {
    title: "This month's free hosting is used up",
    body: () =>
      `mini.ai runs on a free hosting plan with a monthly limit, and that limit has been reached. It should be back around ${nextReset()}, when the limit resets.`,
  },
  down: {
    title: 'mini.ai is offline right now',
    body: () =>
      `The server isn't running. mini.ai uses a free hosting plan with a monthly limit, so the limit has most likely been reached. If so, it should be back around ${nextReset()}. If it's only a short interruption, trying again in a few minutes will work.`,
  },
}

/** Says why nothing works when the whole service is unavailable. */
export function OutageNotice() {
  const outage = useOutage()
  const { pathname } = useLocation()
  useEffect(reopenOutage, [pathname])
  if (!outage) return null
  const { title, body } = COPY[outage.kind]

  return (
    <Dialog.Root open={outage.open} onOpenChange={(open) => !open && dismissOutage()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex w-[calc(100%-2*var(--gutter))] max-h-[calc(100dvh-2*var(--gutter))] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-[var(--space-md)] overflow-y-auto rounded-lg border border-surface-border bg-surface p-[var(--space-lg)] shadow-[var(--shadow-level4)]">
          <Dialog.Title className="m-0 text-balance font-display text-lg font-medium tracking-[-0.01em] text-on-surface">{title}</Dialog.Title>
          <Dialog.Description className="m-0 font-body text-sm leading-relaxed text-on-surface-mid">
            {body()} Nothing is wrong with your account, and your saved chats are not affected.
          </Dialog.Description>
          <Dialog.Close asChild>
            <Button className="self-end">Got it</Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
