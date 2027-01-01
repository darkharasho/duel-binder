import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Me } from '@shared/cloud'
import { GAMES, type GameId } from '@shared/games'
import type { DeckDetail } from '@shared/decks/types'
import type { BinderDetail, BinderSummary, Friend } from '@shared/types'
import { handleBack } from '@/lib/backStack'
import type { PhoneFrame } from '@/lib/phoneFrame'
import type { DataChannel } from '../../src/main/ipc/dataHandlers'
import { App } from '../../src/phone/App'
import type { PhoneStore } from '../../src/phone/data/store'
import { groupPage, groupPages } from '../../src/phone/nav/groups'
import { withGameAccess } from '../fixtures/ownerOnlyGame'
import { fakeStore, installPhoneApi, json, SETO, setOnline, stubFetch } from './phoneFakes'
import { setPhoneFrame } from './phoneFrameFakes'
import { fakeEngine, stubCamera, stubVideo } from './scanFakes'
import { metalRaidersChecklist } from './setFixtures'

withGameAccess('mtg', 'testers')
withGameAccess('op', 'testers')

const ALL_GAMES: GameId[] = ['ygo', 'pkm', 'op', 'mtg', 'rush']
const TABS = ['Dashboard', 'My cards', 'Scan', 'Catalog', 'Friends']

const binder: BinderSummary = {
  uid: 'b1',
  name: 'Dragons',
  goal: 'none',
  languages: [],
  friendsVisible: false,
  hasRules: false,
  editable: true,
  ownedSlots: 0,
  missingSlots: 0,
  tooBroad: false,
  coverImageId: null
}
const openBinder: BinderDetail = {
  ...binder,
  rules: { version: 1, rules: [] },
  cards: [],
  valueToFinish: 0,
  unpricedMissing: 0
}

const deck: DeckDetail = {
  uid: 'd1',
  game: 'ygo',
  format: 'advanced',
  name: 'Control',
  notes: '',
  cover: null,
  coverImageId: null,
  private: false,
  cards: [],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  lastSeen: null,
  cardFacts: {},
  printingArt: {}
}

const bob: Friend = {
  id: 7,
  username: 'bob',
  displayName: 'Bob',
  avatarUrl: null,
  cardCount: 2,
  updatedAt: null
}

const bar = (): Promise<HTMLElement> => screen.findByRole('navigation', { name: 'Tabs' })
const tab = (name: string | RegExp): HTMLElement =>
  within(screen.getByRole('navigation', { name: 'Tabs' })).getByRole('button', { name })
const main = (): ReturnType<typeof within> => within(screen.getByRole('main'))
const group = (name: string): HTMLElement => main().getByRole('navigation', { name })
const pageTab = (name: string): HTMLElement =>
  within(main().getByRole('navigation')).getByRole('button', { name })
const title = (name: string): Promise<HTMLElement> =>
  main().findByRole('heading', { name, level: 1 })
const pill = (): HTMLElement | null => main().queryByRole('button', { name: /^Switch game/ })
const marked = (el: HTMLElement): (string | null)[] =>
  within(el)
    .getAllByRole('button')
    .filter((b) => b.getAttribute('aria-current') === 'page')
    .map((b) => b.textContent)

async function switchTo(game: GameId): Promise<void> {
  await userEvent.click(pill()!)
  await userEvent.click(await screen.findByRole('menuitemradio', { name: GAMES[game].name }))
  await waitFor(() =>
    expect(pill()).toHaveAccessibleName(`Switch game, showing ${GAMES[game].name}`)
  )
}

function renderApp({
  games = ['ygo'],
  user = SETO,
  frame = 'tabs',
  requests = 0,
  friends = []
}: {
  games?: GameId[]
  user?: Me
  frame?: PhoneFrame
  requests?: number
  friends?: Friend[]
} = {}): void {
  let active: GameId = games[0]
  const base = fakeStore({}, { account: { state: 'signed-in', user } })
  const answers: Record<string, (...args: never[]) => unknown> = {
    'games:available': () => games,
    'games:active': () => active,
    'games:setActive': (g: GameId) => void (active = g),
    'sets:list': () => [metalRaidersChecklist.set],
    'sets:checklist': () => metalRaidersChecklist,
    'binders:list': () => [binder],
    'binders:get': () => openBinder,
    'decks:list': () => ({ decks: [deck], cardFacts: {} }),
    'decks:get': () => deck
  }
  const incoming = Array.from({ length: requests }, (_, i) => ({
    id: 20 + i,
    username: `user${i}`,
    displayName: null,
    avatarUrl: null
  }))
  const store: PhoneStore = {
    ...base,
    invoke: vi.fn(async (channel: DataChannel, args: unknown[]) =>
      answers[channel] ? answers[channel](...(args as never[])) : base.invoke(channel, args)
    ) as PhoneStore['invoke'],
    portal: vi.fn(async (channel: string) => {
      if (channel === 'friends:overview') return { friends, incoming, blocked: [] }
      if (channel === 'friends:decks') return { decks: [deck], cardFacts: {} }
      return channel === 'friends:deck' ? deck : []
    }) as PhoneStore['portal']
  }
  setPhoneFrame(frame)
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
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.api = undefined as never
})

