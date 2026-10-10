import { useSyncExternalStore } from 'react'

export const MOBILE_QUERY = '(max-width: 767px)'

/** Live matchMedia result; false where matchMedia doesn't exist (jsdom). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia?.(query)
      mql?.addEventListener('change', onChange)
      return () => mql?.removeEventListener('change', onChange)
    },
    () => window.matchMedia?.(query).matches ?? false,
  )
}
