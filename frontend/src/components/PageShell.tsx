import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from './ui/Button'

/** History back restores the exact chat the user came from; '/' when there's
 * no in-app entry to return to (direct link or refresh). */
export function useBackToChat() {
  const navigate = useNavigate()
  return () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx
    if (typeof idx === 'number' && idx > 0) navigate(-1)
    else navigate('/')
  }
}

/** Full-page view with a "Back to chat" header, same look as the Agent Console. */
export function PageShell({
  title,
  intro,
  actions,
  children,
}: {
  title: string
  intro?: string
  actions?: ReactNode
  children: ReactNode
}) {
  const backToChat = useBackToChat()

  return (
    <div className="min-h-screen bg-canvas">
      <main className="mx-auto max-w-4xl px-[var(--gutter)] py-[var(--space-xl)]">
        <div className="mb-[var(--space-lg)] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-xl font-medium text-on-surface">{title}</h1>
            {intro && <p className="mt-1 font-body text-sm text-on-surface-mid">{intro}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={backToChat}>
              Back to chat
            </Button>
            {actions}
          </div>
        </div>
        {children}
      </main>
    </div>
  )
}