describe('the groups', () => {
  const pages = (g: 'cards' | 'catalog', game: GameId): string[] =>
    groupPages(g, GAMES[game]).map((p) => p.page)

  it('hold the pages the game has', () => {
    expect(pages('cards', 'ygo')).toEqual(['collection', 'graded', 'binders', 'decks', 'wishlist'])
    expect(pages('catalog', 'ygo')).toEqual(['sets', 'browse'])
    // The Pokédex sits with My cards on the desktop.
    expect(pages('cards', 'pkm')).toEqual(['collection', 'graded', 'binders', 'decks', 'wishlist'])
    expect(pages('catalog', 'pkm')).toEqual(['sets', 'browse', 'pokedex'])
  })

  it('open on their last page, or their first', () => {
    expect(groupPage('cards', {}, GAMES.ygo)).toBe('collection')
    expect(groupPage('cards', { cards: 'wishlist', catalog: 'browse' }, GAMES.ygo)).toBe('wishlist')
    expect(groupPage('catalog', { catalog: 'pokedex' }, GAMES.pkm)).toBe('pokedex')
  })

  it('fall back when the game lacks the last page', () => {
    expect(groupPage('catalog', { catalog: 'pokedex' }, GAMES.ygo)).toBe('sets')
  })
})

describe('the tabs frame', () => {
  it('has Dashboard, My cards, Scan, Catalog and Friends, and no More', async () => {
    renderApp()
    const names = within(await bar())
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label') ?? b.textContent)
    expect(names).toEqual(TABS)
    expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument()
  })

  it.each(ALL_GAMES)(
    'every page of %s is at most two taps away',
    async (game) => {
      renderApp({ games: [game, ...ALL_GAMES.filter((g) => g !== game)] })
      await bar()
      for (const [g, label] of [
        ['cards', 'My cards'],
        ['catalog', 'Catalog']
      ] as const)
        for (const { label: page } of groupPages(g, GAMES[game])) {
          // From another place each time.
          await userEvent.click(tab('Friends'))
          await userEvent.click(tab(label))
          await userEvent.click(pageTab(page))
          expect(await title(page)).toBeInTheDocument()
          expect(marked(group(label))).toEqual([page])
          expect(marked(await bar())).toEqual([label])
          expect(pill()).toHaveAccessibleName(`Switch game, showing ${GAMES[game].name}`)
        }
      await userEvent.click(tab('Friends'))
      expect(await title('Friends')).toBeInTheDocument()
      expect(main().queryByRole('navigation')).not.toBeInTheDocument()
      expect(pill()).toBeInTheDocument()

      await userEvent.click(tab('Dashboard'))
      expect(pill()).toBeInTheDocument()
      await userEvent.click(main().getByRole('button', { name: 'Account and settings' }))
      expect(await title('Settings')).toBeInTheDocument()
      expect(pill()).toBeInTheDocument()

      await userEvent.click(tab('Dashboard'))
      await userEvent.click(main().getByRole('button', { name: 'Scan sessions' }))
      expect(await title('Sessions')).toBeInTheDocument()
      expect(pill()).toBeInTheDocument()

      await userEvent.click(tab('Scan'))
      expect(await screen.findByRole('button', { name: 'Close scanner' })).toBeInTheDocument()
    },
    20_000
  )

  it('a group opens on the page last used in it', async () => {
    renderApp()
    await bar()
    await userEvent.click(tab('My cards'))
    expect(await title('Collection')).toBeInTheDocument()
    await userEvent.click(pageTab('Binders'))
    await userEvent.click(tab('Friends'))
    await userEvent.click(tab('My cards'))
    expect(await title('Binders')).toBeInTheDocument()
  })

  it('remembers it through a fold, and pages opened in the other frames', async () => {
    renderApp()
    await bar()
    await userEvent.click(tab('Catalog'))
    await userEvent.click(pageTab('Browse'))
    await userEvent.click(tab('Dashboard'))
    setPhoneFrame('sidebar')
    await userEvent.click(await screen.findByRole('button', { name: 'Graded' }))
    await userEvent.click(screen.getByRole('button', { name: 'Friends' }))
    setPhoneFrame('rail')
    setPhoneFrame('tabs')
    await userEvent.click(tab('My cards'))
    expect(await title('Graded')).toBeInTheDocument()
    await userEvent.click(tab('Catalog'))
    expect(await title('Browse')).toBeInTheDocument()
  })

  it('switching game on the Pokédex goes to a page the game has', async () => {
    renderApp({ games: ['pkm', 'ygo'] })
    await bar()
    await userEvent.click(tab('Catalog'))
    await userEvent.click(pageTab('Pokédex'))
    await title('Pokédex')
    await switchTo('ygo')
    expect(main().getByRole('heading', { level: 1 })).toHaveTextContent('Dashboard')
    expect(tab('Dashboard')).toHaveAttribute('aria-current', 'page')
    // Its group opens on a page this game has, and on the Pokédex again back in Pokémon.
    await userEvent.click(tab('Catalog'))
    expect(await title('Sets')).toBeInTheDocument()
    expect(within(group('Catalog')).queryByRole('button', { name: 'Pokédex' })).toBeNull()
  })

  it('keeps the remembered page when another game cannot show it', async () => {
    renderApp({ games: ['pkm', 'ygo'] })
    await bar()
    await userEvent.click(tab('Catalog'))
    await userEvent.click(pageTab('Pokédex'))
    await userEvent.click(tab('Dashboard'))
    await switchTo('ygo')
    await switchTo('pkm')
    await userEvent.click(tab('Catalog'))
    expect(await title('Pokédex')).toBeInTheDocument()
  })

  it('reaches Settings by the initial when there is no picture', async () => {
    renderApp()
    await bar()
    const account = main().getByRole('button', { name: 'Account and settings' })
    expect(account).toHaveTextContent('S')
    expect(account).toHaveClass('size-11')
    await userEvent.click(account)
    expect(await title('Settings')).toBeInTheDocument()
  })

  it('shows the picture, and the initial when it does not load', async () => {
    renderApp({ user: { ...SETO, avatarUrl: 'https://img.test/a.png' } })
    await bar()
    const account = main().getByRole('button', { name: 'Account and settings' })
    const img = account.querySelector('img')!
    expect(img).toHaveAttribute('src', 'https://img.test/a.png')
    fireEvent.error(img)
    expect(account).toHaveTextContent('S')
  })

  it('one game: no game pill', async () => {
    renderApp()
    await bar()
    expect(pill()).not.toBeInTheDocument()
    expect(main().getByRole('button', { name: 'Account and settings' })).toBeInTheDocument()
    await userEvent.click(tab('My cards'))
    await title('Collection')
    expect(pill()).not.toBeInTheDocument()
  })

  it('shows the friend requests waiting on Friends', async () => {
    renderApp({ requests: 2 })
    await bar()
    await waitFor(() => expect(tab('Friends, 2 requests')).toHaveTextContent('2'))
  })

  it('caps the number shown at 9+ inside the bar, not the one read out', async () => {
    renderApp({ requests: 12 })
    await bar()
    await waitFor(() => expect(tab('Friends, 12 requests')).toHaveTextContent('9+'))
    // Held by its right edge: large text on a narrow phone would push it off the screen.
    expect(within(tab(/^Friends/)).getByText('9+')).toHaveClass('right-[max(4px,calc(50%-26px))]')
  })

  it('has four columns for a game without the scanner', async () => {
    const { features } = GAMES.ygo
    GAMES.ygo.features = { ...features, scan: false }
    try {
      renderApp()
      const buttons = within(await bar()).getAllByRole('button')
      expect(buttons.map((b) => b.textContent)).toEqual(TABS.filter((t) => t !== 'Scan'))
      expect(buttons[0].parentElement).toHaveClass('grid-cols-4')
      expect(buttons[0].parentElement).not.toHaveClass('grid-cols-5')
    } finally {
      GAMES.ygo.features = features
    }
  })

  it('a tapped page tab keeps the focus on the next page', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    renderApp()
    await bar()
    await userEvent.click(tab('My cards'))
    await title('Collection')
    // Opened from the bar, so the focus stays there.
    expect(tab('My cards')).toHaveFocus()
    await userEvent.click(pageTab('Binders'))
    await title('Binders')
    expect(pageTab('Binders')).toHaveFocus()
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
    // A fold that brings the row back leaves the focus alone.
    act(() => (document.activeElement as HTMLElement).blur())
    setPhoneFrame('rail')
    setPhoneFrame('tabs')
    expect(document.body).toHaveFocus()
  })

  it('the lit tab keeps what is typed on the list', async () => {
    renderApp()
    await bar()
    await userEvent.click(tab('Catalog'))
    const search = await main().findByRole('searchbox', { name: 'Search sets' })
    await userEvent.type(search, 'Metal')
    screen.getByRole('main').scrollTop = 400
    await userEvent.click(tab('Catalog'))
    expect(screen.getByRole('main').scrollTop).toBe(0)
    expect(search).toBeInTheDocument()
    expect(search).toHaveValue('Metal')
  })

  it('scrolls the row to the current page tab, and never the page', async () => {
    const intoView = vi.fn()
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = intoView
    // A 320 px row, its tabs 90 px each.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element
    ) {
      const row = this.parentElement
      const isTab = row?.matches('nav[aria-label="My cards"]') && this.matches('button')
      const left = isTab ? [...row!.children].indexOf(this) * 90 - row!.scrollLeft : 0
      const width = isTab ? 90 : 320
      return { left, right: left + width, width, height: 0, top: 0, bottom: 0 } as DOMRect
    })
    try {
      renderApp()
      await bar()
      await userEvent.click(tab('My cards'))
      expect(group('My cards').scrollLeft).toBe(0)
      await userEvent.click(pageTab('Wishlist'))
      await title('Wishlist')
      // Its right edge is at 450.
      expect(group('My cards').scrollLeft).toBe(154)
      // The next page's row starts where this one was left, though Binders fits from the start.
      fireEvent.scroll(group('My cards'))
      await userEvent.click(pageTab('Binders'))
      await title('Binders')
      expect(group('My cards').scrollLeft).toBe(154)
      await userEvent.click(pageTab('Collection'))
      await title('Collection')
      expect(group('My cards').scrollLeft).toBeLessThanOrEqual(0)
      expect(intoView).not.toHaveBeenCalled()
      expect(pageTab('Wishlist')).toHaveClass('h-11', 'shrink-0', 'whitespace-nowrap')
      expect(group('My cards')).toHaveClass('overflow-x-auto')
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  it('an open set and an open binder have no page tabs or pill over them', async () => {
    renderApp({ games: ['ygo', 'pkm'] })
    await bar()
    await userEvent.click(tab('Catalog'))
    await userEvent.click(await screen.findByRole('button', { name: /Metal Raiders/ }))
    const search = await screen.findByRole('searchbox', { name: 'Search this set' })
    const head = search.closest<HTMLElement>('[data-page-header]')!
    expect(within(head).queryByRole('navigation')).not.toBeInTheDocument()
    expect(within(head).queryByRole('button', { name: /^Switch game/ })).not.toBeInTheDocument()
    expect(tab('Catalog')).toHaveAttribute('aria-current', 'page')

    await userEvent.click(tab('My cards'))
    await userEvent.click(pageTab('Binders'))
    await userEvent.click(await screen.findByRole('button', { name: /Dragons/ }))
    await main().findByRole('heading', { name: 'Dragons' })
    expect(main().queryByRole('navigation')).not.toBeInTheDocument()
    expect(pill()).not.toBeInTheDocument()
    // Android's back leaves the binder first.
    act(() => void handleBack())
    expect(await title('Binders')).toBeInTheDocument()
  })

  it("Android's back closes the open game menu before anything else", async () => {
    renderApp({ games: ['ygo', 'pkm'] })
    await bar()
    await userEvent.click(tab('Friends'))
    await title('Friends')
    await userEvent.click(pill()!)
    await screen.findByRole('menu')
    act(() => void expect(handleBack()).toBe(true))
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    expect(await title('Friends')).toBeInTheDocument()
  })

  it('keeps the page, its search and its scroll through a change of frame', async () => {
    renderApp({ games: ['ygo', 'pkm'] })
    await bar()
    await userEvent.click(tab('My cards'))
    const search = await screen.findByRole('searchbox', { name: 'Search collection' })
    await userEvent.type(search, 'Dark')
    const page = screen.getByRole('main')
    page.scrollTop = 40
    for (const frame of ['sidebar', 'tabs', 'rail', 'tabs'] as const) {
      setPhoneFrame(frame)
      expect(screen.getByRole('main')).toBe(page)
      expect(search).toBeInTheDocument()
      expect(search).toHaveValue('Dark')
      expect(page.scrollTop).toBe(40)
    }
    expect(marked(group('My cards'))).toEqual(['Collection'])
  })
})

