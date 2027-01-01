import { act, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BinderCard, BinderDetail, BinderSummary, CardRow, WishlistItem } from '@shared/types'
import { BindersPage } from '@/features/binders/BindersPage'
import { BinderView } from '@/features/binders/BinderView'
import { binderColour } from '@/features/binders/binderColour'
import { GameProvider } from '@/lib/game'
import { PhoneFrameContext } from '@/lib/phoneFrame'
import { resetArtPrefetch } from '@/lib/artPrefetch'
import { createMockApi, renderWithProviders } from './mockApi'
import { closeOpenInPage, handleBack, useBackHandler } from '../../src/phone/backButton'

const summary = (over: Partial<BinderSummary> = {}): BinderSummary => ({
  uid: 'b1',
  name: 'Blue-Eyes',
  goal: 'art',
  languages: ['en', 'ja'],
  friendsVisible: true,
  hasRules: true,
  editable: true,
  ownedSlots: 5,
  missingSlots: 3,
  tooBroad: false,
  coverImageId: 11,
  ...over
})
const slot = (n: number, owned: number, over: Partial<BinderCard> = {}): BinderCard => ({
  key: `art:${n}`,
  level: 'art',
  card: { id: n, name: `Card ${n}`, type: 'Normal Monster', frameType: 'normal' } as CardRow,
  imageId: n,
  printing: null,
  printingScan: false,
  owned,
  added: false,
  price: owned ? null : 4,
  ...over
})
const detail = (over: Partial<BinderDetail> = {}): BinderDetail => ({
  ...summary(),
  rules: { version: 1, rules: [{ field: 'name', op: 'is', value: 'Blue-Eyes White Dragon' }] },
  cards: [slot(1, 1), slot(2, 0), slot(3, 2)],
  valueToFinish: 84,
  unpricedMissing: 0,
  ...over
})

afterEach(() => {
  window.api = undefined as never
})

describe('an open binder in the rail frame', () => {
  it("has the game pill beside Back, under the binder's name", async () => {
    const view = (frame: 'rail' | 'tabs'): React.JSX.Element => (
      <GameProvider>
        <PhoneFrameContext.Provider value={frame}>
          <BinderView detail={detail()} titleBar back={<button>Binders</button>} />
        </PhoneFrameContext.Provider>
      </GameProvider>
    )
    const { rerender } = renderWithProviders(view('rail'), {
      api: createMockApi({
        window: { platform: 'phone' },
        games: { available: async () => ['ygo', 'pkm'], active: async () => 'ygo' }
      })
    })
    const pill = await screen.findByRole('button', { name: /^Switch game/ })
    const name = screen.getByRole('heading', { name: 'Blue-Eyes' })
    expect(name).toHaveClass('order-first', 'basis-full', 'truncate')
    expect(pill.parentElement).toBe(name.parentElement)
    expect(name.parentElement).toContainElement(screen.getByRole('button', { name: 'Binders' }))
    rerender(view('tabs'))
    expect(name).toBeInTheDocument()
    expect(name).not.toHaveClass('order-first')
    expect(screen.queryByRole('button', { name: /^Switch game/ })).not.toBeInTheDocument()
  })
})

describe("an open binder's rules", () => {
  it.each(['phone', 'web'] as const)(
    'have a line to themselves beside the phone sidebar (%s)',
    async (platform) => {
      renderWithProviders(<BinderView detail={detail()} />, {
        api: createMockApi({ window: { platform } })
      })
      const name = await screen.findByRole('heading', { name: 'Blue-Eyes' })
      const rules = name.parentElement!.querySelector('.order-last')!
      expect(rules).toHaveClass('w-full')
      // Back beside the name from this width of page: 824 px, or 568.
      expect(rules.classList.contains('page-lg:order-none')).toBe(platform === 'phone')
      expect(rules.classList.contains('not-page-sm:order-none')).toBe(platform === 'web')
    }
  )
})

