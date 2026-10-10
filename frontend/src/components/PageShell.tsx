import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Button } from './ui/Button'

/** Pass as `state` on a link that opens a page from the Overview, so that page's
 * back button says (and does) the right thing. */
export const FROM_OVERVIEW = { from: 'overview' } as const

/** Back button for full-page views. History back restores exactly where the
 * user came from (a chat URL, or the Overview); '/' when there's no in-app
 * entry to return to (direct link or refresh). The label names that place. */
export function useBack() {
  const navigate = useNavigate()
  const { state } = useLocation() as { state: { from?: string } | null }
  const hasHistory = (window.history.state as { idx?: number } | null)?.idx
  const fromOverview = state?.from === 'overview' && typeof hasHistory === 'number' && hasHistory > 0
  return {
    label: fromOverview ? 'Back to overview' : 'Back to chat',
    go: () => (typeof hasHistory === 'number' && hasHistory > 0 ? navigate(-1) : navigate('/')),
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
  const back = useBack()

  return (
    <div className="min-h-screen bg-canvas">
      <main className="mx-auto max-w-4xl px-[var(--gutter)] py-[var(--space-xl)]">
        <div className="mb-[var(--space-lg)] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-72">
            <h1 className="font-display text-xl font-medium text-on-surface">{title}</h1>
            {intro && <p className="mt-1 font-body text-sm text-on-surface-mid">{intro}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={back.go}>
              {back.label}
            </Button>
            {actions}
          </div>
        </div>
        {children}
      </main>
    </div>
  )
}
