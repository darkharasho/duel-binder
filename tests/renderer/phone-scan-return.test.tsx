import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Activity, Fragment, StrictMode, useState } from 'react'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import type { DeckDetail } from '@shared/decks/types'
import type { GameId } from '@shared/games'
import type { CardRow, EntryView, Friend } from '@shared/types'
import { closeOpenInPage, handleBack, useBackHandler, useOpenInPage } from '@/lib/backStack'
import type { PhoneFrame } from '@/lib/phoneFrame'
import type { DataChannel } from '../../src/main/ipc/dataHandlers'
import type { PhoneEvents } from '../../src/phone/api'
import { App } from '../../src/phone/App'
import type { PhoneStore } from '../../src/phone/data/store'
import { keepRows } from '../../src/phone/keepRows'
import { fakeStore, installPhoneApi, json, setOnline, stubFetch } from './phoneFakes'
import { setPhoneFrame } from './phoneFrameFakes'
import { fakeEngine, stubCamera, stubVideo } from './scanFakes'
import { metalRaidersChecklist } from './setFixtures'

const card: CardRow = {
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
}
const entry: EntryView = {
  id: 1,
  quantity: 2,
  notes: '',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  card,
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
  printingScan: true,
  unitPrice: 10,
  priceApproximate: false,
  priceSource: 'ygoprodeck',
  priceCheckedAt: null,
  priceListingCount: null,
  noPriceReason: null,
  totalValue: 20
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

let store: PhoneStore
let events: PhoneEvents
let active: GameId
/** What the store answers, over `open`'s own. */
let over: Record<string, (...args: never[]) => unknown> = {}

const asked = (channel: DataChannel): number =>
  vi.mocked(store.invoke).mock.calls.filter(([c]) => c === channel).length
/** The game shown changes from outside, as a sync or another sign-in does it. */
const switchGame = (game: GameId): Promise<void> =>
  act(async () => {
    active = game
    events.emit('dataChanged')
  })

async function open(
  frame: PhoneFrame = 'tabs',
  games: GameId[] = ['ygo'],
  Mode: React.ElementType = Fragment
): Promise<void> {
  active = games[0]
  const base = fakeStore()
  const answers: Record<string, (...args: never[]) => unknown> = {
    'games:available': () => games,
    'games:active': () => active,
    'games:setActive': (g: GameId) => void (active = g),
    'collection:list': () => [entry],
    'collection:forCard': () => [entry],
    'cards:get': () => ({
      card,
      printings: [entry.printing],
      images: [{ imageId: 101, cardId: 101, sortOrder: 0 }]
    }),
    'sets:list': () => [metalRaidersChecklist.set],
    'sets:checklist': () => metalRaidersChecklist,
    ...over
  }
  store = {
    ...base,
    invoke: vi.fn(async (channel: DataChannel, args: unknown[]) =>
      answers[channel] ? answers[channel](...(args as never[])) : base.invoke(channel, args)
    ) as PhoneStore['invoke'],
    portal: vi.fn(async (channel: string) => {
      if (channel === 'friends:overview') return { friends: [bob], incoming: [], blocked: [] }
      if (channel === 'friends:decks') return { decks: [deck], cardFacts: {} }
      return channel === 'friends:deck' ? deck : []
    }) as PhoneStore['portal']
  }
  setPhoneFrame(frame)
  events = installPhoneApi(store).events
  const engine = fakeEngine()
  render(
    <Mode>
      <App store={store} onFatal={() => () => {}} engineFactory={() => engine} />
    </Mode>
  )
  await screen.findByRole('navigation', { name: frame === 'tabs' ? 'Tabs' : 'Main' })
}

const nav = (name: string | RegExp): HTMLElement =>
  within(screen.getAllByRole('navigation').find((n) => !n.closest('main'))!).getByRole('button', {
    name
  })
const main = (): ReturnType<typeof within> => within(screen.getByRole('main'))
const title = (name: string): Promise<HTMLElement> =>
  main().findByRole('heading', { name, level: 1 })
const tap = (el: HTMLElement): Promise<void> => userEvent.click(el)
const scan = async (): Promise<void> => {
  await tap(nav('Scan'))
  await screen.findByRole('button', { name: 'Close scanner' })
}
const close = (): Promise<void> => tap(screen.getByRole('button', { name: 'Close scanner' }))
const back = (): void => act(() => void expect(handleBack()).toBe(true))
/** The Collection, with a search typed, scrolled down. */
const searched = async (frame: PhoneFrame = 'tabs'): Promise<HTMLElement> => {
  await tap(nav(frame === 'tabs' ? 'My cards' : 'Collection'))
  const search = await main().findByRole('searchbox', { name: 'Search collection' })
  await userEvent.type(search, 'Dark')
  screen.getByRole('main').scrollTop = 400
  return search
}
const kept = (search: HTMLElement): void => {
  expect(search).toBeVisible()
  expect(search).toHaveValue('Dark')
  expect(screen.getByRole('main').scrollTop).toBe(400)
}
/** A friend's deck, opened from their Decks. */
const friendsDeck = async (): Promise<void> => {
  await tap(nav('Friends'))
  await tap(await main().findByRole('button', { name: /Bob/ }))
  await tap(await main().findByRole('radio', { name: 'Decks' }))
  await tap(await main().findByRole('button', { name: /Control/ }))
  await main().findByRole('heading', { name: 'Control' })
}

beforeEach(() => {
  over = {}
  localStorage.clear()
  stubVideo()
  stubCamera()
  setOnline(true)
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: { persist: vi.fn(async () => true), persisted: vi.fn(async () => true) }
  })
  stubFetch({ '/api/me': () => json({ error: 'unauthorized' }, 401) })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.api = undefined as never
})

