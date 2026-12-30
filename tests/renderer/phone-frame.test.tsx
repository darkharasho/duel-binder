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
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) =>
    el.hasAttribute('data-inset-probe')
      ? ({
          paddingTop: `${insets.top}px`,
          paddingRight: `${insets.right}px`,
          paddingBottom: `${insets.bottom}px`,
          paddingLeft: `${insets.left}px`
        } as CSSStyleDeclaration)
      : real.call(window, el, pseudo)
  )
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
  document.querySelectorAll('body > input, body > textarea').forEach((el) => el.remove())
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
  beforeEach(() => {
    seen = []
    mounts = 0
  })
  function Probe(): React.JSX.Element {
    const frame = usePhoneFrame()
    seen.push(frame)
    useEffect(() => {
      mounts++
    }, [])
    return <p data-testid="frame">{frame}</p>
  }
  const shown = (): string | null => screen.getByTestId('frame').textContent

  const focus = (tag: 'input' | 'textarea' = 'input', type?: string): HTMLElement => {
    const el = document.createElement(tag)
    if (type) el.setAttribute('type', type)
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
    focus('input', 'range')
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

  it('stops watching when it goes', () => {
    start(951, 669, 84)
    const { unmount } = render(<Probe />)
    expect(observers.size).toBe(1)
    unmount()
    expect(observers.size).toBe(0)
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
})
