import { fireEvent, screen } from '@testing-library/react'
import { ScanHubProvider, useScanHub } from '@/features/scan/ScanHub'
import { AssumeSlabToggle } from '@/features/scan/AssumeSlabToggle'
import type { ScanDraft } from '@shared/scan/types'
import { GameProvider } from '@/lib/game'
import { createMockApi, renderWithProviders } from './mockApi'
import { printing } from './scanFakes'

const P = printing({ cardId: 7, name: 'Dark Magician', setCode: 'LOB-005', imageIds: [46986414] })
const draft = (slab = false): ScanDraft => ({
  game: undefined,
  cardId: 7,
  name: 'Dark Magician',
  imageId: 46986414,
  printingId: P.printingId,
  setCode: 'LOB-005',
  rarity: P.rarity,
  options: [P],
  flag: null,
  via: 'art',
  ...(slab ? { slab: true as const } : {})
})

function Rows(): React.JSX.Element {
  const { count, session } = useScanHub()
  return (
    <>
      <button onClick={() => count(draft())}>count</button>
      <button onClick={() => count(draft(true))}>count seen slab</button>
      <ul>
        {session.rows.map((r) => (
          <li key={r.key} data-testid="row">
            {r.slab ? 'slab' : 'raw'}
          </li>
        ))}
      </ul>
    </>
  )
}

const renderHub = () =>
  renderWithProviders(
    <GameProvider>
      <ScanHubProvider>
        <AssumeSlabToggle />
        <Rows />
      </ScanHubProvider>
    </GameProvider>,
    { api: createMockApi() }
  )

describe('All slabs', () => {
  it('counts every card as a slab while on, and as scanned once off', async () => {
    renderHub()
    const toggle = await screen.findByRole('button', { name: 'All slabs' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(screen.getByText('count'))
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByText('count'))
    fireEvent.click(toggle)
    fireEvent.click(screen.getByText('count'))
    // Newest first.
    expect(screen.getAllByTestId('row').map((r) => r.textContent)).toEqual(['raw', 'slab', 'raw'])
  })

  it('counts a card the scanner took for a slab as raw while off', async () => {
    renderHub()
    const toggle = await screen.findByRole('button', { name: 'All slabs' })
    fireEvent.click(screen.getByText('count seen slab'))
    fireEvent.click(toggle)
    fireEvent.click(screen.getByText('count seen slab'))
    // Newest first; earlier tests' rows follow.
    const rows = screen.getAllByTestId('row').map((r) => r.textContent)
    expect(rows.slice(0, 2)).toEqual(['slab', 'raw'])
  })

  it('is never saved', async () => {
    renderHub()
    fireEvent.click(await screen.findByRole('button', { name: 'All slabs' }))
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/assumeSlab/)
  })
})
