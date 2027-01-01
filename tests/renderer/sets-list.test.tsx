import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SetSummary } from '@shared/types'
import { SetsList } from '@/features/sets/SetsList'
import { SetsPage } from '@/features/sets/SetsPage'
import { SetArt } from '@/features/sets/SetArt'
import { GameProvider } from '@/lib/game'
import { searchPause } from './filterTestHelpers'
import { createMockApi, renderWithProviders } from './mockApi'
import { handleBack, useBackHandler } from '../../src/phone/backButton'
import { metalRaidersChecklist } from './setFixtures'

const set = (o: Partial<SetSummary>): SetSummary => ({
  language: 'en',
  setName: 'Set',
  setCode: 'SET',
  tcgDate: '2002-06-26',
  imageKey: 'SET',
  packImageKey: null,
  logoImageKey: null,
  coverImageId: null,
  totalCards: 1,
  ownedCards: 0,
  totalRarities: 1,
  ownedRarities: 0,
  listRows: null,
  unmatchedRows: null,
  series: null,
  ...o
})

const MR = set({
  setName: 'Metal Raiders',
  setCode: 'MRD',
  tcgDate: '2002-06-26',
  totalCards: 3,
  ownedCards: 1,
  totalRarities: 4,
  ownedRarities: 1
})
const SD = set({
  setName: 'Structure Deck: Albaz Strike',
  setCode: 'SDAZ',
  tcgDate: '2002-03-08',
  totalCards: 1,
  ownedCards: 1,
  totalRarities: 1,
  ownedRarities: 1
})
const LOB = set({
  setName: 'Legend of Blue Eyes White Dragon',
  setCode: 'LOB',
  tcgDate: '2002-03-08',
  totalCards: 126,
  totalRarities: 126
})

function renderPage(
  sets: SetSummary[] = [MR, SD, LOB],
  onAddCard: () => void = () => {}
): ReturnType<typeof renderWithProviders> {
  const api = createMockApi({ sets: { list: async () => sets } })
  return renderWithProviders(<SetsPage onAddCard={onAddCard} onAddMissing={() => {}} />, { api })
}

beforeEach(() => localStorage.clear())

const openPanel = async (): Promise<void> => {
  await userEvent.click(screen.getByRole('button', { name: /^Filters/ }))
}
const closePanel = async (): Promise<void> => {
  await userEvent.keyboard('{Escape}')
}

describe('SetsPage languages', () => {
  const LOB_JA = set({
    language: 'ja',
    setName: 'Legend of Blue Eyes White Dragon',
    setCode: 'LB',
    totalCards: 61,
    ownedCards: 1
  })
  const LOB_EN = set({
    setName: 'Legend of Blue Eyes White Dragon',
    setCode: 'LOB',
    totalCards: 126,
    ownedCards: 1
  })

  it('shows only English by default; choosing Japanese shows the JP tile and opens it in ja', async () => {
    const checklist = vi.fn(async () => metalRaidersChecklist)
    const api = createMockApi({ sets: { list: async () => [LOB_EN, LOB_JA], checklist } })
    renderWithProviders(<SetsPage onAddCard={() => {}} onAddMissing={() => {}} />, { api })
    const tile = await screen.findByRole('button', { name: /Legend of Blue Eyes/ })
    expect(within(tile).queryByText('JP')).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Legend of Blue Eyes/ })).toHaveLength(1)

    await openPanel()
    await userEvent.click(screen.getByRole('button', { name: 'Japanese' }))
    await closePanel()
    const jp = await screen.findByRole('button', { name: /Legend of Blue Eyes/ })
    expect(within(jp).getByText('JP')).toBeInTheDocument()
    await userEvent.click(jp)
    await waitFor(() =>
      expect(checklist).toHaveBeenCalledWith('Legend of Blue Eyes White Dragon', 'ja')
    )
  })

  it('header counts only the selected language', async () => {
    localStorage.setItem('language.filter', 'ja')
    renderPage([LOB_EN, LOB_JA, MR])
    expect(await screen.findByText('1 / 1')).toBeInTheDocument()
  })
})