describe('the binders page', () => {
  it('lists binders with progress, and marks a complete one', async () => {
    const api = createMockApi({
      binders: {
        list: vi.fn(async () => [
          summary(),
          summary({ uid: 'b2', name: 'Dark Magician', ownedSlots: 4, missingSlots: 0 })
        ])
      }
    })
    renderWithProviders(<BindersPage />, { api })
    expect(await screen.findByText('5 of 8 · 3 missing')).toBeInTheDocument()
    expect(screen.getByText('Complete')).toBeInTheDocument()
  })

  it('hides the progress of a binder with no goal', async () => {
    const api = createMockApi({
      binders: {
        list: vi.fn(async () => [
          summary({ goal: 'none', hasRules: false, ownedSlots: 24, missingSlots: 0 })
        ])
      }
    })
    renderWithProviders(<BindersPage />, { api })
    expect(await screen.findByText(/24 cards/)).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  })

  it('says so when there are no binders, and New binder opens the form', async () => {
    renderWithProviders(<BindersPage />)
    expect(
      await screen.findByRole('heading', { name: 'Start your first binder' })
    ).toBeInTheDocument()
    // One New binder button: the header's waits until there are binders.
    await userEvent.click(screen.getByRole('button', { name: 'New binder' }))
    expect(screen.getByRole('heading', { name: 'New binder' })).toBeInTheDocument()
  })

  it('an example binder on the empty page opens the form too', async () => {
    renderWithProviders(<BindersPage />)
    await userEvent.click(await screen.findByRole('button', { name: /A whole set/ }))
    expect(screen.getByRole('heading', { name: 'New binder' })).toBeInTheDocument()
  })

  it('opens a binder', async () => {
    const api = createMockApi({
      binders: { list: vi.fn(async () => [summary()]), get: vi.fn(async () => detail()) }
    })
    renderWithProviders(<BindersPage />, { api })
    await userEvent.click(await screen.findByRole('button', { name: /^Blue-Eyes/ }))
    expect(await screen.findByRole('heading', { name: 'Blue-Eyes' })).toBeInTheDocument()
    expect(api.binders.get).toHaveBeenCalledWith('b1')
  })

  it("Android's back leaves the binder for the list before it leaves the page", async () => {
    const home = vi.fn()
    renderHook(() => useBackHandler(true, home))
    const api = createMockApi({
      binders: { list: vi.fn(async () => [summary()]), get: vi.fn(async () => detail()) }
    })
    renderWithProviders(<BindersPage />, { api })
    await userEvent.click(await screen.findByRole('button', { name: /^Blue-Eyes/ }))
    await screen.findByRole('heading', { name: 'Blue-Eyes' })

    act(() => void handleBack())
    expect(await screen.findByRole('button', { name: /^Blue-Eyes/ })).toBeInTheDocument()
    expect(home).not.toHaveBeenCalled()
    act(() => void handleBack())
    expect(home).toHaveBeenCalledTimes(1)
  })

  it("Android's back closes the form as Cancel does, for the list or the open binder", async () => {
    const home = vi.fn()
    renderHook(() => useBackHandler(true, home))
    const api = createMockApi({
      binders: { list: vi.fn(async () => [summary()]), get: vi.fn(async () => detail()) }
    })
    renderWithProviders(<BindersPage />, { api })
    await userEvent.click(await screen.findByRole('button', { name: 'New binder' }))
    expect(screen.getByRole('heading', { name: 'New binder' })).toBeInTheDocument()
    // The lit tab still finds nothing to close, and only scrolls.
    expect(closeOpenInPage()).toBe(false)
    act(() => void handleBack())
    await userEvent.click(await screen.findByRole('button', { name: /^Blue-Eyes/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }))
    expect(screen.getByRole('heading', { name: 'Edit binder' })).toBeInTheDocument()
    act(() => void handleBack())
    expect(await screen.findByRole('heading', { name: 'Blue-Eyes' })).toBeInTheDocument()
    act(() => void handleBack())
    expect(await screen.findByRole('button', { name: 'New binder' })).toBeInTheDocument()
    expect(home).not.toHaveBeenCalled()
  })
})

