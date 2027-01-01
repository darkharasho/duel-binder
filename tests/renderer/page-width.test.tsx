import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { compile } from '@tailwindcss/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeckDetail } from '@shared/decks/types'
import type { BinderCard, CardRow } from '@shared/types'
import { AppShell } from '@/components/AppShell'
import { BinderGrid } from '@/features/binders/BinderGrid'
import { DeckPage } from '@/features/decks/DeckPage'
import { GameProvider } from '@/lib/game'
import { useFilterPanel } from '@/lib/useFilterPanel'
import { PageAreaContext, usePageWide } from '@/lib/usePageWide'
import { createMockApi, renderWithProviders } from './mockApi'

/** The width every box but `<main>` measures, and a fake ResizeObserver that reports changes. */
let area = 0
/** `<main>`'s own width, set apart so a shell that measured it would be caught. */
let mainWidth: number | null = null
const observers = new Set<() => void>()
const resizeTo = (width: number): void =>
  act(() => {
    area = width
    observers.forEach((cb) => cb())
  })

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private cb: () => void
      constructor(cb: () => void) {
        this.cb = cb
      }
      observe = (): void => void observers.add(this.cb)
      unobserve = (): void => undefined
      disconnect = (): void => void observers.delete(this.cb)
    }
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const width = this.tagName === 'MAIN' ? (mainWidth ?? area) : area
    return { width, height: 0, top: 0, left: 0, right: width, bottom: 0 } as DOMRect
  })
})
afterEach(() => {
  observers.clear()
  mainWidth = null
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function Probe({ asked }: { asked: number }): React.JSX.Element {
  return <p data-testid="probe">{usePageWide(asked) ? 'wide' : 'narrow'}</p>
}
const isWide = (): boolean => screen.getByTestId('probe').textContent === 'wide'

function wideAt({ area: width, asked }: { area: number; asked: number }): boolean {
  area = width
  const { unmount } = render(
    <PageAreaContext.Provider value={document.createElement('div')}>
      <Probe asked={asked} />
    </PageAreaContext.Provider>
  )
  const wide = isWide()
  unmount()
  return wide
}

describe('usePageWide', () => {
  it('is wide from the window width less the sidebar', () => {
    expect(wideAt({ area: 824, asked: 1024 })).toBe(true)
    expect(wideAt({ area: 823, asked: 1024 })).toBe(false)
  })

  it('a 667 px page is wide for a 768 px rule but not a 1024 px one', () => {
    expect(wideAt({ area: 667, asked: 768 })).toBe(true)
    expect(wideAt({ area: 667, asked: 1024 })).toBe(false)
  })

  it('follows the page area as it is resized, and stops watching when it goes', () => {
    area = 500
    const { unmount } = render(
      <PageAreaContext.Provider value={document.createElement('div')}>
        <Probe asked={768} />
      </PageAreaContext.Provider>
    )
    expect(isWide()).toBe(false)
    resizeTo(568)
    expect(isWide()).toBe(true)
    resizeTo(567)
    expect(isWide()).toBe(false)
    unmount()
    expect(observers.size).toBe(0)
  })

  it('goes by the width the area is marked with, while the scanner fills it', () => {
    area = 951
    const box = document.createElement('div')
    box.dataset.pageWidth = '667'
    render(
      <PageAreaContext.Provider value={box}>
        <Probe asked={1024} />
      </PageAreaContext.Provider>
    )
    expect(isWide()).toBe(false)
    delete box.dataset.pageWidth
    resizeTo(951)
    expect(isWide()).toBe(true)
  })

  it('asks the window when there is no page area', () => {
    const asked = vi
      .spyOn(window, 'matchMedia')
      .mockImplementation((q) => ({ matches: q === '(min-width: 1024px)' }) as MediaQueryList)
    const { rerender } = render(<Probe asked={1024} />)
    expect(isWide()).toBe(true)
    rerender(<Probe asked={768} />)
    expect(isWide()).toBe(false)
    expect(asked).toHaveBeenCalledWith('(min-width: 768px)')
  })
})

describe('open filters when the page widens or narrows', () => {
  const filters = (platform: string, active = true) => {
    window.api = { window: { platform } } as never
    const box = document.createElement('div')
    return renderHook((on: boolean) => useFilterPanel(on), {
      initialProps: active,
      wrapper: ({ children }) => (
        <PageAreaContext.Provider value={box}>{children}</PageAreaContext.Provider>
      )
    }).result
  }
  afterEach(() => {
    window.api = undefined as never
  })

  it('stay open on the phone, both ways', () => {
    area = 600
    const panel = filters('phone')
    act(() => panel.current.setOpen(true))
    resizeTo(1080)
    expect(panel.current).toMatchObject({ wide: true, open: true })
    resizeTo(600)
    expect(panel.current).toMatchObject({ wide: false, open: true })
  })

  it('stay closed once closed on the other side', () => {
    area = 1080
    const panel = filters('phone')
    act(() => panel.current.setOpen(true))
    resizeTo(600)
    act(() => panel.current.setOpen(false))
    resizeTo(1080)
    expect(panel.current.open).toBe(false)
  })

  it('closed in an open set, stay closed on the list behind it', () => {
    area = 600
    const list = filters('phone')
    act(() => list.current.setOpen(true))
    resizeTo(1080)
    const set = filters('phone')
    expect(set.current.open).toBe(true)
    act(() => set.current.setOpen(false))
    expect(list.current.open).toBe(false)
    // Opened again there, they're still carried back upright.
    act(() => set.current.setOpen(true))
    resizeTo(600)
    expect(list.current).toMatchObject({ wide: false, open: true })
  })

  it('a sheet opened and closed leaves the side panel as it was', () => {
    localStorage.setItem('filters.panelOpen', 'open')
    area = 600
    const panel = filters('phone')
    expect(panel.current.open).toBe(false)
    act(() => panel.current.setOpen(true))
    act(() => panel.current.setOpen(false))
    resizeTo(1080)
    expect(panel.current.open).toBe(true)
  })

  it('open no sheet for a page that is hidden', () => {
    area = 1080
    localStorage.setItem('filters.panelOpen', 'open')
    const panel = filters('phone', false)
    resizeTo(600)
    expect(panel.current.open).toBe(false)
  })

  it('open no sheet over a card', () => {
    area = 1080
    localStorage.setItem('filters.panelOpen', 'open')
    const panel = filters('phone')
    const card = document.body.appendChild(document.createElement('div'))
    card.setAttribute('role', 'dialog')
    card.dataset.state = 'open'
    resizeTo(600)
    card.remove()
    expect(panel.current.open).toBe(false)
    resizeTo(1080)
    expect(panel.current.open).toBe(true)
  })

  it.each(['web', 'linux'])('are kept apart elsewhere (%s)', (platform) => {
    area = 600
    const panel = filters(platform)
    act(() => panel.current.setOpen(true))
    resizeTo(1080)
    expect(panel.current.open).toBe(false)
    resizeTo(600)
    expect(panel.current.open).toBe(true)
    resizeTo(1080)
    act(() => panel.current.setOpen(true))
    resizeTo(600)
    act(() => panel.current.setOpen(false))
    resizeTo(1080)
    expect(panel.current.open).toBe(true)
  })
})

describe('the page area', () => {
  it('is the box around main in the desktop shell, not main itself', async () => {
    area = 824
    // The window alone would say narrow, and so would main.
    mainWidth = 500
    renderWithProviders(
      <GameProvider>
        <AppShell page="collection" onNavigate={() => {}} onAddCard={() => {}}>
          <Probe asked={1024} />
        </AppShell>
      </GameProvider>,
      { api: createMockApi() }
    )
    expect(await screen.findByTestId('probe')).toHaveTextContent('wide')
    const main = screen.getByRole('main')
    expect(main.parentElement).toHaveClass('@container/page')
    expect(main).not.toHaveClass('@container/page')
    resizeTo(823)
    expect(isWide()).toBe(false)
  })
})

/** Renders inside a page area `width` wide. */
function inArea(width: number): (p: { children: React.ReactNode }) => React.JSX.Element {
  area = width
  const box = document.createElement('div')
  return function Area({ children }: { children: React.ReactNode }) {
    return <PageAreaContext.Provider value={box}>{children}</PageAreaContext.Provider>
  }
}

describe('the widths pages ask for', () => {
  const slots = Array.from({ length: 20 }, (_, i): BinderCard => {
    const card = { id: i, name: `Card ${i}`, type: 'Normal Monster', frameType: 'normal' }
    return {
      key: `art:${i}`,
      level: 'art',
      card: card as CardRow,
      imageId: i + 1,
      printing: null,
      photoPrintingId: i + 1,
      printingScan: false,
      owned: 1,
      added: false,
      price: null
    }
  })

  it.each([
    [567, 'true'],
    [568, 'false']
  ])('a binder at %d px shows a single page: %s', (width, single) => {
    const Area = inArea(width)
    renderWithProviders(
      <Area>
        <BinderGrid uid="b1" cards={slots} onOpen={() => {}} />
      </Area>
    )
    expect(screen.getByRole('list', { name: 'Binder cards' })).toHaveAttribute(
      'data-single',
      single
    )
  })

  it.each([
    [536, 'true'],
    [667, 'true'],
    [979, 'true'],
    [980, 'false']
  ])('a binder at %d px in the phone app shows a single page: %s', async (width, single) => {
    const Area = inArea(width)
    renderWithProviders(
      <Area>
        <BinderGrid uid="b1" cards={slots} onOpen={() => {}} onRemove={() => {}} />
      </Area>,
      { api: createMockApi({ window: { platform: 'phone' } }) }
    )
    expect(screen.getByRole('list', { name: 'Binder cards' })).toHaveAttribute(
      'data-single',
      single
    )
    // No room for a heart as well as the remove button on a single page's pockets.
    const hearts = screen.queryAllByRole('button', { name: /^Want / })
    expect(hearts).toHaveLength(single === 'true' ? 0 : 18)
    expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(
      single === 'true' ? 9 : 18
    )
  })

  it.each([
    [823, false],
    [824, true]
  ])('at %d px the filters sit beside the page: %s', (width, wide) => {
    const { result } = renderHook(() => useFilterPanel(), { wrapper: inArea(width) })
    expect(result.current.wide).toBe(wide)
  })

  it.each([
    [823, true],
    [824, false]
  ])('at %d px a deck opens its missing cards in a sheet: %s', async (width, sheet) => {
    const Area = inArea(width)
    const deck: DeckDetail = {
      uid: 'd1',
      game: 'ygo',
      format: 'advanced',
      name: 'Dragons',
      private: false,
      coverImageId: null,
      cards: [{ section: 'main', card: 1, qty: 3 }],
      notes: '',
      lastSeen: null,
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
      cover: null,
      cardFacts: {},
      printingArt: {}
    }
    renderWithProviders(
      <Area>
        <DeckPage uid="d1" onBack={() => {}} />
      </Area>,
      { api: createMockApi({ decks: { get: vi.fn(async () => deck) } }) }
    )
    await userEvent.click(await screen.findByRole('button', { name: /^Missing \d|^Missing \$/ }))
    expect(screen.queryByRole('dialog', { name: 'Add cards' }) !== null).toBe(sheet)
    expect(screen.getByRole('list', { name: 'Missing cards' })).toBeInTheDocument()
  })
})

describe('the page variants', () => {
  const root = join(__dirname, '../../src/renderer/src')
  const build = async (classes: string[]): Promise<string> => {
    const css = readFileSync(join(root, 'index.css'), 'utf8')
    const tw = await compile(css, { base: root, onDependency: () => {} })
    return tw.build(classes).replace(/\s+/g, ' ')
  }

  it('ask the page container at the sidebar-less widths', async () => {
    const queries = {
      'page-sm': 'page (width < 568px)',
      'page-lg': 'page (width >= 824px)',
      'page-xl': 'page (width >= 1080px)',
      'not-page-sm': 'page not (width < 568px)',
      'not-page-lg': 'page not (width >= 824px)',
      '@min-[900px]/page': 'page (width >= 900px)'
    }
    for (const [variant, query] of Object.entries(queries))
      expect(await build([`${variant}:block`])).toContain(`@container ${query} { .`)
  })

  it('come after the plain classes, with page-xl over page-lg', async () => {
    const css = await build(['page-xl:p-6', 'page-lg:p-5', 'page-sm:p-4', 'p-8'])
    const at = ['.p-8 ', 'page-sm', 'page-lg', 'page-xl'].map((c) => css.indexOf(c))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })
})
