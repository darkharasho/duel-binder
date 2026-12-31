import { useLayoutEffect } from 'react'
import { act, screen, waitFor } from '@testing-library/react'
import { ScanHubProvider, useScanHub } from '@/features/scan/ScanHub'
import type { ScanDraft } from '@/features/scan/resolve'
import { GameProvider } from '@/lib/game'
import type { GameId } from '@shared/games'
import { defaultRules, splitABox, type BattleSetup } from '@shared/battleSetup'
import type { ScanSet, ScanWindowMessage } from '@shared/scanWindow'
import { createMockApi, renderWithProviders } from './mockApi'

const A: ScanSet = { setName: 'Black Bolt', language: 'en' }
const B: ScanSet = { setName: 'White Flare', language: 'en' }
const bySet = (game: GameId): BattleSetup => ({
  assign: 'set',
  sides: [A, B].map((s, i) => ({ id: `s${i + 1}`, name: '', sets: [s] })),
  rules: { ...defaultRules(game, 1), byRarity: false }
})

/** A card of printing 1 (Black Bolt, $4) that can be changed to 2 (White Flare, $9). */
const draft = (game: GameId = 'pkm', o: Partial<ScanDraft> = {}): ScanDraft =>
  ({
    cardId: 1,
    name: 'Zekrom ex',
    imageId: 1,
    printingId: 1,
    setCode: 'BLK-1',
    rarity: 'Holofoil',
    flag: null,
    via: 'art',
    game,
    options: [A, B].map((s, i) => ({
      printingId: i + 1,
      cardId: 1,
      name: 'Zekrom ex',
      frameType: 'pokemon',
      setName: s.setName,
      language: s.language,
      setCode: `X-${i + 1}`,
      rarity: 'Holofoil',
      printedRarity: 'Double Rare',
      price: i === 0 ? 4 : 9,
      imageIds: [1]
    })),
    ...o
  }) as ScanDraft

let hub: ReturnType<typeof useScanHub>
/** Runs once, after the next render is on screen but before its effects have run. */
let betweenRenderAndEffects: (() => void) | null = null
function Probe(): React.JSX.Element {
  // eslint-disable-next-line react-hooks/globals -- the tests drive the hub directly
  hub = useScanHub()
  useLayoutEffect(() => {
    const run = betweenRenderAndEffects
    betweenRenderAndEffects = null
    run?.()
  })
  return <p>{hub.session.rows.length} rows</p>
}

function renderHub(game: GameId | Promise<GameId> = 'pkm') {
  const api = createMockApi()
  let shown = game
  let listener: ((m: ScanWindowMessage) => void) | undefined
  const changed = new Set<() => void>()
  api.games.active = vi.fn(async () => shown) as never
  api.app.onDataChanged = vi.fn((cb: () => void) => {
    changed.add(cb)
    return () => changed.delete(cb)
  }) as never
  api.scanWindow.onMessage = vi.fn((cb: (m: ScanWindowMessage) => void) => {
    listener = cb
    return () => {}
  }) as never
  const view = renderWithProviders(
    <GameProvider>
      <ScanHubProvider>
        <Probe />
      </ScanHubProvider>
    </GameProvider>,
    { api }
  )
  const battles = () =>
    (api.scanWindow.send as ReturnType<typeof vi.fn>).mock.calls
      .map((c) => c[0] as ScanWindowMessage)
      .filter((m) => m.kind === 'battle')
  return {
    api,
    unmount: view.unmount,
    battles,
    /** The last scores sent, or null for a scoreboard taken away. */
    sent: () =>
      battles()
        .at(-1)
        ?.battle?.sides.map((s) => s.score) ?? null,
    emit: (...ms: ScanWindowMessage[]) => act(() => ms.forEach((m) => listener?.(m))),
    show: async (g: GameId) => {
      shown = g
      await act(async () => changed.forEach((cb) => cb()))
    }
  }
}

let ids = 0
const pull = (o?: Partial<ScanDraft>, game: GameId = 'pkm'): ScanWindowMessage => ({
  kind: 'draft',
  id: `d${ids++}`,
  draft: draft(game, o)
})
const ready = async (): Promise<void> => {
  await screen.findByText(/rows/)
  await act(async () => undefined)
}
const begin = async (setup: BattleSetup = splitABox('pkm', 1)) => {
  const h = renderHub()
  await ready()
  act(() => hub.battle.start(setup))
  return h
}