describe.each(['tabs', 'rail', 'sidebar'] as const)('the lit icon in the %s frame', (frame) => {
  /** Taps a page's icon, or its tab and then its page tab. */
  const go = async (group: string, page: string): Promise<void> => {
    if (frame !== 'tabs') return userEvent.click(icon(page))
    await userEvent.click(tab(group))
    if (group !== page) await userEvent.click(pageTab(page))
  }
  const icon = (name: string): HTMLElement =>
    within(screen.getByRole('navigation', { name: 'Main' })).getByRole('button', { name })
  const lit = (group: string, page: string): HTMLElement =>
    frame === 'tabs' ? tab(group) : icon(page)
  const start = async (): Promise<void> => {
    renderApp({ frame, friends: [bob] })
    await screen.findByRole('navigation', { name: frame === 'tabs' ? 'Tabs' : 'Main' })
  }

  it.each([
    ['Catalog', 'Sets', /Metal Raiders/],
    ['My cards', 'Binders', /Dragons/],
    ['My cards', 'Decks', /Control/]
  ])('%s: goes back to the list of %s, then to its top', async (group, page, item) => {
    await start()
    await go(group, page)
    await userEvent.click(await main().findByRole('button', { name: item }))
    await waitFor(() => expect(main().queryByRole('heading', { name: page, level: 1 })).toBeNull())
    await userEvent.click(lit(group, page))
    const heading = await title(page)
    screen.getByRole('main').scrollTop = 400
    await userEvent.click(lit(group, page))
    expect(screen.getByRole('main').scrollTop).toBe(0)
    // The same page, not a new one.
    expect(heading).toBeInTheDocument()
  })

  it("one tap leaves a friend's open deck for the friends list, and the next keeps the list", async () => {
    await start()
    await go('Friends', 'Friends')
    await userEvent.click(await main().findByRole('button', { name: /Bob/ }))
    await userEvent.click(await main().findByRole('radio', { name: 'Decks' }))
    await userEvent.click(await main().findByRole('button', { name: /Control/ }))
    await main().findByRole('heading', { name: 'Control' })
    await userEvent.click(lit('Friends', 'Friends'))
    const heading = await title('Friends')
    expect(main().getByRole('button', { name: /Bob/ })).toBeInTheDocument()
    await userEvent.type(main().getByRole('textbox'), 'ali')
    screen.getByRole('main').scrollTop = 400
    await userEvent.click(lit('Friends', 'Friends'))
    expect(screen.getByRole('main').scrollTop).toBe(0)
    expect(heading).toBeInTheDocument()
    expect(main().getByRole('textbox')).toHaveValue('ali')
  })

  it('keeps a half-typed binder', async () => {
    await start()
    await go('My cards', 'Binders')
    await userEvent.click(await main().findByRole('button', { name: 'New binder' }))
    const name = await main().findByRole('textbox', { name: 'Name' })
    await userEvent.type(name, 'Drag')
    screen.getByRole('main').scrollTop = 400
    await userEvent.click(lit('My cards', 'Binders'))
    expect(screen.getByRole('main').scrollTop).toBe(0)
    expect(name).toBeInTheDocument()
    expect(name).toHaveValue('Drag')
  })
})

describe('the Dashboard links in the other frames', () => {
  const links = (): string[] =>
    ['Account and settings', 'Scan sessions'].filter((name) =>
      main().queryByRole('button', { name })
    )

  it('the rail has Settings, but no Sessions', async () => {
    renderApp({ frame: 'rail' })
    await screen.findByRole('navigation', { name: 'Main' })
    expect(links()).toEqual(['Scan sessions'])
    await userEvent.click(main().getByRole('button', { name: 'Scan sessions' }))
    expect(await title('Sessions')).toBeInTheDocument()
  })

  it('the sidebar has both', async () => {
    renderApp({ frame: 'sidebar' })
    await screen.findByRole('navigation', { name: 'Main' })
    expect(links()).toEqual([])
  })
})
