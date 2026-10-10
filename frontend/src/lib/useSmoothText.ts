import { useEffect, useRef, useState } from 'react'

/** Slowest reveal, in characters per second: a crawl below this feels broken. */
const MIN_CPS = 160
/** Whatever is waiting is shown within about this many seconds, so a fast model
 * still animates instead of landing all at once, and a slow one never lags behind. */
const CATCH_UP_S = 0.5

/** Pace for this frame: never slower than text arrives, faster the more is waiting. */
export function revealSpeed(backlog: number, arrivalCps: number): number {
  return Math.max(MIN_CPS, arrivalCps, backlog / CATCH_UP_S)
}

/**
 * Reveals `text` progressively, like a typed response, however it arrived: a slow
 * model's text appears as it streams, a fast model's whole answer still types out
 * over a moment instead of appearing in one jump. The pace follows the model -- it
 * matches the arrival rate and speeds up to clear any backlog.
 *
 * Inactive (history loaded from the server): the full text, no animation.
 * `from` lets a finished answer continue from where its live preview stopped.
 * `onProgress` reports how many characters are on screen.
 */
export function useSmoothText(
  text: string,
  { active, from = 0, onProgress }: { active: boolean; from?: number; onProgress?: (shown: number) => void },
): string {
  const [shown, setShown] = useState(() => (active ? Math.min(from, text.length) : text.length))
  const shownRef = useRef(shown)
  const textRef = useRef(text)
  textRef.current = text
  const progressRef = useRef(onProgress)
  progressRef.current = onProgress
  // Arrival rate, smoothed: how fast the model is actually producing text.
  const arrival = useRef({ cps: 0, length: text.length, at: performance.now() })

  useEffect(() => {
    const a = arrival.current
    const now = performance.now()
    const grew = text.length - a.length
    if (grew > 0) {
      const dt = Math.max((now - a.at) / 1000, 1 / 60)
      a.cps = a.cps === 0 ? grew / dt : a.cps * 0.7 + (grew / dt) * 0.3
      a.length = text.length
      a.at = now
    }
  }, [text])

  const behind = active && shown < text.length
  useEffect(() => {
    if (!behind) return
    let frame = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1)
      last = now
      const target = textRef.current.length
      const backlog = target - shownRef.current
      if (backlog > 0) {
        const step = Math.max(1, Math.round(revealSpeed(backlog, arrival.current.cps) * dt))
        shownRef.current = Math.min(target, shownRef.current + step)
        setShown(shownRef.current)
        progressRef.current?.(shownRef.current)
      }
      // Keep going until a render confirms it caught up (the cleanup stops it): text that
      // lands in the same frame the reveal catches up would otherwise never be typed.
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [behind])

  if (!active) return text
  return text.slice(0, shown)
}
