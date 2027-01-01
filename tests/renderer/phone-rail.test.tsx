import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useState } from 'react'
import { toast } from 'sonner'
import { GAMES, type GameId } from '@shared/games'
import { GamePill } from '@/components/GameSwitch'
import type { Page } from '@/components/AppShell'
import { PageHeader, PageTitle } from '@/components/PageHeader'
import { GameProvider } from '@/lib/game'
import { PhoneFrameContext, type PhoneFrame } from '@/lib/phoneFrame'
import type { GradedCopy } from '@shared/graded'
import type { DataChannel } from '../../src/main/ipc/dataHandlers'
import { App } from '../../src/phone/App'
import type { PhoneStore } from '../../src/phone/data/store'
import { Rail } from '../../src/phone/nav/Rail'
import { withGameAccess } from '../fixtures/ownerOnlyGame'
import { createMockApi, renderWithProviders } from './mockApi'
import { fakeStore, installPhoneApi, json, setOnline, stubFetch } from './phoneFakes'
import { setPhoneFrame } from './phoneFrameFakes'
import { fakeEngine, stubCamera, stubVideo } from './scanFakes'
import { metalRaidersChecklist } from './setFixtures'

withGameAccess('mtg', 'testers')
withGameAccess('op', 'testers')

const ALL_GAMES: GameId[] = ['ygo', 'pkm', 'op', 'mtg', 'rush']
const ICONS = [
  'Dashboard',
  'Collection',
  'Binders',
  'Decks',
  'Wishlist',
  'Sets',
  'Browse',
  'Friends',
  'Settings'
]

const slab: GradedCopy = {
  uid: 'g1',
  game: 'ygo',
  pkey: 'a',
  company: 'PSA',
  grade: '9',
  label: '',
  cert: '1234567',
  subgrades: '',
  value: 40,
  paid: null,
  notes: '',
  card: {
    id: 101,
    name: 'Dark Magician',
    type: 'Normal Monster',
    frameType: 'normal',
    race: 'Spellcaster',
    attribute: 'DARK',
    level: 7,
    linkval: null,
    atk: 2500,
    def: 2100,
    archetype: null,
    desc: 'A wizard.',
    tcgplayerPrice: 1
  },
  printing: {
    id: 1,
    cardId: 101,
    setName: 'Legend of Blue Eyes',
    setCode: 'LOB-EN005',
    setRarity: 'Ultra Rare',
    setRarityCode: '(UR)',
    language: 'en',
    setPrice: 10,
    missingFromApi: false
  },
  imageId: 101,
  folderUid: null,
  printingScan: true,
  rawPrice: 10,
  market: null,
  createdAt: '2026-01-01T00:00:00Z'
}

const nav = (): HTMLElement => screen.getByRole('navigation', { name: 'Main' })
const icon = (name: string): HTMLElement => within(nav()).getByRole('button', { name })
const names = (): (string | null)[] =>
  within(nav())
    .getAllByRole('button')
    .map((b) => b.getAttribute('aria-label'))
const current = (): (string | null)[] =>
  within(nav())
    .getAllByRole('button')
    .filter((b) => b.getAttribute('aria-current') === 'page')
    .map((b) => b.getAttribute('aria-label'))

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.api = undefined as never
})

/** The rail alone, on `page`. */
async function renderRail({
  page = 'dashboard',
  requests = 0,
  game = 'ygo'
}: { page?: Page; requests?: number; game?: GameId } = {}): Promise<ReturnType<typeof vi.fn>> {
  const onNavigate = vi.fn()
  renderWithProviders(
    <GameProvider>
      <Rail page={page} onNavigate={onNavigate} onReturn={() => {}} requests={requests} />
    </GameProvider>,
    {
      api: createMockApi({
        window: { platform: 'phone' },
        games: { available: async () => [game], active: async () => game }
      })
    }
  )
  await screen.findByRole('navigation', { name: 'Main' })
  return onNavigate
}

