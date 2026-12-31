import { useEffect, useState } from 'react'
import { pickFrame, type Insets, type PhoneFrame } from '@/lib/phoneFrame'

/** The fields that raise the keyboard. */
const TYPING = [
  'input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=submit], [type=reset], [type=file], [type=color], [type=image], [type=hidden], [readonly])',
  'textarea:not([readonly])',
  '[contenteditable]:not([contenteditable=false])'
].join(', ')
/** Long enough for the keyboard to have closed, and the window to have its height back. */
const KEYBOARD_CLOSE_MS = 500
/** Long enough without a change for a turn or unfold to be over, as it can come as several resizes. */
const SETTLE_MS = 500

let probe: HTMLElement | null = null

/** One hidden box padded by env(), the only way a script can read the safe-area insets. */
function insetProbe(): HTMLElement {
  if (probe?.isConnected) return probe
  probe = document.createElement('div')
  probe.dataset.insetProbe = ''
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
  document.body.appendChild(probe)
  return probe
}

/** The safe-area insets as the page sees them now. */
export function readInsets(): Insets {
  const s = getComputedStyle(insetProbe())
  const px = (v: string): number => parseFloat(v) || 0
  return {
    top: px(s.paddingTop),
    right: px(s.paddingRight),
    bottom: px(s.paddingBottom),
    left: px(s.paddingLeft)
  }
}

/** The most the system's bars take off the width of a window that fills the display. */
const BARS = 120
/** The least of the display's height such a window has: a tablet browser's tabs and toolbar take more. */
const FULL_HEIGHT = 0.75

/**
 * The display as a window this wide fills it. The keyboard doesn't shrink it. iOS gives it upright
 * however it's held, so a window wider than the short side is on its side.
 */
function displayFor(width: number): { width: number; height: number } {
  const { width: w, height: h } = window.screen
  const [short, long] = [Math.min(w, h), Math.max(w, h)]
  return width > short ? { width: long, height: short } : { width: short, height: long }
}

/** Whether a window has the display to itself, not a part of it beside another app. */
function fills(width: number, height: number): boolean {
  const display = displayFor(width)
  return width >= display.width - BARS && height >= display.height * FULL_HEIGHT
}

/**
 * How far from square, either way, a window must be to change shape as a split-screen divider moves, so
 * it doesn't go back and forth. Not for a turn or unfold: a foldable can be nearer square than this.
 */
const SHAPE_MARGIN = 0.05

/** The frame, and whether the window is taller than wide. */
type PhoneScreen = { frame: PhoneFrame; tall: boolean }
/** `keep` is the screen whose shape to keep while it's nearly square. */
const screenOf = (width: number, height: number, keep?: PhoneScreen): PhoneScreen => ({
  frame: pickFrame(width, height, readInsets()),
  tall: height > width * (keep ? 1 + (keep.tall ? -SHAPE_MARGIN : SHAPE_MARGIN) : 1)
})

/**
 * The phone app's frame, picked again as the window or its insets change (folding, unfolding,
 * turning). Android shrinks the window for the keyboard, so while a field has focus, and until the
 * keyboard has had time to close, a shorter window of the same width keeps the height from before. One
 * with a new width (turned or unfolded) counts as being as tall as the display allows, if it filled the
 * display before and still does; in split screen it's taken as it is. That height is also in CSS as
 * `--window-h`, for what mustn't shrink with the keyboard.
 */
export function usePhoneFrame(): PhoneScreen {
  // Read at once, so the first render is already in the right frame. That creates the probe
  // during render on purpose: it's made once, and there's nothing to read the insets from before.
  const [screen, setScreen] = useState(() => screenOf(window.innerWidth, window.innerHeight))
  useEffect(() => {
    let width = window.innerWidth
    let height = window.innerHeight
    let filled = fills(width, height)
    // The size before the changes under way, and whether they're a turn or unfold: a divider changes
    // only the width or the height, those both.
    let before = { width, height }
    let turned = false
    let settling: ReturnType<typeof setTimeout> | undefined
    // A field has just been left, and its keyboard may still be on the way down.
    let closing = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const isTyping = (): boolean => closing || !!document.activeElement?.matches(TYPING)
    // Not while typing, when the height can be a guess.
    const settled = (): void => {
      if (isTyping()) return
      before = { width, height }
      turned = false
    }
    const pick = (): void => {
      const typing = isTyping()
      if (window.innerWidth !== width) {
        width = window.innerWidth
        const display = displayFor(width)
        // Unless it's typing, the window's own height follows.
        filled &&= width >= display.width - BARS
        height = filled ? display.height : 0
      }
      height = typing ? Math.max(height, window.innerHeight) : window.innerHeight
      if (!typing) filled = fills(width, height)
      document.documentElement.style.setProperty('--window-h', `${height}px`)
      turned ||= width !== before.width && height !== before.height
      clearTimeout(settling)
      settling = setTimeout(settled, SETTLE_MS)
      const plain = turned
      setScreen((was) => {
        const next = screenOf(width, height, plain ? undefined : was)
        return was.frame === next.frame && was.tall === next.tall ? was : next
      })
    }
    // Hold through the close, then look again: the window may really have got shorter.
    const left = (e: FocusEvent): void => {
      if (!(e.target as Element).matches(TYPING)) return
      closing = true
      clearTimeout(timer)
      timer = setTimeout(() => {
        closing = false
        pick()
      }, KEYBOARD_CLOSE_MS)
    }
    window.addEventListener('resize', pick)
    document.addEventListener('focusout', left)
    // A half turn swaps the side insets, with no resize and no change to the probe's size.
    const orientation = window.screen.orientation
    orientation?.addEventListener('change', pick)
    // Insets can land after the resize. They're padding, so only the border box shows them.
    const observer = new ResizeObserver(pick)
    observer.observe(insetProbe(), { box: 'border-box' })
    pick()
    return () => {
      clearTimeout(timer)
      clearTimeout(settling)
      window.removeEventListener('resize', pick)
      document.removeEventListener('focusout', left)
      orientation?.removeEventListener('change', pick)
      observer.disconnect()
      document.documentElement.style.removeProperty('--window-h')
    }
  }, [])
  return screen
}
