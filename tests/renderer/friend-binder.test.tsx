import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type {
  BinderCard,
  BinderDetail,
  BinderSummary,
  EntryView,
  Friend,
  FriendStats,
  Printing,
  CardRow
} from '@shared/types'
import type { GradedCopy } from '@shared/graded'
import type { ScanSession } from '@shared/scanSessions'
import { FriendBinder } from '@/features/friends/FriendBinder'
import { createMockApi, renderWithProviders } from './mockApi'
import { metalRaidersChecklist } from './setFixtures'
import { handleBack } from '../../src/phone/backButton'

const friend: Friend = {
  id: 7,
  username: 'bob',
  displayName: 'Bob',
  avatarUrl: null,
  cardCount: 2,
  updatedAt: null
}
const entry = (id: number, name: string, cardId: number): EntryView =>
  ({
    id,
    quantity: 2,
    notes: '',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    card: { id: cardId, name, type: 'Normal Monster', frameType: 'normal' } as CardRow,
    printing: {
      id,
      cardId,
      setName: 'Metal Raiders',
      setCode: 'MRD-001',
      setRarity: 'Ultra Rare',
      language: 'en'
    } as Printing,
    imageId: cardId,
    printingScan: false,
    unitPrice: 10,
    priceApproximate: false,
    priceSource: 'ygoprodeck',
    priceCheckedAt: null,
    priceListingCount: null,
    noPriceReason: null,
    totalValue: 20
  }) as EntryView
const alpha = entry(7, 'Alpha Dragon', 1001)
const stats: FriendStats = {
  totalCards: 1284,
  uniqueCards: 742,
  totalValue: 3410,
  approximateCount: 0,
  unpricedCount: 3,
  byRarity: [{ rarity: 'Ultra Rare', count: 2, value: 20 }],
  byFrameType: [{ frameType: 'normal', count: 2 }],
  topEntries: [alpha],
  topSingles: [alpha],
  recentEntries: [alpha],
  valueHistory: [],
  pricesUpdatedAt: null,
  sharedCards: 118
}
const { set } = metalRaidersChecklist

function open(over: Partial<ReturnType<typeof createMockApi>['friends']> = {}): {
  api: ReturnType<typeof createMockApi>
  onBack: ReturnType<typeof vi.fn>
} {
  const api = createMockApi({
    friends: {
      stats: vi.fn(async () => stats),
      collection: vi.fn(async () => [alpha]),
      sets: vi.fn(async () => [
        { ...set, setName: 'Barely', ownedCards: 1, totalCards: 100 },
        { ...set, setName: 'Untouched', ownedCards: 0 },
        { ...set, setName: 'Metal Raiders', ownedCards: 2, totalCards: 3 }
      ]),
      checklist: vi.fn(async () => metalRaidersChecklist),
      ...over
    }
  })
  const onBack = vi.fn()
  renderWithProviders(<FriendBinder friend={friend} onBack={onBack} />, { api })
  return { api, onBack }
}

afterEach(() => {
  window.api = undefined as never
})

