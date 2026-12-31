import type { BattleRow } from '@shared/battle'
import { defaultRules, type BattleSetup } from '@shared/battleSetup'
import {
  bankAll,
  bankCopies,
  boardOf,
  editBattle,
  endBattle,
  isCounted,
  moveCard,
  moveFrom,
  parseBattle,
  pullCard,
  resumeBattle,
  sideOf,
  startBattle,
  swapTo,
  syncRows,
  type BattleState,
  type LogRow
} from '@/features/scan/battle/log'

/** A Double Rare in set A at the price given: a hit by its rarity. */
const card = (key: string, price: number | null = 10, o: Partial<BattleRow> = {}): LogRow => ({
  key,
  at: Number(key.replace(/\D/g, '')) || 0,
  row: {
    setKey: 'en|A',
    game: 'pkm',
    name: key,
    rarity: 'Holofoil',
    printedRarity: 'Double Rare',
    price,
    quantity: 1,
    guess: false,
    ...o
  }
})
const rules = defaultRules('pkm', 10)
const manual = (n = 2): BattleSetup => ({
  assign: 'manual',
  sides: Array.from({ length: n }, (_, i) => ({
    id: `s${i + 1}`,
    name: `Side ${i + 1}`,
    sets: []
  })),
  rules
})
const set = (setName: string) => ({ setName, language: 'en' as const })
const bySet: BattleSetup = {
  assign: 'set',
  sides: [
    { id: 's1', name: '', sets: [set('A'), set('B')] },
    { id: 's2', name: '', sets: [set('C')] }
  ],
  rules
}
const start = (setup = manual(), rows: LogRow[] = []): BattleState =>
  startBattle('pkm', setup, rows, null, false)
const scores = (s: BattleState): number[] => boardOf(s).sides.map((x) => x.score)

describe('manual swap', () => {
  it('puts each pull on the side ripping, even of the same card', () => {
    let s = pullCard(start(), card('c1', 10))
    s = pullCard(swapTo(s, 's2'), card('c2', 7))
    expect(scores(s)).toEqual([10, 7])
    expect(boardOf(s).active).toBe('s2')
  })

  it('ignores a side it does not have', () => {
    const s = start()
    expect(swapTo(s, 's9')).toBe(s)
  })

  it('starts from zero whatever is on the list', () => {
    expect(scores(syncRows(start(manual(), [card('c1')]), [card('c1')]))).toEqual([0, 0])
  })
})

describe('by set', () => {
  it('counts the list at the start, adding up a side’s sets', () => {
    const rows = [
      card('c1', 10),
      card('c2', 5, { setKey: 'en|B' }),
      card('c3', 4, { setKey: 'en|C' })
    ]
    expect(scores(start(bySet, rows))).toEqual([15, 4])
  })

  it('leaves out what an earlier battle had, and everything when fresh', () => {
    const first = start(bySet, [card('c1')])
    const rows = [card('c1'), card('c2', 3)]
    expect(scores(startBattle('pkm', bySet, rows, first, false))).toEqual([3, 0])
    const fresh = startBattle('pkm', bySet, rows, first, true)
    expect(scores(fresh)).toEqual([0, 0])
    // Nor does either come back in the battle after.
    expect(scores(startBattle('pkm', bySet, rows, fresh, false))).toEqual([0, 0])
  })

  it('follows a corrected set, and scores nowhere for a set on no side', () => {
    let s = start(bySet, [card('c1')])
    s = syncRows(s, [card('c1', 10, { setKey: 'en|C' })])
    expect(scores(s)).toEqual([0, 10])
    s = syncRows(s, [card('c1', 10, { setKey: 'en|Z' })])
    expect(scores(s)).toEqual([0, 0])
  })
})

