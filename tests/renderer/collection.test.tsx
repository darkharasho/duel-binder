import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import type { CardDetail, CardRow, EntryView, Printing, SetSummary } from '@shared/types'
import { CollectionPage } from '@/features/collection/CollectionPage'
import { createMockApi, renderWithProviders } from './mockApi'
import { stubWideWindow } from './filterTestHelpers'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() }, Toaster: () => null }))

const card = (id: number, name: string): CardRow => ({
  id,
  name,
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
})
const printing = (id: number, cardId: number, extra: Partial<Printing> = {}): Printing => ({
  id,
  cardId,
  setName: 'Legend of Blue Eyes',
  setCode: `LOB-EN00${id}`,
  setRarity: 'Ultra Rare',
  setRarityCode: '(UR)',
  language: 'en',
  setPrice: 10,
  missingFromApi: false,
  ...extra
})
const entry = (id: number, name: string, extra: Partial<EntryView> = {}): EntryView => ({
  id,
  quantity: 2,
  notes: '',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  card: card(100 + id, name),
  printing: printing(id, 100 + id),
  imageId: 100 + id,
  printingScan: true,
  unitPrice: 10,
  priceApproximate: false,
  priceSource: 'ygoprodeck',
  priceCheckedAt: null,
  priceListingCount: null,
  noPriceReason: null,
  totalValue: 20,
  ...extra
})

const dm = entry(1, 'Dark Magician')
const bew = entry(2, 'Blue-Eyes White Dragon')

const dmDetail: CardDetail = {
  card: dm.card,
  printings: [dm.printing, printing(5, dm.card.id, { setRarity: 'Common', setCode: 'SDY-006' })],
  images: [
    { imageId: 101, cardId: dm.card.id, sortOrder: 0 },
    { imageId: 9001, cardId: dm.card.id, sortOrder: 1 }
  ]
}

function setup(
  entries: EntryView[] = [dm, bew],
  overrides: Parameters<typeof createMockApi>[0] = {},
  props: Parameters<typeof CollectionPage>[0] = {}
): ReturnType<typeof renderWithProviders> & { list: ReturnType<typeof vi.fn> } {
  const list = vi.fn(async () => entries)
  const api = createMockApi({
    cards: {
      get: async (id: number) =>
        id === dm.card.id
          ? dmDetail
          : { card: entries.find((e) => e.card.id === id)!.card, printings: [], images: [] }
    },
    ...overrides,
    collection: {
      list,
      facets: async () => ({
        cardTypes: ['Normal Monster'],
        attributes: ['DARK'],
        archetypes: [],
        setNames: [],
        rarities: ['Ultra Rare', 'Common'],
        languages: ['en', 'ja']
      }),
      forCard: async (id: number) => entries.filter((e) => e.card.id === id),
      ...overrides.collection
    }
  })
  api.collection.list = list
  return { list, ...renderWithProviders(<CollectionPage {...props} />, { api }) }
}

const openFilters = (): Promise<void> =>
  userEvent.click(screen.getByRole('button', { name: /^Filters/ }))

