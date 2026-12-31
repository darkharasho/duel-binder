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

/**
 * The most height a window this wide can have: the display's, which the keyboard doesn't shrink.
 * iOS gives the display upright however it's held, so a window wider than the short side is on its
 * side.
 */
function tallest(width: number): number {
  const { width: w, height: h } = window.screen
  return width > Math.min(w, h) ? Math.min(w, h) : Math.max(w, h)
}

/** The frame, and whether the window is taller than wide. */
type PhoneScreen = { frame: PhoneFrame; tall: boolean }
const screenOf = (width: number, height: number): PhoneScreen => ({
  frame: pickFrame(width, height, readInsets()),
  tall: height > width
})

/**
 * The phone app's frame, picked again as the window or its insets change (folding, unfolding,
 * turning). Android shrinks the window for the keyboard, so while a field has focus, and until the
 * keyboard has had time to close, a shorter window of the same width keeps the height from before. One
 * with a new width (turned or unfolded) counts as being as tall as the display allows. That height is
 * also in CSS as `--window-h`, for what mustn't shrink with the keyboard.
 */
export function usePhoneFrame(): PhoneScreen {
  // Read at once, so the first render is already in the right frame. That creates the probe
  // during render on purpose: it's made once, and there's nothing to read the insets from before.
  const [screen, setScreen] = useState(() => screenOf(window.innerWidth, window.innerHeight))
  useEffect(() => {
    let width = window.innerWidth
    let height = window.innerHeight
    // A field has just been left, and its keyboard may still be on the way down.
    let closing = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const pick = (): void => {
      const typing = closing || document.activeElement?.matches(TYPING)
      const before = window.innerWidth === width ? height : tallest(window.innerWidth)
      width = window.innerWidth
      height = typing ? Math.max(before, window.innerHeight) : window.innerHeight
      document.documentElement.style.setProperty('--window-h', `${height}px`)
      const next = screenOf(width, height)
      setScreen((s) => (s.frame === next.frame && s.tall === next.tall ? s : next))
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
      window.removeEventListener('resize', pick)
      document.removeEventListener('focusout', left)
      orientation?.removeEventListener('change', pick)
      observer.disconnect()
      document.documentElement.style.removeProperty('--window-h')
    }
  }, [])
  return screen
}
