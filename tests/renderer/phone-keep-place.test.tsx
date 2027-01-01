import { act, render, screen } from '@testing-library/react'
import { useLayoutEffect, useRef } from 'react'
import { useKeepPlace } from '../../src/phone/useKeepPlace'

/**
 * A list laid out by arithmetic, as jsdom lays out nothing: `columns` and `rowHeight` are what a
 * fold changes, and the page scrolls no further than the list's end.
 */
const VIEW = 600
const layout = { width: 667, columns: 5, rowHeight: 200, pinned: 0 }
let scrollTop = 0
const observers = new Set<() => void>()

/** The cards of the long list that take up room. Read once a render: jsdom is slow to ask. */
let laidOut: Map<Element, number> | null = null
const cards = (): Map<Element, number> =>
  (laidOut ??= new Map(
    [...document.querySelectorAll('main [data-long] li:not([hidden])')].map((li, i) => [li, i])
  ))
/** The dashboard's one row of tiles above the long list, where a test has it. */
const rowAbove = (): number => (document.querySelector('[data-row]') ? layout.rowHeight : 0)
const listHeight = (): number =>
  rowAbove() + Math.ceil(cards().size / layout.columns) * layout.rowHeight
const box = (top: number, height: number): DOMRect =>
  ({ top, height, bottom: top + height }) as DOMRect

/** Frames run by hand, on the fake clock. */
const frames = (ms = 3000): void => act(() => void vi.advanceTimersByTime(ms))

function scrollTo(top: number): void {
  const main = screen.getByRole('main')
  main.scrollTop = top
  main.dispatchEvent(new Event('scroll'))
  frames(250)
}

/** The window's new shape: the layout changes first, then the page is told. */
function fold(to: Partial<typeof layout>): void {
  Object.assign(layout, to)
  act(() => observers.forEach((cb) => cb()))
}

/** The first card at least half in view, and how far its top is from the top of the page. */
function topCard(): string {
  const first = [...cards().keys()].find((li) => {
    const r = li.getBoundingClientRect()
    return r.top + r.height / 2 > layout.pinned
  })!
  return `${first.textContent} at ${first.getBoundingClientRect().top - layout.pinned}`
}

/** What the shell calls as the scanner opens. */
let leave = (): void => {}

