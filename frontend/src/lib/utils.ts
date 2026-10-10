import clsx, { type ClassValue } from 'clsx'

/** shadcn components expect a `cn()` helper -- reuse this project's existing
 * clsx dependency instead of pulling in a second class-merging package. */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs)
}

const RELATIVE_UNITS: Array<[number, Intl.RelativeTimeFormatUnit]> = [
  [60, 'second'],
  [60, 'minute'],
  [24, 'hour'],
  [7, 'day'],
  [4.345, 'week'],
  [12, 'month'],
  [Number.POSITIVE_INFINITY, 'year'],
]
const relativeTimeFormatter = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

/** "5 minutes ago" / "in 2 hours"; '' for a missing or invalid timestamp. */
export function formatRelativeTime(iso: string | null | undefined): string {
  const ms = iso ? new Date(iso).getTime() : NaN
  if (!Number.isFinite(ms)) return ''
  let value = Math.round((Date.now() - ms) / 1000)
  let unit: Intl.RelativeTimeFormatUnit = 'second'
  for (const [amount, nextUnit] of RELATIVE_UNITS) {
    unit = nextUnit
    if (Math.abs(value) < amount) break
    value = Math.round(value / amount)
  }
  return relativeTimeFormatter.format(-value, unit)
}