describe("a friend's binder", () => {
  it('opens on the Dashboard under their name', async () => {
    const { onBack } = open()
    expect(screen.getByRole('heading', { name: 'Bob' })).toBeInTheDocument()
    expect(screen.getByText(/@bob/)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Dashboard' })).toBeChecked()
    expect(screen.queryByRole('button', { name: 'Back to mine' })).not.toBeInTheDocument()
    const s = within(await screen.findByRole('region', { name: 'Stats' }))
    expect(s.getByText('$3,410.00')).toBeInTheDocument()
    expect(s.getByText('1,284')).toBeInTheDocument()
    expect(s.getByText('118')).toBeInTheDocument()
    expect(s.getByText(/Leaves out 3 cards/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'All friends' }))
    expect(onBack).toHaveBeenCalled()
  })

  it('on the phone scrolls its tabs where they outgrow the page, rather than the page', () => {
    renderWithProviders(<FriendBinder friend={friend} onBack={() => {}} />, {
      api: createMockApi({
        window: { platform: 'phone' },
        friends: { stats: vi.fn(async () => stats) }
      })
    })
    expect(screen.getByRole('radiogroup', { name: 'Collection' })).toHaveClass(
      'min-w-0',
      'overflow-x-auto'
    )
  })

  it('opens a dashboard card over the dashboard, read-only', async () => {
    open()
    const [pick] = await screen.findAllByRole('button', { name: /Alpha Dragon/ })
    await userEvent.click(pick)
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByRole('region', { name: 'Their copies' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Dashboard', hidden: true })).toBeChecked()
  })

  it('says so when they have no cards in this game', async () => {
    open({ stats: vi.fn(async () => ({ ...stats, totalCards: 0 })) })
    expect(await screen.findByText("Bob hasn't added any cards yet")).toBeInTheDocument()
  })

  it('offers Retry when the dashboard fails, and recovers', async () => {
    const get = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(stats)
    open({ stats: get })
    expect(await screen.findByRole('alert')).toHaveTextContent('offline')
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('region', { name: 'Stats' })).toBeInTheDocument()
  })

  it('lists only started sets, closest to complete first', async () => {
    open()
    await userEvent.click(screen.getByRole('radio', { name: 'Sets' }))
    const list = await screen.findByRole('list', { name: "Bob's sets" })
    const rows = within(list).getAllByRole('button')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('Metal Raiders')
    expect(rows[1]).toHaveTextContent('Barely')
  })

  it('searches their sets by name or code', async () => {
    open()
    await userEvent.click(screen.getByRole('radio', { name: 'Sets' }))
    const search = await screen.findByRole('searchbox', { name: 'Search sets' })
    await userEvent.type(search, 'barely')
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Metal Raiders/ })).not.toBeInTheDocument()
    )
    await userEvent.type(search, 'zzz')
    expect(await screen.findByText('No sets match')).toBeInTheDocument()
  })

  it("shows a set read-only with the friend's copies", async () => {
    const { api } = open()
    await userEvent.click(screen.getByRole('radio', { name: 'Sets' }))
    await userEvent.click(await screen.findByRole('button', { name: /Metal Raiders/ }))
    await screen.findByRole('heading', { name: /Metal Raiders/ })
    expect(api.friends.checklist).toHaveBeenCalledWith(7, 'Metal Raiders', 'en')
    expect(api.sets.checklist).not.toHaveBeenCalled()
    expect(api.prices.request).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Bulk add' })).not.toBeInTheDocument()
    const missing = screen
      .getAllByRole('button')
      .filter((b) => b.getAttribute('data-owned') === 'false')
    expect(missing.length).toBeGreaterThan(0)
    missing.forEach((b) => expect(b).toBeDisabled())
    await userEvent.click(screen.getByRole('button', { name: 'Alpha Dragon' }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByRole('region', { name: 'Their copies' })).toBeInTheDocument()
    await waitFor(() => expect(api.collection.forCard).not.toHaveBeenCalled())
  })

  it("Android's back leaves their set, then their binder", async () => {
    const { onBack } = open()
    await userEvent.click(screen.getByRole('radio', { name: 'Sets' }))
    await userEvent.click(await screen.findByRole('button', { name: /Metal Raiders/ }))
    await screen.findByRole('heading', { name: /Metal Raiders/ })

    act(() => void handleBack())
    expect(await screen.findByRole('button', { name: /Barely/ })).toBeInTheDocument()
    expect(onBack).not.toHaveBeenCalled()
    act(() => void handleBack())
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})

describe("a friend's binders tab", () => {
  const summary: BinderSummary = {
    uid: 'b1',
    name: 'Blue-Eyes',
    goal: 'art',
    languages: ['en'],
    friendsVisible: true,
    hasRules: true,
    editable: true,
    ownedSlots: 1,
    missingSlots: 1,
    tooBroad: false,
    coverImageId: null
  }
  const detail: BinderDetail = {
    ...summary,
    rules: { version: 1, rules: [] },
    cards: [
      {
        key: 'art:1',
        level: 'art',
        card: { id: 1, name: 'Card 1', type: 'Normal Monster', frameType: 'normal' } as CardRow,
        imageId: 1,
        printing: null,
        printingScan: false,
        owned: 1,
        added: false,
        price: null
      } as BinderCard
    ],
    valueToFinish: 0,
    unpricedMissing: 0
  }

  it('labels the tab bar Collection, and hides Binders when none are shared', async () => {
    const { api } = open()
    expect(screen.getByRole('radiogroup', { name: 'Collection' })).toBeInTheDocument()
    await waitFor(() => expect(api.friends.binders).toHaveBeenCalledWith(7))
    expect(screen.queryByRole('radio', { name: 'Binders' })).not.toBeInTheDocument()
  })

  it('stays hidden when the portal cannot answer', async () => {
    const { api } = open({
      binders: vi.fn(async () => {
        throw new Error('404')
      })
    })
    await waitFor(() => expect(api.friends.binders).toHaveBeenCalled())
    expect(screen.queryByRole('radio', { name: 'Binders' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Bob' })).toBeInTheDocument()
  })

  it('lists their binders and opens one read-only', async () => {
    const { api } = open({
      binders: vi.fn(async () => [summary]),
      binder: vi.fn(async () => detail)
    })
    await userEvent.click(await screen.findByRole('radio', { name: 'Binders' }))
    await userEvent.click(await screen.findByRole('button', { name: /Blue-Eyes/ }))
    expect(await screen.findByRole('heading', { name: 'Blue-Eyes' })).toBeInTheDocument()
    expect(api.friends.binder).toHaveBeenCalledWith(7, 'b1')
    expect(screen.getByRole('button', { name: 'Card 1' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /remove/i })).not.toBeInTheDocument()
  })

  it("Android's back leaves their binder for the list, then their page", async () => {
    const { onBack } = open({
      binders: vi.fn(async () => [summary]),
      binder: vi.fn(async () => detail)
    })
    await userEvent.click(await screen.findByRole('radio', { name: 'Binders' }))
    await userEvent.click(await screen.findByRole('button', { name: /Blue-Eyes/ }))
    await screen.findByRole('heading', { name: 'Blue-Eyes' })

    act(() => void handleBack())
    expect(await screen.findByRole('button', { name: /Blue-Eyes/ })).toBeInTheDocument()
    expect(onBack).not.toHaveBeenCalled()
    act(() => void handleBack())
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('says so when a binder is no longer available', async () => {
    open({ binders: vi.fn(async () => [summary]), binder: vi.fn(async () => null) })
    await userEvent.click(await screen.findByRole('radio', { name: 'Binders' }))
    await userEvent.click(await screen.findByRole('button', { name: /Blue-Eyes/ }))
    expect(await screen.findByText("This binder isn't available.")).toBeInTheDocument()
  })
})

describe("a friend's sessions tab", () => {
  const session: ScanSession = {
    uid: 's1',
    game: 'ygo',
    friendsVisible: true,
    createdAt: '2026-11-04T20:00:00.000Z',
    updatedAt: '2026-11-04T20:00:00.000Z',
    cards: [
      {
        cardId: 1001,
        pkey: 'en|1001|MRD-001|Ultra Rare',
        printingId: 7,
        imageId: 1001,
        photoId: null,
        name: 'Alpha Dragon',
        setCode: 'MRD-001',
        rarity: 'Ultra Rare',
        quantity: 1,
        price: 12,
        guess: false,
        addedAt: 1
      }
    ]
  }

  it('shows the feed without owner controls or Make replay', async () => {
    const { api } = open({ sessions: vi.fn(async () => [session]) })
    await userEvent.click(await screen.findByRole('radio', { name: 'Sessions' }))
    expect(api.friends.sessions).toHaveBeenCalledWith(7)
    expect(await screen.findByRole('button', { name: /Alpha Dragon/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Make replay/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Session options' })).not.toBeInTheDocument()
  })

  it('opens a tile on their copies', async () => {
    open({ sessions: vi.fn(async () => [session]) })
    await userEvent.click(await screen.findByRole('radio', { name: 'Sessions' }))
    await userEvent.click(await screen.findByRole('button', { name: /Alpha Dragon/ }))
    const sheet = await screen.findByRole('dialog')
    expect(await within(sheet).findByRole('region', { name: 'Their copies' })).toBeInTheDocument()
  })

  it('opens the plain card when they no longer have it', async () => {
    const gone = { ...session, cards: [{ ...session.cards[0], cardId: 2002, name: 'Gone Dragon' }] }
    open({ sessions: vi.fn(async () => [gone]) })
    await userEvent.click(await screen.findByRole('radio', { name: 'Sessions' }))
    await userEvent.click(await screen.findByRole('button', { name: /Gone Dragon/ }))
    const sheet = await screen.findByRole('dialog')
    expect(await within(sheet).findByText('Gone Dragon')).toBeInTheDocument()
    expect(within(sheet).queryByRole('region', { name: 'Their copies' })).not.toBeInTheDocument()
  })

  it('is hidden when none are shown', async () => {
    const { api } = open()
    await waitFor(() => expect(api.friends.sessions).toHaveBeenCalled())
    expect(screen.queryByRole('radio', { name: 'Sessions' })).not.toBeInTheDocument()
  })

  it('is hidden, without a toast, when the portal cannot answer', async () => {
    const { api } = open({
      sessions: vi.fn(async () => {
        throw new Error('404')
      })
    })
    await waitFor(() => expect(api.friends.sessions).toHaveBeenCalled())
    expect(screen.queryByRole('radio', { name: 'Sessions' })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe("a friend's graded tab", () => {
  const slab: GradedCopy = {
    uid: 'g1',
    game: 'ygo',
    folderUid: null,
    pkey: 'pk-g1',
    card: {
      id: 1001,
      name: 'Alpha Dragon',
      type: 'Normal Monster',
      frameType: 'normal'
    } as CardRow,
    printing: {
      id: 7,
      cardId: 1001,
      setName: 'Metal Raiders',
      setCode: 'MRD-001',
      setRarity: 'Ultra Rare',
      language: 'en'
    } as Printing,
    imageId: 1001,
    printingScan: false,
    company: 'PSA',
    grade: '10',
    label: '',
    cert: '84512277',
    subgrades: '',
    value: 500,
    paid: null,
    notes: '',
    rawPrice: 40,
    market: null,
    createdAt: '2026-11-01T00:00:00Z'
  }

  it('lists their slabs and opens one with its value and cert, read-only', async () => {
    const { api } = open({ graded: vi.fn(async () => [slab]) })
    await userEvent.click(await screen.findByRole('radio', { name: 'Graded' }))
    expect(api.friends.graded).toHaveBeenCalledWith(7)
    expect(api.graded.list).not.toHaveBeenCalled()
    await userEvent.click(await screen.findByRole('button', { name: 'Alpha Dragon, PSA 10' }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText('Their value · PSA 10')).toBeInTheDocument()
    expect(within(sheet).getByText('#84512277')).toBeInTheDocument()
    expect(within(sheet).getByRole('link', { name: /View PSA report/ })).toHaveAttribute(
      'href',
      expect.stringContaining('84512277')
    )
    expect(within(sheet).queryByRole('button', { name: /Add graded copy/ })).not.toBeInTheDocument()
    expect(screen.queryByText('Paid')).not.toBeInTheDocument()
  })

  it('is hidden when they have none, or the portal cannot answer', async () => {
    const { api } = open({
      graded: vi.fn(async () => {
        throw new Error('404')
      })
    })
    await waitFor(() => expect(api.friends.graded).toHaveBeenCalled())
    expect(screen.queryByRole('radio', { name: 'Graded' })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
