import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type {
  BrowseCard,
  BrowseFilters,
  CardDetail,
  ChecklistCard,
  EntryView,
  Printing,
  SetSummary
} from '@shared/types'
import { BrowsePage } from '@/features/browse/BrowsePage'
import { toast } from 'sonner'
import { createMockApi, renderWithProviders, type DeepPartial } from './mockApi'
import type { Api } from '@shared/ipc'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() }, Toaster: () => null }))

const card = (id: number, name: string, o: Partial<BrowseCard> = {}): BrowseCard => ({
  id,
  name,
  type: 'Normal Monster',
  frameType: 'normal',
  attribute: 'DARK',
  race: 'Spellcaster',
  level: 7,
  linkval: null,
  atk: 2500,
  def: 2100,
  imageId: id,
  price: 7.5,
  releasedAt: '2002-03-08',
  owned: 0,
  defaultPrintingId: id * 10,
  ...o
})

const printing = (id: number, extra: Partial<Printing> = {}): Printing => ({
  id,
  cardId: 1,
  setName: 'Legend of Blue Eyes',
  setCode: `LOB-EN00${id}`,
  setRarity: 'Ultra Rare',
  setRarityCode: '(UR)',
  language: 'en',
  setPrice: 10,
  missingFromApi: false,
  ...extra
})

const detail: CardDetail = {
  card: {
    id: 1,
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
    desc: 'The ultimate wizard.',
    tcgplayerPrice: 1
  },
  printings: [
    printing(11, { setName: 'Duelist Pack', setCode: 'DP-JP001', language: 'ja' }),
    printing(10)
  ],
  images: [{ imageId: 1, cardId: 1, sortOrder: 0 }]
}

const copy: EntryView = {
  id: 7,
  quantity: 2,
  notes: '',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  card: detail.card,
  printing: printing(10),
  imageId: 1,
  printingScan: true,
  unitPrice: 10,
  priceApproximate: false,
  priceSource: 'ygoprodeck',
  priceCheckedAt: null,
  priceListingCount: null,
  noPriceReason: null,
  totalValue: 20
}

const setup = (
  cards: BrowseCard[],
  total = cards.length,
  api: DeepPartial<Api> = {}
): { browse: ReturnType<typeof vi.fn>; onAddCard: ReturnType<typeof vi.fn> } => {
  const browse = vi.fn(async (f: BrowseFilters) => ({
    cards: cards.slice(f.offset ?? 0, (f.offset ?? 0) + (f.limit ?? 120)),
    total
  }))
  const onAddCard = vi.fn()
  renderWithProviders(<BrowsePage onAddCard={onAddCard} />, {
    api: createMockApi({ ...api, cards: { browse, get: async () => detail, ...api.cards } })
  })
  return { browse, onAddCard }
}

/** The checklist card sets.adjust answers with, holding one printing's owned count. */
const answer = (printingId: number, owned: number): ChecklistCard =>
  ({
    owned,
    rarities: [{ owned, codes: [{ printingId, setCode: 'LOB-EN0010', owned }] }]
  }) as ChecklistCard

/**
 * A server holding Dark Magician's LOB copies: sets.adjust settles one call per release (or
 * rejection), and forCard reports what has been settled.
 */
function lobServer(): {
  api: DeepPartial<Api>
  adjust: ReturnType<typeof vi.fn>
  release: () => void
  reject: (e: Error) => void
} {
  let owned = 0
  const waiting: ((e?: Error) => void)[] = []
  const adjust = vi.fn(
    (_s: string, _l: string, printingId: number, delta: 1 | -1) =>
      new Promise<ChecklistCard>((resolve, rej) => {
        waiting.push((e) => {
          if (e) return rej(e)
          owned = Math.max(0, owned + delta)
          resolve(answer(printingId, owned))
        })
      })
  )
  const forCard = vi.fn(async () => (owned > 0 ? [{ ...copy, quantity: owned }] : []))
  return {
    api: { sets: { adjust }, collection: { forCard } },
    adjust,
    release: () => waiting.shift()!(),
    reject: (e) => waiting.shift()!(e)
  }
}

const LOB_ROW = 'Dark Magician LOB-EN0010 Ultra Rare'

/** The panel's printing pills, each named for its printing. */
const findPills = (panel: HTMLElement): Promise<HTMLElement[]> =>
  within(panel).findAllByRole('button', { name: /^Dark Magician [A-Z]+-/ })

