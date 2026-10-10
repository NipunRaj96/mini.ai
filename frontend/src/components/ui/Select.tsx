import type { SelectHTMLAttributes } from 'react'
import clsx from 'clsx'
import { ChevronDown } from 'lucide-react'

/** Native `<select>` with our own chevron, so the arrow sits with proper right
 * padding instead of the browser's cramped one. `className` sizes the wrapper
 * (width/flex); everything else is forwarded to the real select. */
export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className={clsx('relative', className)}>
      <select
        className={clsx(
          'w-full appearance-none rounded-sm border border-rail-border bg-input py-2 pl-3 pr-9 font-body text-sm text-on-surface',
          'transition-colors duration-150 focus-visible:border-rail-border-strong disabled:cursor-not-allowed disabled:opacity-60',
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-on-surface-mid"
        aria-hidden="true"
      />
    </div>
  )
}