describe('the rip battle in the hub', () => {
  afterEach(() => localStorage.clear())

  it('scores each pull for the side ripping, in the order things happened', async () => {
    const h = await begin()
    expect(h.sent()).toEqual([0, 0])
    h.emit(pull())
    expect(h.sent()).toEqual([4, 0])
    h.emit(pull(), { kind: 'side', index: 1 }, pull(), pull())
    expect(h.sent()).toEqual([8, 8])
    h.emit({ kind: 'side', index: 5 })
    expect(h.battles().at(-1)?.battle?.active).toBe('s2')
    expect(hub.session.rows).toHaveLength(4)
  })

  it('keeps a pull that lands just as the page redraws for something else', async () => {
    const h = await begin()
    h.emit(pull())
    betweenRenderAndEffects = () => hub.count(draft())
    act(() => hub.setSettings({ zoom: 2 }))
    expect(hub.session.rows).toHaveLength(2)
    expect(h.sent()).toEqual([8, 0])
  })

  it('follows a corrected and a removed card', async () => {
    const h = await begin(bySet('pkm'))
    h.emit(pull(), pull())
    expect(h.sent()).toEqual([8, 0])
    act(() => void hub.session.setPrinting(hub.session.rows[0].key, 2))
    expect(h.sent()).toEqual([4, 9])
    act(() => hub.session.remove(hub.session.rows[0].key))
    expect(h.sent()).toEqual([4, 0])
  })

  it('keeps the score through Add, even one that partly fails', async () => {
    const h = await begin()
    h.emit(pull(), pull())
    h.api.collection.add = vi.fn(async () => ({})).mockRejectedValueOnce(new Error('no')) as never
    await act(async () => void (await hub.session.commit()))
    expect(hub.session.rows).toHaveLength(1)
    expect(h.sent()).toEqual([8, 0])
    act(() => hub.session.remove(hub.session.rows[0].key))
    expect(h.sent()).toEqual([4, 0])
  })

  it('keeps a card added as a graded copy', async () => {
    const h = await begin()
    h.emit(pull())
    act(() => hub.session.takeOne(hub.session.rows[0].key))
    expect(hub.session.rows).toHaveLength(0)
    expect(h.sent()).toEqual([4, 0])
  })

  it('loses cleared cards while on, and keeps an ended battle’s result', async () => {
    const h = await begin()
    h.emit(pull())
    act(() => hub.session.clear())
    expect(h.sent()).toEqual([0, 0])
    h.emit(pull())
    act(() => hub.battle.end())
    act(() => hub.session.clear())
    expect(h.sent()).toEqual([4, 0])
    expect(h.battles().at(-1)?.battle?.over).toBe(true)
  })

  it('starts the same battle again from zero', async () => {
    const h = await begin(bySet('pkm'))
    h.emit(pull())
    act(() => hub.battle.restart())
    expect(h.sent()).toEqual([0, 0])
    h.emit(pull())
    expect(h.sent()).toEqual([4, 0])
  })

  it('moves a card, and it and those after it', async () => {
    const h = await begin()
    h.emit(pull(), pull())
    const [last, first] = hub.session.rows
    act(() => hub.battle.move(last.key, last.key, 's2'))
    expect(h.sent()).toEqual([4, 4])
    act(() => hub.battle.moveFrom(first.key, first.key, 's2'))
    expect(h.sent()).toEqual([0, 8])
  })

  it('sends the scoreboard again to a scan window that (re)opens', async () => {
    const h = await begin()
    const before = h.battles().length
    h.emit({ kind: 'ready' })
    expect(h.battles().length).toBe(before + 1)
  })

  it('hides while another game is shown, and carries on after', async () => {
    const h = await begin()
    h.emit(pull())
    await h.show('ygo')
    await waitFor(() => expect(h.sent()).toBeNull())
    await h.show('pkm')
    await waitFor(() => expect(h.sent()).toEqual([4, 0]))
  })

  it('survives a restart, before the app knows which game is shown', async () => {
    const h = await begin()
    h.emit(pull())
    h.unmount()
    let known: (g: GameId) => void = () => {}
    const again = renderHub(new Promise<GameId>((r) => (known = r)))
    await act(async () => undefined)
    await act(async () => known('pkm'))
    await waitFor(() => expect(again.sent()).toEqual([4, 0]))
    again.emit(pull())
    expect(again.sent()).toEqual([8, 0])
  })

  it('ignores a damaged saved battle', async () => {
    localStorage.setItem('scan.battle.pkm', '{"game":"pkm","entries":7')
    localStorage.setItem('scan.battle.setup.pkm', '[]')
    renderHub()
    await ready()
    expect(hub.battle.state).toBeNull()
  })

  it('leaves the list alone with no battle on', async () => {
    const h = renderHub()
    await ready()
    h.emit(pull(), { kind: 'side', index: 1 })
    expect(hub.session.rows).toHaveLength(1)
    expect(h.battles()).toHaveLength(0)
  })
})