async function openLobStepper(server: ReturnType<typeof lobServer>): Promise<{
  panel: HTMLElement
  plus: HTMLElement
  minus: HTMLElement
  count: () => string | null
  browse: ReturnType<typeof vi.fn>
}> {
  const { browse } = setup([card(1, 'Dark Magician')], 1, server.api)
  await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
  const panel = await screen.findByRole('dialog')
  const row = await within(panel).findByRole('group', { name: LOB_ROW })
  return {
    panel,
    plus: within(row).getByRole('button', { name: `Add one ${LOB_ROW}` }),
    minus: within(row).getByRole('button', { name: `Remove one ${LOB_ROW}` }),
    count: () => row.querySelector('[aria-busy]')!.textContent,
    browse
  }
}

describe('Browse version tiles', () => {
  it('keys a version tile apart from the plain tile of the same card', async () => {
    const cards = [
      card(1, 'Dark Magician', {
        focusPrintingId: 11,
        focusLabel: 'DP JP001',
        defaultPrintingId: 10
      }),
      card(1, 'Dark Magician', { defaultPrintingId: 10 }),
      card(2, 'Kuriboh')
    ]
    // Both printings English, so neither is hidden by the language filter.
    const both = {
      ...detail,
      printings: [printing(10), printing(11, { setName: 'Duelist Pack', setCode: 'DP-EN001' })]
    }
    const get = vi.fn(async () => both)
    setup(cards, 3, { cards: { get } })
    const tiles = await screen.findAllByRole('button', { name: /^Dark Magician/ })
    expect(tiles).toHaveLength(2)
    expect(tiles[0]).toHaveTextContent('DP JP001')
    expect(tiles[1]).not.toHaveTextContent('DP JP001')
    expect(tiles[0].getAttribute('data-nav-key')).not.toBe(tiles[1].getAttribute('data-nav-key'))

    // The focus tile opens the panel on its printing (DP-EN001 is printing 11, the plain default is 10).
    await userEvent.click(tiles[0])
    const panel = await screen.findByRole('dialog')
    const pills = await findPills(panel)
    expect(pills[0]).toHaveAccessibleName(/DP-EN001/)

    // Next from the focus tile is the plain tile of the same card, then Kuriboh: with ids as keys
    // the plain tile is mistaken for the focus tile and the step never gets past it.
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument())
    // Next from the plain tile is Kuriboh: the plain tile isn't mistaken for the focus tile.
    await userEvent.keyboard('{ArrowRight}')
    expect(await within(screen.getByRole('dialog')).findByText('Kuriboh')).toBeInTheDocument()
  })
})

describe('Browse tile art', () => {
  it("shows the photo of the printing it opens on, unfiltered too (a Starlight Rare's)", async () => {
    setup([
      card(1, 'Dark Magician', { defaultPrintingId: 10 }),
      card(2, 'Kuriboh', { focusPrintingId: 21, focusLabel: 'DP EN001', defaultPrintingId: 21 })
    ])
    const [dm, kuriboh] = await screen.findAllByRole('button', { name: /^(Dark Magician|Kuriboh)/ })
    expect(within(dm).getByTestId('printing-scan')).toHaveAttribute(
      'src',
      'ygo-img://printing-small/10'
    )
    expect(within(kuriboh).getByTestId('printing-scan')).toHaveAttribute(
      'src',
      'ygo-img://printing-small/21'
    )
  })
})