describe('SetsPage', () => {
  it('type filter narrows the list and shows a removable chip', async () => {
    renderPage()
    await screen.findByRole('button', { name: /Metal Raiders/ })
    await openPanel()
    await userEvent.click(screen.getByRole('button', { name: /Decks/ }))
    await closePanel()
    expect(screen.getByRole('button', { name: /Albaz Strike/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Metal Raiders/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove Decks filter' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filters, 1 active' })).toHaveTextContent(
      /^Filters1$/
    )
    await userEvent.click(screen.getByRole('button', { name: 'Remove Decks filter' }))
    expect(screen.getByRole('button', { name: /Metal Raiders/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Albaz Strike/ })).toBeInTheDocument()
  })

  it('remembers ticked types', async () => {
    const first = renderPage()
    await screen.findByRole('button', { name: /Metal Raiders/ })
    await openPanel()
    await userEvent.click(screen.getByRole('button', { name: /Decks/ }))
    await closePanel()
    first.unmount()
    renderPage()
    expect(await screen.findByRole('button', { name: /Albaz Strike/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Metal Raiders/ })).not.toBeInTheDocument()
  })

  it('ignores a broken stored type list', async () => {
    localStorage.setItem('sets.types', '{bad')
    const first = renderPage()
    expect(await screen.findByRole('button', { name: /Metal Raiders/ })).toBeInTheDocument()
    first.unmount()
    localStorage.setItem('sets.types', '["nope","deck"]')
    renderPage()
    expect(await screen.findByRole('button', { name: /Albaz Strike/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Metal Raiders/ })).not.toBeInTheDocument()
  })

  it('Clear all resets types and progress, and language to English, but not count mode', async () => {
    renderPage()
    await screen.findByRole('button', { name: /Metal Raiders/ })
    await openPanel()
    await userEvent.click(screen.getByRole('button', { name: 'Every rarity' }))
    await userEvent.click(screen.getByRole('button', { name: 'Started' }))
    await userEvent.click(screen.getByRole('button', { name: /Decks/ }))
    localStorage.setItem('language.filter', 'all')
    await closePanel()
    await userEvent.click(screen.getByRole('button', { name: 'Clear all' }))
    expect(localStorage.getItem('language.filter')).toBe('en')
    expect(screen.queryAllByRole('button', { name: /^Remove .* filter$/ })).toHaveLength(0)
    await openPanel()
    expect(screen.getByRole('button', { name: 'Started' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: /Decks/ })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Every rarity' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('no matching types shows No sets match', async () => {
    renderPage()
    await screen.findByRole('button', { name: /Metal Raiders/ })
    await openPanel()
    await userEvent.click(screen.getByRole('button', { name: /Tins/ }))
    await closePanel()
    expect(screen.getByText('No sets match')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Filters/ })).toBeEnabled()
  })

  it('shows the header summary and lists unstarted sets by default', async () => {
    renderPage()
    expect(await screen.findByText('2 / 3')).toBeInTheDocument()
    const lob = screen.getByRole('button', { name: /Legend of Blue Eyes/ })
    expect(lob).toHaveAttribute('data-started', 'false')
    expect(within(lob).getByText('Not started')).toBeInTheDocument()
  })

  it('Started hides unstarted sets, and the filter is remembered', async () => {
    renderPage()
    await screen.findByRole('button', { name: /Legend of Blue Eyes/ })
    await openPanel()
    await userEvent.click(screen.getByRole('button', { name: 'Started' }))
    await closePanel()
    expect(screen.queryByRole('button', { name: /Legend of Blue Eyes/ })).not.toBeInTheDocument()
    expect(localStorage.getItem('sets.filter')).toBe('started')
  })

  it('marks complete sets', async () => {
    renderPage()
    const sd = await screen.findByRole('button', { name: /Albaz Strike/ })
    expect(within(sd).getByLabelText('Complete')).toBeInTheDocument()
    expect(sd).toHaveTextContent('1 / 1')
  })

  it('count mode changes progress and persists', async () => {
    renderPage()
    const mr = await screen.findByRole('button', { name: /Metal Raiders/ })
    expect(within(mr).getByText('1 / 3')).toBeInTheDocument()
    await openPanel()
    await userEvent.click(screen.getByRole('button', { name: 'Every rarity' }))
    await closePanel()
    expect(
      within(screen.getByRole('button', { name: /Metal Raiders/ })).getByText('1 / 4')
    ).toBeInTheDocument()
    expect(localStorage.getItem('sets.countMode')).toBe('rarities')
  })

  it('search filters by code', async () => {
    renderPage()
    await screen.findByRole('button', { name: /Metal Raiders/ })
    await userEvent.type(screen.getByPlaceholderText('Set name or code'), 'mrd')
    await searchPause()
    expect(screen.getByRole('button', { name: /Metal Raiders/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Albaz Strike/ })).not.toBeInTheDocument()
  })

  it('opens as a list with month and year; grid view persists and shows the year', async () => {
    renderPage()
    const mr = await screen.findByRole('button', { name: /Metal Raiders/ })
    expect(mr).toHaveTextContent('MRD · Jun 2002')
    await userEvent.click(screen.getByRole('radio', { name: 'Grid view' }))
    expect(localStorage.getItem('sets.view')).toBe('grid')
    expect(screen.getByRole('button', { name: /Metal Raiders/ })).toHaveTextContent('MRD · 2002')
  })

  it('empty started state offers Show all sets and Add card', async () => {
    const onAddCard = vi.fn()
    localStorage.setItem('sets.filter', 'started')
    renderPage([LOB], onAddCard)
    expect(await screen.findByText("You haven't started any sets yet")).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add card' }))
    expect(onAddCard).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Show all sets' }))
    expect(screen.getByRole('button', { name: /Legend of Blue Eyes/ })).toBeInTheDocument()
  })

  it('shows No sets match when search finds nothing', async () => {
    renderPage()
    await screen.findByRole('button', { name: /Metal Raiders/ })
    await userEvent.type(screen.getByPlaceholderText('Set name or code'), 'zzz')
    await searchPause()
    expect(screen.getByText('No sets match')).toBeInTheDocument()
  })

  it('opening a set shows its checklist and All sets returns to the list', async () => {
    const api = createMockApi({
      sets: { list: async () => [MR], checklist: async () => metalRaidersChecklist }
    })
    renderWithProviders(<SetsPage onAddCard={() => {}} onAddMissing={() => {}} />, { api })
    await userEvent.click(await screen.findByRole('button', { name: /Metal Raiders/ }))
    expect(await screen.findByRole('button', { name: 'Alpha Dragon' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /All sets/ }))
    expect(await screen.findByText('Started')).toBeInTheDocument()
  })

  it('opens straight on a set another page linked to', async () => {
    const api = createMockApi({
      sets: { list: async () => [MR], checklist: async () => metalRaidersChecklist }
    })
    renderWithProviders(
      <SetsPage
        initialSet={{ setName: 'Metal Raiders', language: 'en' }}
        onAddCard={() => {}}
        onAddMissing={() => {}}
      />,
      { api }
    )
    expect(await screen.findByRole('button', { name: 'Alpha Dragon' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /All sets/ }))
    expect(await screen.findByText('Started')).toBeInTheDocument()
  })

  it("Android's back leaves the set for the list before it leaves the page", async () => {
    const home = vi.fn()
    renderHook(() => useBackHandler(true, home))
    const api = createMockApi({
      sets: { list: async () => [MR], checklist: async () => metalRaidersChecklist }
    })
    renderWithProviders(<SetsPage onAddCard={() => {}} onAddMissing={() => {}} />, { api })
    await userEvent.click(await screen.findByRole('button', { name: /Metal Raiders/ }))
    await screen.findByRole('button', { name: 'Alpha Dragon' })

    act(() => void handleBack())
    expect(await screen.findByText('Started')).toBeInTheDocument()
    expect(home).not.toHaveBeenCalled()
    act(() => void handleBack())
    expect(home).toHaveBeenCalledTimes(1)
  })
})

