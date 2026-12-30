/** How far (CSS px) a finger may drift and still be tapping. Below what any swipe or drag here
 * needs, and below what iOS needs to start a scroll, so real drags are still blocked in time. */
const TAP_DRIFT = 5

/**
 * Keeps taps working while a sheet or dialog locks the page's scroll.
 *
 * With an iPhone Duo open, iOS sends a `touchmove` that goes nowhere during a still tap. The scroll
 * lock (react-remove-scroll, in every Radix sheet and dialog) cancels any touchmove over something
 * that can't scroll, and iOS then drops the tap's click: the row lights up and nothing happens.
 * This hides a touch's moves from the page until the finger has really moved.
 */
export function keepTapsUnderScrollLock(win: Window = window): () => void {
  let start: { x: number; y: number } | null = null
  const capture = { capture: true, passive: true }

  const onStart = (e: TouchEvent): void => {
    const t = e.touches[0]
    start = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null
  }
  const onMove = (e: TouchEvent): void => {
    const t = e.touches[0]
    if (!start || !t || e.touches.length !== 1) return
    if (Math.hypot(t.clientX - start.x, t.clientY - start.y) >= TAP_DRIFT) {
      // A drag from here on, even if it comes back.
      start = null
      return
    }
    if (win.document.body.hasAttribute('data-scroll-locked')) e.stopImmediatePropagation()
  }

  // On the window in the capture phase: before React's and the scroll lock's own listeners.
  win.addEventListener('touchstart', onStart, capture)
  win.addEventListener('touchmove', onMove, capture)
  return () => {
    win.removeEventListener('touchstart', onStart, capture)
    win.removeEventListener('touchmove', onMove, capture)
  }
}
