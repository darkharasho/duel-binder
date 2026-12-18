import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ScanHubProvider, useScanHub } from '@/features/scan/ScanHub'
import { BattleToggle } from '@/features/scan/BattleToggle'
import { GameProvider } from '@/lib/game'
import type { ScanSet, ScanWindowMessage } from '@shared/scanWindow'
import { createMockApi, renderWithProviders } from './mockApi'

const BLK: ScanSet = { setName: 'Black Bolt', language: 'en' }
const WHT: ScanSet = { setName: 'White Flare', language: 'en' }

function Sets(): React.JSX.Element {
  const { setSettings } = useScanHub()
  return (
    <>
      <button onClick={() => setSettings({ sets: [BLK, WHT] })}>two sets</button>
      <button onClick={() => setSettings({ sets: [BLK] })}>one set</button>
    </>
  )
}

function renderHub() {
  const api = createMockApi()
  let listener: ((m: ScanWindowMessage) => void) | undefined
  api.scanWindow.onMessage = vi.fn((cb: (m: ScanWindowMessage) => void) => {
    listener = cb
    return () => {}
  }) as never
  renderWithProviders(
    <GameProvider>
      <ScanHubProvider>
        <Sets />
        <BattleToggle />
      </ScanHubProvider>
    </GameProvider>,
    { api }
  )
  const sent = (): ScanWindowMessage[] =>
    (api.scanWindow.send as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])
  const battles = () => sent().filter((m) => m.kind === 'battle')
  return { api, battles, ready: () => act(() => listener?.({ kind: 'ready' })) }
}

const choose = async (mode: RegExp): Promise<void> => {
  await userEvent.click(screen.getByRole('button', { name: /Rip battle/ }))
  const menu = await screen.findByRole('menu')
  await userEvent.click(within(menu).getByRole('menuitemradio', { name: mode }))
}

describe('Rip battle', () => {
  afterEach(() => localStorage.clear())

  it('is off and disabled until two sets are picked', async () => {
    renderHub()
    const toggle = await screen.findByRole('button', { name: /Rip battle/ })
    expect(toggle).toBeDisabled()
    expect(toggle).toHaveAttribute('title', 'Pick two or more sets')
    fireEvent.click(screen.getByText('two sets'))
    expect(toggle).toBeEnabled()
  })

  it('sends the scoreboard when on, and takes it away when off', async () => {
    const { battles } = renderHub()
    fireEvent.click(await screen.findByText('two sets'))
    await choose(/Price/)
    const on = battles().at(-1)
    expect(on).toMatchObject({ kind: 'battle', battle: { mode: 'price' } })
    expect(on?.kind === 'battle' && on.battle?.sides.map((s) => s.setName)).toEqual([
      'Black Bolt',
      'White Flare'
    ])
    expect(screen.getByRole('button', { name: /Rip battle/ })).toHaveTextContent('Price')
    await choose(/Off/)
    expect(battles().at(-1)).toEqual({ kind: 'battle', battle: null })
  })

  it('takes the scoreboard away when fewer than two sets are left', async () => {
    const { battles } = renderHub()
    fireEvent.click(await screen.findByText('two sets'))
    await choose(/Rarity/)
    expect(battles().at(-1)).toMatchObject({ battle: { mode: 'rarity' } })
    fireEvent.click(screen.getByText('one set'))
    expect(battles().at(-1)).toEqual({ kind: 'battle', battle: null })
  })

  it('sends the scoreboard again to a scan window that (re)opens', async () => {
    const { battles, ready } = renderHub()
    fireEvent.click(await screen.findByText('two sets'))
    await choose(/Price/)
    const before = battles().length
    ready()
    expect(battles().length).toBe(before + 1)
    expect(battles().at(-1)).toMatchObject({ battle: { mode: 'price' } })
  })

  it('is never saved', async () => {
    renderHub()
    fireEvent.click(await screen.findByText('two sets'))
    await choose(/Price/)
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/battle/i)
  })
})