describe('SetsPage series headers', () => {
  const PAF = set({
    setName: 'Paldean Fates',
    setCode: 'PAF',
    tcgDate: '2024-01-26',
    series: 'Scarlet & Violet'
  })
  const SVI = set({
    setName: 'Scarlet & Violet',
    setCode: 'SVI',
    tcgDate: '2023-03-31',
    series: 'Scarlet & Violet'
  })
  const MEG = set({
    setName: 'Mega Evolution',
    setCode: 'MEG',
    tcgDate: '2025-09-26',
    series: 'Mega Evolution'
  })
  const CRZ = set({
    setName: 'Crown Zenith',
    setCode: 'CRZ',
    tcgDate: '2023-01-20',
    series: 'Sword & Shield'
  })
  const ODD = set({ setName: 'Odd Promo', setCode: 'ODD', tcgDate: '2025-12-01', series: null })
  const SETS = [SVI, CRZ, ODD, PAF, MEG]

  function renderGame(game: 'ygo' | 'pkm', sets: SetSummary[] = SETS): void {
    const api = createMockApi({
      sets: { list: async () => sets },
      games: { available: async () => ['ygo', 'pkm'], active: async () => game }
    })
    renderWithProviders(
      <GameProvider>
        <SetsPage onAddCard={() => {}} onAddMissing={() => {}} />
      </GameProvider>,
      { api }
    )
  }
  const sections = (): (string | null)[] =>
    screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))
  const setsIn = (series: string): string[] =>
    within(screen.getByRole('list', { name: series }))
      .getAllByRole('button')
      .map((b) => b.textContent ?? '')

  it('groups Pokémon sets under their series, newest series first, with Other last', async () => {
    renderGame('pkm')
    await screen.findByRole('heading', { name: /Scarlet & Violet/ })
    expect(sections()).toEqual(['Mega Evolution', 'Scarlet & Violet', 'Sword & Shield', 'Other'])
    const header = within(screen.getByRole('region', { name: 'Scarlet & Violet' })).getByRole(
      'heading'
    )
    expect(header).toHaveTextContent('Scarlet & Violet2 sets')
    // Inside a series the sets keep the date order.
    const sv = setsIn('Scarlet & Violet')
    expect(sv[0]).toMatch(/Paldean Fates/)
    expect(sv[1]).toMatch(/Scarlet & Violet/)
    expect(setsIn('Other')[0]).toMatch(/Odd Promo/)
  })

  it('drops the headers for another sort, and has none for Yu-Gi-Oh!', async () => {
    renderGame('pkm')
    await screen.findByRole('heading', { name: /Scarlet & Violet/ })
    await userEvent.click(screen.getByRole('combobox', { name: 'Sort by' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Name: A to Z' }))
    await waitFor(() => expect(screen.queryAllByRole('region')).toEqual([]))
    expect(screen.getByRole('list', { name: 'Sets' })).toBeInTheDocument()
    cleanup()
    renderGame('ygo')
    await screen.findByRole('button', { name: /Paldean Fates/ })
    expect(screen.queryAllByRole('region')).toEqual([])
  })
})

describe('SetArt', () => {
  it('falls back to a placeholder with the set code when there is no image key', () => {
    renderWithProviders(<SetArt imageKey={null} setCode="LOB" />)
    expect(screen.getByTestId('set-art-placeholder')).toHaveTextContent('LOB')
  })

  it('floats the logo over the blurred headline card, falling back to the pack', () => {
    const { container, getByTestId } = renderWithProviders(
      <SetArt
        imageKey="LOB"
        packImageKey="yc-abc"
        logoImageKey="yp-logo"
        coverImageId={7}
        setCode="LOB"
      />
    )
    expect(getByTestId('set-art-backdrop')).toHaveAttribute('src', 'ygo-img://cropped/7')
    fireEvent.error(getByTestId('set-art-logo'))
    expect(getByTestId('set-art-pack')).toHaveAttribute('src', 'ygo-img://set/yc-abc')
    fireEvent.error(getByTestId('set-art-pack'))
    expect(getByTestId('set-art-set')).toHaveAttribute('src', 'ygo-img://set/LOB')
    fireEvent.error(getByTestId('set-art-set'))
    expect(container).toHaveTextContent('LOB')
    expect(getByTestId('set-art-backdrop')).toBeInTheDocument()
  })

  it('blurs the pack behind itself when there is no headline card', () => {
    const { getByTestId } = renderWithProviders(
      <SetArt imageKey={null} packImageKey="yc-abc" setCode="LOB" />
    )
    expect(getByTestId('set-art-backdrop')).toHaveAttribute('src', 'ygo-img://set/yc-abc')
    expect(getByTestId('set-art-pack')).toHaveAttribute('src', 'ygo-img://set/yc-abc')
  })

  it('shimmers until its backdrop loads, keeping the art hidden until each image arrives', () => {
    const { container, getByTestId } = renderWithProviders(
      <SetArt imageKey="LOB" logoImageKey="yp-logo" coverImageId={7} setCode="LOB" />
    )
    const tile = container.firstElementChild!
    expect(tile).toHaveClass('art-loading')
    expect(getByTestId('set-art-backdrop')).toHaveClass('opacity-0')
    expect(getByTestId('set-art-logo')).toHaveClass('opacity-0')
    fireEvent.load(getByTestId('set-art-backdrop'))
    expect(tile).not.toHaveClass('art-loading')
    expect(getByTestId('set-art-backdrop')).toHaveClass('art-reveal')
    fireEvent.load(getByTestId('set-art-logo'))
    expect(getByTestId('set-art-logo')).not.toHaveClass('opacity-0')
  })

  it('uses the ygo-img set URL', () => {
    renderWithProviders(<SetArt imageKey="LOB" setCode="LOB" />)
    expect(screen.getByTestId('set-art-set')).toHaveAttribute('src', 'ygo-img://set/LOB')
  })

  it('Esc leaves a set', async () => {
    const api = createMockApi({
      sets: { list: async () => [MR], checklist: async () => metalRaidersChecklist }
    })
    renderWithProviders(<SetsPage onAddCard={() => {}} onAddMissing={() => {}} />, { api })
    await userEvent.click(await screen.findByRole('button', { name: /Metal Raiders/ }))
    await screen.findByRole('button', { name: 'Alpha Dragon' })
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByText('Started')).toBeInTheDocument()
  })
})

it.each(['grid', 'list'] as const)('names each row of the %s by language and set', (view) => {
  const sets = [MR, { ...MR, language: 'de' as const }, SD]
  const { container } = renderWithProviders(
    <SetsList sets={sets} mode="cards" view={view} onOpen={() => {}} />
  )
  const keys = [...container.querySelectorAll<HTMLElement>('li [data-nav-key]')].map(
    (el) => el.dataset.navKey
  )
  expect(keys).toEqual(['en|Metal Raiders', 'de|Metal Raiders', 'en|Structure Deck: Albaz Strike'])
})
