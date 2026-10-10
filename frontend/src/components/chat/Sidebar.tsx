import { memo, useEffect, useRef, useState, type ChangeEvent } from 'react'
import clsx from 'clsx'
import { Activity, Bot, CalendarClock, Inbox, PanelLeftClose, PanelLeftOpen, Plus, SquarePen } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { Avatar, AvatarFallback } from '../ui/avatar'
import { Checkbox } from '../ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu'
import { listActions } from '../../lib/actions'
import type { Document } from '../../lib/docs'
import { docPercent, uploadPercent, useDocuments } from '../../lib/useDocuments'
import type { Conversation } from '../../lib/chat'
import type { User } from '../../lib/auth'
import { formatRelativeTime } from '../../lib/utils'

interface SidebarProps {
  conversations: Conversation[]
  activeId: string | null
  user: User | null
  onSelect: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
  onLogout: () => void
  /** Ids of documents checked in the Docs section -- lifted to Home.tsx, which
   * derives use_docs grounding from whether this is non-empty (see Composer's
   * removed "Use Docs" toggle: checking a doc here IS turning grounding on). */
  selectedDocIds: string[]
  onSelectedDocsChange: (ids: string[]) => void
  /** When true, renders the icon-only rail instead of the full w-64 panel.
   * Sidebar owns both visual states and animates its own width -- Home.tsx
   * just holds the open/closed bit. */
  collapsed: boolean
  onToggleCollapse: () => void
}

const NAV_LINKS = [
  { to: '/agents', label: 'Agent Console', icon: Bot },
  { to: '/routines', label: 'Routines', icon: CalendarClock },
  { to: '/inbox', label: 'Inbox', icon: Inbox },
  { to: '/activity', label: 'Activity', icon: Activity },
]

const POLL_PENDING_MS = 60_000

const NAV_ITEM =
  'flex w-full items-center gap-3 rounded-sm px-3 py-2 text-left font-display text-sm font-medium text-on-surface-mid ' +
  'transition-colors duration-150 hover:bg-rail-elevated hover:text-on-surface'

