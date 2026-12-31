import { act, screen } from '@testing-library/react'
import { ScanHubProvider, useScanHub } from '@/features/scan/ScanHub'
import type { ScanDraft } from '@/features/scan/resolve'
import { SessionList } from '@/features/scan/SessionList'
import { GameProvider } from '@/lib/game'
import { splitABox } from '@shared/battleSetup'
import { createMockApi, renderWithProviders } from './mockApi'

const drawn = vi.hoisted((): string[] => [])
vi.mock('@/features/scan/battle/BattleCardMenu', () => ({
  BattleCardMenu: ({ cardName }: { cardName: string }) => {
    drawn.push(cardName)
    return null
  }
}))

let hub: ReturnType<typeof useScanHub>
function Probe(): React.JSX.Element {
  // eslint-disable-next-line react-hooks/globals -- the test drives the hub directly
  hub = useScanHub()
  return <p>ready</p>
}
const draft = (name: string, cardId: number): ScanDraft =>
  ({
    cardId,
    name,
    imageId: cardId,
    printingId: cardId,
    setCode: 'A-1',
    rarity: 'Common',
    flag: null,
    via: 'code',
    options: []
  }) as unknown as ScanDraft

it('a pull in a battle leaves the settled rows alone', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    renderWithProviders(
      <GameProvider>
        <ScanHubProvider>
          <Probe />
          <SessionList />
        </ScanHubProvider>
      </GameProvider>,
      { api: createMockApi() }
    )
    await screen.findByText('ready')
    act(() => hub.battle.start(splitABox('ygo', 20)))
    act(() => void hub.count(draft('One', 1)))
    // Past the first row's highlight, which redraws it.
    await act(() => vi.advanceTimersByTimeAsync(3000))
    drawn.length = 0
    act(() => void hub.count(draft('Two', 2)))
    expect(drawn).toContain('Two')
    expect(drawn).not.toContain('One')
  } finally {
    vi.useRealTimers()
    localStorage.clear()
  }
})
