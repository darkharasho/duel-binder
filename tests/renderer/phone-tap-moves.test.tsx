import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { keepTapsUnderScrollLock } from '../../src/phone/tapMoves'

/** A touch event at (x, y); true when nothing cancelled it, which iOS needs to send the click. */
function touch(type: string, el: Element, x: number, y: number, fingers = 1): boolean {
  const e = new Event(type, { bubbles: true, cancelable: true })
  const list = Array.from({ length: fingers }, () => ({ clientX: x, clientY: y, target: el }))
  Object.assign(e, { touches: list, changedTouches: list })
  let ok = true
  act(() => {
    ok = el.dispatchEvent(e)
  })
  return ok
}

function openSheet(): Element {
  render(
    <Sheet open>
      <SheetContent side="bottom">
        <SheetTitle>More</SheetTitle>
        <SheetDescription>Pages</SheetDescription>
        <button type="button">Settings</button>
      </SheetContent>
    </Sheet>
  )
  // jsdom selects the button the sheet focuses, and the scroll lock lets a selection's drags be.
  window.getSelection()?.removeAllRanges()
  return screen.getByRole('button', { name: 'Settings' })
}

describe('taps under a sheet’s scroll lock', () => {
  let stop: () => void = () => {}
  const style = document.createElement('style')
  // jsdom leaves overflow empty where a browser says visible, and the scroll lock reads it.
  style.textContent = '* { overflow-x: visible; overflow-y: visible; }'
  beforeEach(() => {
    stop = (): void => {}
    document.head.append(style)
  })
  afterEach(() => {
    stop()
    cleanup()
    style.remove()
  })

  it('the scroll lock cancels a move that goes nowhere (the bug this works around)', () => {
    const row = openSheet()
    touch('touchstart', row, 100, 100)
    expect(touch('touchmove', row, 100, 100)).toBe(false)
  })

  it('a still or slightly drifting tap is no longer cancelled', () => {
    stop = keepTapsUnderScrollLock()
    const row = openSheet()
    touch('touchstart', row, 100, 100)
    expect(touch('touchmove', row, 100, 100)).toBe(true)
    expect(touch('touchmove', row, 103, 102)).toBe(true)
  })

  it('a real drag stays blocked, also once the finger comes back', () => {
    stop = keepTapsUnderScrollLock()
    const row = openSheet()
    touch('touchstart', row, 100, 100)
    expect(touch('touchmove', row, 100, 108)).toBe(false)
    expect(touch('touchmove', row, 100, 101)).toBe(false)
  })

  it('leaves moves alone with no sheet open', () => {
    stop = keepTapsUnderScrollLock()
    render(<button type="button">Page</button>)
    const button = screen.getByRole('button', { name: 'Page' })
    let seen = 0
    button.addEventListener('touchmove', () => seen++)
    touch('touchstart', button, 10, 10)
    touch('touchmove', button, 10, 10)
    expect(seen).toBe(1)
  })
})