/** A document that is not ready yet: a progress bar while it uploads and is read, or why it failed. */
function DocRow({ name, percent, error, onDismiss }: { name: string; percent?: number; error?: string; onDismiss: () => void }) {
  const label = error ? `Remove ${name}` : `Cancel ${name}`
  return (
    <li className="flex h-8 shrink-0 flex-col justify-center gap-0.5 pl-3 pr-2" title={error ?? `${name} — ${percent}%`}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-body text-xs text-on-surface-mid">{name}</span>
        {!error && <span className="font-body text-[11px] tabular-nums text-on-surface-low">{percent}%</span>}
        <button
          type="button"
          aria-label={label}
          title={error ? 'Remove' : 'Cancel'}
          onClick={onDismiss}
          className="rounded-sm px-1 font-body text-xs text-on-surface-low hover:text-error"
        >
          ×
        </button>
      </div>
      {error ? (
        <p className="m-0 truncate font-body text-[11px] text-error">{error}</p>
      ) : (
        <div
          role="progressbar"
          aria-label={`${name} progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          className="h-[3px] overflow-hidden rounded-pill bg-rail-border"
        >
          <div className="h-full rounded-pill bg-accent transition-[width] duration-300" style={{ width: `${percent}%` }} />
        </div>
      )}
    </li>
  )
}

const SECTION_LABEL = 'font-display text-[11px] font-semibold uppercase tracking-[0.06em] text-on-surface-low'

/** "Chocolate Bar" — fixed 300px conversation rail. */
export const Sidebar = memo(function Sidebar({
  conversations,
  activeId,
  user,
  onSelect,
  onNew,
  onDelete,
  onLogout,
  selectedDocIds,
  onSelectedDocsChange,
  collapsed,
  onToggleCollapse,
}: SidebarProps) {
  const navigate = useNavigate()
  const { docs, uploads, upload, cancelUpload, remove, dismissUpload } = useDocuments()
  const [docError, setDocError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [pendingCount, setPendingCount] = useState(0)

  // Approvals pile up while the user is away, so recheck on focus and every minute.
  useEffect(() => {
    // A hidden tab doesn't need the badge; focus refreshes it when the user is back.
    const load = () =>
      !document.hidden &&
      listActions('pending')
        .then((pending) => setPendingCount(pending.length))
        .catch(() => {})
    void load()
    window.addEventListener('focus', load)
    const timer = window.setInterval(load, POLL_PENDING_MS)
    return () => {
      window.removeEventListener('focus', load)
      window.clearInterval(timer)
    }
  }, [])

  const badgeText = pendingCount > 99 ? '99+' : String(pendingCount)

  const readyDocs = docs.filter((d) => d.status === 'ready')
  const uploading = uploads.some((u) => !u.error)

  function toggleDoc(id: string, checked: boolean) {
    onSelectedDocsChange(checked ? [...selectedDocIds, id] : selectedDocIds.filter((d) => d !== id))
  }

  function handleFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? [])
    e.target.value = '' // allow re-selecting the same file(s) again later
    if (files.length === 0) return
    setDocError(null)
    void upload(files)
  }

  async function handleDeleteDoc(doc: Document) {
    if (!window.confirm(`Delete "${doc.filename}"? This can't be undone.`)) return
    const failure = await remove(doc)
    if (failure) return setDocError(failure)
    if (selectedDocIds.includes(doc.id)) {
      onSelectedDocsChange(selectedDocIds.filter((id) => id !== doc.id))
    }
  }

  async function cancelProcessing(doc: Document) {
    const failure = await remove(doc)
    if (failure) setDocError(failure)
  }

  function toggleSelectAll(checked: boolean) {
    onSelectedDocsChange(checked ? readyDocs.map((d) => d.id) : [])
  }

  const initial = user?.email?.[0]?.toUpperCase() ?? '?'

  // Single persistent <aside> for both states -- only its width class and
  // children change on toggle, so it's the same DOM node before and after,
  // which is what lets the browser actually interpolate transition-[width]
  // instead of snapping (two structurally different <aside> subtrees, as
  // this used to render via an early return, can never share an animation:
  // React unmounts one and mounts the other, so there's no continuous node
  // for the width transition to animate).
  // A per-content fade was considered but skipped: the collapsed/open inner
  // content still swaps via conditional rendering (mount/unmount), so a
  // CSS opacity transition on it can't actually play -- doing that properly
  // needs both trees mounted at once and cross-faded, which is real added
  // complexity for a cosmetic nice-to-have. The width transition alone on
  // the shared node already fixes the reported "stretching" glitch.
  return (
    <aside
      className={clsx(
        'flex h-full shrink-0 flex-col border-r border-rail-border bg-rail transition-[width] duration-200 ease-in-out',
        collapsed ? 'w-14 items-center py-[var(--space-md)]' : 'w-64',
      )}
    >
      {collapsed ? (
        <>
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Open sidebar"
            title="Open sidebar"
            className="flex h-8 w-8 items-center justify-center rounded-sm text-on-surface-low transition-colors duration-150 hover:bg-rail-elevated hover:text-on-surface"
          >
            <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onNew}
            aria-label="New conversation"
            title="New conversation"
            className="mt-[var(--space-md)] flex h-8 w-8 items-center justify-center rounded-sm text-on-surface-mid transition-colors duration-150 hover:bg-rail-elevated hover:text-on-surface"
          >
            <SquarePen className="h-4 w-4" aria-hidden="true" />
          </button>

          {NAV_LINKS.map(({ to, label, icon: Icon }) => {
            const badge = to === '/inbox' && pendingCount > 0
            return (
              <Link
                key={to}
                to={to}
                aria-label={badge ? `${label} (${pendingCount} waiting)` : label}
                title={label}
                className="relative mt-1 flex h-8 w-8 items-center justify-center rounded-sm text-on-surface-mid transition-colors duration-150 hover:bg-rail-elevated hover:text-on-surface"
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {badge && (
                  <span
                    aria-hidden="true"
                    className="absolute -right-1 -top-1 min-w-4 rounded-pill bg-accent px-1 text-center font-display text-[10px] font-semibold leading-4 text-on-primary"
                  >
                    {badgeText}
                  </span>
                )}
              </Link>
            )
          })}

          {user && (
            <div className="mt-auto">
              <DropdownMenu>
                <DropdownMenuTrigger
                  className="flex h-8 w-8 items-center justify-center rounded-sm transition-colors duration-150 hover:bg-rail-elevated"
                  aria-label="Account menu"
                  title={user.email}
                >
                  <Avatar size="sm">
                    <AvatarFallback>{initial}</AvatarFallback>
                  </Avatar>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="right">
                  <DropdownMenuLabel className="truncate normal-case">{user.email}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => navigate('/overview')}>Overview</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => navigate('/settings')}>Settings</DropdownMenuItem>
                  <DropdownMenuItem onSelect={onLogout}>Log out</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex shrink-0 items-center justify-between px-[var(--space-lg)] pb-[var(--space-md)] pt-[var(--space-lg)]">
            <span className="font-display text-lg font-semibold tracking-[-0.02em] text-on-surface">mini.ai</span>
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Close sidebar"
              className="flex h-7 w-7 items-center justify-center rounded-sm text-on-surface-low transition-colors duration-150 hover:bg-rail-elevated hover:text-on-surface"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {/* Scrolls as a whole only on very short windows; the profile row below always stays. */}
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="flex shrink-0 flex-col gap-0.5 px-[var(--space-md)]">
            <button type="button" onClick={onNew} className={NAV_ITEM}>
              <Plus className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              <span className="flex-1">New conversation</span>
            </button>
            {NAV_LINKS.map(({ to, label, icon: Icon }) => (
              <Link key={to} to={to} className={NAV_ITEM}>
                <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                <span className="flex-1">{label}</span>
                {to === '/inbox' && pendingCount > 0 && (
                  <span className="min-w-5 rounded-pill bg-accent px-1.5 text-center text-[11px] font-semibold leading-5 text-on-primary">
                    {badgeText}
                    <span className="sr-only"> waiting</span>
                  </span>
                )}
              </Link>
            ))}
          </div>

          <div className="mx-[var(--space-md)] mt-[var(--space-md)] shrink-0 border-t border-rail-border pt-[var(--space-md)]">
            <div className="flex items-center justify-between px-3 pb-1">
              <p className={SECTION_LABEL}>Docs</p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Upload document"
                className="flex h-5 w-5 items-center justify-center rounded-sm text-on-surface-low transition-colors duration-150 hover:bg-rail-elevated hover:text-on-surface"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                aria-label="Document file"
                accept=".txt,.md,.pdf,.docx"
                disabled={uploading}
                onChange={handleFileSelected}
                className="hidden"
              />
            </div>

            {docError && (
              <p role="alert" className="px-3 pb-1 font-body text-xs text-error">
                {docError}
              </p>
            )}

            {docs.length === 0 && uploads.length === 0 ? (
              <p className="px-3 py-1 font-body text-xs text-on-surface-low">No documents yet</p>
            ) : (
              <>
                {readyDocs.length > 0 && (
                  <label className="flex items-center gap-2 rounded-sm px-3 py-1 transition-colors duration-150 hover:bg-rail-elevated">
                    <Checkbox
                      checked={readyDocs.every((d) => selectedDocIds.includes(d.id))}
                      onCheckedChange={(checked) => toggleSelectAll(checked === true)}
                      aria-label={`Select All (${readyDocs.length})`}
                    />
                    <span className="min-w-0 flex-1 truncate font-body text-xs text-on-surface-mid">
                      Select All ({readyDocs.length})
                    </span>
                  </label>
                )}
                {/* Three rows tall: more than that scrolls inside the list, the section itself stays put. */}
                <ul className="flex max-h-24 flex-col overflow-y-auto">
                  {uploads.map((u) => (
                    <DocRow
                      key={u.id}
                      name={u.name}
                      percent={u.error ? undefined : uploadPercent(u)}
                      error={u.error}
                      onDismiss={() => (u.error ? dismissUpload(u.id) : cancelUpload(u.id))}
                    />
                  ))}
                  {docs.map((doc) =>
                    doc.status === 'ready' ? (
                      <li key={doc.id} className="group relative h-8 shrink-0">
                        <label className="flex h-full items-center gap-2 rounded-sm pl-3 pr-7 transition-colors duration-150 hover:bg-rail-elevated">
                          <Checkbox
                            checked={selectedDocIds.includes(doc.id)}
                            onCheckedChange={(checked) => toggleDoc(doc.id, checked === true)}
                            aria-label={`Use ${doc.filename} for grounding`}
                          />
                          <span className="min-w-0 flex-1 truncate font-body text-xs text-on-surface-mid">{doc.filename}</span>
                        </label>
                        <button
                          type="button"
                          aria-label={`Delete ${doc.filename}`}
                          onClick={() => void handleDeleteDoc(doc)}
                          className="absolute right-1 top-1/2 -translate-y-1/2 rounded-sm px-1 py-1 font-body text-on-surface-low opacity-0 transition-opacity duration-150 hover:text-error group-hover:opacity-100"
                        >
                          ×
                        </button>
                      </li>
                    ) : (
                      <DocRow
                        key={doc.id}
                        name={doc.filename}
                        percent={doc.status === 'failed' ? undefined : docPercent(doc)}
                        error={doc.status === 'failed' ? (doc.error_message ?? "Couldn't read this file.") : undefined}
                        // Still being read: cancelling just removes it, no confirmation needed.
                        onDismiss={() => void (doc.status === 'failed' ? handleDeleteDoc(doc) : cancelProcessing(doc))}
                      />
                    ),
                  )}
                </ul>
              </>
            )}
          </div>

          <nav
            aria-label="Conversations"
            className="mx-[var(--space-md)] mt-[var(--space-md)] flex min-h-[8rem] flex-1 flex-col border-t border-rail-border pt-[var(--space-md)]"
          >
            <p className={clsx(SECTION_LABEL, 'shrink-0 px-3 pb-1')}>Chat History</p>
            {conversations.length === 0 ? (
              <p className="px-3 py-[var(--space-sm)] font-body text-xs text-on-surface-low">No conversations yet</p>
            ) : (
              <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
                {conversations.map((c) => (
                  <li key={c.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => onSelect(c.id)}
                      aria-current={c.id === activeId || undefined}
                      className={clsx(
                        'w-full rounded-sm px-3 py-2 pr-8 text-left transition-colors duration-150',
                        c.id === activeId ? 'bg-rail-hover' : 'hover:bg-rail-elevated',
                      )}
                    >
                      <span className="flex items-center gap-1.5 font-body text-sm text-on-surface">
                        <span className="truncate">{c.title ?? 'Untitled'}</span>
                        {c.has_unread && (
                          <>
                            <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                            <span className="sr-only">(new activity)</span>
                          </>
                        )}
                      </span>
                      <span className="block font-body text-xs text-on-surface-low">
                        {formatRelativeTime(c.updated_at)}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${c.title ?? 'Untitled'}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (window.confirm(`Delete "${c.title ?? 'Untitled'}"? This can't be undone.`)) {
                          onDelete(c.id)
                        }
                      }}
                      className="absolute right-1.5 top-1.5 rounded-sm px-1.5 py-1 font-body text-on-surface-low opacity-0 transition-opacity duration-150 hover:text-error group-hover:opacity-100"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </nav>

          </div>

          {user && (
            <div className="shrink-0 border-t border-rail-border px-[var(--space-md)] py-[var(--space-md)]">
              <DropdownMenu>
                <DropdownMenuTrigger
                  className="flex w-full items-center gap-2.5 rounded-sm px-1 py-1 text-left transition-colors duration-150 hover:bg-rail-elevated"
                  aria-label="Account menu"
                >
                  <Avatar size="sm">
                    <AvatarFallback>{initial}</AvatarFallback>
                  </Avatar>
                  <span className="min-w-0 flex-1 truncate font-body text-xs text-on-surface-mid">{user.email}</span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="top">
                  <DropdownMenuLabel className="truncate normal-case">{user.email}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => navigate('/overview')}>Overview</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => navigate('/settings')}>Settings</DropdownMenuItem>
                  <DropdownMenuItem onSelect={onLogout}>Log out</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </>
      )}
    </aside>
  )
})