describe('closing Scan', () => {
  it.each(['tabs', 'rail', 'sidebar'] as const)(
    'returns to Collection with its search and scroll (%s)',
    async (frame) => {
      await open(frame)
      const search = await searched(frame)
      await scan()
      expect(search).not.toBeVisible()
      expect(screen.getByRole('main').scrollTop).toBe(0)
      await close()
      kept(search)
    }
  )

  it('the frosted glass behind the pinned search is there at once, not faded in again', async () => {
    // jsdom lays nothing out: the row has a box while it isn't hidden, at the top of the page.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (
      this: HTMLElement
    ) {
      return (this.closest('[style*="display: none"]') ? [] : [{}]) as unknown as DOMRectList
    })
    await open('sidebar')
    const search = await searched('sidebar')
    const header = search.closest('[data-page-header]')!
    fireEvent.scroll(screen.getByRole('main'))
    expect(header).toHaveAttribute('data-pinned')
    await scan()
    const letGo = vi.fn()
    const watch = new MutationObserver(letGo)
    watch.observe(header, { attributeFilter: ['data-pinned'] })
    await close()
    kept(search)
    await act(() => new Promise((r) => setTimeout(r, 50)))
    watch.disconnect()
    expect(letGo).not.toHaveBeenCalled()
    // Still let go of at the top.
    screen.getByRole('main').scrollTop = 0
    fireEvent.scroll(screen.getByRole('main'))
    expect(header).not.toHaveAttribute('data-pinned')
  })

  it("Android's back from Scan does the same, then Home, then leaves", async () => {
    await open()
    const search = await searched()
    await scan()
    back()
    kept(search)
    back()
    expect(await title('Dashboard')).toBeInTheDocument()
    expect(handleBack()).toBe(false)
  })

  it('from Home goes Home, and to an open set, still open', async () => {
    await open()
    await scan()
    await close()
    expect(await title('Dashboard')).toBeInTheDocument()
    await tap(nav('Catalog'))
    await tap(await main().findByRole('button', { name: /Metal Raiders/ }))
    const search = await main().findByRole('searchbox', { name: 'Search this set' })
    await scan()
    await close()
    expect(search).toBeVisible()
    back()
    expect(await title('Sets')).toBeInTheDocument()
  })

  it('keeps the place in an open set, in a development build too', async () => {
    await open('tabs', ['ygo'], StrictMode)
    await tap(nav('Catalog'))
    const page = screen.getByRole('main')
    page.scrollTop = 150
    await tap(await main().findByRole('button', { name: /Metal Raiders/ }))
    await main().findByRole('searchbox', { name: 'Search this set' })
    expect(page.scrollTop).toBe(0)
    page.scrollTop = 400
    await scan()
    await close()
    expect(page.scrollTop).toBe(400)
  })

  it('keeps the page through a fold behind the camera', async () => {
    await open('rail')
    const search = await searched('rail')
    await scan()
    setPhoneFrame('sidebar')
    expect(screen.getByRole('button', { name: 'Close scanner' })).toBeInTheDocument()
    await close()
    kept(search)
    expect(nav('Collection')).toHaveAttribute('aria-current', 'page')
    await scan()
    setPhoneFrame('tabs')
    await close()
    kept(search)
    const group = main().getByRole('navigation', { name: 'My cards' })
    expect(within(group).getByRole('button', { name: 'Collection' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    // Nothing takes the focus back to a tab tapped long before.
    expect(group).not.toContainElement(document.activeElement as HTMLElement)
  })

  it('closes an open card first', async () => {
    await open('sidebar')
    const search = await searched('sidebar')
    await tap(await main().findByRole('button', { name: /^Dark Magician/ }))
    await screen.findByRole('dialog')
    // Behind the card's own layer, where a pointer can't reach but VoiceOver may.
    fireEvent.click(screen.getByRole('button', { name: 'Scan', hidden: true }))
    await screen.findByRole('button', { name: 'Close scanner' })
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull())
    await close()
    kept(search)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it("keeps Bulk add's scroll, which follows the highlight only as it moves", async () => {
    await open('sidebar')
    await tap(nav('Sets'))
    await tap(await main().findByRole('button', { name: /Metal Raiders/ }))
    await tap(await main().findByRole('button', { name: 'Bulk add' }))
    const box = await main().findByRole('searchbox', { name: 'Type a card number or name' })
    const page = screen.getByRole('main')
    // The highlighted tile is near the top.
    const intoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {
      page.scrollTop = 20
    })
    page.scrollTop = 400
    await scan()
    await close()
    expect(box).toBeVisible()
    expect(page.scrollTop).toBe(400)
    expect(intoView).not.toHaveBeenCalled()
    await userEvent.type(box, '{ArrowRight}')
    expect(intoView).toHaveBeenCalledTimes(1)
    expect(page.scrollTop).toBe(20)
  })

  it('nothing behind the camera keeps running', async () => {
    await open()
    await tap(nav('Catalog'))
    await tap(await main().findByRole('button', { name: /Metal Raiders/ }))
    const search = await main().findByRole('searchbox', { name: 'Search this set' })
    await scan()
    const before = asked('sets:checklist')
    // The set's own Esc is let go, and a sync's changes wait until the page shows.
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await act(async () => events.emit('dataChanged'))
    expect(asked('sets:checklist')).toBe(before)
    await close()
    expect(search).toBeVisible()
    await waitFor(() => expect(asked('sets:checklist')).toBe(before + 1))
  })

  it('a game switched on the scanner returns to a page that game has', async () => {
    await open('sidebar', ['pkm', 'ygo'])
    await tap(nav('Pokédex'))
    await title('Pokédex')
    await scan()
    await switchGame('ygo')
    expect(await screen.findByRole('button', { name: 'Close scanner' })).toBeInTheDocument()
    await close()
    expect(await title('Dashboard')).toBeInTheDocument()
    expect(nav('Dashboard')).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('button', { name: 'Close scanner' })).toBeNull()
  })

  it('a game switched on the scanner starts the page behind afresh', async () => {
    await open('tabs', ['pkm', 'ygo'])
    await searched()
    await scan()
    await switchGame('ygo')
    await close()
    expect(await main().findByRole('searchbox', { name: 'Search collection' })).toHaveValue('')
    expect(screen.getByRole('main').scrollTop).toBe(0)
  })
})

