import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ScanHubProvider, useScanHub } from '@/features/scan/ScanHub'
import { BattleButton, BattleControls } from '@/features/scan/battle/BattleControls'
import { readPresets, readSetup, writePresets } from '@/features/scan/battle/store'
import { GameProvider } from '@/lib/game'
import { splitABox } from '@shared/battleSetup'
import type { ScanSet } from '@shared/scanWindow'
import type { ScanDraft } from '@/features/scan/resolve'
import { createMockApi, renderWithProviders } from './mockApi'

const set = (setName: string): ScanSet => ({ setName, language: 'en' })
let hub: ReturnType<typeof useScanHub>
function Probe(): React.JSX.Element {
  // eslint-disable-next-line react-hooks/globals -- the tests drive the hub directly
  hub = useScanHub()
  return <input aria-label="elsewhere" />
}

async function renderControls(sets: ScanSet[] = []): Promise<void> {
  renderWithProviders(
    <GameProvider>
      <ScanHubProvider>
        <Probe />
        <BattleButton />
        <BattleControls />
      </ScanHubProvider>
    </GameProvider>,
    { api: createMockApi() }
  )
  await screen.findByRole('button', { name: 'Rip battle' })
  act(() => hub.setSettings({ sets }))
}

const open = async () => {
  await userEvent.click(screen.getByRole('button', { name: 'Rip battle' }))
  return within(await screen.findByRole('dialog', { name: 'Rip battle' }))
}
const pick = async (box: string, option: string): Promise<void> => {
  await userEvent.click(screen.getByRole('combobox', { name: box }))
  await userEvent.click(await screen.findByRole('option', { name: option }))
}
const type = (label: string, value: string): void => {
  const input = screen.getByLabelText(label)
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}
const start = async (sets: ScanSet[] = []): Promise<void> => {
  await renderControls(sets)
  act(() => hub.battle.start(splitABox('ygo', 20)))
}
const pull = (): void =>
  act(
    () =>
      void hub.count({
        cardId: 1,
        name: 'Dark Magician',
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
            name: 'x',
            setName: 'LOB',
            language: 'en',
            price: 9,
            imageIds: [1]
          }
        ]
      } as unknown as ScanDraft)
  )