describe('a binder', () => {
  it('saves a chosen order on the binder, so every device shows it', async () => {
    const save = vi.fn(async () => 'b1')
    renderWithProviders(<BinderView detail={detail()} />, {
      api: createMockApi({ binders: { save } })
    })
    await userEvent.click(screen.getByLabelText('Sort by'))
    await userEvent.click(await screen.findByRole('option', { name: /^Set: A/ }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        uid: 'b1',
        name: 'Blue-Eyes',
        rules: {
          version: 1,
          rules: [{ field: 'name', op: 'is', value: 'Blue-Eyes White Dragon' }],
          order: { by: 'set', dir: 'asc' }
        },
        goal: 'art',
        languages: ['en', 'ja'],
        friendsVisible: true
      })
    )
  })

  it("shows a binder in its saved order, and keeps a friend's binder's order on this device", async () => {
    const save = vi.fn(async () => 'b1')
    const cards = [
      slot(1, 0, { card: { id: 1, name: 'Zed' } as CardRow }),
      slot(2, 0, { card: { id: 2, name: 'Abe' } as CardRow })
    ]
    renderWithProviders(
      <BinderView
        readOnly
        detail={detail({
          cards,
          rules: { version: 1, rules: [], order: { by: 'name', dir: 'asc' } }
        })}
      />,
      { api: createMockApi({ binders: { save } }) }
    )
    const grid = screen.getByRole('list', { name: 'Binder cards' })
    expect(
      within(grid)
        .getAllByRole('listitem')
        .map((li) => li.textContent)
    ).toEqual([expect.stringContaining('Abe'), expect.stringContaining('Zed')])
    await userEvent.click(screen.getByLabelText('Sort by'))
    await userEvent.click(await screen.findByRole('option', { name: /^Name: Z/ }))
    expect(within(grid).getAllByRole('listitem')[0]).toHaveTextContent('Zed')
    expect(save).not.toHaveBeenCalled()
    localStorage.clear()
  })

  it('says when a binder matches any of its rules', () => {
    renderWithProviders(
      <BinderView
        detail={detail({
          rules: {
            version: 2,
            match: 'any',
            rules: [
              { field: 'name', op: 'is', value: 'Blue-Eyes White Dragon' },
              { field: 'rarity', values: ['Secret Rare'] }
            ]
          }
        })}
      />
    )
    expect(screen.getByText('any rule')).toBeInTheDocument()
  })

  it('filters All, Owned and Missing', async () => {
    renderWithProviders(<BinderView detail={detail()} />)
    const grid = screen.getByRole('list', { name: 'Binder cards' })
    expect(within(grid).getAllByRole('listitem')).toHaveLength(3)
    await userEvent.click(screen.getByRole('radio', { name: 'Owned' }))
    expect(within(grid).getAllByRole('listitem')).toHaveLength(2)
    await userEvent.click(screen.getByRole('radio', { name: 'Missing' }))
    expect(within(grid).getAllByRole('listitem')).toHaveLength(1)
    expect(within(grid).getByText('Card 2')).toBeInTheDocument()
  })

  it('shows value to finish, and the unpriced note only when there is one', () => {
    const { unmount } = renderWithProviders(<BinderView detail={detail()} />)
    expect(screen.getByText(/est\. value to finish \$84\.00/)).toBeInTheDocument()
    expect(screen.queryByText(/have no price/)).not.toBeInTheDocument()
    unmount()
    renderWithProviders(<BinderView detail={detail({ unpricedMissing: 2 })} />)
    expect(screen.getByText('2 cards have no price')).toBeInTheDocument()
  })

  it('hides the bar and the filter for a binder with no goal', () => {
    renderWithProviders(<BinderView detail={detail({ goal: 'none' })} />)
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'Missing' })).not.toBeInTheDocument()
  })

  it('explains a rule that matches too much', () => {
    renderWithProviders(<BinderView detail={detail({ tooBroad: true, cards: [] })} />)
    expect(
      screen.getByText('This rule matches too many cards to track. Edit it to narrow it down.')
    ).toBeInTheDocument()
  })

  it('does not tell a friend to edit, add to or look at the sharing of a read-only binder', () => {
    const { unmount } = renderWithProviders(
      <BinderView detail={detail({ tooBroad: true, cards: [] })} readOnly />
    )
    expect(screen.getByText('This rule matches too many cards to track.')).toBeInTheDocument()
    unmount()
    renderWithProviders(<BinderView detail={detail({ cards: [] })} readOnly />)
    expect(screen.getByText('Nothing in this binder yet.')).toBeInTheDocument()
    expect(screen.queryByText('Friends')).not.toBeInTheDocument()
  })

  it('shows neither a goal nor languages it cannot read', () => {
    renderWithProviders(
      <BinderView detail={detail({ editable: false, goal: 'none', languages: [] })} />
    )
    expect(screen.queryByText('Goal')).not.toBeInTheDocument()
    expect(screen.queryByText('Languages')).not.toBeInTheDocument()
  })

  it('says a binder this app cannot read must be updated', () => {
    const onEdit = vi.fn()
    renderWithProviders(<BinderView detail={detail({ editable: false })} onEdit={onEdit} />)
    expect(screen.getByText('Update the app to edit this binder.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  })

  it('offers Edit only when it may be edited', async () => {
    const onEdit = vi.fn()
    const { unmount } = renderWithProviders(<BinderView detail={detail()} onEdit={onEdit} />)
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(onEdit).toHaveBeenCalled()
    unmount()
    renderWithProviders(<BinderView detail={detail()} onEdit={onEdit} readOnly />)
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  })

  it('opens the card panel from a missing slot', async () => {
    renderWithProviders(<BinderView detail={detail()} />)
    await userEvent.click(screen.getByRole('button', { name: /^Card 2/ }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it("a pocket's heart puts the slot's printing on the wishlist", async () => {
    const api = createMockApi()
    renderWithProviders(
      <BinderView detail={detail({ cards: [slot(2, 0, { wishPrintingId: 42 })] })} />,
      { api }
    )
    await userEvent.click(screen.getByRole('button', { name: 'Want Card 2' }))
    await waitFor(() => expect(api.wishlist.set).toHaveBeenCalledWith(42, null))
    expect(api.favourites.set).not.toHaveBeenCalled()
  })

  it('a wanted card fills its heart, and the heart takes every wanted printing of it off', async () => {
    const api = createMockApi({
      wishlist: {
        list: vi.fn(async () =>
          [7, 8].map((id) => ({ card: { id: 2 }, printing: { id } }) as WishlistItem)
        )
      }
    })
    renderWithProviders(
      <BinderView detail={detail({ cards: [slot(2, 0, { wishPrintingId: 42 })] })} />,
      { api }
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Stop wanting Card 2' }))
    await waitFor(() => expect(api.wishlist.remove).toHaveBeenCalledTimes(2))
    expect(api.wishlist.remove).toHaveBeenCalledWith(7)
    expect(api.wishlist.remove).toHaveBeenCalledWith(8)
  })

  it("a friend's binder has no hearts", () => {
    renderWithProviders(
      <BinderView detail={detail({ cards: [slot(2, 0, { wishPrintingId: 42 })] })} readOnly />
    )
    expect(screen.queryByRole('button', { name: /Want Card 2/ })).not.toBeInTheDocument()
  })

  it('shows a printing scan only when the binder allows it', () => {
    const printing = {
      id: 99,
      cardId: 3,
      setCode: 'LOB-001',
      setRarity: 'Ultra Rare',
      language: 'en'
    } as BinderCard['printing']
    const { unmount } = renderWithProviders(
      <BinderView detail={detail({ cards: [slot(3, 1, { printing, printingScan: false })] })} />
    )
    expect(screen.queryByTestId('printing-scan')).not.toBeInTheDocument()
    unmount()
    renderWithProviders(
      <BinderView detail={detail({ cards: [slot(3, 1, { printing, printingScan: true })] })} />
    )
    expect(screen.getByTestId('printing-scan')).toBeInTheDocument()
  })
})

describe('binder edge cases', () => {
  it('shows a placeholder, not an image, for a card with no art', () => {
    const { container } = renderWithProviders(
      <BinderView detail={detail({ cards: [slot(2, 0, { imageId: 0 })] })} />
    )
    expect(container.querySelector('img')).toBeNull()
  })

  it('shows the remove control only when it may remove', () => {
    const onRemove = vi.fn()
    const { unmount } = renderWithProviders(<BinderView detail={detail()} onRemove={onRemove} />)
    expect(screen.getAllByRole('button', { name: /^Remove Card/ })).toHaveLength(3)
    unmount()
    renderWithProviders(<BinderView detail={detail()} onRemove={onRemove} readOnly />)
    expect(screen.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument()
  })

  it('does not call a binder with no slots complete', async () => {
    const empty = { ownedSlots: 0, missingSlots: 0 }
    renderWithProviders(<BinderView detail={detail({ ...empty, cards: [] })} />)
    expect(screen.getByText('Nothing to track yet')).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByText('Complete')).not.toBeInTheDocument()
  })

  it('lists a binder this app cannot read without a goal or languages', async () => {
    const api = createMockApi({
      binders: {
        list: vi.fn(async () => [
          summary({ editable: false, goal: 'none', languages: [], friendsVisible: false })
        ])
      }
    })
    renderWithProviders(<BindersPage />, { api })
    const row = await screen.findByRole('button', { name: /^Blue-Eyes/ })
    expect(row).toHaveTextContent('Rule · needs a newer app · private')
    expect(row).not.toHaveTextContent('undefined')
  })

  it('says so in the list for a goal binder with no slots', async () => {
    const api = createMockApi({
      binders: { list: vi.fn(async () => [summary({ ownedSlots: 0, missingSlots: 0 })]) }
    })
    renderWithProviders(<BindersPage />, { api })
    expect(await screen.findByText('Nothing to track yet')).toBeInTheDocument()
    expect(screen.queryByText('Complete')).not.toBeInTheDocument()
    expect(screen.queryByText(/0 of 0/)).not.toBeInTheDocument()
  })
})

describe('binder pages', () => {
  const many = (n: number): BinderCard[] =>
    Array.from({ length: n }, (_, i) => slot(i + 1, i < 9 ? 1 : 0))
  // The test setup's matchMedia matches nothing, so a binder shows as on a phone unless widened.
  const matchMedia = window.matchMedia
  const widen = (): void => {
    window.matchMedia = ((q: string) => ({
      matches: true,
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {}
    })) as never
  }
  afterEach(() => {
    window.matchMedia = matchMedia
  })

  it('shows two pages of nine at a time, and turns them', async () => {
    widen()
    renderWithProviders(<BinderView detail={detail({ cards: many(20) })} />)
    const grid = screen.getByRole('list', { name: 'Binder cards' })
    expect(within(grid).getAllByRole('listitem')).toHaveLength(18)
    expect(screen.getByText('Pages 1–2 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous pages' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Next pages' }))
    expect(within(grid).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next pages' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Page 1, complete' }))
    expect(screen.getByText('Pages 1–2 of 3')).toBeInTheDocument()
  })

  it('turns a page over, then settles on the new spread', async () => {
    // Wide, with motion on: only the width query matches. jsdom has no animations; give it one.
    window.matchMedia = ((q: string) => ({
      matches: q.includes('min-width'),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {}
    })) as never
    const proto = HTMLElement.prototype as { animate?: unknown }
    proto.animate = () => ({})
    try {
      renderWithProviders(<BinderView detail={detail({ cards: many(20) })} />)
      const grid = screen.getByRole('list', { name: 'Binder cards' })
      await userEvent.click(screen.getByRole('button', { name: 'Next pages' }))
      const leaf = grid.querySelector('.binder-leaf')
      expect(leaf).toHaveAttribute('data-dir', 'next')
      expect(leaf).toHaveAttribute('aria-hidden', 'true')
      // Mid-turn: the old left page is still down, the new right page (empty here) shows under the leaf.
      expect(within(grid).getAllByRole('listitem')).toHaveLength(9)
      expect(screen.getByText('Page 3 of 3')).toBeInTheDocument()
      // jsdom sends no animation end, so this is the fallback that drops a leaf whose end never came.
      await waitFor(() => expect(grid.querySelector('.binder-leaf')).toBeNull(), { timeout: 2000 })
      expect(within(grid).getAllByRole('listitem')).toHaveLength(2)
    } finally {
      delete proto.animate
    }
  })

  it("loads the next spread's art in the background", async () => {
    widen()
    resetArtPrefetch()
    const started: string[] = []
    vi.stubGlobal(
      'Image',
      class {
        set src(v: string) {
          started.push(v)
        }
      }
    )
    try {
      renderWithProviders(<BinderView detail={detail({ cards: many(45) })} />)
      // Pages 3–4 hold cards 19–36: the first six of them start, in page order.
      await waitFor(() => expect(started).toHaveLength(6), { timeout: 2000 })
      expect(started.map((s) => Number(/(\d+)$/.exec(s)?.[1]))).toEqual([19, 20, 21, 22, 23, 24])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('goes back to the first page when the filter changes', async () => {
    widen()
    renderWithProviders(<BinderView detail={detail({ cards: many(30) })} />)
    await userEvent.click(screen.getByRole('button', { name: 'Next pages' }))
    expect(screen.getByText('Pages 3–4 of 4')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: 'Missing' }))
    expect(screen.getByText('Pages 1–2 of 3')).toBeInTheDocument()
  })

  it('shows one page at a time on a phone', () => {
    renderWithProviders(<BinderView detail={detail({ cards: many(20) })} />)
    const grid = screen.getByRole('list', { name: 'Binder cards' })
    expect(within(grid).getAllByRole('listitem')).toHaveLength(9)
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
  })

  it('has no page controls for a binder that fits on one spread', () => {
    renderWithProviders(<BinderView detail={detail()} />)
    expect(screen.queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument()
  })

  it('gives a binder the same cover colour every time', () => {
    expect(binderColour('b1')).toBe(binderColour('b1'))
    expect(new Set(['a', 'b', 'c', 'd', 'e', 'f'].map(binderColour)).size).toBeGreaterThan(1)
  })
})
