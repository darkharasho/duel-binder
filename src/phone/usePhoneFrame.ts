import { useEffect, useState } from 'react'
import { pickFrame, type Insets, type PhoneFrame } from '@/lib/phoneFrame'

/** The fields that raise the keyboard. */
const TYPING =
  'input:not([type=checkbox], [type=radio], [type=range]), textarea, [contenteditable]:not([contenteditable=false])'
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
 * The phone app's frame, picked again as the window or its insets change (folding, unfolding,
 * turning). Android shrinks the window for the keyboard, so while a field has focus a shorter
 * window of the same width keeps the height from before.
 */
export function usePhoneFrame(): PhoneFrame {
  // Read at once, so the first render is already in the right frame.
  const [frame, setFrame] = useState(() =>
    pickFrame(window.innerWidth, window.innerHeight, readInsets())
  )
  useEffect(() => {
    let width = window.innerWidth
    let height = window.innerHeight
    const pick = (): void => {
      const keyboard =
        window.innerWidth === width &&
        window.innerHeight < height &&
        document.activeElement?.matches(TYPING)
      width = window.innerWidth
      if (!keyboard) height = window.innerHeight
      setFrame(pickFrame(width, height, readInsets()))
    }
    // Leaving a field: the keyboard is still closing, so look again once it has gone.
    let timer: ReturnType<typeof setTimeout> | undefined
    const left = (): void => {
      clearTimeout(timer)
      timer = setTimeout(pick, KEYBOARD_CLOSE_MS)
    }
    window.addEventListener('resize', pick)
    document.addEventListener('focusout', left)
    // Insets can land after the resize. They're padding, so only the border box shows them.
    const observer = new ResizeObserver(pick)
    observer.observe(insetProbe(), { box: 'border-box' })
    pick()
    return () => {
      clearTimeout(timer)
      window.removeEventListener('resize', pick)
      document.removeEventListener('focusout', left)
      observer.disconnect()
    }
  }, [])
  return frame
}