describe('the rail', () => {
  it('has every icon by name, in order, with Scan last', async () => {
    const onNavigate = await renderRail()
    expect(names()).toEqual([...ICONS, 'Scan'])
    // Dividers between the desktop's groups.
    expect(within(nav()).getAllByRole('separator')).toHaveLength(2)
    await userEvent.click(icon('Browse'))
    expect(onNavigate).toHaveBeenLastCalledWith('browse')
    await userEvent.click(icon('Scan'))
    expect(onNavigate).toHaveBeenLastCalledWith('scan')
  })

  it.each([
    ['dashboard', ['Dashboard']],
    ['collection', ['Collection']],
    ['graded', ['Collection']],
    ['pokedex', ['Sets']],
    ['settings', ['Settings']],
    ['sessions', []]
  ] as const)('on %s marks %s', async (page, marked) => {
    await renderRail({ page, game: 'pkm' })
    expect(current()).toEqual(marked)
  })

  it('says how many friend requests wait', async () => {
    await renderRail({ requests: 2 })
    expect(icon('Friends, 2 requests')).toHaveTextContent('2')
  })

  it('caps the number shown at 9+, not the one read out', async () => {
    await renderRail({ requests: 123 })
    expect(icon('Friends, 123 requests')).toHaveTextContent(/^9\+$/)
  })

  it('says one request, not requests', async () => {
    await renderRail({ requests: 1 })
    expect(icon('Friends, 1 request')).toBeInTheDocument()
  })

  it('stops growing once its rows are 52 px, in a tall window', async () => {
    await renderRail()
    // 9 icons at 52, two lines of 7, Scan's 48 with 6 above it, and 4 at each end.
    const pill = nav().firstElementChild as HTMLElement
    expect(pill).toHaveClass('h-full')
    expect(pill.style.maxHeight).toBe('544px')
  })

  it('starts at 178 and scrolls its icons, not Scan', async () => {
    await renderRail()
    expect(nav().style.top).toBe('178px')
    expect(nav()).toHaveClass('fixed', 'bottom-[max(12px,env(safe-area-inset-bottom))]')
    const list = icon('Settings').closest('.overflow-y-auto')
    expect(list).toHaveClass('min-h-0')
    for (const name of ICONS) expect(list).toContainElement(icon(name))
    expect(list).not.toContainElement(icon('Scan'))
    expect(icon('Scan')).toHaveClass('shrink-0', 'size-[48px]')
    // Not in rem: large text must not push icons out.
    for (const name of ICONS) expect(icon(name)).toHaveClass('min-h-[40px]', 'grow', 'shrink-0')
  })

  it('fills the strip, its rows sharing the spare room', async () => {
    await renderRail()
    expect(nav().firstElementChild).toHaveClass('h-full')
    // Each group grows by its number of rows, so all rows come out the same height.
    const groups = icon('Dashboard').parentElement!.parentElement!.children
    expect([...groups].map((g) => (g as HTMLElement).style.flexGrow)).toEqual(['5', '2', '2'])
  })
})

