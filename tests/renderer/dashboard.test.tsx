import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { GradedCopy } from '@shared/graded'
import type { CollectionStats, EntryView, SetSummary } from '@shared/types'
import { StartHere } from '@/features/dashboard/StartHere'
import { DashboardPage } from '@/features/dashboard/DashboardPage'
import { createMockApi, renderWithProviders } from './mockApi'

const entry = (id: number, name: string, extra: Partial<EntryView> = {}): EntryView => ({
  id,
  quantity: 2,
  notes: '',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  card: {
    id: 100 + id,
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
    desc: '',
    tcgplayerPrice: 1
  },
  printing: {
    id,
    cardId: 100 + id,
    setName: 'Legend of Blue Eyes',
    setCode: `LOB-EN00${id}`,
    setRarity: 'Ultra Rare',
    setRarityCode: '(UR)',
    language: 'en',
    setPrice: 10,
    missingFromApi: false
  },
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

const stats = (o: Partial<CollectionStats> = {}): CollectionStats => ({
  totalCards: 12,
  uniqueCards: 7,
  totalValue: 31.74,
  approximateCount: 0,
  byRarity: [
    { rarity: 'Common', count: 8, value: 4 },
    { rarity: 'Ultra Rare', count: 4, value: 27.74 }
  ],
  byFrameType: [
    { frameType: 'spell', count: 3 },
    { frameType: 'normal', count: 9 }
  ],
  topEntries: [entry(1, 'Dark Magician'), entry(2, 'Blue-Eyes White Dragon')],
  topSingles: [entry(2, 'Blue-Eyes White Dragon'), entry(1, 'Dark Magician')],
  recentEntries: [],
  valueHistory: [],
  pricesUpdatedAt: null,
  ...o
})

const setup = (s: CollectionStats, props: Partial<Parameters<typeof DashboardPage>[0]> = {}) => {
  const onNavigate = vi.fn()
  const api = createMockApi({ stats: { get: async () => s } })
  renderWithProviders(<DashboardPage onNavigate={onNavigate} {...props} />, { api })
  return { onNavigate }
}

describe('DashboardPage', () => {
  it('tiles show formatted stats', async () => {
    setup(stats())
    expect(await screen.findByText('$31.74')).toBeInTheDocument()
    const tile = (label: string): HTMLElement =>
      screen.getByText(label).parentElement as HTMLElement
    expect(within(tile('Total cards')).getByText('12')).toBeInTheDocument()
    expect(within(tile('Unique cards')).getByText('7')).toBeInTheDocument()
    expect(screen.getByText('Total cards')).toBeInTheDocument()
    expect(screen.getByText('Prices updated')).toBeInTheDocument()
  })

  it('approximate note appears only when approximateCount > 0', async () => {
    const { unmount } = renderWithProviders(<DashboardPage onNavigate={vi.fn()} />, {
      api: createMockApi({ stats: { get: async () => stats() } })
    })
    await screen.findByText('$31.74')
    expect(screen.queryByText(/approximate price/)).not.toBeInTheDocument()
    unmount()
    setup(stats({ approximateCount: 3 }))
    expect(await screen.findByText('≈ includes 3 approximate prices')).toBeInTheDocument()
  })

  it('says how many cards the value leaves out for having no price', async () => {
    const { unmount } = renderWithProviders(<DashboardPage onNavigate={vi.fn()} />, {
      api: createMockApi({ stats: { get: async () => stats() } })
    })
    await screen.findByText('$31.74')
    expect(screen.queryByText(/no price yet/)).not.toBeInTheDocument()
    unmount()
    setup(stats({ unpricedCount: 4 }))
    expect(await screen.findByText('Leaves out 4 cards with no price yet')).toBeInTheDocument()
  })

  it('a rarity with no prices reads "No price", never $0.00', async () => {
    setup(
      stats({
        byRarity: [
          { rarity: 'Ultra Rare', count: 4, value: 27.74, unpriced: 1 },
          { rarity: 'Prismatic Secret Rare', count: 3, value: 0, unpriced: 3 }
        ]
      })
    )
    const items = (await screen.findByRole('list', { name: 'By rarity' })).querySelectorAll('li')
    expect(items[0]).toHaveTextContent('$27.74 · 4 (1 no price)')
    expect(items[1]).toHaveTextContent('Prismatic Secret Rare')
    expect(items[1]).toHaveTextContent('No price · 3')
    expect(items[1]).not.toHaveTextContent('$0.00')
  })

  it('lists rarities even when none has a price', async () => {
    setup(stats({ byRarity: [{ rarity: 'Secret Rare', count: 2, value: 0, unpriced: 2 }] }))
    const items = (await screen.findByRole('list', { name: 'By rarity' })).querySelectorAll('li')
    expect(items[0]).toHaveTextContent('No price · 2')
  })

  it('renders breakdowns sorted descending', async () => {
    setup(stats())
    const rarity = await screen.findByRole('list', { name: 'By rarity' })
    const items = rarity.querySelectorAll('li')
    expect(items[0]).toHaveTextContent('Ultra Rare')
    expect(items[0]).toHaveTextContent('$27.74')
    expect(items[0]).toHaveTextContent('4')
    expect(items[1]).toHaveTextContent('Common')
    const types = screen.getByRole('list', { name: 'By card type' }).querySelectorAll('li')
    expect(types[0]).toHaveTextContent('Normal')
    expect(types[1]).toHaveTextContent('Spell')
  })

  it('title-cases multi-word frame types', async () => {
    setup(stats({ byFrameType: [{ frameType: 'effect_pendulum', count: 2 }] }))
    expect(await screen.findByText('Effect Pendulum')).toBeInTheDocument()
  })

  it('flags stale prices only when older than 24 h', async () => {
    const ago = (ms: number): string => new Date(Date.now() - ms).toISOString()
    const { unmount } = renderWithProviders(<DashboardPage onNavigate={vi.fn()} />, {
      api: createMockApi({
        stats: { get: async () => stats({ pricesUpdatedAt: ago(3 * 86_400_000) }) }
      })
    })
    expect(await screen.findByText('stale')).toBeInTheDocument()
    unmount()
    setup(stats({ pricesUpdatedAt: ago(3_600_000) }))
    expect(await screen.findByText('1 h ago')).toBeInTheDocument()
    expect(screen.queryByText('stale')).not.toBeInTheDocument()
  })

  it('approximate top entry shows ≈', async () => {
    setup(stats({ topEntries: [entry(1, 'Dark Magician', { priceApproximate: true })] }))
    const row = await screen.findByRole('button', { name: /Dark Magician/ })
    expect(within(row).getByLabelText('approximately')).toHaveTextContent('≈')
  })

  it('non-English top entries are labelled eBay, or No price when unpriced', async () => {
    const ja = (id: number, name: string, extra: Partial<EntryView>): EntryView =>
      entry(id, name, {
        printing: { ...entry(id, name).printing, language: 'ja', setCode: `LB-0${id}` },
        priceSource: 'ebay',
        priceCheckedAt: '2026-10-20T00:00:00.000Z',
        priceListingCount: 5,
        ...extra
      })
    setup(
      stats({
        topEntries: [
          ja(1, 'Dark Magician', { unitPrice: 40, totalValue: 80 }),
          ja(2, 'Blue-Eyes White Dragon', {
            unitPrice: null,
            totalValue: 0,
            noPriceReason: 'pending'
          })
        ]
      })
    )
    const priced = await screen.findByRole('button', { name: /Dark Magician/ })
    expect(within(priced).getByText('$80.00')).toBeInTheDocument()
    expect(within(priced).getByText('eBay')).toBeInTheDocument()
    const unpriced = screen.getByRole('button', { name: /Blue-Eyes White Dragon/ })
    expect(within(unpriced).getByText('No price')).toBeInTheDocument()
    expect(within(unpriced).queryByText('—')).not.toBeInTheDocument()
  })

  it('ranks slabs among the most valuable, raw price as a fallback, and opens them in their case', async () => {
    const base = entry(3, 'Exodia the Forbidden One')
    const slab = (uid: string, patch: Partial<GradedCopy>): GradedCopy => ({
      uid,
      game: 'ygo',
      folderUid: null,
      pkey: `pk-${uid}`,
      card: base.card,
      printing: base.printing,
      imageId: 5,
      printingScan: true,
      company: 'PSA',
      grade: '10',
      label: '',
      cert: '',
      subgrades: '',
      value: null,
      paid: null,
      notes: '',
      rawPrice: 15,
      market: null,
      createdAt: '2026-11-01T00:00:00Z',
      ...patch
    })
    renderWithProviders(<DashboardPage onNavigate={vi.fn()} />, {
      api: createMockApi({
        stats: { get: async () => stats() },
        graded: {
          list: async () => [
            slab('a', { market: { price: 500, listings: 4, checkedAt: '2026-11-18T00:00:00Z' } }),
            slab('b', { company: 'CGC', grade: '8' }),
            slab('c', { company: 'BGS', grade: '9', rawPrice: null })
          ]
        }
      })
    })
    const section = (await screen.findByRole('heading', { name: 'Most valuable' })).closest(
      'section'
    )!
    const tile = await within(section).findByRole('button', {
      name: 'Exodia the Forbidden One, PSA 10'
    })
    // Dearest first; a slab with no graded price ranks by its raw price; one with neither stays out.
    expect(within(section).getAllByRole('listitem')[0]).toContainElement(tile)
    expect(within(tile).getByText('$500.00')).toBeInTheDocument()
    const raw = within(section).getByRole('button', { name: /CGC 8/ })
    expect(raw).toHaveTextContent('$15.00 raw')
    expect(within(section).queryByRole('button', { name: /BGS 9/ })).not.toBeInTheDocument()

    await userEvent.click(tile)
    expect(await screen.findByText('eBay asking price · PSA 10')).toBeInTheDocument()
  })

  it('most valuable switches to the dearest single copies and remembers it', async () => {
    localStorage.removeItem('dashboard.mostValuableBy')
    const many = entry(1, 'Dark Magician', { quantity: 3, unitPrice: 10, totalValue: 30 })
    const dear = entry(2, 'Blue-Eyes White Dragon', { unitPrice: 25, totalValue: 25 })
    const { unmount } = renderWithProviders(<DashboardPage onNavigate={vi.fn()} />, {
      api: createMockApi({
        stats: { get: async () => stats({ topEntries: [many, dear], topSingles: [dear, many] }) }
      })
    })
    const names = (): string[] =>
      screen
        .getAllByRole('button', { name: /Dark Magician|Blue-Eyes/ })
        .map((b) => b.textContent ?? '')
    await screen.findByRole('button', { name: /Dark Magician/ })
    expect(names()[0]).toMatch(/Dark Magician/)
    expect(
      within(screen.getByRole('button', { name: /Dark Magician/ })).getByText('$30.00')
    ).toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: 'Single' }))
    expect(names()[0]).toMatch(/Blue-Eyes/)
    expect(
      within(screen.getByRole('button', { name: /Dark Magician/ })).getByText('$10.00')
    ).toBeInTheDocument()
    expect(localStorage.getItem('dashboard.mostValuableBy')).toBe('single')
    unmount()
    localStorage.removeItem('dashboard.mostValuableBy')
  })

  it('a top entry opens its card over the dashboard, without leaving it', async () => {
    const { onNavigate } = setup(stats())
    await userEvent.click(await screen.findByRole('button', { name: /Blue-Eyes White Dragon/ }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('value chart shows the change since the first recorded day', async () => {
    setup(
      stats({
        valueHistory: [
          { date: '2026-10-01', totalValue: 20, totalCards: 5 },
          { date: '2026-10-10', totalValue: 25, totalCards: 8 },
          { date: '2026-10-20', totalValue: 31.74, totalCards: 12 }
        ]
      })
    )
    const chart = await screen.findByRole('figure', { name: 'Value over time' })
    expect(within(chart).getByText('+$11.74')).toBeInTheDocument()
    expect(within(chart).getByText('(+58.7%)')).toBeInTheDocument()
    expect(within(chart).getByText('since Oct 1')).toBeInTheDocument()
  })

  it('value chart explains itself until there are two days', async () => {
    setup(stats({ valueHistory: [{ date: '2026-10-20', totalValue: 31.74, totalCards: 12 }] }))
    const chart = await screen.findByRole('figure', { name: 'Value over time' })
    expect(within(chart).getByText(/one point a day/)).toBeInTheDocument()
  })

  it('recently added lists entries newest first and opens one in place', async () => {
    const { onNavigate } = setup(
      stats({
        recentEntries: [
          // First added long ago, a copy added just now: labelled by the copy.
          entry(3, 'Kuriboh', { updatedAt: new Date().toISOString() }),
          entry(4, 'Pot of Greed')
        ]
      })
    )
    const list = await screen.findByRole('list', { name: 'Recently added' })
    const items = within(list).getAllByRole('button')
    expect(items[0]).toHaveTextContent('Kuriboh')
    expect(items[0]).toHaveTextContent('just now')
    await userEvent.click(items[1])
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('empty state offers a search, the scanner and recent sets', async () => {
    const onSearch = vi.fn()
    const onNavigate = vi.fn()
    const empty = stats({
      totalCards: 0,
      uniqueCards: 0,
      totalValue: 0,
      byRarity: [],
      byFrameType: [],
      topEntries: []
    })
    const set = (setName: string, tcgDate: string, totalCards = 100): SetSummary => ({
      language: 'en',
      setName,
      setCode: setName.slice(0, 3).toUpperCase(),
      tcgDate,
      imageKey: null,
      packImageKey: null,
      logoImageKey: null,
      coverImageId: null,
      totalCards,
      ownedCards: 0,
      totalRarities: totalCards * 2,
      ownedRarities: 0,
      listRows: null,
      unmatchedRows: null,
      series: null
    })
    const api = createMockApi({
      stats: { get: async () => empty },
      sets: {
        list: async () => [
          set('Old Set', '2020-01-01'),
          set('Newest Set', '2026-10-01'),
          set('Tiny Promo', '2026-11-01', 5),
          set('Future Set', '2099-01-01')
        ]
      }
    })
    renderWithProviders(<DashboardPage onNavigate={onNavigate} onSearch={onSearch} />, { api })
    expect(await screen.findByText("What's in your binder?")).toBeInTheDocument()

    await userEvent.type(screen.getByRole('textbox', { name: /Search .* cards to add/ }), 'k')
    expect(onSearch).toHaveBeenCalledWith('k')

    await userEvent.click(screen.getByRole('button', { name: /scan a stack/ }))
    expect(onNavigate).toHaveBeenLastCalledWith('scan')

    // Released sets only, newest first; promos too small to tick off are left out.
    const sets = await screen.findAllByRole('listitem')
    expect(sets.map((li) => li.textContent)).toEqual([
      expect.stringContaining('Newest Set'),
      expect.stringContaining('Old Set')
    ])
    expect(sets[0]).toHaveTextContent('0 of 100 cards')
    await userEvent.click(within(sets[0]).getByRole('button'))
    expect(onNavigate).toHaveBeenLastCalledWith('sets', {
      set: { setName: 'Newest Set', language: 'en' }
    })
    await userEvent.click(screen.getByRole('button', { name: 'All sets →' }))
    expect(onNavigate).toHaveBeenLastCalledWith('sets')
  })

  it('counts recent sets the way the Sets page last counted them', async () => {
    localStorage.setItem('sets.countMode', 'rarities')
    try {
      const empty = stats({
        totalCards: 0,
        uniqueCards: 0,
        totalValue: 0,
        byRarity: [],
        byFrameType: [],
        topEntries: []
      })
      const api = createMockApi({
        stats: { get: async () => empty },
        sets: {
          list: async () => [
            {
              language: 'en' as const,
              setName: 'Pitch Black',
              setCode: 'PBK',
              tcgDate: '2026-10-01',
              imageKey: null,
              packImageKey: null,
              logoImageKey: null,
              coverImageId: null,
              totalCards: 120,
              ownedCards: 0,
              totalRarities: 201,
              ownedRarities: 0,
              listRows: null,
              unmatchedRows: null,
              series: null
            }
          ]
        }
      })
      renderWithProviders(<DashboardPage onNavigate={vi.fn()} onSearch={vi.fn()} />, { api })
      const [tile] = await screen.findAllByRole('listitem')
      expect(tile).toHaveTextContent('0 of 201 versions')
    } finally {
      localStorage.removeItem('sets.countMode')
    }
  })
})

it.each([
  ['linux', 1],
  ['web', 1],
  ['phone', 0]
])('the empty search box on %s shows the shortcut %d times', async (platform, times) => {
  renderWithProviders(<StartHere onNavigate={() => {}} onSearch={() => {}} blurb="" />, {
    api: createMockApi({ window: { platform } })
  })
  expect(await screen.findByRole('textbox', { name: /cards to add/ })).toBeInTheDocument()
  expect(screen.queryAllByText(/^(Ctrl K|⌘K)$/)).toHaveLength(times)
})