describe('the rip battle setup', () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView ??= () => {}
    Element.prototype.hasPointerCapture ??= () => false
  })
  afterEach(() => localStorage.clear())

  it('splits a box with no sets picked', async () => {
    await renderControls()
    const dialog = await open()
    await pick('Preset', 'Split a box')
    expect(dialog.getByLabelText('Side 1 name')).toHaveValue('Left half')
    await userEvent.click(dialog.getByRole('button', { name: 'Start battle' }))
    expect(hub.battle.state?.setup.assign).toBe('manual')
    expect(hub.battle.board?.sides.map((s) => s.name)).toEqual(['Left half', 'Right half'])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('gives each picked set a side, and moves a set to another', async () => {
    await renderControls([set('A'), set('B'), set('C')])
    const dialog = await open()
    expect(dialog.getByRole('radio', { name: 'By set' })).toBeChecked()
    expect(dialog.getAllByLabelText(/^Side \d name$/)).toHaveLength(3)
    await pick('Side for B', 'A')
    expect(dialog.getByRole('alert')).toHaveTextContent('Give every side at least one set.')
    expect(dialog.getByRole('button', { name: 'Start battle' })).toBeDisabled()
    await userEvent.click(dialog.getByRole('button', { name: 'Remove side 2' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Start battle' }))
    expect(hub.battle.board?.sides.map((s) => s.name)).toEqual(['A + B', 'C'])
  })

  it('holds two to six sides', async () => {
    await renderControls()
    const dialog = await open()
    expect(dialog.queryByRole('button', { name: /Remove side/ })).toBeNull()
    for (let i = 0; i < 4; i++)
      await userEvent.click(dialog.getByRole('button', { name: 'Add a side' }))
    expect(dialog.getAllByLabelText(/^Side \d name$/)).toHaveLength(6)
    expect(dialog.queryByRole('button', { name: 'Add a side' })).toBeNull()
  })

  it('keeps the last good number over a bad one, and resets the table', async () => {
    await renderControls()
    const dialog = await open()
    await userEvent.click(dialog.getByRole('radio', { name: 'Points' }))
    type('Points for Ultra Rare', '7')
    for (const bad of ['', '-1', '2.5', '1000']) {
      type('Points for Ultra Rare', bad)
      expect(dialog.getByLabelText('Points for Ultra Rare')).toHaveValue(7)
    }
    for (const bad of ['', '-3', '0']) {
      type('Lowest hit price', bad)
      expect(dialog.getByLabelText('Lowest hit price')).toHaveValue(20)
    }
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Ultra Rare is a hit' }))
    expect(dialog.getByRole('checkbox', { name: 'Ultra Rare is a hit' })).not.toBeChecked()
    await userEvent.click(dialog.getByRole('button', { name: 'Reset' }))
    expect(dialog.getByLabelText('Points for Ultra Rare')).toHaveValue(5)
    expect(dialog.getByRole('checkbox', { name: 'Ultra Rare is a hit' })).toBeChecked()
  })

  it('needs some way to score a hit', async () => {
    await renderControls()
    const dialog = await open()
    await userEvent.click(dialog.getByRole('checkbox', { name: /or more/ }))
    await userEvent.click(dialog.getByRole('checkbox', { name: 'By rarity' }))
    expect(dialog.getByRole('alert')).toHaveTextContent('Pick at least one way to score a hit.')
    await userEvent.click(dialog.getByRole('radio', { name: 'Every card' }))
    expect(dialog.queryByRole('alert')).toBeNull()
  })

  it('saves, replaces, loads and deletes presets', async () => {
    await renderControls([set('A'), set('B')])
    const dialog = await open()
    const save = async (): Promise<void> => {
      fireEvent.change(dialog.getByLabelText('Preset name'), { target: { value: 'Friday' } })
      await userEvent.click(dialog.getByRole('button', { name: 'Save preset' }))
    }
    await save()
    await userEvent.click(dialog.getByRole('radio', { name: 'Points' }))
    await save()
    expect(readPresets('ygo').map((p) => [p.name, p.setup.rules.score])).toEqual([
      ['Friday', 'points']
    ])
    await pick('Preset', 'Split a box')
    expect(dialog.queryByRole('button', { name: 'Delete preset' })).toBeNull()
    act(() => hub.setSettings({ sets: [] }))
    await pick('Preset', 'Friday')
    expect(hub.settings.sets).toEqual([set('A'), set('B')])
    expect(dialog.getByRole('radio', { name: 'Points' })).toBeChecked()
    await userEvent.click(dialog.getByRole('button', { name: 'Delete preset' }))
    expect(readPresets('ygo')).toEqual([])
  })

  it('opens with the last setup, over the sets picked now', async () => {
    await renderControls([set('A'), set('B')])
    let dialog = await open()
    await userEvent.click(dialog.getByRole('radio', { name: 'Every card' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Start battle' }))
    act(() => hub.battle.end())
    act(() => hub.setSettings({ sets: [set('C'), set('D')] }))
    dialog = await open()
    expect(dialog.getByRole('radio', { name: 'Every card' })).toBeChecked()
    expect(dialog.getByRole('combobox', { name: 'Side for C' })).toBeInTheDocument()
    expect(dialog.queryByRole('combobox', { name: 'Side for A' })).toBeNull()
  })

  it('changes only rules and names while a battle is on, when saved', async () => {
    await start()
    const dialog = await open()
    expect(dialog.getByRole('radio', { name: 'By set' })).toBeDisabled()
    expect(dialog.queryByRole('button', { name: 'Add a side' })).toBeNull()
    fireEvent.change(dialog.getByLabelText('Side 1 name'), { target: { value: 'Me' } })
    await userEvent.click(dialog.getByRole('radio', { name: 'Points' }))
    expect(hub.battle.board).toMatchObject({ score: 'price' })
    await userEvent.click(dialog.getByRole('button', { name: 'Save changes' }))
    expect(hub.battle.board).toMatchObject({ score: 'points', sides: [{ name: 'Me' }, {}] })
    expect(readSetup('ygo')?.rules.score).toBe('points')
  })

  it('ignores damaged presets', () => {
    localStorage.setItem('scan.battle.presets.ygo', '[{"name":"x"},7,null]')
    expect(readPresets('ygo')).toEqual([])
    writePresets('ygo', [{ name: 'ok', setup: splitABox('ygo', 5) }])
    expect(readPresets('ygo')).toHaveLength(1)
  })
})

describe('the rip battle controls', () => {
  afterEach(() => localStorage.clear())
  const active = (): string | undefined => hub.battle.board?.active ?? undefined

  it('swaps sides by button and by key', async () => {
    await start()
    const left = screen.getByRole('button', { name: /Left half/ })
    const right = screen.getByRole('button', { name: /Right half/ })
    expect(left).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(right)
    expect(right).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(document.body, { key: '1' })
    expect(active()).toBe('s1')
  })

  it('leaves keys meant for something else alone', async () => {
    await start()
    fireEvent.keyDown(screen.getByLabelText('elsewhere'), { key: '2' })
    for (const o of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { repeat: true }])
      fireEvent.keyDown(document.body, { key: '2', ...o })
    fireEvent.keyDown(document.body, { key: '3' })
    expect(active()).toBe('s1')
    await open()
    fireEvent.keyDown(document.body, { key: '2' })
    expect(active()).toBe('s1')
  })

  it('swaps from a focused dropdown without changing it', async () => {
    await start()
    const changed = vi.fn()
    const box = document.createElement('button')
    box.setAttribute('role', 'combobox')
    box.addEventListener('keydown', changed)
    document.body.append(box)
    fireEvent.keyDown(box, { key: '2' })
    expect(active()).toBe('s2')
    expect(changed).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: '3' })
    expect(changed).toHaveBeenCalledTimes(1)
    box.remove()
  })

  it('takes up a battle ended by mistake', async () => {
    await start()
    pull()
    await userEvent.click(screen.getByRole('button', { name: 'End battle' }))
    await userEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(active()).toBe('s1')
    pull()
    expect(hub.battle.board?.sides[0].hits).toBe(2)
  })

  it('has no side buttons for a battle by set or an ended one', async () => {
    await start()
    await userEvent.click(screen.getByRole('button', { name: 'End battle' }))
    expect(screen.queryByRole('button', { name: /Left half/ })).toBeNull()
    fireEvent.keyDown(document.body, { key: '2' })
    expect(hub.battle.state).toMatchObject({ over: true, active: 's1' })
    act(() =>
      hub.battle.start({
        ...splitABox('ygo', 20),
        assign: 'set',
        sides: ['A', 'B'].map((n, i) => ({ id: `s${i + 1}`, name: '', sets: [set(n)] }))
      })
    )
    expect(screen.queryByRole('button', { name: /^A/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'End battle' })).toBeInTheDocument()
  })

  it('asks before throwing a score away', async () => {
    await start()
    await userEvent.click(screen.getByRole('button', { name: 'New battle' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    pull()
    expect(hub.battle.board?.sides[0].hits).toBe(1)
    await userEvent.click(screen.getByRole('button', { name: 'New battle' }))
    const ask = within(await screen.findByRole('dialog', { name: 'Start again from zero?' }))
    await userEvent.click(ask.getByRole('button', { name: 'New battle' }))
    expect(hub.battle.board?.sides[0].hits).toBe(0)
  })

  it('puts an ended battle away, without its cards coming back', async () => {
    await start()
    pull()
    act(() => hub.battle.end())
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(hub.battle.board).toBeNull()
    expect(screen.queryByRole('button', { name: 'New battle' })).toBeNull()
    act(() =>
      hub.battle.start({
        ...splitABox('ygo', 20),
        assign: 'set',
        sides: ['LOB', 'B'].map((n, i) => ({ id: `s${i + 1}`, name: '', sets: [set(n)] }))
      })
    )
    expect(hub.battle.board?.sides[0].hits).toBe(0)
  })
})