function List({
  items,
  keyed = true,
  view = 'grid',
  page = 'sets',
  hides = () => false,
  row = false,
  column = false,
  away = false
}: {
  items: number[]
  keyed?: boolean
  /** Another view mounts every row anew, as the grid and list of sets do. */
  view?: string
  page?: string
  /** Cards kept mounted but hidden, as Bulk add's search does. */
  hides?: (i: number) => boolean
  /** A row of five tiles first, with five more in rows of no height. */
  row?: boolean
  /** A list first that stays in view in a wide page, and sits at the top of a narrow one. */
  column?: boolean
  /** The scanner is open over the page. */
  away?: boolean
}): React.JSX.Element {
  const main = useRef<HTMLElement>(null)
  useLayoutEffect(() => void (laidOut = null))
  const leaves = useKeepPlace(main, page, away)
  useLayoutEffect(() => void (leave = leaves))
  return (
    <main ref={main}>
      {layout.pinned > 0 && <div data-page-header data-pinned />}
      <ul hidden />
      {column && (
        <div data-keep-place="off">
          <ul data-column>
            <li>added</li>
          </ul>
        </div>
      )}
      {row && (
        <ul data-row>
          {range(10).map((i) => (
            <li key={i} data-flat={i >= 5 || undefined} />
          ))}
        </ul>
      )}
      <ul data-long hidden={away}>
        {items.map((i) => (
          <li key={`${view}${i}`} hidden={hides(i)}>
            {keyed ? <button data-nav-key={i}>{i}</button> : i}
          </li>
        ))}
      </ul>
    </main>
  )
}
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i)

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(layout, { width: 667, columns: 5, rowHeight: 200, pinned: 0 })
  scrollTop = 0
  laidOut = null
  observers.clear()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private cb: () => void) {}
      observe = (): void => void observers.add(this.cb)
      disconnect = (): void => void observers.delete(this.cb)
    }
  )
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => layout.width)
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(listHeight)
  vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(() =>
    // Clamped as a browser does.
    Math.max(0, Math.min(scrollTop, listHeight() - VIEW))
  )
  vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation((top) => {
    scrollTop = Math.max(0, Math.min(top, listHeight() - VIEW))
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.tagName === 'MAIN') return box(0, VIEW)
    // The top of the page's content.
    const start = -document.querySelector('main')!.scrollTop
    const { row, long } = this.dataset
    if (row !== undefined || this.parentElement?.dataset.row !== undefined)
      return this.dataset.flat ? box(start + layout.rowHeight, 0) : box(start, layout.rowHeight)
    if (this.closest('[data-column]')) return box(layout.columns === 5 ? 16 : start, 40)
    if (long !== undefined) return box(start + rowAbove(), listHeight() - rowAbove())
    if (this.dataset.pinned !== undefined) return box(0, layout.pinned)
    const i = cards().get(this)
    if (i === undefined) return box(0, 0)
    const top = rowAbove() + Math.floor(i / layout.columns) * layout.rowHeight
    return box(start + top, layout.rowHeight)
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const FOLDED = { width: 382, columns: 3, rowHeight: 260 }
const OPEN = { width: 667, columns: 5, rowHeight: 200 }

describe('folding in a long list', () => {
  it('keeps the first card in view at the top, there and back again', () => {
    render(<List items={range(300)} />)
    scrollTo(4000)
    expect(topCard()).toBe('100 at 0')
    fold(FOLDED)
    // At once, before the page is painted: card 100 is in the 34th row of three (99 to 101).
    expect(topCard()).toBe('99 at 0')
    frames()
    // Card 100 is still the one held, not the first of its new row, so no drift.
    for (let i = 0; i < 4; i++) {
      fold(OPEN)
      frames()
      expect(topCard()).toBe('100 at 0')
      fold(FOLDED)
      frames()
    }
  })

  it('keeps how far down the card had scrolled, in proportion', () => {
    render(<List items={range(300)} />)
    scrollTo(4050)
    fold({ ...FOLDED, columns: 5, rowHeight: 400 })
    expect(topCard()).toBe('100 at -100')
  })

  it('works for rows with nothing to name them by', () => {
    render(<List items={range(300)} keyed={false} />)
    scrollTo(4000)
    fold({ ...FOLDED, columns: 5 })
    expect(topCard()).toBe('100 at 0')
  })

  it('puts the card under the pinned search row, not behind it', () => {
    layout.pinned = 80
    render(<List items={range(300)} />)
    scrollTo(3920)
    expect(topCard()).toBe('100 at 0')
    fold(FOLDED)
    expect(topCard()).toBe('99 at 0')
  })

  it('keeps the last cards in view at the end of the list', () => {
    render(<List items={range(300)} />)
    scrollTo(1e6)
    expect(topCard()).toBe('285 at 0')
    fold(FOLDED)
    frames()
    expect(topCard()).toBe('285 at 0')
    fold(OPEN)
    frames()
    expect(topCard()).toBe('285 at 0')
  })

  it('waits for a card the list has not reached again', () => {
    const view = render(<List items={range(300)} />)
    scrollTo(4000)
    act(() => view.rerender(<List items={range(45)} />))
    fold(FOLDED)
    frames(100)
    // At the end meanwhile, which is what makes a chunked list grow.
    expect(screen.getByRole('main').scrollTop).toBe(listHeight() - VIEW)
    act(() => view.rerender(<List items={range(300)} />))
    frames(100)
    expect(topCard()).toBe('99 at 0')
  })

  it('goes back to the same offset when the card never comes', () => {
    const view = render(<List items={range(300)} />)
    scrollTo(1000)
    act(() => view.rerender(<List items={range(300).map((i) => i + 1000)} />))
    fold(FOLDED)
    frames()
    expect(screen.getByRole('main').scrollTop).toBe(1000)
  })

  it('holds what is in view after the list changes order, not where the old card went', async () => {
    const view = render(<List items={range(300)} />)
    scrollTo(4000)
    await act(async () => view.rerender(<List items={range(300).reverse()} />))
    frames(200)
    expect(topCard()).toBe('199 at 0')
    fold({ ...FOLDED, columns: 5 })
    expect(topCard()).toBe('199 at 0')
  })

  it('finds its row again when the fold mounts every row anew', () => {
    const view = render(<List items={range(300)} />)
    scrollTo(4000)
    fold({ width: 382, columns: 1, rowHeight: 70 })
    act(() => view.rerender(<List items={range(300)} view="list" />))
    frames()
    expect(topCard()).toBe('100 at 0')
    fold(OPEN)
    act(() => view.rerender(<List items={range(300)} view="grid" />))
    frames()
    expect(topCard()).toBe('100 at 0')
  })

  it('leaves the offset alone when rows mounted anew have no key', () => {
    const view = render(<List items={range(300)} keyed={false} />)
    scrollTo(4000)
    fold({ width: 382, columns: 1, rowHeight: 70 })
    act(() => view.rerender(<List items={range(300)} keyed={false} view="list" />))
    // The next frame, not after a wait at the end of the list.
    frames(20)
    expect(screen.getByRole('main').scrollTop).toBe(4000)
    frames()
    expect(screen.getByRole('main').scrollTop).toBe(4000)
  })

  describe('behind the scanner', () => {
    const items = range(300)
    /** Opens the scanner over the list, which leaves nothing to scroll, and closes it again. */
    function scan(
      meanwhile: () => void = () => {},
      after: Parameters<typeof List>[0] = { items },
      held = true
    ): string {
      const view = render(<List items={items} />)
      if (!held) document.querySelector('[data-long]')!.setAttribute('data-keep-place', 'off')
      scrollTo(4080)
      const top = topCard()
      act(() => leave())
      act(() => view.rerender(<List items={items} away />))
      screen.getByRole('main').scrollTop = 0
      meanwhile()
      act(() => view.rerender(<List {...after} />))
      return top
    }

    it.each([
      ['a list', true],
      ['nothing to hold it by', false]
    ])('comes back to the same offset, with %s', (_name, held) => {
      const top = scan(undefined, undefined, held)
      expect(screen.getByRole('main').scrollTop).toBe(4080)
      expect(topCard()).toBe(top)
    })

    it('comes back to the same card when folded there', () => {
      scan(() => fold(FOLDED))
      frames()
      // Card 100's row of three starts at 99, as far off the top as before in proportion.
      expect(topCard()).toBe('99 at -104')
      // Unfolded again, it's still that card.
      fold(OPEN)
      frames()
      expect(topCard()).toBe('100 at -80')
    })

    it('starts another page at its top', () => {
      scan(() => fold(FOLDED), { items, page: 'pkm' })
      frames()
      expect(screen.getByRole('main').scrollTop).toBe(0)
    })
  })

  it('drops the place when the page changes', () => {
    const view = render(<List items={range(300)} />)
    scrollTo(4000)
    fold(FOLDED)
    act(() => view.rerender(<List items={range(300).map((i) => i + 1000)} page="wishlist" />))
    const main = screen.getByRole('main')
    main.scrollTop = 0
    frames()
    expect(main.scrollTop).toBe(0)
    // Nor does the next fold bring it back.
    fold(OPEN)
    frames()
    expect(main.scrollTop).toBe(0)
  })

  it('a page changed while waiting for a card is not left at its end', () => {
    const view = render(<List items={range(300)} />)
    scrollTo(1000)
    const others = range(300).map((i) => i + 1000)
    act(() => view.rerender(<List items={others} />))
    fold(FOLDED)
    expect(screen.getByRole('main').scrollTop).toBe(listHeight() - VIEW)
    act(() => view.rerender(<List items={others} page="pkm" />))
    expect(screen.getByRole('main').scrollTop).toBe(1000)
  })

  it('a fold mid-scroll holds a card from that scroll', () => {
    render(<List items={range(300)} />)
    scrollTo(1000)
    const main = screen.getByRole('main')
    // Never still for as long as the scroll takes.
    for (let top = 1000; top <= 6000; top += 200) {
      main.scrollTop = top
      main.dispatchEvent(new Event('scroll'))
      frames(50)
    }
    fold(FOLDED)
    // Within a few frames of card 150, and nowhere near card 25.
    expect(parseInt(topCard())).toBeGreaterThan(125)
  })

  it.each(['touchstart', 'touchmove', 'wheel'])(
    'a %s while waiting for a card puts the page back where it was',
    (type) => {
      const view = render(<List items={range(300)} />)
      scrollTo(1000)
      act(() => view.rerender(<List items={range(300).map((i) => i + 1000)} />))
      fold(FOLDED)
      const main = screen.getByRole('main')
      expect(main.scrollTop).toBe(listHeight() - VIEW)
      main.dispatchEvent(new Event(type))
      expect(main.scrollTop).toBe(1000)
      frames()
      expect(main.scrollTop).toBe(1000)
    }
  )

  it('passes over tiles in rows of no height, for the next list', () => {
    render(<List items={range(300)} row />)
    // A quarter of the row of tiles still shows, over the long list's first cards.
    scrollTo(150)
    expect(topCard()).toBe('0 at 50')
    fold(FOLDED)
    frames()
    expect(topCard()).toBe('0 at 65')
    fold(OPEN)
    frames()
    expect(topCard()).toBe('0 at 50')
  })

  it('passes over a list that stays put beside the page', () => {
    render(<List items={range(300)} column />)
    scrollTo(4000)
    fold(FOLDED)
    frames()
    expect(topCard()).toBe('99 at 0')
    fold(OPEN)
    frames()
    expect(topCard()).toBe('100 at 0')
  })

  it.each([
    ['most', (i: number) => i % 7 !== 0],
    ['a few', (i: number) => i % 7 === 0],
    ['the first half', (i: number) => i < 150]
  ])('finds the card at the top with %s of them hidden', (_name, hides) => {
    render(<List items={range(600)} hides={hides} />)
    scrollTo(1000)
    const card = screen.getByText(parseInt(topCard())).closest('li')!
    fold(FOLDED)
    frames()
    // The very card, wherever in its row it now is.
    expect(card.getBoundingClientRect().top).toBe(0)
  })

  it('leaves the page where it is while the card held is hidden', () => {
    layout.pinned = 80
    const view = render(<List items={range(300)} />)
    scrollTo(3920)
    fold({ ...FOLDED, columns: 5 })
    const at = screen.getByRole('main').scrollTop
    act(() => view.rerender(<List items={range(300)} hides={(i) => i === 100} />))
    frames()
    expect(screen.getByRole('main').scrollTop).toBe(at)
  })

  it('notes new places again once the card held has been hidden', () => {
    const view = render(<List items={range(300)} />)
    scrollTo(4000)
    fold(FOLDED)
    act(() => view.rerender(<List items={range(300)} hides={(i) => i === 100} />))
    frames()
    scrollTo(5200)
    const card = screen.getByText(parseInt(topCard())).closest('li')!
    fold(OPEN)
    frames()
    // The card scrolled to, not the hidden one.
    expect(card.getBoundingClientRect().top).toBe(0)
  })

  it('stays at the top of a page', () => {
    render(<List items={range(300)} />)
    scrollTo(400)
    scrollTo(0)
    fold(FOLDED)
    frames()
    expect(screen.getByRole('main').scrollTop).toBe(0)
  })

  it('lets go as soon as a finger scrolls', () => {
    render(<List items={range(300)} />)
    scrollTo(4000)
    fold(FOLDED)
    const main = screen.getByRole('main')
    main.dispatchEvent(new Event('touchstart'))
    main.scrollTop = 5200
    main.dispatchEvent(new Event('scroll'))
    frames()
    expect(main.scrollTop).toBe(5200)
    // And the next fold holds the card scrolled to.
    fold(OPEN)
    expect(topCard()).toBe('60 at 0')
  })
})