describe('following the list', () => {
  it('takes a new price and count, and drops a removed card', () => {
    let s = pullCard(pullCard(start(), card('c1', null)), card('c2', 5))
    s = syncRows(s, [card('c1', 20, { quantity: 2 }), card('c2', 5)])
    expect(scores(s)).toEqual([45, 0])
    expect(scores(syncRows(s, [card('c2', 5)]))).toEqual([5, 0])
  })

  it('is the same state when nothing changed', () => {
    const s = pullCard(start(), card('c1'))
    expect(syncRows(s, [card('c1'), card('c9')])).toBe(s)
  })

  it('keeps the score as copies are added to the collection', () => {
    const three = card('c1', 10, { quantity: 3 })
    let s = syncRows(pullCard(start(), three), [three])
    s = syncRows(bankCopies(s, 'c1', 1), [card('c1', 10, { quantity: 2 })])
    expect(scores(s)).toEqual([30, 0])
    s = syncRows(bankCopies(s, 'c1', 1), [card('c1', 10, { quantity: 1 })])
    s = syncRows(bankCopies(s, 'c1', 1), [])
    expect(scores(s)).toEqual([30, 0])
    expect(new Set(s.entries.map((e) => e.id)).size).toBe(3)
  })

  it('counts an added guess only once it is given a side', () => {
    const guess = card('c1', 10, { guess: true })
    let s = pullCard(start(), guess)
    expect(scores(s)).toEqual([0, 0])
    s = syncRows(bankCopies(s, 'c1', 1), [])
    expect(scores(s)).toEqual([0, 0])
    expect(isCounted(s, s.entries[0])).toBe(false)
    s = moveCard(s, guess, s.entries[0].id, 's2')
    expect(scores(s)).toEqual([0, 10])
  })
})

describe('moving cards', () => {
  it('beats the card’s set, leaves one out, and takes in one from before', () => {
    let s = start(bySet, [card('c1')])
    s = moveCard(s, card('c1'), 'c1', 's2')
    expect(scores(s)).toEqual([0, 10])
    s = syncRows(s, [card('c1', 12)])
    expect(scores(s)).toEqual([0, 12])
    s = moveCard(s, card('c1'), 'c1', null)
    expect(scores(s)).toEqual([0, 0])
    expect(sideOf(s, s.entries[0])).toBeNull()
    expect(scores(moveCard(s, card('c5', 6), 'c5', 's1'))).toEqual([6, 0])
  })

  it('marks only the streamer’s own changes', () => {
    const s = pullCard(start(), card('c1'))
    expect(s.rev).toBe(start().rev)
    expect(syncRows(s, [card('c1', 3)]).rev).toBe(s.rev)
    expect(bankCopies(s, 'c1', 1).rev).toBe(s.rev)
    expect(swapTo(s, 's2').rev).toBe(s.rev)
    expect(moveCard(s, card('c1'), 'c1', 's2').rev).not.toBe(s.rev)
  })

  it('moves a card and everything after it, and carries on there', () => {
    let s = start()
    for (const c of [card('c1', 1), card('c2', 2), card('c4', 4), card('c5', 5)]) s = pullCard(s, c)
    s = bankCopies(s, 'c4', 1)
    s = moveCard(s, card('c5', 5), 'c5', null)
    const rows = [card('c1', 1), card('c2', 2), card('c3', 30), card('c5', 5)]
    s = moveFrom(syncRows(s, rows), card('c2', 2), 'c2', 's2', rows)
    expect(scores(s)).toEqual([1, 36])
    expect(s.active).toBe('s2')
  })

  it('goes by log order for cards of the same moment', () => {
    const at = (c: LogRow): LogRow => ({ ...c, at: 1 })
    let s = start()
    for (const k of ['c1', 'c2', 'c3']) s = pullCard(s, at(card(k)))
    const rows = ['c1', 'c2', 'c3'].map((k) => at(card(k)))
    expect(scores(moveFrom(s, rows[1], 'c2', 's2', rows))).toEqual([10, 20])
  })
})

describe('changing the rules', () => {
  it('scores every card again, added ones too, and renames sides', () => {
    let s = pullCard(pullCard(start(), card('c1')), card('c2'))
    s = editBattle(bankCopies(s, 'c1', 1), { ...rules, score: 'points' }, { s1: 'Me', s9: 'x' })
    const b = boardOf(s)
    expect(b.sides.map((x) => [x.name, x.score])).toEqual([
      ['Me', 10],
      ['Side 2', 0]
    ])
    expect(s.rev).not.toBe(start().rev)
  })
})

