import { act } from '@testing-library/react'
import { afterEach } from 'vitest'
import type { Insets, PhoneFrame } from '@/lib/phoneFrame'

/** A window for each frame: an open Duo, the same phone folded, and a regular iPhone. */
const SCREENS: Record<PhoneFrame, { width: number; height: number; insets: Insets }> = {
  sidebar: { width: 951, height: 669, insets: { top: 0, right: 84, bottom: 34, left: 0 } },
  rail: { width: 466, height: 678, insets: { top: 0, right: 84, bottom: 34, left: 0 } },
  tabs: { width: 393, height: 852, insets: { top: 59, right: 0, bottom: 34, left: 0 } }
}

const real = window.getComputedStyle
const size = { width: window.innerWidth, height: window.innerHeight }

function setWindow(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
}

/**
 * Makes jsdom a screen the phone shell gives this frame, insets and all, and says the window
 * changed. Undone after each test. Call it before rendering, or later to fold and unfold.
 */
export function setPhoneFrame(frame: PhoneFrame): void {
  const { width, height, insets } = SCREENS[frame]
  setWindow(width, height)
  // jsdom has no env(), so the probe's padding is answered here.
  window.getComputedStyle = (el, pseudo) =>
    el.hasAttribute('data-inset-probe')
      ? ({
          paddingTop: `${insets.top}px`,
          paddingRight: `${insets.right}px`,
          paddingBottom: `${insets.bottom}px`,
          paddingLeft: `${insets.left}px`
        } as CSSStyleDeclaration)
      : real.call(window, el, pseudo)
  act(() => void window.dispatchEvent(new Event('resize')))
}

afterEach(() => {
  window.getComputedStyle = real
  setWindow(size.width, size.height)
})