describe('holding an icon', () => {
  const hold = (el: HTMLElement, ms: number): void => {
    fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: 420, clientY: 300 })
    act(() => void vi.advanceTimersByTime(ms))
  }
  /** The finger lifts, and the browser's click follows. */
  const lift = (el: HTMLElement): void => {
    fireEvent.pointerUp(el, { pointerId: 1 })
    fireEvent.pointerLeave(el, { pointerId: 1 })
    fireEvent.click(el, { detail: 1 })
  }

  it('shows its name and does not open the page', async () => {
    const onNavigate = await renderRail()
    vi.useFakeTimers()
    const decks = icon('Decks')
    hold(decks, 499)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    act(() => void vi.advanceTimersByTime(1))
    // Outside the list, which would cut it off.
    expect(screen.getByRole('tooltip')).toHaveTextContent('Decks')
    expect(screen.getByRole('tooltip').closest('.overflow-y-auto')).toBeNull()
    lift(decks)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    expect(onNavigate).not.toHaveBeenCalled()
    // The next tap opens it.
    fireEvent.pointerDown(decks, { button: 0, clientX: 420, clientY: 300 })
    lift(decks)
    expect(onNavigate).toHaveBeenCalledWith('decks')
  })

  it('works on Scan too', async () => {
    const onNavigate = await renderRail()
    vi.useFakeTimers()
    hold(icon('Scan'), 500)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Scan')
    lift(icon('Scan'))
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('a click with no finger, as VoiceOver sends, still opens after a hold with none', async () => {
    const onNavigate = await renderRail()
    vi.useFakeTimers()
    hold(icon('Decks'), 500)
    // Lifted, but iOS sends no click after a long hold.
    fireEvent.pointerUp(icon('Decks'), { pointerId: 1 })
    fireEvent.pointerLeave(icon('Decks'), { pointerId: 1 })
    act(() => void vi.advanceTimersByTime(1000))
    fireEvent.click(icon('Decks'), { detail: 1 })
    expect(onNavigate).toHaveBeenCalledWith('decks')
  })

  it('moving the finger cancels it, before or after the name shows', async () => {
    const onNavigate = await renderRail()
    vi.useFakeTimers()
    const decks = icon('Decks')
    hold(decks, 300)
    // A still finger drifts a little.
    fireEvent.pointerMove(decks, { pointerId: 1, clientX: 423, clientY: 302 })
    act(() => void vi.advanceTimersByTime(200))
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    fireEvent.pointerMove(decks, { pointerId: 1, clientX: 420, clientY: 330 })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    lift(decks)
    expect(onNavigate).not.toHaveBeenCalled()

    hold(decks, 300)
    fireEvent.pointerMove(decks, { pointerId: 1, clientX: 420, clientY: 330 })
    act(() => void vi.advanceTimersByTime(1000))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('scrolling the icons cancels it', async () => {
    await renderRail()
    vi.useFakeTimers()
    hold(icon('Decks'), 300)
    fireEvent.pointerCancel(icon('Decks'), { pointerId: 1 })
    act(() => void vi.advanceTimersByTime(1000))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it.each(['pointerCancel', 'pointerLeave'] as const)(
    'a click after a hold ended by %s still opens',
    async (type) => {
      const onNavigate = await renderRail()
      vi.useFakeTimers()
      hold(icon('Decks'), 500)
      fireEvent[type](icon('Decks'), { pointerId: 1 })
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
      act(() => void vi.advanceTimersByTime(1000))
      fireEvent.click(icon('Decks'))
      expect(onNavigate).toHaveBeenCalledWith('decks')
    }
  )

  it('ignores another finger', async () => {
    const onNavigate = await renderRail()
    vi.useFakeTimers()
    const decks = icon('Decks')
    hold(decks, 300)
    const other = { button: 0, pointerId: 2, clientX: 420, clientY: 500 }
    fireEvent.pointerDown(icon('Friends'), other)
    fireEvent.pointerMove(icon('Friends'), { ...other, clientY: 560 })
    fireEvent.pointerUp(icon('Friends'), other)
    act(() => void vi.advanceTimersByTime(200))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Decks')
    fireEvent.pointerUp(icon('Friends'), other)
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    lift(decks)
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it("brings up neither the system's menu nor its text selection", async () => {
    await renderRail()
    const menu = createEvent.contextMenu(icon('Decks'))
    fireEvent(icon('Decks'), menu)
    expect(menu.defaultPrevented).toBe(true)
    expect(nav()).toHaveClass('select-none', '[-webkit-touch-callout:none]')
  })
})

describe('the game pill', () => {
  const pill = (): HTMLElement | null => screen.queryByRole('button', { name: /^Switch game/ })
  async function renderHeader(
    ui: React.ReactElement,
    frame: PhoneFrame | null,
    games: GameId[] = ['ygo', 'pkm'],
    platform = 'phone'
  ): Promise<void> {
    renderWithProviders(
      <GameProvider>
        <PhoneFrameContext.Provider value={frame}>
          {ui}
          <p>ready</p>
        </PhoneFrameContext.Provider>
      </GameProvider>,
      {
        api: createMockApi({
          window: { platform },
          games: { available: async () => games, active: async () => games[0] }
        })
      }
    )
    await screen.findByText('ready')
  }

  it('shows no game pill with one game', async () => {
    await renderHeader(<GamePill />, 'rail', ['ygo'])
    expect(pill()).not.toBeInTheDocument()
  })

  it('has a finger-sized target and menu', async () => {
    await renderHeader(<GamePill />, 'rail')
    await waitFor(() => expect(pill()).toHaveClass('touch-target'))
    await userEvent.click(pill()!)
    expect(await screen.findByRole('menuitemradio', { name: 'Pokémon' })).toHaveClass('min-h-11')
  })

  it.each([
    ['title given', <PageHeader key="a" title="Browse" stats={[{ label: 'Entries', value: 3 }]} />],
    [
      'title drawn by the page',
      <PageHeader key="b">
        {false}
        <h1>Browse</h1>
        <div data-pin>search row</div>
      </PageHeader>
    ]
  ])('sits right under the title in the rail frame: %s', async (_name, header) => {
    await renderHeader(header, 'rail')
    await waitFor(() => expect(pill()).toBeInTheDocument())
    const after = (a: Element, b: Element): boolean =>
      !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(after(screen.getByRole('heading'), pill()!)).toBe(true)
    expect(after(pill()!, screen.queryByText('search row') ?? screen.getByText('3'))).toBe(true)
  })

  it.each(['rail', 'sidebar'] as const)(
    'a child that comes or goes before the search leaves it as it was, in the %s frame',
    async (frame) => {
      function Page(): React.JSX.Element {
        const [notice, setNotice] = useState(false)
        return (
          <>
            <PageHeader title="Browse">
              {notice && <p>notice</p>}
              <input aria-label="Search" />
            </PageHeader>
            <button onClick={() => setNotice(!notice)}>toggle</button>
          </>
        )
      }
      await renderHeader(<Page />, frame)
      const search = screen.getByRole('textbox', { name: 'Search' })
      for (let i = 0; i < 2; i++) {
        await userEvent.click(screen.getByRole('button', { name: 'toggle' }))
        expect(search).toBeInTheDocument()
      }
    }
  )

  it.each([
    ['title given', <PageHeader key="a" title="Browse" stats={[{ label: 'Entries', value: 3 }]} />],
    [
      'title drawn by the page',
      <PageHeader key="b">
        <PageTitle title="Browse">
          <button>New</button>
        </PageTitle>
      </PageHeader>
    ]
  ])('sits beside the title in the tabs frame: %s', async (_name, header) => {
    await renderHeader(header, 'tabs')
    await waitFor(() => expect(pill()).toBeInTheDocument())
    expect(screen.getByRole('heading').nextElementSibling).toBe(pill())
    // On a wide page too, as on a large phone on its side.
    expect(screen.getByRole('heading')).toHaveClass(
      'text-[44px]',
      '@min-[900px]/page:text-[44px]',
      'leading-[.8]'
    )
    expect(screen.getByRole('heading')).not.toHaveClass('@min-[900px]/page:text-[96px]')
  })

  it('the title is as small on a wide page in the rail frame', async () => {
    await renderHeader(<PageHeader title="Browse" />, 'rail')
    expect(screen.getByRole('heading')).toHaveClass('text-[44px]', '@min-[900px]/page:text-[44px]')
    expect(screen.getByRole('heading')).not.toHaveClass('@min-[900px]/page:text-[96px]')
  })

  it.each([
    ['sidebar', 'phone'],
    [null, 'linux']
  ] as const)('is not in the header in the %s frame on %s', async (frame, platform) => {
    await renderHeader(<PageHeader title="Browse" />, frame, ['ygo', 'pkm'], platform)
    expect(pill()).not.toBeInTheDocument()
  })
})

describe('the rail frame', () => {
  function renderApp(games: GameId[] = ['ygo']): void {
    let active: GameId = games[0]
    const base = fakeStore(
      {},
      { sync: { waiting: 2, problems: 0, lastSyncedAt: null, signedOut: false } }
    )
    const answers: Record<string, (...args: never[]) => unknown> = {
      'games:available': () => games,
      'games:active': () => active,
      'games:setActive': (g: GameId) => void (active = g),
      'sets:list': () => [metalRaidersChecklist.set],
      'sets:checklist': () => metalRaidersChecklist,
      'graded:list': () => [slab]
    }
    const store: PhoneStore = {
      ...base,
      invoke: vi.fn(async (channel: DataChannel, args: unknown[]) =>
        answers[channel] ? answers[channel](...(args as never[])) : base.invoke(channel, args)
      ) as PhoneStore['invoke'],
      portal: vi.fn(async (channel: string) =>
        channel === 'friends:overview' ? { friends: [], incoming: [], blocked: [] } : []
      ) as PhoneStore['portal']
    }
    setPhoneFrame('rail')
    installPhoneApi(store)
    const engine = fakeEngine()
    render(<App store={store} onFatal={() => () => {}} engineFactory={() => engine} />)
  }
  beforeEach(() => {
    localStorage.clear()
    stubVideo()
    stubCamera()
    setOnline(true)
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: { persist: vi.fn(async () => true), persisted: vi.fn(async () => true) }
    })
    stubFetch({ '/api/me': () => json({ error: 'unauthorized' }, 401) })
    window.history.replaceState(null, '', '/scan/')
  })

  it('has the rail, and no tab bar or More', async () => {
    renderApp()
    await screen.findByRole('navigation', { name: 'Main' })
    expect(screen.queryByRole('navigation', { name: 'Tabs' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument()
  })

  it.each(ALL_GAMES)('every icon opens its page in %s', async (game) => {
    renderApp([game, ...ALL_GAMES.filter((g) => g !== game)])
    await screen.findByRole('navigation', { name: 'Main' })
    for (const name of ICONS.filter((n) => n !== 'Decks' || names().includes('Decks'))) {
      await userEvent.click(icon(name))
      expect(current()).toEqual([name])
      const main = within(screen.getByRole('main'))
      expect(await main.findByRole('heading', { name, level: 1 })).toBeInTheDocument()
      // The game can be switched on every page.
      expect(
        main.getByRole('button', { name: `Switch game, showing ${GAMES[game].name}` })
      ).toBeInTheDocument()
    }
  })

  it('the game can be switched inside a set', async () => {
    renderApp(['ygo', 'pkm'])
    await screen.findByRole('navigation', { name: 'Main' })
    await userEvent.click(icon('Sets'))
    await userEvent.click(await screen.findByRole('button', { name: /Metal Raiders/ }))
    await screen.findByRole('searchbox', { name: 'Search this set' })
    const search = screen.getByRole('searchbox', { name: 'Search this set' })
    const title = screen.getByRole('heading', { name: /Metal Raiders/, level: 1 })
    const line = title.parentElement!
    // Beside All sets, both under the title, which has a line to itself.
    const switches = within(screen.getByRole('main'))
      .getAllByRole('button', { name: /^Switch game/ })
      .filter((b) => b.closest('[data-page-header]') === title.closest('[data-page-header]'))
    expect(switches).toHaveLength(1)
    expect(line).toContainElement(switches[0])
    expect(within(line).getByRole('button', { name: 'All sets' })).toBeInTheDocument()
    expect(title).toHaveClass('order-first', 'basis-full', 'min-w-0')
    setPhoneFrame('sidebar')
    expect(within(line).queryByRole('button', { name: /^Switch game/ })).not.toBeInTheDocument()
    expect(title).not.toHaveClass('order-first')
    expect(search).toBeInTheDocument()
    setPhoneFrame('rail')
    expect(search).toBeInTheDocument()
  })

  describe('its page switches', () => {
    const main = (): ReturnType<typeof within> => within(screen.getByRole('main'))
    const title = (name: string): Promise<HTMLElement> =>
      main().findByRole('heading', { name, level: 1 })
    const part = (name: string): HTMLElement => main().getByRole('radio', { name })
    const parts = (): (string | null)[] =>
      main()
        .queryAllByRole('radio')
        .filter((b) => b.closest('[data-page-toggle]'))
        .map((b) => b.textContent)
    const open = async (name: string): Promise<void> => {
      await screen.findByRole('navigation', { name: 'Main' })
      await userEvent.click(icon(name))
      await title(name)
    }

    it('the folded Duo reaches Graded from Collection and back', async () => {
      renderApp()
      await open('Collection')
      expect(parts()).toEqual(['Cards', 'Graded'])
      expect(part('Cards')).toBeChecked()
      for (const name of ['Cards', 'Graded']) expect(part(name)).toHaveClass('h-[44px]')
      await userEvent.click(part('Graded'))
      expect(await title('Graded')).toBeInTheDocument()
      expect(part('Graded')).toBeChecked()
      // The tapped switch is gone with its page, so the new one takes the focus.
      expect(part('Graded')).toHaveFocus()
      expect(current()).toEqual(['Collection'])
      // The part shown stays on.
      await userEvent.click(part('Graded'))
      expect(part('Graded')).toBeChecked()
      await userEvent.click(part('Cards'))
      expect(await title('Collection')).toBeInTheDocument()
    })

    it('offers the Pokédex on Sets for Pokémon only', async () => {
      renderApp(['pkm', 'ygo'])
      await open('Sets')
      expect(parts()).toEqual(['Sets', 'Pokédex'])
      // Beside the game pill.
      const pill = main().getByRole('button', { name: /^Switch game/ })
      expect(pill.nextElementSibling).toContainElement(part('Pokédex'))
      await userEvent.click(part('Pokédex'))
      expect(await title('Pokédex')).toBeInTheDocument()
      expect(
        main().getByRole('button', { name: /^Switch game/ }).nextElementSibling
      ).toContainElement(part('Pokédex'))
      expect(current()).toEqual(['Sets'])
      // Yu-Gi-Oh! has no Pokédex, so the page goes too.
      await userEvent.click(main().getByRole('button', { name: /^Switch game/ }))
      await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Yu-Gi-Oh!' }))
      expect(await title('Dashboard')).toBeInTheDocument()
      expect(current()).toEqual(['Dashboard'])
      await open('Sets')
      expect(parts()).toEqual([])
    })

    it.each(['Dashboard', 'Binders', 'Decks', 'Wishlist', 'Browse', 'Friends', 'Settings'])(
      '%s has none',
      async (name) => {
        renderApp(['pkm'])
        await open(name)
        expect(parts()).toEqual([])
      }
    )

    it('an open set has none', async () => {
      renderApp(['pkm'])
      await open('Sets')
      await userEvent.click(await screen.findByRole('button', { name: /Metal Raiders/ }))
      const search = await screen.findByRole('searchbox', { name: 'Search this set' })
      const head = search.closest<HTMLElement>('[data-page-header]')!
      expect(head.querySelector('[data-page-toggle]')).toBeNull()
    })

    it('unfolding on Graded keeps it open and marks its own sidebar row', async () => {
      renderApp()
      await open('Collection')
      await userEvent.click(part('Graded'))
      const heading = await title('Graded')
      setPhoneFrame('sidebar')
      expect(heading).toBeInTheDocument()
      expect(parts()).toEqual([])
      expect(screen.getByRole('button', { name: 'Graded' })).toHaveAttribute('aria-current', 'page')
      expect(screen.getByRole('button', { name: 'Collection' })).not.toHaveAttribute('aria-current')
      setPhoneFrame('tabs')
      expect(heading).toBeInTheDocument()
      expect(parts()).toEqual([])
      setPhoneFrame('rail')
      expect(heading).toBeInTheDocument()
      expect(part('Graded')).toBeChecked()
    })

    it.each([
      ['Collection', 'Graded', 'Search graded cards'],
      ['Sets', 'Pokédex', 'Search Pokédex']
    ])('folding while typing on %s, %s keeps the text and the place', async (from, to, label) => {
      renderApp(['pkm'])
      await open(from)
      await userEvent.click(part(to))
      const search = await screen.findByRole('searchbox', { name: label })
      await userEvent.type(search, 'a')
      const page = screen.getByRole('main')
      page.scrollTop = 40
      for (const frame of ['sidebar', 'rail', 'tabs', 'rail'] as const) {
        setPhoneFrame(frame)
        expect(search).toBeInTheDocument()
        expect(search).toHaveValue('a')
        expect(search).toHaveFocus()
        expect(page.scrollTop).toBe(40)
      }
    })
  })

  it('scrolls the last row clear of the home indicator', async () => {
    renderApp()
    await screen.findByRole('navigation', { name: 'Main' })
    expect(screen.getByRole('main')).toHaveClass('pb-[calc(env(safe-area-inset-bottom)+16px)]')
  })

  it('keeps the status line above the home indicator, and toasts low and off the rail', async () => {
    renderApp()
    const line = await screen.findByText('2 waiting to sync')
    expect(line.closest('[data-notices]')).toHaveClass('not-empty:pb-[env(safe-area-inset-bottom)]')
    expect(line.closest('.pb-7')).toBeNull()
    expect(document.documentElement.style.getPropertyValue('--toast-lift')).toBe('1rem')
    act(() => void toast('Saved'))
    const toaster = (await screen.findByText('Saved')).closest<HTMLElement>(
      '[data-sonner-toaster]'
    )!
    expect(toaster.style.getPropertyValue('--mobile-offset-right')).toBe(
      'calc(1rem + env(safe-area-inset-right))'
    )
  })

  it('toasts on a narrow window keep to their own side offsets', () => {
    const css = readFileSync(join(__dirname, '../../src/phone/phone.css'), 'utf8')
    // More exact than sonner's [data-x-position=right] rule, which sets the wide window's offset.
    const rule = /\.toaster\[data-sonner-toaster\]\[data-x-position\] \{([^}]*)\}/.exec(css)?.[1]
    expect(rule).toContain('right: var(--mobile-offset-right);')
    expect(rule).toContain('width: auto;')
  })

  it('goes while the scanner is open, and comes back after', async () => {
    renderApp()
    await screen.findByRole('navigation', { name: 'Main' })
    await userEvent.click(icon('Scan'))
    const close = await screen.findByRole('button', { name: 'Close scanner' })
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    await userEvent.click(close)
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument()
  })
})
