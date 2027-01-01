import { useState } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GAMES, type GameId } from '@shared/games'
import type { CardRow, EntryView, Friend, Printing } from '@shared/types'
import { CardSheet } from '@/components/CardSheet'
import { CardSizePicker } from '@/components/CardSizePicker'
import { navGroups } from '@/components/navPages'
import { PanelCardArt } from '@/components/PanelCardArt'
import type { PanelNav } from '@/components/panelNav'
import { PhoneFrameContext, TallWindowContext } from '@/lib/phoneFrame'
import type { DataChannel } from '../../src/main/ipc/dataHandlers'
import { App } from '../../src/phone/App'
import type { PhoneStore } from '../../src/phone/data/store'
import { withGameAccess } from '../fixtures/ownerOnlyGame'
import { createMockApi, renderWithProviders } from './mockApi'
import { fakeStore, installPhoneApi, json, setOnline, stubFetch } from './phoneFakes'
import { setPhoneFrame, type PhoneScreen } from './phoneFrameFakes'
import { fakeEngine, stubCamera, stubVideo } from './scanFakes'
import { metalRaidersChecklist } from './setFixtures'

withGameAccess('mtg', 'testers')
withGameAccess('op', 'testers')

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
const printing: Printing = {
  id: 1,
  cardId: 101,
  setName: 'Legend of Blue Eyes',
  setCode: 'LOB-EN005',
  setRarity: 'Ultra Rare',
  setRarityCode: '(UR)',
  language: 'en',
  setPrice: 10,
  missingFromApi: false
}
const entry: EntryView = {
  id: 1,
  quantity: 2,
  notes: '',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  card,
  printing,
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
const bob: Friend = {
  id: 7,
  username: 'bob',
  displayName: 'Bob',
  avatarUrl: null,
  cardCount: 2,
  updatedAt: null
}

const ALL_GAMES: GameId[] = ['ygo', 'pkm', 'op', 'mtg', 'rush']

/** The app in `frame`, on a store holding one Dark Magician, one set and one friend. */
function renderApp(
  frame: PhoneScreen,
  { games = ['ygo'], sync = {} }: { games?: GameId[]; sync?: { waiting?: number } } = {}
): void {
  let active: GameId = games[0]
  const base = fakeStore(
    {},
    { sync: { waiting: 0, problems: 0, lastSyncedAt: null, signedOut: false, ...sync } }
  )
  const answers: Record<string, (...args: never[]) => unknown> = {
    'games:available': () => games,
    'games:active': () => active,
    'games:setActive': (g: GameId) => void (active = g),
    'collection:list': () => [entry],
    'collection:forCard': () => [entry],
    'cards:search': () => [{ ...card, defaultImageId: 101 }],
    'cards:get': () => ({
      card,
      printings: [printing],
      images: [{ imageId: 101, cardId: 101, sortOrder: 0 }]
    }),
    'sets:list': () => [metalRaidersChecklist.set],
    'sets:checklist': () => metalRaidersChecklist
  }
  const store: PhoneStore = {
    ...base,
    invoke: vi.fn(async (channel: DataChannel, args: unknown[]) =>
      answers[channel] ? answers[channel](...(args as never[])) : base.invoke(channel, args)
    ) as PhoneStore['invoke'],
    portal: vi.fn(async (channel: string) =>
      channel === 'friends:overview' ? { friends: [bob], incoming: [], blocked: [] } : []
    ) as PhoneStore['portal']
  }
  setPhoneFrame(frame)
  installPhoneApi(store)
  const engine = fakeEngine()
  render(<App store={store} onFatal={() => () => {}} engineFactory={() => engine} />)
}

const sidebar = (): Promise<HTMLElement> => screen.findByRole('navigation', { name: 'Main' })
const row = (name: string): HTMLElement => screen.getByRole('button', { name })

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

describe('folding', () => {
  it('keeps the page, its search and an open card with a half-typed quantity', async () => {
    renderApp('sidebar')
    await sidebar()
    const main = screen.getByRole('main')
    await userEvent.click(row('Collection'))
    const search = await screen.findByRole('searchbox', { name: 'Search collection' })
    await userEvent.type(search, 'Dark')
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    const dialog = await screen.findByRole('dialog')
    const quantity = await within(dialog).findByLabelText('Quantity')
    const steppers = await within(dialog).findByRole('button', { name: /^Add one Dark Magician/ })
    await userEvent.clear(quantity)
    await userEvent.type(quantity, '7')

    // The very same elements, not only the same words: a remount would make new ones.
    main.scrollTop = 240
    const kept = (): void => {
      expect(screen.getByRole('main', { hidden: true })).toBe(main)
      expect(main.scrollTop).toBe(240)
      expect(search).toBeInTheDocument()
      expect(search).toHaveValue('Dark')
      expect(screen.getByRole('dialog')).toBe(dialog)
      expect(quantity).toBeInTheDocument()
      expect(quantity).toHaveValue(7)
      expect(quantity).toHaveFocus()
      expect(steppers).toBeInTheDocument()
    }
    setPhoneFrame('rail')
    expect(dialog).toHaveAttribute('data-layout', 'full-screen')
    // Clear of the strip, and over the rail.
    expect(dialog).toHaveClass('z-50', 'pr-[env(safe-area-inset-right)]')
    kept()
    const nav = (): HTMLElement => screen.getByRole('navigation', { name: 'Main', hidden: true })
    expect(within(nav()).getByRole('button', { name: 'Collection', hidden: true })).toHaveAttribute(
      'aria-current',
      'page'
    )
    setPhoneFrame('sidebar')
    expect(dialog).toHaveAttribute('data-layout', 'side-panel')
    kept()
    setPhoneFrame('tabs')
    kept()
  })

  it('keeps an open set, its search and its scroll', async () => {
    renderApp('rail')
    await userEvent.click(await screen.findByRole('button', { name: 'Sets' }))
    await userEvent.click(await screen.findByRole('button', { name: /Metal Raiders/ }))
    const search = await screen.findByRole('searchbox', { name: 'Search this set' })
    await userEvent.type(search, 'Beta')
    const main = screen.getByRole('main')
    main.scrollTop = 240
    setPhoneFrame('sidebar')
    expect(await sidebar()).toBeInTheDocument()
    expect(search).toBeInTheDocument()
    expect(search).toHaveValue('Beta')
    expect(screen.getByRole('main')).toBe(main)
    expect(main.scrollTop).toBe(240)
    // The desktop's tools, out of the phone's menu.
    expect(row('Bulk add')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'More tools' })).not.toBeInTheDocument()
  })

  it('keeps a friend name half typed, though the form moves', async () => {
    renderApp('sidebar')
    await sidebar()
    await userEvent.click(row('Friends'))
    const pick = await screen.findByRole('button', { name: /Bob/ })
    const name = screen.getByRole('textbox', { name: 'Username' })
    // The desktop's order: the form first.
    expect(name.compareDocumentPosition(pick) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.type(name, 'yug')
    setPhoneFrame('rail')
    expect(name).toBeInTheDocument()
    expect(name).toHaveValue('yug')
    expect(pick.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('keeps Add card open with its search', async () => {
    renderApp('sidebar')
    await sidebar()
    await userEvent.click(row('Add card'))
    const dialog = await screen.findByRole('dialog', { name: 'Add card' })
    // The desktop's dialog, not the whole screen.
    expect(dialog).not.toHaveAttribute('data-layout')
    const search = within(dialog).getByPlaceholderText(/^Search cards by name/)
    await userEvent.type(search, 'Dark')
    setPhoneFrame('rail')
    expect(dialog).toBeInTheDocument()
    expect(dialog).toHaveAttribute('data-layout', 'full-screen')
    expect(search).toBeInTheDocument()
    expect(search).toHaveValue('Dark')
  })

  it('Add card has a finger-sized way back and out, and folding keeps a half-typed quantity', async () => {
    renderApp('sidebar')
    await sidebar()
    await userEvent.click(row('Add card'))
    const dialog = await screen.findByRole('dialog', { name: 'Add card' })
    const inside = within(dialog)
    expect(inside.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
    // One close button, and not the desktop's small one.
    expect(inside.getByRole('button', { name: 'Close' })).toHaveClass('touch-target')
    await userEvent.type(inside.getByPlaceholderText(/^Search cards by name/), 'Dark')
    await userEvent.click(await inside.findByRole('option', { name: /Dark Magician/ }))
    await userEvent.click(await inside.findByRole('option', { name: /LOB-EN005/ }))
    const quantity = await inside.findByLabelText('Quantity')
    await userEvent.clear(quantity)
    await userEvent.type(quantity, '4')
    const back = inside.getByRole('button', { name: 'Back' })
    expect(back).toHaveClass('touch-target')
    setPhoneFrame('rail')
    expect(quantity).toBeInTheDocument()
    expect(quantity).toHaveValue(4)
    expect(back).toBeInTheDocument()
    setPhoneFrame('sidebar')
    expect(quantity).toBeInTheDocument()
    await userEvent.click(back)
    expect(inside.getByPlaceholderText('Filter printings…')).toBeInTheDocument()
    await userEvent.click(inside.getByRole('button', { name: 'Back' }))
    expect(inside.getByPlaceholderText(/^Search cards by name/)).toHaveValue('Dark')
    expect(inside.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument()
  })
})

describe('the sidebar frame', () => {
  it('an open Duo gets the desktop sidebar and no tab bar', async () => {
    renderApp('sidebar')
    expect(await sidebar()).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Tabs' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument()
    expect(row('Add card')).toBeInTheDocument()
    expect(screen.queryByText('Ctrl K')).not.toBeInTheDocument()
  })

  it('the tabs frame keeps the tab bar', async () => {
    renderApp('tabs')
    expect(await screen.findByRole('navigation', { name: 'Tabs' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
  })

  it.each(ALL_GAMES)('every page of %s is one tap away', async (game) => {
    renderApp('sidebar', { games: [game, ...ALL_GAMES.filter((g) => g !== game)] })
    const nav = await sidebar()
    expect(row(`Switch game, showing ${GAMES[game].name}`)).toHaveClass('h-[34px]')
    const pages = navGroups({ def: GAMES[game], friends: true, scan: true })
      .flatMap((g) => g.pages)
      .filter((p) => p.page !== 'scan')
    expect(pages.length).toBeGreaterThan(7)
    for (const { label } of [...pages, { label: 'Settings' }]) {
      await userEvent.click(row(label))
      expect(row(label)).toHaveAttribute('aria-current', 'page')
      expect(
        await within(screen.getByRole('main')).findByRole('heading', { name: label, level: 1 })
      ).toBeInTheDocument()
    }
    expect(nav).toBeInTheDocument()
  })

  it('switches game from a menu with finger-sized rows', async () => {
    renderApp('sidebar', { games: ['ygo', 'pkm'] })
    await sidebar()
    await userEvent.click(row('Switch game, showing Yu-Gi-Oh!'))
    const pokemon = await screen.findByRole('menuitemradio', { name: 'Pokémon' })
    expect(pokemon).toHaveClass('min-h-11')
    await userEvent.click(pokemon)
    expect(await screen.findByRole('button', { name: 'Pokédex' })).toBeInTheDocument()
  })

  it('the scanner is full screen, and closing it brings the sidebar back', async () => {
    renderApp('sidebar')
    await sidebar()
    await userEvent.click(row('Scan'))
    const close = await screen.findByRole('button', { name: 'Close scanner' })
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    await userEvent.click(close)
    expect(await sidebar()).toBeInTheDocument()
  })

  it('a card opens in a side panel that keeps clear of the strip', async () => {
    renderApp('sidebar')
    await sidebar()
    await userEvent.click(row('Collection'))
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveAttribute('data-layout', 'side-panel')
    expect(dialog).toHaveClass(
      'w-[calc(380px+env(safe-area-inset-right))]',
      'pr-[env(safe-area-inset-right)]',
      'pb-[env(safe-area-inset-bottom)]'
    )
    // The large card beside it, once, and none in the panel.
    expect(within(dialog).queryByRole('img', { name: 'Dark Magician' })).toBeNull()
    expect(
      within(screen.getByTestId('card-float')).getAllByRole('presentation', { hidden: true })
    ).toHaveLength(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Back' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it.each(['upright', 'rail', 'tabs'] as const)(
    'turned or folded (%s) with a card open keeps the card, what is typed and the place in it',
    async (to) => {
      renderApp('sidebar')
      await sidebar()
      await userEvent.click(row('Collection'))
      await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
      const dialog = await screen.findByRole('dialog')
      const quantity = await within(dialog).findByLabelText('Quantity')
      await userEvent.clear(quantity)
      await userEvent.type(quantity, '7')
      const notes = within(dialog).getByLabelText('Notes')
      await userEvent.type(notes, 'from Bob')
      const float = screen.getByTestId('card-float')
      // The details start 600 px down with the card over them, and at the top beside it.
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element
      ) {
        const card = dialog.dataset.layout === 'full-screen' ? 600 : 0
        const inSheet = this.getAttribute('data-slot') === 'sheet-header'
        return new DOMRect(0, inSheet ? card - dialog.scrollTop : 0, 0, 0)
      })
      dialog.scrollTop = 150
      fireEvent.scroll(dialog)
      const kept = (): void => {
        expect(screen.getByRole('dialog')).toBe(dialog)
        expect(quantity).toBeInTheDocument()
        expect(quantity).toHaveValue(7)
        expect(notes).toBeInTheDocument()
        expect(notes).toHaveValue('from Bob')
      }
      for (let i = 0; i < 2; i++) {
        setPhoneFrame(to)
        expect(dialog).toHaveAttribute('data-layout', 'full-screen')
        expect(within(dialog).getByRole('img', { name: 'Dark Magician' })).toBeInTheDocument()
        expect(float).toHaveClass('hidden')
        expect(float.querySelector('img')).toBeNull()
        expect(dialog.scrollTop).toBe(750)
        kept()
        fireEvent.scroll(dialog)
        setPhoneFrame('sidebar')
        expect(dialog).toHaveAttribute('data-layout', 'side-panel')
        expect(float).not.toHaveClass('hidden')
        expect(float.querySelector('img')).not.toBeNull()
        expect(dialog.scrollTop).toBe(150)
        kept()
        fireEvent.scroll(dialog)
      }
    }
  )

  it('turned while typing, keeps the field in view', async () => {
    renderApp('upright')
    await sidebar()
    await userEvent.click(row('Collection'))
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    const dialog = await screen.findByRole('dialog')
    const notes = await within(dialog).findByLabelText('Notes')
    await userEvent.type(notes, 'a')
    // On its side the window is 600 px high, and the field is 900 px down.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element
    ) {
      if (this === dialog) return new DOMRect(0, 0, 0, 600)
      return new DOMRect(0, this === notes ? 900 - dialog.scrollTop : 0, 0, 40)
    })
    setPhoneFrame('sidebar')
    expect(dialog.scrollTop).toBe(620)
  })

  it('upright, a card fills the screen but keeps to 60% of it below the status bar; folded, as ever', async () => {
    renderApp('upright')
    await sidebar()
    await userEvent.click(row('Collection'))
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    const dialog = await screen.findByRole('dialog')
    const width = (): string =>
      within(dialog).getByRole('img', { name: 'Dark Magician' }).closest('[class*="perspective"]')!
        .className
    expect(dialog).toHaveAttribute('data-layout', 'full-screen')
    expect(width()).toContain(
      '(var(--window-h,100dvh)-env(safe-area-inset-top))*0.6*var(--card-aspect)'
    )
    setPhoneFrame('rail')
    expect(dialog).toHaveAttribute('data-layout', 'full-screen')
    expect(width()).toContain('w-[min(100%,calc((100dvh-13rem)*var(--card-aspect)))]')
  })

  it('puts the card text before the copies in the panel, as on the desktop', async () => {
    renderApp('sidebar')
    await sidebar()
    await userEvent.click(row('Collection'))
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    const text = await screen.findByText('A wizard.')
    const plus = await screen.findByRole('button', { name: /^Add one Dark Magician/ })
    expect(text.compareDocumentPosition(plus) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    setPhoneFrame('rail')
    expect(plus.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("the panel's Back and a set's own buttons have finger-sized targets", async () => {
    renderApp('sidebar')
    await sidebar()
    await userEvent.click(row('Sets'))
    await userEvent.click(await screen.findByRole('button', { name: /Metal Raiders/ }))
    expect(await screen.findByRole('button', { name: 'Bulk add' })).toHaveClass('touch-target')
    for (const name of ['Each card once', 'Every rarity'])
      expect(screen.getByRole('radio', { name })).toHaveClass('touch-target')
    await userEvent.click(row('Collection'))
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Back' })).toHaveClass('touch-target')
  })

  it('tapping beside the panel closes it', async () => {
    renderApp('sidebar')
    await sidebar()
    await userEvent.click(row('Collection'))
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    await screen.findByRole('dialog')
    // On the card itself it doesn't.
    const card = screen.getByTestId('card-float').querySelector('img')!
    fireEvent.pointerDown(card, { pointerType: 'touch' })
    fireEvent.click(card)
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await userEvent.click(document.querySelector('[data-slot="sheet-overlay"]')!)
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('sizes the cards for the page, whatever size was picked before', async () => {
    renderApp('sidebar')
    await sidebar()
    const shell = document.querySelector<HTMLElement>('[data-phone-shell]')!
    expect(shell.style.getPropertyValue('--card-scale')).toBe('0.71')
    setPhoneFrame('rail')
    expect(shell.style.getPropertyValue('--card-scale')).toBe('1')
  })

  it('drops toasts lower with no tab bar under them, but not over the scanner', async () => {
    const lift = (): string => document.documentElement.style.getPropertyValue('--toast-lift')
    renderApp('sidebar')
    await sidebar()
    expect(lift()).toBe('1rem')
    await userEvent.click(row('Scan'))
    await screen.findByRole('button', { name: 'Close scanner' })
    expect(lift()).toBe('')
    await userEvent.click(row('Close scanner'))
    await sidebar()
    expect(lift()).toBe('1rem')
    setPhoneFrame('rail')
    expect(lift()).toBe('1rem')
    setPhoneFrame('tabs')
    expect(lift()).toBe('')
  })

  it('keeps the status line above the home indicator, through a fold', async () => {
    renderApp('sidebar', { sync: { waiting: 2 } })
    await sidebar()
    const line = await screen.findByText('2 waiting to sync')
    const notices = line.closest('[data-notices]')
    expect(notices).toHaveClass('not-empty:pb-[env(safe-area-inset-bottom)]')
    setPhoneFrame('rail')
    expect(line).toBeInTheDocument()
    expect(notices).toHaveClass('not-empty:pb-[env(safe-area-inset-bottom)]')
    setPhoneFrame('tabs')
    expect(line).toBeInTheDocument()
    // The tab bar under it clears the home indicator there.
    expect(notices).not.toHaveClass('not-empty:pb-[env(safe-area-inset-bottom)]')
  })
})

describe('card size', () => {
  it('is not offered in any phone frame', () => {
    for (const frame of ['sidebar', 'rail', 'tabs'] as const) {
      const view = renderWithProviders(
        <PhoneFrameContext.Provider value={frame}>
          <CardSizePicker />
        </PhoneFrameContext.Provider>,
        { api: createMockApi({ window: { platform: 'phone' } }) }
      )
      expect(screen.queryByRole('radiogroup', { name: 'Card size' })).not.toBeInTheDocument()
      view.unmount()
    }
    renderWithProviders(<CardSizePicker />, {
      api: createMockApi({ window: { platform: 'linux' } })
    })
    expect(screen.getByRole('radiogroup', { name: 'Card size' })).toBeInTheDocument()
  })
})

describe('side panel swipes', () => {
  /** The panel as an open Duo lays it out: 380 px of card and the 84 px strip, from x = 487. */
  const LEFT = 487
  /** Turns the window upright, or back on its side. */
  let turn: (tall: boolean) => void
  function renderPanel(
    nav?: PanelNav,
    flip?: { back: boolean; onFlip: () => void },
    startTall = false
  ): { sheet: HTMLElement; float: HTMLElement; card: HTMLElement; onClose: () => void } {
    setPhoneFrame('sidebar')
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.dataset.layout === 'side-panel' ? LEFT : 0
    })
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
      if (this.getAttribute('data-layout') === 'side-panel') return 464
      if (this.getAttribute('data-testid') === 'card-float') return LEFT
      return this.parentElement?.getAttribute('data-layout') === 'side-panel' ? 380 : 0
    })
    const onClose = vi.fn()
    function Turning(): React.JSX.Element {
      const [tall, setTall] = useState(startTall)
      turn = (to) => act(() => setTall(to))
      return (
        <PhoneFrameContext.Provider value="sidebar">
          <TallWindowContext.Provider value={tall}>
            <CardSheet onClose={onClose}>
              <PanelCardArt imageId={101} alt="Dark Magician" nav={nav} flip={flip} />
            </CardSheet>
          </TallWindowContext.Provider>
        </PhoneFrameContext.Provider>
      )
    }
    renderWithProviders(<Turning />, {
      api: createMockApi({ window: { platform: 'phone' } })
    })
    const float = screen.getByTestId('card-float')
    const card = float.querySelector('img')!
    return { sheet: screen.getByRole('dialog'), float, card, onClose }
  }
  /** A slow one-finger drag along y = 300, so only its length counts; `lift` ends it. */
  function drag(el: Element, from: number, to: number, lift = true): void {
    let now = 1000
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const at = (x: number): object => {
      const touch = { clientX: x, clientY: 300 }
      return { touches: [touch], changedTouches: [touch] }
    }
    fireEvent.touchStart(el, at(from))
    for (let i = 1; i <= 20; i++) {
      now += 50
      fireEvent.touchMove(el, at(from + ((to - from) * i) / 20))
    }
    if (lift) fireEvent.touchEnd(el, { ...at(to), touches: [] })
    clock.mockRestore()
  }

  it("back starts at the panel's left edge, and goes by the panel's width", async () => {
    const { sheet, onClose } = renderPanel()
    drag(sheet, LEFT + 8, LEFT + 108)
    await new Promise((r) => setTimeout(r, 300))
    expect(onClose).not.toHaveBeenCalled()
    expect(sheet.style.transform).toBe('')
    // Over a third of the panel, though nowhere near a third of the window.
    drag(sheet, LEFT + 8, LEFT + 150)
    // It slides all the way off, strip included.
    expect(sheet.style.transform).toBe('translateX(464px)')
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('a swipe across the panel still steps between cards', () => {
    const nav = { prev: vi.fn(), next: vi.fn() }
    const { sheet, onClose } = renderPanel(nav)
    vi.useFakeTimers()
    try {
      drag(sheet, LEFT + 200, LEFT + 80)
      vi.advanceTimersByTime(200)
      expect(nav.next).toHaveBeenCalledTimes(1)
      drag(sheet, LEFT + 80, LEFT + 200)
      vi.advanceTimersByTime(200)
      expect(nav.prev).toHaveBeenCalledTimes(1)
      expect(onClose).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
  const moved = (float: HTMLElement): HTMLElement => float.firstElementChild as HTMLElement

  it('a swipe across the floating card steps, moving it and the details together', () => {
    const nav = { prev: vi.fn(), next: vi.fn() }
    const { sheet, float, card, onClose } = renderPanel(nav)
    const page = sheet.children[1] as HTMLElement
    drag(card, 300, 240, false)
    expect(moved(float).style.transform).toBe('translateX(-60px)')
    expect(page.style.transform).toBe('translateX(-60px)')
    vi.useFakeTimers()
    try {
      drag(card, 300, 180)
      // Off across the space beside the panel, then the next from the other side.
      expect(moved(float).style.transform).toBe('translateX(-487px)')
      vi.advanceTimersByTime(200)
      expect(nav.next).toHaveBeenCalledTimes(1)
      expect(moved(float).style.transition).toContain('transform 280ms')
      drag(card, 30, 150)
      vi.advanceTimersByTime(200)
      expect(nav.prev).toHaveBeenCalledTimes(1)
      expect(onClose).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('the floating card pulls back at the ends of the list', () => {
    const { float, card } = renderPanel({ prev: vi.fn() })
    drag(card, 300, 100, false)
    const dx = Number(/-([\d.]+)px/.exec(moved(float).style.transform)![1])
    expect(dx).toBeLessThan(48)
    fireEvent.touchEnd(card, { touches: [], changedTouches: [{ clientX: 100, clientY: 300 }] })
    expect(moved(float).style.transform).toBe('')
  })

  it("the floating card fades with a swipe back from the panel's edge", async () => {
    const { sheet, float, onClose } = renderPanel()
    drag(sheet, LEFT + 8, LEFT + 124, false)
    expect(moved(float).style.opacity).toBe('0.75')
    expect(moved(float).style.transform).toBe('')
    fireEvent.touchCancel(sheet)
    expect(moved(float).style.opacity).toBe('')
    drag(sheet, LEFT + 8, LEFT + 200)
    expect(moved(float).style.opacity).toBe('0')
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('has a flip button on the floating card, and one in the panel for screen readers', () => {
    const onFlip = vi.fn()
    const { float } = renderPanel(undefined, { back: false, onFlip })
    fireEvent.click(within(float).getByRole('button', { name: 'Show back face', hidden: true }))
    const spoken = screen.getByRole('button', { name: 'Show back face' })
    expect(spoken).toHaveClass('sr-only')
    fireEvent.click(spoken)
    expect(onFlip).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
  it.each([
    ['wide', false],
    ['tall', true]
  ])('turned in the middle of a swipe (from %s), nothing stays shifted', (_n, tall) => {
    const nav = { prev: vi.fn(), next: vi.fn() }
    const { sheet, float, onClose } = renderPanel(nav, undefined, tall)
    const page = sheet.children[1] as HTMLElement
    const art = (tall ? sheet : float).querySelector('img')!
    const still = (): void => {
      for (const el of [sheet, page, moved(float)]) {
        expect(el.style.transform).toBe('')
        expect(el.style.opacity).toBe('')
        expect(el.style.transition).toBe('')
      }
    }
    drag(art, 300, 240, false)
    expect(page.style.transform).toBe('translateX(-60px)')
    // The image under the finger goes, and the touch's end with it.
    turn(!tall)
    expect(art).not.toBeInTheDocument()
    still()
    // Whatever still comes from that finger moves nothing and steps nowhere.
    const touch = { clientX: 60, clientY: 300 }
    for (const el of [sheet, float]) {
      fireEvent.touchMove(el, { touches: [touch], changedTouches: [touch] })
      fireEvent.touchEnd(el, { touches: [], changedTouches: [touch] })
    }
    still()
    turn(tall)
    still()
    // The same for a swipe back from the edge.
    const edge = tall ? 0 : LEFT
    drag(sheet, edge + 8, edge + 60, false)
    expect(sheet.style.transform).toBe('translateX(52px)')
    turn(!tall)
    still()
    expect(nav.next).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('turned while a swiped card slides off, the step still finishes', () => {
    const nav = { next: vi.fn() }
    const { sheet, card } = renderPanel(nav)
    vi.useFakeTimers()
    try {
      drag(card, 300, 150)
      turn(true)
      act(() => void vi.advanceTimersByTime(200))
      expect(nav.next).toHaveBeenCalledTimes(1)
      expect((sheet.children[1] as HTMLElement).style.transform).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })

  it('the floating flip button leaves the focus where it is, and has no blur over the card', () => {
    const { float } = renderPanel(undefined, { back: false, onFlip: vi.fn() })
    const button = within(float).getByRole('button', { name: 'Show back face', hidden: true })
    // False: the default, which would take the focus from the field being typed in, is prevented.
    expect(fireEvent.mouseDown(button)).toBe(false)
    expect(button.className).not.toContain('backdrop-blur')
    turn(true)
    expect(screen.getByRole('button', { name: 'Show back face' }).className).not.toContain(
      'backdrop-blur'
    )
  })

  it.each([
    ['floating', false],
    ['upright', true]
  ])('the %s flip button ignores only a tap that began under a menu', async (_n, tall) => {
    const onFlip = vi.fn()
    const { float } = renderPanel(undefined, { back: false, onFlip }, tall)
    const part = tall ? within(screen.getByRole('dialog')) : within(float)
    const button = part.getByRole('button', { name: 'Show back face', hidden: true })
    // A screen reader's: no press, though it may say it's a tap.
    fireEvent.click(button, { detail: 1 })
    expect(onFlip).toHaveBeenCalledTimes(1)
    // The dialog holds the focus, so beside the floating card the keyboard has the panel's own button.
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Show back face' }).focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard(' ')
    expect(onFlip).toHaveBeenCalledTimes(3)

    vi.useFakeTimers()
    try {
      // Radix turns the panel off under a menu. The menu closes during the tap, so the click lands here.
      const sheet = screen.getByRole('dialog')
      sheet.style.pointerEvents = 'none'
      fireEvent.pointerDown(document.body)
      sheet.style.pointerEvents = 'auto'
      fireEvent.pointerUp(document.body)
      fireEvent.click(button, { detail: 1 })
      expect(onFlip).toHaveBeenCalledTimes(3)
      // Then a screen reader's again, with no press to end the last one.
      vi.advanceTimersByTime(1000)
      fireEvent.click(button, { detail: 1 })
      expect(onFlip).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
    fireEvent.pointerDown(button)
    fireEvent.pointerUp(button)
    fireEvent.click(button, { detail: 1 })
    expect(onFlip).toHaveBeenCalledTimes(5)
  })

  it('the floating card comes in without moving when motion is reduced', () => {
    const { float } = renderPanel()
    const slot = moved(float).firstElementChild
    expect(slot).toHaveClass('animate-in', 'motion-reduce:animate-none')
  })
})