describe('an ended battle', () => {
  it('takes no pulls or swaps, but still follows fixes', () => {
    const s = endBattle(pullCard(start(), card('c1')))
    expect(boardOf(s).over).toBe(true)
    expect(pullCard(s, card('c2'))).toBe(s)
    expect(swapTo(s, 's2')).toBe(s)
    expect(scores(syncRows(s, [card('c1', 4)]))).toEqual([4, 0])
    expect(scores(moveCard(s, card('c1'), 'c1', 's2'))).toEqual([0, 10])
    expect(scores(syncRows(bankCopies(s, 'c1', 1), []))).toEqual([10, 0])
  })

  it('moves only its own cards when a late swap is put right', () => {
    const s = endBattle(pullCard(pullCard(start(), card('c1', 5)), card('c2', 7)))
    const rows = [card('c1', 5), card('c2', 7), card('c3', 200)]
    expect(scores(moveFrom(s, rows[0], 'c1', 's2', rows))).toEqual([0, 12])
  })

  it('can be taken up again where it was', () => {
    const s = endBattle(pullCard(swapTo(start(), 's2'), card('c1')))
    const on = resumeBattle(s)
    expect(boardOf(on)).toMatchObject({ over: false, active: 's2' })
    expect(scores(pullCard(on, card('c2')))).toEqual([0, 20])
    expect(resumeBattle(on)).toBe(on)
  })

  it('keeps its result when the list is cleared', () => {
    const s = endBattle(pullCard(start(), card('c1')))
    expect(scores(syncRows(bankAll(s), []))).toEqual([10, 0])
  })
})

describe('boardOf', () => {
  it('tells one battle from the next, and from another game’s', () => {
    const a = start()
    const ids = [
      boardOf(a).id,
      boardOf(startBattle('pkm', manual(), [], a, true)).id,
      boardOf(startBattle('ygo', manual(), [], null, false)).id
    ]
    expect(new Set(ids).size).toBe(3)
    expect(boardOf(moveCard(pullCard(a, card('c1')), card('c1'), 'c1', 's2')).id).toBe(ids[0])
  })

  it('counts to the cent, so a tie is a tie', () => {
    let s = pullCard(pullCard(start(), card('c1', 0.1)), card('c2', 0.2))
    s = pullCard(swapTo(s, 's2'), card('c3', 0.3))
    expect(boardOf(s)).toMatchObject({ leader: null, chase: null })
    expect(scores(s)).toEqual([0.3, 0.3])
  })

  it('counts every copy, with the best pull by one copy', () => {
    const s = pullCard(pullCard(start(), card('c1', 10, { quantity: 3 })), card('c2', 12))
    expect(boardOf(s).sides[0]).toEqual({
      key: 's1',
      name: 'Side 1',
      score: 42,
      hits: 4,
      best: { name: 'c2', value: 12 }
    })
    expect(boardOf(s).leader).toBe('s1')
  })

  it('says what the side ripping needs to win', () => {
    let s = pullCard(start(), card('c1', 142))
    expect(boardOf(s).chase).toBeNull()
    s = pullCard(swapTo(s, 's2'), card('c2', 61))
    expect(boardOf(s).chase).toEqual({ key: 's2', need: 81.01 })
    expect(boardOf(endBattle(s)).chase).toBeNull()
    expect(boardOf(start()).chase).toBeNull()
    const set2 = start(bySet, [card('c1', 9), card('c2', 5, { setKey: 'en|C' })])
    expect(boardOf(set2)).toMatchObject({ active: null, chase: null })
  })

  it('needs one point more in a points battle', () => {
    const setup = { ...manual(), rules: { ...rules, score: 'points' as const } }
    let s = pullCard(start(setup), card('c1', 1, { printedRarity: 'Special Illustration Rare' }))
    s = pullCard(swapTo(s, 's2'), card('c2', 1, { printedRarity: 'Illustration Rare' }))
    expect(boardOf(s).chase).toEqual({ key: 's2', need: 19 })
  })
})

describe('parseBattle', () => {
  const s = endBattle(bankCopies(pullCard(start(), card('c1')), 'c1', 1))
  const saved = (o = {}): unknown => JSON.parse(JSON.stringify({ ...s, ...o }))

  it('reads back what was saved', () => expect(parseBattle(saved(), 'pkm')).toEqual(s))

  it('refuses another game’s, or what is not a battle', () => {
    expect(parseBattle(saved(), 'ygo')).toBeNull()
    for (const v of [
      null,
      5,
      {},
      saved({ entries: [{ id: 'x' }] }),
      saved({ setup: {} }),
      saved({ active: 's9' })
    ])
      expect(parseBattle(v, 'pkm')).toBeNull()
  })
})
