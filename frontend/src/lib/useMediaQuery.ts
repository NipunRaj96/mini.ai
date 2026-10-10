import { useCallback, useSyncExternalStore } from 'react'

export const MOBILE_QUERY = '(max-width: 767px)'

/** Live matchMedia result; false where matchMedia doesn't exist (jsdom). */
export function useMediaQuery(query: string): boolean {
  // Stable per query, so React doesn't resubscribe on every render of the caller.
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mql = window.matchMedia?.(query)
      mql?.addEventListener('change', onChange)
      return () => mql?.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? false)
}