describe('leaving Scan for another page', () => {
  it('Settings opened from the scanner does not return to Scan', async () => {
    await open()
    await searched()
    await scan()
    await tap(screen.getByRole('button', { name: 'Settings' }))
    expect(await title('Settings')).toBeInTheDocument()
    expect(screen.getByRole('main').scrollTop).toBe(0)
    back()
    expect(await title('Dashboard')).toBeInTheDocument()
    expect(handleBack()).toBe(false)
  })

  it('Sessions opens from the scanner and from the Dashboard', async () => {
    await open('rail')
    await tap(main().getByRole('button', { name: 'Scan sessions' }))
    expect(await title('Sessions')).toBeInTheDocument()
    await scan()
    await tap(screen.getByRole('button', { name: 'Sessions' }))
    expect(await title('Sessions')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Close scanner' })).toBeNull()
  })
})

describe("a set opened by the Dashboard's link", () => {
  it('back goes to the Sets list, then Home', async () => {
    const stats = await fakeStore().invoke('stats:get', [])
    over = {
      // An empty collection's Dashboard links to the newest sets of some size.
      'stats:get': () => ({ ...(stats as object), totalCards: 0 }),
      'sets:list': () => [{ ...metalRaidersChecklist.set, totalCards: 144 }]
    }
    await open()
    await tap(await main().findByRole('button', { name: /Metal Raiders/ }))
    await main().findByRole('searchbox', { name: 'Search this set' })
    back()
    expect(await title('Sets')).toBeInTheDocument()
    back()
    expect(await title('Dashboard')).toBeInTheDocument()
    expect(handleBack()).toBe(false)
  })
})

describe("a friend's open deck, after Scan", () => {
  it('back closes the deck, then the friend, then goes Home', async () => {
    await open()
    await friendsDeck()
    await scan()
    await close()
    expect(main().getByRole('heading', { name: 'Control' })).toBeVisible()
    back()
    expect(await main().findByRole('button', { name: /Control/ })).toBeVisible()
    expect(main().getByRole('radio', { name: 'Decks' })).toBeChecked()
    back()
    expect(await title('Friends')).toBeInTheDocument()
    back()
    expect(await title('Dashboard')).toBeInTheDocument()
  })

  it('the lit tab returns to the friends list', async () => {
    await open()
    await friendsDeck()
    await scan()
    await close()
    await tap(nav('Friends'))
    expect(await title('Friends')).toBeInTheDocument()
    expect(main().getByRole('button', { name: /Bob/ })).toBeVisible()
  })
})

describe('the back stack', () => {
  const Opened = ({
    on,
    children
  }: {
    on: () => void
    children?: React.ReactNode
  }): React.ReactNode => {
    useOpenInPage(on)
    return children
  }

  it.each([false, true])('goes by depth, shown at once or hidden and shown (%s)', (hides) => {
    const outer = vi.fn()
    const inner = vi.fn()
    const tree = (mode: 'visible' | 'hidden'): React.JSX.Element => (
      <StrictMode>
        <Activity mode={mode}>
          <Opened on={outer}>
            <Opened on={inner} />
          </Opened>
        </Activity>
      </StrictMode>
    )
    const view = render(tree('visible'))
    if (hides) {
      view.rerender(tree('hidden'))
      expect(handleBack()).toBe(false)
      expect(closeOpenInPage()).toBe(false)
      view.rerender(tree('visible'))
    }
    handleBack()
    expect(inner).toHaveBeenCalledTimes(1)
    expect(outer).not.toHaveBeenCalled()
    closeOpenInPage()
    expect(outer).toHaveBeenCalledTimes(1)
    expect(inner).toHaveBeenCalledTimes(1)
  })

  it('a screen the outer part opens later still comes first', () => {
    const page = vi.fn()
    const later = vi.fn()
    let openLater = (): void => {}
    function Outer(): React.JSX.Element {
      const [on, setOn] = useState(false)
      openLater = () => setOn(true)
      useBackHandler(on, later)
      return <Opened on={page} />
    }
    render(<Outer />)
    act(openLater)
    handleBack()
    expect(later).toHaveBeenCalledTimes(1)
    expect(page).not.toHaveBeenCalled()
  })
})

describe('keepRows', () => {
  it('keeps what the page read past its time, without refetching it', async () => {
    vi.useFakeTimers()
    try {
      const qc = new QueryClient({ defaultOptions: { queries: { gcTime: 1000 } } })
      const queryFn = vi.fn(async () => 'rows')
      const off = new QueryObserver(qc, { queryKey: ['entries'], queryFn }).subscribe(() => {})
      await vi.advanceTimersByTimeAsync(0)
      const release = keepRows(qc)
      off()
      await vi.advanceTimersByTimeAsync(5000)
      expect(qc.getQueryData(['entries'])).toBe('rows')
      await qc.invalidateQueries({ queryKey: ['entries'] })
      expect(queryFn).toHaveBeenCalledTimes(1)
      expect(qc.getQueryState(['entries'])?.isInvalidated).toBe(true)
      release()
      await vi.advanceTimersByTimeAsync(5000)
      expect(qc.getQueryData(['entries'])).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })
})
