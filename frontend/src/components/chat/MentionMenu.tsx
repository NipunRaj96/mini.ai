import clsx from 'clsx'
import { Link } from 'react-router-dom'

export interface MentionItem {
  id: string
  label: string
  hint?: string
}

interface MentionMenuProps {
  id: string
  label: string
  items: MentionItem[]
  activeIndex: number
  onPick: (item: MentionItem) => void
  onHover: (index: number) => void
  /** Shown as a single muted row when there is nothing to pick at all. */
  empty: { text: string; to: string }
}

/** Popup list for `/skill` and `@agent` in the composer. Focus stays in the
 * textarea (combobox pattern), so keyboard handling lives in Composer and
 * this only renders the listbox + forwards mouse picks. */
export function MentionMenu({ id, label, items, activeIndex, onPick, onHover, empty }: MentionMenuProps) {
  return (
    <ul
      id={id}
      role="listbox"
      aria-label={label}
      className="absolute bottom-full left-0 mb-2 max-h-56 w-72 overflow-y-auto rounded-md border border-rail-border bg-surface p-1 shadow-[var(--shadow-level3)]"
    >
      {items.length === 0 ? (
        <li
          role="option"
          aria-selected={false}
          aria-disabled="true"
          // Keep the textarea focused so the menu (and this link) survives the click.
          onMouseDown={(e) => e.preventDefault()}
          className="px-2 py-1.5 font-body text-xs text-on-surface-low"
        >
          <Link to={empty.to} className="underline-offset-2 hover:text-on-surface hover:underline">
            {empty.text}
          </Link>
        </li>
      ) : (
        items.map((item, i) => (
          <li
            key={item.id}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === activeIndex}
            // mousedown, not click: keeps the textarea from blurring first.
            onMouseDown={(e) => {
              e.preventDefault()
              onPick(item)
            }}
            onMouseEnter={() => onHover(i)}
            className={clsx(
              'flex cursor-pointer flex-col rounded-sm px-2 py-1.5',
              i === activeIndex ? 'bg-rail-hover text-on-surface' : 'text-on-surface-mid',
            )}
          >
            <span className="font-body text-sm">{item.label}</span>
            {item.hint && <span className="truncate font-body text-xs text-on-surface-low">{item.hint}</span>}
          </li>
        ))
      )}
    </ul>
  )
}