describe('BrowseCardPanel steppers', () => {
  it('counts a click before the server answers', async () => {
    const server = lobServer()
    const { panel, plus, count } = await openLobStepper(server)
    await userEvent.click(plus)
    expect(count()).toBe('1')
    expect(within(panel).getByText('You have 1')).toBeInTheDocument()
    expect(server.adjust).toHaveBeenCalledWith('Legend of Blue Eyes', 'en', 10, 1)
    server.release()
    await waitFor(() => expect(within(panel).getByText('1')).toHaveAttribute('aria-busy', 'false'))
    expect(count()).toBe('1')
  })

  it('rapid clicks add up, are sent one at a time, and settle on the server count', async () => {
    const server = lobServer()
    const { panel, plus, minus, count } = await openLobStepper(server)
    await userEvent.click(plus)
    await userEvent.click(plus)
    await userEvent.click(plus)
    await userEvent.click(minus)
    expect(count()).toBe('2')
    expect(server.adjust).toHaveBeenCalledTimes(1)
    for (let i = 1; i <= 4; i++) {
      server.release()
      if (i < 4) await waitFor(() => expect(server.adjust).toHaveBeenCalledTimes(i + 1))
      expect(count()).toBe('2')
    }
    await waitFor(() => expect(within(panel).getByText('You have 2')).toBeInTheDocument())
    expect(server.adjust.mock.calls.map((c) => c[3])).toEqual([1, 1, 1, -1])
  })

  it('a failed click rolls back and toasts', async () => {
    const server = lobServer()
    const { panel, plus, count } = await openLobStepper(server)
    await userEvent.click(plus)
    await userEvent.click(plus)
    expect(count()).toBe('2')
    server.release()
    await waitFor(() => expect(server.adjust).toHaveBeenCalledTimes(2))
    server.reject(new Error('Database is locked'))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Database is locked'))
    await waitFor(() => expect(count()).toBe('1'))
    expect(within(panel).getByText('You have 1')).toBeInTheDocument()
  })

  it('patches the owned count into Browse instead of refetching every page', async () => {
    const server = lobServer()
    const { plus, browse } = await openLobStepper(server)
    const fetched = browse.mock.calls.length
    await userEvent.click(plus)
    await userEvent.click(plus)
    server.release()
    await waitFor(() => expect(server.adjust).toHaveBeenCalledTimes(2))
    server.release()
    const tile = screen.getAllByRole('button', { name: /^Dark Magician/, hidden: true })[0]
    await waitFor(() => expect(within(tile).getByText('×2')).toBeInTheDocument())
    // Give any background refetch a chance to run.
    await new Promise((r) => setTimeout(r, 20))
    expect(browse).toHaveBeenCalledTimes(fetched)
  })
})

