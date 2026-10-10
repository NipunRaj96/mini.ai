import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import clsx from 'clsx'

/** A framed demo with a caption saying what the reader would do to get this
 * result. The content inside is built from the app's own components. */
export function Stage({ caption, children, className }: { caption: string; children: ReactNode; className?: string }) {
  return (
    <figure className={clsx('m-0 flex flex-col gap-3', className)}>
      <div className="flex flex-col gap-[var(--space-md)] rounded-lg border border-rail-border bg-rail p-[var(--space-md)] sm:p-[var(--space-lg)]">
        {children}
      </div>
      <figcaption className="font-body text-[13px] leading-relaxed text-on-surface-mid">{caption}</figcaption>
    </figure>
  )
}

export interface TabDef {
  id: string
  label: string
  panel: ReactNode
}

/** Roving-focus tabs: arrow keys move between them, Home/End jump to the ends. */
export function Tabs({ tabs, label }: { tabs: TabDef[]; label: string }) {
  const [active, setActive] = useState(tabs[0].id)
  const refs = useRef<Record<string, HTMLButtonElement | null>>({})
  const base = useId()

  function onKeyDown(event: KeyboardEvent, index: number) {
    const last = tabs.length - 1
    const next =
      event.key === 'ArrowRight' ? (index + 1) % tabs.length
      : event.key === 'ArrowLeft' ? (index + last) % tabs.length
      : event.key === 'Home' ? 0
      : event.key === 'End' ? last
      : null
    if (next === null) return
    event.preventDefault()
    setActive(tabs[next].id)
    refs.current[tabs[next].id]?.focus()
  }

  return (
    <div className="flex flex-col gap-[var(--space-lg)]">
      <div
        role="tablist"
        aria-label={label}
        className="-mx-[var(--gutter)] flex gap-1 overflow-x-auto border-b border-rail-border px-[var(--gutter)] [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab, i) => {
          const selected = tab.id === active
          return (
            <button
              key={tab.id}
              ref={(el) => {
                refs.current[tab.id] = el
              }}
              type="button"
              role="tab"
              id={`${base}-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`${base}-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(tab.id)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={clsx(
                '-mb-px shrink-0 whitespace-nowrap rounded-t-sm border-b-2 px-3 py-2.5 font-display text-sm font-medium transition-colors duration-150',
                'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--color-focus-ring)]',
                selected
                  ? 'border-on-surface text-on-surface'
                  : 'border-transparent text-on-surface-mid hover:text-on-surface',
              )}
            >
              {tab.label}
            </button>
          )
        })}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`${base}-panel-${tab.id}`}
          aria-labelledby={`${base}-tab-${tab.id}`}
          hidden={tab.id !== active}
          tabIndex={0}
          className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--color-focus-ring)]"
        >
          {tab.panel}
        </div>
      ))}
    </div>
  )
}
