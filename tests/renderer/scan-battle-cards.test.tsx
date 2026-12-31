import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ScanHubProvider, useScanHub } from '@/features/scan/ScanHub'
import { BattleButton } from '@/features/scan/battle/BattleControls'
import type { ScanDraft } from '@/features/scan/resolve'
import { SessionList } from '@/features/scan/SessionList'
import { GameProvider } from '@/lib/game'
import { splitABox, type BattleSetup } from '@shared/battleSetup'
import { createMockApi, renderWithProviders } from './mockApi'

let hub: ReturnType<typeof useScanHub>
function Probe(): null {
  // eslint-disable-next-line react-hooks/globals -- the tests drive the hub directly
  hub = useScanHub()
  return null
}

/** An Ultra Rare worth $9: a hit by its rarity. */
const pull = (name: string, o: Partial<ScanDraft> = {}): void =>
  act(
    () =>
      void hub.count({
        cardId: 1,
        name,
        imageId: 1,
        printingId: 1,
        setCode: 'LOB-EN005',
        rarity: 'Ultra Rare',
        flag: null,
        via: 'code',
        options: [
          {
            printingId: 1,
            cardId: 1,
            name,
            setName: 'LOB',
            setCode: 'LOB-EN005',
            rarity: 'Ultra Rare',
            language: 'en',
            price: 9,
            imageIds: [1]
          }
        ],
        ...o
      } as unknown as ScanDraft)
  )

async function renderList(setup: BattleSetup | null = splitABox('ygo', 20)) {
  const api = createMockApi()
  api.collection.add = vi.fn(async () => ({})) as never
  renderWithProviders(
    <GameProvider>
      <ScanHubProvider>
        <Probe />
        <BattleButton />
        <SessionList />
      </ScanHubProvider>
    </GameProvider>,
    { api }
  )
  await screen.findByRole('button', { name: 'Rip battle' })
  if (setup) act(() => hub.battle.start(setup))
}
const scores = () => hub.battle.board?.sides.map((s) => s.score)
const side = (name: string): HTMLElement =>
  screen.getByRole('button', { name: `Battle side for ${name}` })
const choose = async (button: HTMLElement, item: string): Promise<void> => {
  await userEvent.click(button)
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

describe('a card’s side in the rip battle', () => {
  afterEach(() => localStorage.clear())

  it('isn’t shown with no battle', async () => {
    await renderList(null)
    pull('Kuriboh')
    expect(screen.queryByRole('button', { name: /Battle side/ })).toBeNull()
  })

  it('shows on its row, and changes from there', async () => {
    await renderList()
    for (const n of ['One', 'Two', 'Three']) pull(n)
    expect(side('One')).toHaveTextContent('Left half')
    await choose(side('One'), 'Move to Right half')
    expect(scores()).toEqual([18, 9])
    await choose(side('Two'), 'Move this and everything after it to Right half')
    expect(scores()).toEqual([0, 27])
    expect(hub.battle.board?.active).toBe('s2')
    await choose(side('Two'), 'Leave out of battle')
    expect(side('Two')).toHaveTextContent('No side')
    expect(scores()).toEqual([0, 18])
  })

  it('still changes once the battle is over', async () => {
    await renderList()
    pull('One')
    act(() => hub.battle.end())
    await choose(side('One'), 'Move to Right half')
    expect(scores()).toEqual([0, 9])
  })

  it('offers no "everything after" in a battle by set', async () => {
    await renderList({
      ...splitABox('ygo', 20),
      assign: 'set',
      sides: ['LOB', 'B'].map((setName, i) => ({
        id: `s${i + 1}`,
        name: '',
        sets: [{ setName, language: 'en' }]
      }))
    })
    pull('One')
    await userEvent.click(side('One'))
    expect(await screen.findByRole('menuitem', { name: 'Move to B' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /everything after/ })).toBeNull()
  })

  it('warns that clearing takes the cards out of a battle on', async () => {
    await renderList()
    pull('One')
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('They also leave the rip battle’s score.')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    act(() => hub.battle.end())
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByRole('dialog')).not.toHaveTextContent('rip battle')
  })
})

describe('the battle’s cards', () => {
  afterEach(() => localStorage.clear())
  const openCards = async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Rip battle' }))
    await userEvent.click(await screen.findByRole('tab', { name: 'Battle cards' }))
    return within(screen.getByRole('dialog'))
  }

  it('lists them by side, added ones too, to be moved from there', async () => {
    await renderList()
    pull('Added')
    pull('Guess', { guess: true } as Partial<ScanDraft>)
    await act(async () => void (await hub.session.commit()))
    pull('Out')
    act(() => hub.battle.move(hub.session.rows[0].key, hub.session.rows[0].key, null))
    const dialog = await openCards()
    const group = (name: string) => within(dialog.getByRole('region', { name }))
    expect(group('Left half').getByText('Added')).toBeInTheDocument()
    expect(group('Left half').getByText('$9.00')).toBeInTheDocument()
    expect(group('Not counted').getByText('Guess')).toBeInTheDocument()
    expect(group('Left out').getByText('Out')).toBeInTheDocument()
    await choose(
      group('Not counted').getByRole('button', { name: 'Battle side for Guess' }),
      'Move to Right half'
    )
    expect(group('Right half').getByText('Guess')).toBeInTheDocument()
    expect(scores()).toEqual([9, 9])
  })

  it('has no cards tab before a battle', async () => {
    await renderList(null)
    await userEvent.click(screen.getByRole('button', { name: 'Rip battle' }))
    await screen.findByRole('dialog')
    expect(screen.queryByRole('tab')).toBeNull()
  })
})
