/**
 * Knows when the whole service is unavailable, as opposed to one request failing.
 *
 * - `limit`: the API answered that the hosting plan's monthly allowance is used up.
 * - `down`: the API isn't answering at all while the internet works. A suspended host
 *   replies without CORS headers, so the browser only sees a failed request and the
 *   exact reason can't be read from here.
 *
 * Any later successful request clears it.
 */
import { useSyncExternalStore } from 'react'

export type OutageKind = 'limit' | 'down'
export interface OutageState {
  kind: OutageKind
  /** False once the person closed the notice. */
  open: boolean
}

const RECHECK_MS = 2500
const PROBE_TIMEOUT_MS = 10_000

let state: OutageState | null = null
const listeners = new Set<() => void>()

function set(next: OutageState | null) {
  if (state?.kind === next?.kind && state?.open === next?.open) return
  state = next
  listeners.forEach((notify) => notify())
}

/** Opens the notice the first time, and again whenever the person tries something. */
function raise(kind: OutageKind, userAction: boolean) {
  set({ kind, open: userAction || state === null || state.open })
}

export function dismissOutage() {
  if (state) set({ ...state, open: false })
}

/** The person moved to another page: say again why it looks empty. */
export function reopenOutage() {
  if (state) set({ ...state, open: true })
}

export const isOutage = () => state !== null

export function clearOutage() {
  set(null)
}

export async function reportResponse(res: Response, userAction: boolean): Promise<void> {
  if (res.ok) return clearOutage()
  if (res.status !== 503) return
  const body = (await res.clone().json().catch(() => null)) as { code?: string } | null
  if (body?.code === 'usage_limit') raise('limit', userAction)
}

type Probe = 'answers' | 'fails' | 'slow'

async function probe(url: string): Promise<Probe> {
  try {
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    return res.ok ? 'answers' : 'fails'
  } catch (err) {
    return err instanceof DOMException && err.name === 'TimeoutError' ? 'slow' : 'fails'
  }
}

let checking: Promise<boolean> | null = null

/** The server fails twice in a row while this site itself still loads: not a blip, not
 * the visitor's connection, and not a server that is merely slow to wake up. */
async function serverIsDown(healthUrl: string): Promise<boolean> {
  if ((await probe(healthUrl)) !== 'fails') return false
  await new Promise((resolve) => setTimeout(resolve, RECHECK_MS))
  if ((await probe(healthUrl)) !== 'fails') return false
  return (await probe(window.location.origin)) === 'answers'
}

export async function reportUnreachable(healthUrl: string, userAction: boolean): Promise<void> {
  // Already established: don't make the person wait for the check again.
  if (state) return raise(state.kind, userAction)
  // Several requests usually fail together; they share one check.
  checking ??= serverIsDown(healthUrl).finally(() => {
    checking = null
  })
  if (await checking) raise('down', userAction)
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useOutage(): OutageState | null {
  return useSyncExternalStore(subscribe, () => state)
}
