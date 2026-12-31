import { act, render, renderHook, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PhoneFrameContext,
  pickFrame,
  useCompactLayout,
  type Insets,
  type PhoneFrame
} from '@/lib/phoneFrame'
import { ScreenDetails } from '../../src/phone/ScreenDetails'
import { usePhoneFrame } from '../../src/phone/usePhoneFrame'

const at = (w: number, h: number, right = 0, left = 0): PhoneFrame =>
  pickFrame(w, h, { top: 0, right, bottom: 34, left })

/** How often the probe has been read. */
let reads = 0
/** What the fake screen's probe reads, as jsdom has no env(). */
let insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 }
/** A ResizeObserver that reports the probe only if asked for its border box, where padding shows. */
const observers = new Set<() => void>()
const insetsLand = (next: Partial<Insets>): void =>
  act(() => {
    insets = { ...insets, ...next }
    observers.forEach((cb) => cb())
  })

const size = { width: window.innerWidth, height: window.innerHeight }
function setWindow(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
}
/** The whole display, which the keyboard doesn't shrink. */
function setScreen(width: number, height: number): void {
  Object.defineProperty(window.screen, 'width', { configurable: true, value: width })
  Object.defineProperty(window.screen, 'height', { configurable: true, value: height })
}
const resize = (width: number, height: number): void =>
  act(() => {
    setWindow(width, height)
    window.dispatchEvent(new Event('resize'))
  })
/** A screen as it starts: the window and its right inset. */
function start(width: number, height: number, right = 0): void {
  setWindow(width, height)
  insets = { top: 0, right, bottom: 34, left: 0 }
}

beforeEach(() => {
  const real = window.getComputedStyle
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    if (!el.hasAttribute('data-inset-probe')) return real.call(window, el, pseudo)
    reads++
    return {
      paddingTop: `${insets.top}px`,
      paddingRight: `${insets.right}px`,
      paddingBottom: `${insets.bottom}px`,
      paddingLeft: `${insets.left}px`
    } as CSSStyleDeclaration
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private cb: () => void
      constructor(cb: () => void) {
        this.cb = cb
      }
      observe = (el: Element, options?: ResizeObserverOptions): void => {
        if (el.hasAttribute('data-inset-probe') && options?.box === 'border-box')
          observers.add(this.cb)
      }
      unobserve = (): void => undefined
      disconnect = (): void => void observers.delete(this.cb)
    }
  )
})
afterEach(() => {
  observers.clear()
  setWindow(size.width, size.height)
  document.querySelectorAll('body > :is(input, textarea, [tabindex])').forEach((el) => el.remove())
  delete (window.screen as { orientation?: unknown }).orientation
  setScreen(0, 0)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  window.api = undefined as never
})

describe('pickFrame', () => {
  it.each([
    ['Duo open', at(951, 669, 84), 'sidebar'],
    ['Duo open, turned, inset still on the right', at(669, 951, 84), 'rail'],
    ['Duo open, turned, no side inset', at(669, 951), 'sidebar'],
    ['Duo folded', at(466, 678, 84), 'rail'],
    ['iPhone', at(393, 852), 'tabs'],
    ['iPhone on its side', at(852, 393, 59, 59), 'tabs'],
    ['iPhone on its side, larger insets', at(874, 402, 62, 62), 'tabs'],
    ['Android tablet', at(800, 1280), 'sidebar']
  ])('%s', (_name, got, want) => expect(got).toBe(want))

  it('has its edges at 600 usable, 560 high and a 60 px right inset', () => {
    expect(at(600, 560)).toBe('sidebar')
    expect(at(599, 560)).toBe('tabs')
    expect(at(600, 559)).toBe('tabs')
    expect(at(700, 600, 50, 50)).toBe('sidebar')
    expect(at(700, 600, 50, 51)).toBe('tabs')
    expect(at(466, 678, 60)).toBe('rail')
    expect(at(466, 678, 59)).toBe('tabs')
    // Insets on both sides are a notch and its mirror, not a strip.
    expect(at(852, 393, 60, 59)).toBe('rail')
    expect(at(852, 393, 60, 60)).toBe('tabs')
  })
})