describe('CollectionPage', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(toast.success).mockClear()
  })

  it('renders entries in grid and table', async () => {
    setup()
    expect(await screen.findByText('Dark Magician')).toBeInTheDocument()
    expect(screen.getByLabelText('Collection grid')).toBeInTheDocument()
    expect(screen.getByText('Entries')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.getByText(/Prices updated never/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: 'Table view' }))
    expect(await screen.findByRole('columnheader', { name: 'Unit price' })).toBeInTheDocument()
    expect(screen.getByText('Blue-Eyes White Dragon')).toBeInTheDocument()
    expect(localStorage.getItem('collection.view')).toBe('table')
  })

  it('keeps search, Filters and sort in one row, and every facet in the panel', async () => {
    setup()
    await screen.findByText('Dark Magician')
    expect(screen.getByRole('searchbox', { name: 'Search collection' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Sort by' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Card type' })).not.toBeInTheDocument()
    await openFilters()
    expect(screen.getByRole('button', { name: 'Language' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Card type' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Level' }))
    expect(screen.getByLabelText('Level min')).toBeInTheDocument()
  })

  it('sends the shared language filter (English by default) and All languages clears it', async () => {
    const { list } = setup()
    await screen.findByText('Dark Magician')
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'en' }))
    await openFilters()
    await userEvent.click(screen.getByRole('button', { name: 'All' }))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ language: undefined }))
    )
  })

  it('lists sets by code, only those in the chosen language', async () => {
    const set = (setName: string, setCode: string, language: string): SetSummary =>
      ({ setName, setCode, language }) as SetSummary
    setup([dm, bew], {
      collection: {
        facets: async () => ({
          cardTypes: [],
          attributes: [],
          archetypes: [],
          setNames: ['Legend of Blue Eyes', 'Premium Pack 1', 'Unlisted Set'],
          rarities: [],
          languages: ['en', 'ja']
        })
      },
      sets: {
        names: async () => [
          set('Legend of Blue Eyes', 'LOB', 'en'),
          set('Legend of Blue Eyes', 'LOB-JP', 'ja'),
          set('Premium Pack 1', 'PP01-JP', 'ja')
        ]
      }
    })
    await screen.findByText('Dark Magician')
    const u = userEvent.setup()
    await openFilters()
    const items = (): (string | null)[] =>
      within(screen.getByRole('button', { name: 'Set' }).closest('section')!)
        .getAllByRole('button', { pressed: false })
        .map((o) => o.textContent)
    // A set the sets list doesn't know yet still shows, by its bare name.
    expect(items()).toEqual(['LOB - Legend of Blue Eyes', 'Unlisted Set'])

    await u.click(screen.getByRole('button', { name: 'Japanese' }))
    expect(items()).toEqual(['LOB - Legend of Blue Eyes', 'PP01 - Premium Pack 1', 'Unlisted Set'])
  })

  it('offers Show all languages when only other-language cards are owned', async () => {
    const stats = {
      totalCards: 2,
      uniqueCards: 1,
      totalValue: 0,
      approximateCount: 0,
      byRarity: [],
      byFrameType: [],
      topEntries: [],
      recentEntries: [],
      topSingles: [],
      valueHistory: [],
      pricesUpdatedAt: null
    }
    // The English-filtered list is empty because the only owned entry is Japanese.
    const { list } = setup([], { stats: { get: async () => stats } })
    expect(await screen.findByText('No English cards')).toBeInTheDocument()
    expect(screen.queryByText('No cards yet')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Show all languages' }))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ language: undefined }))
    )
  })

  it('shows a language tag on non-English rows', async () => {
    const ja = entry(3, 'Red-Eyes', {
      printing: printing(3, 103, { language: 'ja', setCode: 'LB-05' })
    })
    setup([ja])
    expect(await screen.findByText('JP')).toBeInTheDocument()
  })

  it('changing rarity facet calls list with rarities', async () => {
    const { list } = setup()
    await screen.findByText('Dark Magician')
    await openFilters()
    await userEvent.click(await screen.findByRole('button', { name: 'Ultra Rare' }))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ rarities: ['Ultra Rare'] }))
    )
  })

  it('sort by value desc calls list with { sort: value, dir: desc }', async () => {
    localStorage.setItem('collection.view', 'table')
    const { list } = setup()
    await screen.findByText('Dark Magician')
    await userEvent.click(screen.getByRole('button', { name: 'Total' }))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'value', dir: 'desc' }))
    )
  })

  it('sort by unit price desc calls list with { sort: unitPrice, dir: desc }', async () => {
    localStorage.setItem('collection.view', 'table')
    const { list } = setup()
    await screen.findByText('Dark Magician')
    await userEvent.click(screen.getByRole('button', { name: 'Unit price' }))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({ sort: 'unitPrice', dir: 'desc' })
      )
    )
  })

  it('the one sort control carries the direction', async () => {
    const { list } = setup()
    await screen.findByText('Dark Magician')
    await userEvent.click(screen.getByRole('combobox', { name: 'Sort by' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Total price: low to high' }))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'value', dir: 'asc' }))
    )
    expect(screen.queryByRole('button', { name: /^Sort (a|de)scending/ })).not.toBeInTheDocument()
  })

  it('Clear all clears the filters and returns to English; search and sort stay', async () => {
    const { list } = setup()
    await screen.findByText('Dark Magician')
    await userEvent.type(screen.getByLabelText('Search collection'), 'dark')
    await userEvent.click(screen.getByRole('combobox', { name: 'Sort by' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Name: A to Z' }))
    await openFilters()
    await userEvent.click(await screen.findByRole('button', { name: 'Ultra Rare' }))
    await userEvent.click(screen.getByRole('button', { name: 'Japanese' }))
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: 'Filters, 2 active' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear all' }))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.objectContaining({
          q: 'dark',
          sort: 'name',
          dir: 'asc',
          language: 'en'
        })
      )
    )
    expect(list.mock.lastCall?.[0].rarities).toBeUndefined()
    expect(localStorage.getItem('language.filter')).toBe('en')
    expect(screen.getByLabelText('Search collection')).toHaveValue('dark')
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear all' })).not.toBeInTheDocument()
  })

  it('the default English is no filter; All languages is, and its chip returns to English', async () => {
    setup()
    await screen.findByText('Dark Magician')
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument()
    expect(screen.queryByText('2 cards')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Remove / })).not.toBeInTheDocument()

    await openFilters()
    await userEvent.click(screen.getByRole('button', { name: 'All' }))
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByRole('button', { name: 'Filters, 1 active' })).toBeInTheDocument()
    expect(screen.getByText('2 cards')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Remove All languages filter' }))
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument()
    expect(screen.queryByText('2 cards')).not.toBeInTheDocument()
    expect(localStorage.getItem('language.filter')).toBe('en')
  })

  it('approximate value shows ≈', async () => {
    setup([entry(1, 'Dark Magician', { priceApproximate: true })])
    expect(await screen.findByText('≈')).toBeInTheDocument()
  })

  it('unpriced entries show an em dash instead of $0.00', async () => {
    setup([entry(1, 'Dark Magician', { unitPrice: null, totalValue: 0, priceApproximate: true })])
    await screen.findByText('Dark Magician')
    expect(screen.getByText('—')).toBeInTheDocument()
    expect(screen.queryByText('$0.00')).not.toBeInTheDocument()
    expect(screen.queryByText('≈')).not.toBeInTheDocument()
  })

  it('missing printing shows stale badge', async () => {
    setup([entry(1, 'Dark Magician', { printing: printing(1, 101, { missingFromApi: true }) })])
    // Grid tiles show a small "Stale" tag; the full sentence is its label and hover title.
    const tag = await screen.findByLabelText('No longer in database — price may be stale')
    expect(tag).toHaveTextContent('Stale')
  })

  it('offers no artwork picker, even for a card with several artworks', async () => {
    setup([dm, bew])
    await userEvent.click(await screen.findByText('Dark Magician'))
    await screen.findByRole('combobox', { name: 'Printing' })
    expect(screen.queryByRole('radiogroup', { name: 'Artwork' })).not.toBeInTheDocument()
    expect(screen.queryByText('Artwork')).not.toBeInTheDocument()
  })

  it('editing quantity calls update', async () => {
    const update = vi.fn(async () => ({ ...dm, quantity: 5 }))
    setup([dm, bew], { collection: { update } })
    await userEvent.click(await screen.findByText('Dark Magician'))
    const qty = await screen.findByLabelText('Quantity')
    await userEvent.clear(qty)
    await userEvent.type(qty, '5')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(update).toHaveBeenCalledWith(1, { quantity: 5 }))
  })

  it('merge result reselects returned entry and toasts', async () => {
    const other = entry(9, 'Dark Magician', {
      card: dm.card,
      printing: printing(5, dm.card.id, { setRarity: 'Common', setCode: 'SDY-006' }),
      quantity: 4
    })
    const update = vi.fn(async () => other)
    setup([dm, other], { collection: { update } })
    await userEvent.click((await screen.findAllByText('Dark Magician'))[0])
    await userEvent.click(await screen.findByRole('combobox', { name: 'Printing' }))
    await userEvent.click(await screen.findByRole('option', { name: /SDY-006/ }))
    await waitFor(() => expect(update).toHaveBeenCalledWith(1, { printingId: 5 }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Merged with an existing entry'))
    const list = await screen.findByRole('region', { name: 'Printings' })
    await waitFor(() =>
      expect(within(list).getByRole('group', { name: /SDY-006/ })).toHaveAttribute(
        'aria-current',
        'true'
      )
    )
  })

  it('remove asks for confirmation then calls remove', async () => {
    const remove = vi.fn(async () => undefined)
    setup([dm, bew], { collection: { remove } })
    await userEvent.click(await screen.findByText('Dark Magician'))
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    expect(remove).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith(1))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('shows no entry count until the list arrives', async () => {
    const api = createMockApi({ collection: { list: () => new Promise<EntryView[]>(() => {}) } })
    renderWithProviders(<CollectionPage />, { api })
    expect(await screen.findByText(/Prices updated never/)).toBeInTheDocument()
    expect(screen.queryByText(/0 entries/)).not.toBeInTheDocument()
  })

  it('loads the next card in the list while one is open, so a step shows it at once', async () => {
    const forCard = vi.fn(async (id: number) => [dm, bew].filter((e) => e.card.id === id))
    setup([dm, bew], { collection: { forCard } }, { initialEntryId: dm.id })
    await screen.findByRole('dialog')
    await waitFor(() => expect(forCard).toHaveBeenCalledWith(bew.card.id))
  })

  it('opens the detail panel for initialEntryId', async () => {
    setup([dm, bew], {}, { initialEntryId: 2 })
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(
      await within(screen.getByRole('dialog')).findByText('Blue-Eyes White Dragon')
    ).toBeInTheDocument()
  })

  it('detail panel shows the eBay asking-price line for a priced non-English copy', async () => {
    const ja = entry(3, 'Red-Eyes', {
      printing: printing(3, 103, { language: 'ja', setCode: 'LB-05' }),
      unitPrice: 12.5,
      totalValue: 25,
      priceSource: 'ebay',
      priceCheckedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      priceListingCount: 32
    })
    setup([ja], {}, { initialEntryId: 3 })
    const dialog = await screen.findByRole('dialog')
    expect(
      await within(dialog).findByText('eBay asking price · checked 3 days ago · 32 listings')
    ).toBeInTheDocument()
  })

  it('detail panel shows the no-price reason for an unpriced non-English copy', async () => {
    const ja = entry(3, 'Red-Eyes', {
      printing: printing(3, 103, { language: 'ja', setCode: 'LB-05' }),
      unitPrice: null,
      totalValue: 0,
      priceSource: 'ebay',
      priceCheckedAt: '2026-10-20T00:00:00.000Z',
      priceListingCount: 0,
      noPriceReason: 'no-listings'
    })
    setup([ja], {}, { initialEntryId: 3 })
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('No eBay listings found')).toBeInTheDocument()
  })

  it('detail panel shows no eBay line for an English copy', async () => {
    setup([dm, bew], {}, { initialEntryId: 1 })
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByText('Value')
    // The price line; the affiliate "Buy on eBay" link is not one.
    expect(within(dialog).queryByText(/eBay/, { ignore: 'a, a *' })).not.toBeInTheDocument()
  })

  it('keeps the panel open when a filter excludes the initial entry', async () => {
    // The side panel stays usable behind the card.
    stubWideWindow()
    localStorage.setItem('filters.panelOpen', 'open')
    const { list } = setup([dm, bew], {}, { initialEntryId: 2 })
    expect(
      await within(await screen.findByRole('dialog')).findByText('Blue-Eyes White Dragon')
    ).toBeInTheDocument()
    list.mockImplementation(async () => [dm])
    fireEvent.click(screen.getByRole('button', { name: 'Level', hidden: true }))
    fireEvent.change(screen.getByLabelText('Level min'), { target: { value: '3' } })
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ levelMin: 3 }))
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  describe('previous / next card arrows', () => {
    const rek = entry(3, 'Red-Eyes Black Dragon')
    const arrow = (name: 'Previous card' | 'Next card'): HTMLElement =>
      screen.getAllByRole('button', { name })[0]
    const title = (name: string): Promise<HTMLElement> =>
      within(screen.getByRole('dialog')).findByRole('heading', { name })

    it('step through entries in the displayed order, disabled at the ends', async () => {
      setup([bew, dm, rek])
      await userEvent.click(await screen.findByText('Blue-Eyes White Dragon'))
      const dialog = await screen.findByRole('dialog')
      await title('Blue-Eyes White Dragon')
      expect(arrow('Previous card')).toBeDisabled()

      await userEvent.click(arrow('Next card'))
      await title('Dark Magician')
      expect(
        screen.getByRole('button', { name: /Dark Magician/, pressed: true, hidden: true })
      ).toBeInTheDocument()
      await userEvent.click(arrow('Next card'))
      await title('Red-Eyes Black Dragon')
      expect(arrow('Next card')).toBeDisabled()
      await userEvent.click(arrow('Previous card'))
      await title('Dark Magician')
      // The same sheet stays open throughout.
      expect(screen.getByRole('dialog')).toBe(dialog)
    })

    it('ArrowRight steps, but not while typing in a field', async () => {
      setup([bew, dm])
      await userEvent.click(await screen.findByText('Blue-Eyes White Dragon'))
      const notes = await screen.findByLabelText('Notes')
      await userEvent.click(notes)
      await userEvent.keyboard('{ArrowRight}')
      await new Promise((r) => setTimeout(r, 20))
      expect(
        within(screen.getByRole('dialog')).getByRole('heading', { name: 'Blue-Eyes White Dragon' })
      ).toBeInTheDocument()

      fireEvent.keyDown(screen.getByRole('heading', { name: 'Blue-Eyes White Dragon' }), {
        key: 'ArrowRight'
      })
      await title('Dark Magician')
    })
  })

  it('empty and no-match states', async () => {
    const onAddCard = vi.fn()
    const { unmount } = setup([], {}, { onAddCard })
    expect(await screen.findByText('No cards yet')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add card' }))
    expect(onAddCard).toHaveBeenCalled()
    unmount()

    const { list } = setup([])
    await screen.findByText('No cards yet')
    await userEvent.type(screen.getByLabelText('Search collection'), 'zzz')
    expect(await screen.findByText('No cards match these filters')).toBeInTheDocument()
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'zzz' }))
    const state = (): HTMLElement => screen.getByText('No cards match these filters').parentElement!
    // The default English is no filter, so with only a search there's only that to clear.
    expect(within(state()).queryByRole('button', { name: 'Clear all' })).not.toBeInTheDocument()

    // With a language picked, Clear all returns to English and leaves the search.
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }))
    await userEvent.click(await screen.findByRole('button', { name: 'All' }))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(await within(state()).findByRole('button', { name: 'Clear all' }))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'zzz', language: 'en' }))
    )
    await userEvent.click(await within(state()).findByRole('button', { name: 'Clear search' }))
    expect(await screen.findByText('No cards yet')).toBeInTheDocument()
  })
})