describe('BrowseCardPanel picked printing', () => {
  const JA_ROW = 'Dark Magician DP-JP001 Ultra Rare'

  it('marks the shown printing, follows clicks, and survives +', async () => {
    const server = lobServer()
    const { panel } = await openLobStepper(server)
    await userEvent.click(within(panel).getByRole('button', { name: 'All languages' }))
    const lob = within(panel).getByRole('button', { name: LOB_ROW })
    const ja = within(panel).getByRole('button', { name: JA_ROW })
    expect(lob).toHaveAttribute('aria-pressed', 'true')
    expect(ja).toHaveAttribute('aria-pressed', 'false')
    lob.focus()
    expect(lob).toHaveFocus()
    await userEvent.click(ja)
    expect(ja).toHaveAttribute('aria-pressed', 'true')
    expect(lob).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(lob)
    await userEvent.click(within(panel).getByRole('button', { name: `Add one ${LOB_ROW}` }))
    expect(lob).toHaveAttribute('aria-pressed', 'true')
    ja.focus()
    await userEvent.keyboard(' ')
    expect(ja).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('BrowsePage', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('shows every card with stats, price, owned count and the total', async () => {
    setup([
      card(1, 'Dark Magician', { owned: 2 }),
      card(2, 'Pot of Greed', { atk: null, def: null, race: 'Normal' })
    ])
    const dm = await screen.findByRole('button', { name: /^Dark Magician/ })
    expect(dm).toHaveTextContent('★7 · 2500 / 2100')
    expect(dm).toHaveTextContent('$7.50')
    expect(within(dm).getByText('×2')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Pot of Greed/ })).toHaveTextContent('Normal')
    expect(screen.getByText('Cards')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('lists sets by their English code', async () => {
    setup([card(1, 'Dark Magician')], 1, {
      cards: {
        browseFacets: async () => ({
          cardTypes: [],
          attributes: [],
          races: [],
          archetypes: [],
          setNames: ['Legend of Blue Eyes White Dragon'],
          rarities: [],
          languages: ['en']
        })
      },
      sets: {
        names: async () =>
          [
            { setName: 'Legend of Blue Eyes White Dragon', setCode: 'LOB-JP', language: 'ja' },
            { setName: 'Legend of Blue Eyes White Dragon', setCode: 'LOB', language: 'en' }
          ] as SetSummary[]
      }
    })
    await screen.findByRole('button', { name: /^Dark Magician/ })
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    expect(
      await screen.findByRole('button', { name: 'LOB - Legend of Blue Eyes White Dragon' })
    ).toBeInTheDocument()
  })

  it('search, the owned tab and sort go to the query', async () => {
    const { browse } = setup([card(1, 'Dark Magician')])
    await screen.findByRole('button', { name: /^Dark Magician/ })
    await userEvent.type(screen.getByLabelText('Search cards'), 'dark')
    await waitFor(() =>
      expect(browse).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'dark' }))
    )
    await userEvent.click(screen.getByRole('radio', { name: 'Not owned' }))
    await waitFor(() =>
      expect(browse).toHaveBeenLastCalledWith(
        expect.objectContaining({ owned: 'missing', offset: 0 })
      )
    )
  })

  it('Clear all clears the filters; the search, sort and Show tab stay', async () => {
    const { browse } = setup([card(1, 'Dark Magician')], 1, {
      cards: {
        browseFacets: async () => ({
          cardTypes: ['Normal Monster'],
          attributes: [],
          races: [],
          archetypes: [],
          setNames: [],
          rarities: [],
          languages: ['en', 'de']
        })
      }
    })
    await screen.findByRole('button', { name: /^Dark Magician/ })
    await userEvent.type(screen.getByLabelText('Search cards'), 'dark')
    await userEvent.click(screen.getByRole('combobox', { name: 'Sort by' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Price: low to high' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Not owned' }))
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    await userEvent.click(await screen.findByRole('button', { name: 'German' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Normal Monster' }))
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: 'Filters, 2 active' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove Normal Monster filter' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove German filter' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear all' }))
    await waitFor(() =>
      expect(browse).toHaveBeenLastCalledWith(
        expect.objectContaining({
          q: 'dark',
          sort: 'price',
          dir: 'asc',
          owned: 'missing',
          language: 'en'
        })
      )
    )
    expect(browse.mock.lastCall?.[0].cardTypes).toBeUndefined()
    expect(localStorage.getItem('language.filter')).toBe('en')
    expect(screen.getByLabelText('Search cards')).toHaveValue('dark')
  })

  it('filters by the shared language (English by default), with its sets and rarities', async () => {
    const browseFacets = vi.fn(async (language?: string) => ({
      cardTypes: [],
      attributes: [],
      races: [],
      archetypes: [],
      setNames: [language === 'de' ? 'Duelist Pack' : 'Legend of Blue Eyes'],
      rarities: [],
      languages: ['en' as const, 'de' as const]
    }))
    const { browse } = setup([card(1, 'Dark Magician')], 1, { cards: { browseFacets } })
    await screen.findByRole('button', { name: /^Dark Magician/ })
    expect(browse).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'en' }))
    expect(browseFacets).toHaveBeenLastCalledWith('en')
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    expect(screen.getByRole('button', { name: 'Language' })).toBeInTheDocument()
    // Only the languages the catalog has printings in.
    expect(screen.queryByRole('button', { name: 'Korean' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'German' }))
    await waitFor(() =>
      expect(browse).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'de' }))
    )
    expect(browseFacets).toHaveBeenLastCalledWith('de')
    expect(await screen.findByRole('button', { name: 'Duelist Pack' })).toBeInTheDocument()
    // The Collection page reads the same setting.
    expect(localStorage.getItem('language.filter')).toBe('de')
    await userEvent.click(screen.getByRole('button', { name: 'All' }))
    await waitFor(() =>
      expect(browse).toHaveBeenLastCalledWith(expect.objectContaining({ language: undefined }))
    )
    expect(browseFacets).toHaveBeenLastCalledWith(undefined)
  })

  it('a language with no cards offers every language', async () => {
    localStorage.setItem('language.filter', 'ko')
    const { browse } = setup([])
    expect(await screen.findByText('No Korean cards')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show all languages' }))
    await waitFor(() =>
      expect(browse).toHaveBeenLastCalledWith(expect.objectContaining({ language: undefined }))
    )
  })

  it('clicking a card not owned opens a panel with a stepper per printing, English first', async () => {
    const adjust = vi.fn(async (_s: string, _l: string, id: number) => answer(id, 1))
    setup([card(1, 'Dark Magician')], 1, { sets: { adjust } })
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    const panel = await screen.findByRole('dialog')
    expect(within(panel).getByText('You have none yet')).toBeInTheDocument()
    // English first: the Japanese printing waits behind All languages.
    const english = await findPills(panel)
    expect(english.map((r) => r.getAttribute('aria-label'))).toEqual([
      'Dark Magician LOB-EN0010 Ultra Rare'
    ])
    await userEvent.click(within(panel).getByRole('button', { name: 'All languages' }))
    const all = await findPills(panel)
    expect(all.map((r) => r.getAttribute('aria-label')).sort()).toEqual([
      'Dark Magician DP-JP001 Ultra Rare',
      'Dark Magician LOB-EN0010 Ultra Rare'
    ])
    await userEvent.click(
      within(panel).getByRole('button', { name: 'Dark Magician DP-JP001 Ultra Rare' })
    )
    await userEvent.click(
      within(panel).getByRole('button', { name: 'Add one Dark Magician DP-JP001 Ultra Rare' })
    )
    await waitFor(() => expect(adjust).toHaveBeenCalledWith('Duelist Pack', 'ja', 11, 1))
  })

  it('the panel prices the printing its art shows, and each printing its own price', async () => {
    setup([card(1, 'Dark Magician')])
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    const panel = await screen.findByRole('dialog')
    await findPills(panel)
    expect(within(panel).getByText(/^Market price/).parentElement).toHaveTextContent(
      'Market price · Ultra Rare $10.00'
    )
    await userEvent.click(within(panel).getByRole('button', { name: 'All languages' }))
    const pills = await findPills(panel)
    expect(pills).toHaveLength(2)
    for (const pill of pills) expect(within(pill).getByText('$10.00')).toBeInTheDocument()
  })

  it('the panel falls back to the cheapest-printing price, saying so', async () => {
    setup([card(1, 'Dark Magician', { defaultPrintingId: null })])
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    const panel = await screen.findByRole('dialog')
    await findPills(panel)
    expect(within(panel).getByText(/^Market price/).parentElement).toHaveTextContent(
      'Market price · cheapest printing $7.50'
    )
  })

  it('More options… in the panel opens Add with the default printing', async () => {
    const { onAddCard } = setup([card(1, 'Dark Magician')])
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    const panel = await screen.findByRole('dialog')
    await userEvent.click(within(panel).getByRole('button', { name: 'More options…' }))
    expect(onAddCard).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, name: 'Dark Magician' }),
      10
    )
  })

  it('clicking an owned card opens its first copy in the entry editor', async () => {
    setup([card(1, 'Dark Magician', { owned: 2 })], 1, {
      collection: { forCard: async () => [copy] }
    })
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    const panel = await screen.findByRole('dialog')
    expect(await within(panel).findByLabelText('Quantity')).toBeInTheDocument()
  })

  it('arrows step through the results, opening each as a click would', async () => {
    setup([card(1, 'Dark Magician', { owned: 2 }), card(2, 'Pot of Greed')], 2, {
      collection: { forCard: async (id: number) => (id === 1 ? [copy] : []) }
    })
    await userEvent.click(await screen.findByRole('button', { name: /^Dark Magician/ }))
    const panel = await screen.findByRole('dialog')
    expect(await within(panel).findByLabelText('Quantity')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Previous card' })[0]).toBeDisabled()

    await userEvent.click(screen.getAllByRole('button', { name: 'Next card' })[0])
    expect(await within(panel).findByText('You have none yet')).toBeInTheDocument()
    expect(within(panel).getByRole('heading', { name: 'Pot of Greed' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Next card' })[0]).toBeDisabled()
    // Owned and not owned are one panel in one sheet.
    expect(screen.getByRole('dialog')).toBe(panel)

    await userEvent.click(screen.getAllByRole('button', { name: 'Previous card' })[0])
    expect(await within(panel).findByLabelText('Quantity')).toBeInTheDocument()
  })

  it('Load more fetches the next page', async () => {
    const many = Array.from({ length: 130 }, (_, i) =>
      card(i + 1, `Card ${String(i + 1).padStart(3, '0')}`)
    )
    const { browse } = setup(many)
    await screen.findByRole('button', { name: /^Card 001/ })
    expect(screen.queryByRole('button', { name: /^Card 121/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByRole('button', { name: /^Card 121/ })).toBeInTheDocument()
    expect(browse).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 120 }))
  })
})