describe('useCompactLayout', () => {
  const compact = (platform: string, frame: PhoneFrame | null): boolean => {
    window.api = { window: { platform } } as never
    return renderHook(() => useCompactLayout(), {
      wrapper: ({ children }) => (
        <PhoneFrameContext.Provider value={frame}>{children}</PhoneFrameContext.Provider>
      )
    }).result.current
  }

  it('is compact on the phone in every frame but the sidebar, and without one', () => {
    window.api = { window: { platform: 'phone' } } as never
    expect(renderHook(() => useCompactLayout()).result.current).toBe(true)
    expect(compact('phone', 'rail')).toBe(true)
    expect(compact('phone', 'tabs')).toBe(true)
    expect(compact('phone', 'sidebar')).toBe(false)
  })

  it('is never compact on the desktop or the web', () => {
    for (const platform of ['linux', 'darwin', 'web']) expect(compact(platform, null)).toBe(false)
  })
})

describe('usePhoneFrame', () => {
  /** Every frame rendered, and how often the probe component mounted. */
  let seen: PhoneFrame[] = []
  let mounts = 0
  let shape = ''
  beforeEach(() => {
    seen = []
    mounts = 0
  })
  function Probe(): React.JSX.Element {
    const { frame, tall } = usePhoneFrame()
    shape = tall ? 'tall' : 'wide'
    seen.push(frame)
    useEffect(() => {
      mounts++
    }, [])
    return <p data-testid="frame">{frame}</p>
  }
  const shown = (): string | null => screen.getByTestId('frame').textContent

  const focus = (tag = 'input', attrs: Record<string, string> = {}): HTMLElement => {
    const el = document.createElement(tag)
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value)
    document.body.appendChild(el)
    act(() => el.focus())
    return el
  }
  const blur = (el: HTMLElement): void => act(() => el.blur())
  const wait = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))

  it.each<[string, number, number, number, PhoneFrame]>([
    ['sidebar', 951, 669, 84, 'sidebar'],
    ['rail', 466, 678, 84, 'rail'],
    ['tabs', 393, 852, 0, 'tabs']
  ])('renders the %s frame from the first render', (_n, width, height, right, frame) => {
    start(width, height, right)
    render(<Probe />)
    expect(new Set(seen)).toEqual(new Set([frame]))
  })

  it('follows a fold without remounting', () => {
    start(951, 669, 84)
    render(<Probe />)
    resize(466, 678)
    expect(shown()).toBe('rail')
    resize(951, 669)
    expect(shown()).toBe('sidebar')
    expect(mounts).toBe(1)
  })

  it('reads the insets again when they land after the resize', () => {
    start(466, 678)
    render(<Probe />)
    expect(shown()).toBe('tabs')
    insetsLand({ right: 84 })
    expect(shown()).toBe('rail')
  })

  it('follows a rotation', () => {
    start(951, 669, 84)
    render(<Probe />)
    resize(669, 951)
    expect(shown()).toBe('rail')
    insetsLand({ right: 0 })
    expect(shown()).toBe('sidebar')
  })

  it.each(['input', 'textarea'] as const)('keeps the frame when the keyboard opens (%s)', (tag) => {
    start(1280, 800)
    render(<Probe />)
    focus(tag)
    resize(1280, 420)
    insetsLand({ bottom: 0 })
    expect(shown()).toBe('sidebar')
  })

  it('takes a shorter window as it is with nothing that types focused', () => {
    start(1280, 800)
    render(<Probe />)
    focus('input', { type: 'range' })
    resize(1280, 420)
    expect(shown()).toBe('tabs')
  })

  it.each<[string, Record<string, string>]>([
    ['input', {}],
    ['input', { type: 'search' }],
    ['input', { type: 'number' }],
    ['div', { contenteditable: 'true', tabindex: '0' }],
    ['div', { contenteditable: '', tabindex: '0' }]
  ])('counts a focused %s %o as typing', (tag, attrs) => {
    start(1280, 800)
    render(<Probe />)
    expect(focus(tag, attrs)).toHaveFocus()
    resize(1280, 420)
    expect(shown()).toBe('sidebar')
  })

  // A hidden input can't take focus, so it needs no row of its own here.
  it.each<[string, Record<string, string>]>([
    ['input', { type: 'checkbox' }],
    ['input', { type: 'radio' }],
    ['input', { type: 'button' }],
    ['input', { type: 'submit' }],
    ['input', { type: 'reset' }],
    ['input', { type: 'file' }],
    ['input', { type: 'color' }],
    ['input', { type: 'image' }],
    ['input', { readonly: '' }],
    ['textarea', { readonly: '' }],
    ['div', { contenteditable: 'false', tabindex: '0' }]
  ])('does not count a focused %s %o as typing', (tag, attrs) => {
    start(1280, 800)
    render(<Probe />)
    expect(focus(tag, attrs)).toHaveFocus()
    resize(1280, 420)
    expect(shown()).toBe('tabs')
  })

  it('never swaps while the keyboard closes after focus leaves', () => {
    vi.useFakeTimers()
    start(1280, 800)
    render(<Probe />)
    const input = focus()
    resize(1280, 420)
    blur(input)
    wait(200)
    resize(1280, 800)
    wait(1000)
    expect(new Set(seen)).toEqual(new Set(['sidebar']))
  })

  it('holds while the keyboard closes, whatever lands before the full height', () => {
    vi.useFakeTimers()
    start(1280, 800)
    render(<Probe />)
    const input = focus()
    resize(1280, 420)
    insetsLand({ bottom: 0 })
    blur(input)
    // The inset comes back, then a step on the way up, both still short.
    insetsLand({ bottom: 34 })
    wait(100)
    resize(1280, 540)
    resize(1280, 800)
    wait(1000)
    expect(new Set(seen)).toEqual(new Set(['sidebar']))
  })

  it('holds nothing after leaving something that raises no keyboard', () => {
    start(1280, 800)
    render(<Probe />)
    blur(focus('input', { type: 'button' }))
    resize(1280, 420)
    expect(shown()).toBe('tabs')
  })

  it('never swaps while focus moves from one field to the next', () => {
    vi.useFakeTimers()
    start(1280, 800)
    render(<Probe />)
    const first = focus()
    resize(1280, 420)
    blur(first)
    focus()
    wait(1000)
    expect(new Set(seen)).toEqual(new Set(['sidebar']))
  })

  it('catches up once focus leaves, if the window really did get shorter', () => {
    vi.useFakeTimers()
    start(1280, 800)
    render(<Probe />)
    const input = focus()
    resize(1280, 420)
    blur(input)
    wait(1000)
    expect(shown()).toBe('tabs')
  })

  it('follows a fold made with the keyboard up, and is right once it closes', () => {
    start(466, 678, 84)
    render(<Probe />)
    focus()
    resize(466, 378)
    // Unfolded, still typing: the height is the keyboard's until it closes.
    resize(951, 369)
    resize(951, 669)
    expect(shown()).toBe('sidebar')
    // And folded again, still typing.
    resize(466, 378)
    expect(shown()).toBe('rail')
  })

  it('takes the new height when the phone is turned while typing', () => {
    start(393, 852)
    render(<Probe />)
    focus()
    // Wide enough for the sidebar, but not tall enough.
    resize(852, 393)
    expect(shown()).toBe('tabs')
  })

  it('keeps the sidebar when a tablet is turned while typing', () => {
    vi.useFakeTimers()
    start(800, 1256)
    setScreen(800, 1280)
    render(<Probe />)
    const input = focus()
    resize(800, 836)
    // Turned with the keyboard up: what's left is short, but the display isn't.
    setScreen(1280, 800)
    resize(1280, 380)
    insetsLand({ bottom: 0 })
    blur(input)
    resize(1280, 776)
    wait(1000)
    expect(new Set(seen)).toEqual(new Set(['sidebar']))
  })

  it('takes the sidebar at once when a foldable is opened while typing', () => {
    start(360, 800)
    setScreen(360, 824)
    render(<Probe />)
    focus()
    resize(360, 460)
    setScreen(673, 841)
    resize(673, 510)
    expect(shown()).toBe('sidebar')
  })

  it.each([
    ['as Android gives it, turned too', 852, 393],
    ['as iOS gives it, always upright', 393, 852]
  ])('never gives a phone turned while typing the sidebar (display %s)', (_n, w, h) => {
    vi.useFakeTimers()
    start(393, 828)
    setScreen(393, 852)
    render(<Probe />)
    const input = focus()
    resize(393, 500)
    setScreen(w, h)
    resize(852, 170)
    blur(input)
    resize(852, 393)
    wait(1000)
    expect(new Set(seen)).toEqual(new Set(['tabs']))
  })

  it('is right once the keyboard closes, if the window was only part of the display', () => {
    vi.useFakeTimers()
    start(500, 700)
    setScreen(1280, 800)
    render(<Probe />)
    const input = focus()
    resize(700, 300)
    blur(input)
    resize(700, 500)
    wait(1000)
    expect(shown()).toBe('tabs')
  })

  it('picks again when a turn swaps the side insets and nothing else changes', () => {
    const orientation = new EventTarget()
    Object.defineProperty(window.screen, 'orientation', { configurable: true, value: orientation })
    start(466, 678, 84)
    render(<Probe />)
    // Turned half way round: the strip is on the left, and the probe is the same size.
    insets = { ...insets, right: 0, left: 84 }
    act(() => void orientation.dispatchEvent(new Event('change')))
    expect(shown()).toBe('tabs')
  })

  it('is tall when the window is taller than wide, whatever the keyboard covers', () => {
    vi.useFakeTimers()
    const height = (): string => document.documentElement.style.getPropertyValue('--window-h')
    start(673, 841)
    render(<Probe />)
    expect(shape).toBe('tall')
    const input = focus()
    resize(673, 510)
    expect(shape).toBe('tall')
    expect(height()).toBe('841px')
    blur(input)
    resize(673, 841)
    wait(1000)
    resize(841, 673)
    expect([shown(), shape, height()]).toEqual(['sidebar', 'wide', '673px'])
  })

  it('knows a tablet turned while typing by its display, not by what the keyboard leaves', () => {
    start(1280, 800)
    setScreen(1280, 800)
    render(<Probe />)
    expect(shape).toBe('wide')
    focus()
    setScreen(800, 1280)
    resize(800, 700)
    expect(shape).toBe('tall')
  })

  it('takes the window as it is when it never filled the display', () => {
    const height = (): string => document.documentElement.style.getPropertyValue('--window-h')
    // Half of a tablet on its side, turned while typing into the top half of it upright.
    start(640, 800)
    setScreen(1280, 800)
    render(<Probe />)
    focus()
    setScreen(800, 1280)
    resize(800, 640)
    expect([shape, height()]).toEqual(['wide', '640px'])
  })

  it('takes the window as it is when it stops filling the display', () => {
    const height = (): string => document.documentElement.style.getPropertyValue('--window-h')
    start(1280, 800)
    setScreen(1280, 800)
    render(<Probe />)
    focus()
    resize(640, 700)
    expect(height()).toBe('700px')
  })

  it('keeps its shape while the window is nearly square', () => {
    start(700, 690)
    render(<Probe />)
    expect(shape).toBe('wide')
    resize(700, 715)
    expect(shape).toBe('wide')
    resize(700, 745)
    expect(shape).toBe('tall')
    resize(700, 690)
    expect(shape).toBe('tall')
    resize(700, 660)
    expect(shape).toBe('wide')
  })

  it.each<[string, number[], number[][], string]>([
    ['turned on its side', [791, 820], [[820, 791]], 'wide'],
    ['turned upright', [820, 791], [[791, 820]], 'tall'],
    ['unfolded', [412, 915], [[820, 791]], 'wide'],
    // prettier-ignore
    ['turned on its side, width first', [791, 820], [[820, 820], [820, 791]], 'wide'],
    // prettier-ignore
    ['turned on its side, height first', [791, 820], [[791, 791], [820, 791]], 'wide'],
    // prettier-ignore
    ['turned upright, width first', [820, 791], [[791, 791], [791, 820]], 'tall'],
    // prettier-ignore
    ['turned upright, height first', [820, 791], [[820, 820], [791, 820]], 'tall'],
    // prettier-ignore
    ['unfolded, width first', [412, 915], [[820, 915], [820, 791]], 'wide']
  ])('takes the new shape of a nearly square foldable %s', (_n, from, steps, want) => {
    vi.useFakeTimers()
    start(from[0], from[1])
    render(<Probe />)
    wait(5000)
    for (const [width, height] of steps) {
      resize(width, height)
      wait(100)
    }
    expect(shape).toBe(want)
    wait(5000)
    expect(shape).toBe(want)
    // And back, now that it has settled.
    resize(from[0], from[1])
    expect(shape).toBe(from[1] > from[0] ? 'tall' : 'wide')
  })

  it('takes the shape of a nearly square foldable turned and at once turned back', () => {
    vi.useFakeTimers()
    start(791, 820)
    render(<Probe />)
    wait(5000)
    resize(820, 791)
    wait(100)
    resize(791, 820)
    wait(5000)
    expect(shape).toBe('tall')
  })

  it('keeps its shape as a divider is dragged slowly past square', () => {
    vi.useFakeTimers()
    start(700, 690)
    render(<Probe />)
    for (const height of [700, 710, 720]) {
      wait(2000)
      resize(700, height)
    }
    expect(shape).toBe('wide')
  })

  it('takes the shape of the window, not of the display, once a turn made while typing is over', () => {
    vi.useFakeTimers()
    start(820, 740)
    setScreen(820, 791)
    render(<Probe />)
    const input = focus()
    // Upright the display is taller than wide, but the window, less its bars, isn't.
    setScreen(791, 820)
    resize(791, 400)
    wait(5000)
    blur(input)
    resize(791, 770)
    wait(5000)
    expect(shape).toBe('wide')
  })

  it.each([
    ['upright to its side', [800, 1111], [1280, 300], 'wide'],
    ['its side to upright', [1280, 631], [800, 700], 'tall']
  ])('keeps the sidebar in a tablet browser turned while typing, %s', (_n, from, to, want) => {
    // Tabs, toolbar and the system's bars take 169 px.
    start(from[0], from[1])
    setScreen(800, 1280)
    render(<Probe />)
    focus()
    resize(to[0], to[1])
    expect([shown(), shape]).toEqual(['sidebar', want])
  })

  it('stops watching when it goes', () => {
    vi.useFakeTimers()
    const orientation = new EventTarget()
    Object.defineProperty(window.screen, 'orientation', { configurable: true, value: orientation })
    start(951, 669, 84)
    const { unmount } = render(<Probe />)
    expect(observers.size).toBe(1)
    // Unmounted with a look still waiting for the keyboard to close.
    blur(focus())
    unmount()
    expect(observers.size).toBe(0)
    reads = 0
    wait(1000)
    expect(reads).toBe(0)
    resize(393, 852)
    expect(reads).toBe(0)
    act(() => void orientation.dispatchEvent(new Event('change')))
    expect(reads).toBe(0)
    blur(focus())
    wait(1000)
    expect(reads).toBe(0)
  })
})

describe('screen details', () => {
  it('shows the insets and the frame they give', () => {
    start(466, 678, 84)
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    render(<ScreenDetails />)
    expect(screen.getByText('Insets: 0 84 34 0 (t r b l)')).toBeInTheDocument()
    expect(screen.getByText('Frame: rail')).toBeInTheDocument()
  })

  it('shows the frame the app is in, as it changes', () => {
    start(466, 678, 84)
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const details = (frame: PhoneFrame): React.JSX.Element => (
      <PhoneFrameContext.Provider value={frame}>
        <ScreenDetails />
      </PhoneFrameContext.Provider>
    )
    const { rerender } = render(details('sidebar'))
    expect(screen.getByText('Frame: sidebar')).toBeInTheDocument()
    rerender(details('tabs'))
    expect(screen.getByText('Frame: tabs')).toBeInTheDocument()
  })
})
