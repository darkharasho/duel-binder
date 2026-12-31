import { describe, expect, it } from 'vitest'
import type { GameId } from '../../src/shared/games'
import { rarityKeys, type BattleRow } from '../../src/shared/battle'
import {
  RARITY_ROWS,
  countsInBattle,
  defaultRules,
  fitToSets,
  parseSetup,
  rowPoints,
  setupError,
  sideName,
  sidesFromSets,
  splitABox,
  type BattleSetup
} from '../../src/shared/battleSetup'
import type { ScanSet } from '../../src/shared/scanWindow'

const row = (o: Partial<BattleRow> = {}): BattleRow => ({
  setKey: 'en|A',
  game: 'pkm',
  name: 'Pikachu',
  rarity: 'Holofoil',
  printedRarity: 'Common',
  price: 1,
  quantity: 1,
  guess: false,
  ...o
})
const set = (setName: string): ScanSet => ({ setName, language: 'en' })
const bySet = (...sides: ScanSet[][]): BattleSetup => ({
  assign: 'set',
  sides: sides.map((sets, i) => ({ id: `s${i + 1}`, name: '', sets })),
  rules: defaultRules('pkm', 10)
})

describe('rarityKeys', () => {
  it.each<[string[], Partial<BattleRow>]>([
    [['plain'], {}],
    [['plain', 'master-ball'], { rarity: 'Master Ball Pattern' }],
    [
      ['double-rare', 'master-ball'],
      { printedRarity: 'Double Rare', rarity: 'Master Ball Pattern' }
    ],
    [['plain'], { rarity: 'Poke Ball Pattern', setKey: 'en|Ascended Heroes' }],
    [['ultra-rare'], { printedRarity: 'Super Rare' }],
    [['other'], { printedRarity: 'Some New Rare' }],
    [['named-ex'], { printedRarity: null, name: 'Pikachu ex' }],
    [['plain'], { printedRarity: null }],
    [['classic'], { printedRarity: null, setKey: 'en|30th Classic Collection' }],
    [['rare', 'foil'], { game: 'mtg', rarity: 'Rare (Foil)', printedRarity: null }],
    [['plain'], { game: 'mtg', rarity: 'Uncommon (Foil)', printedRarity: null }]
  ])('%j', (keys, o) => expect(rarityKeys(row(o))).toEqual(keys))
})

describe('default rules', () => {
  // The fixed points battles had before they could be edited.
  it.each<[number, GameId, string, string | null, string?]>([
    [0, 'pkm', 'Holofoil', 'Holo Rare'],
    [5, 'pkm', 'Holofoil', 'Double Rare'],
    [6, 'pkm', 'Holofoil', 'ACE SPEC Rare'],
    [8, 'pkm', 'Holofoil', 'Shiny Rare'],
    [10, 'pkm', 'Holofoil', 'Ultra Rare'],
    [12, 'pkm', 'Holofoil', 'Illustration Rare'],
    [15, 'pkm', 'Holofoil', 'Shiny Ultra Rare'],
    [25, 'pkm', 'Holofoil', 'Hyper Rare'],
    [30, 'pkm', 'Holofoil', 'Special Illustration Rare'],
    [40, 'pkm', 'Holofoil', 'Black White Rare'],
    [40, 'pkm', 'Holofoil', 'Mega Hyper Rare'],
    [5, 'pkm', 'Holofoil', 'Classic Collection'],
    [0, 'pkm', 'Holofoil', 'Pikachu Rare'],
    [5, 'pkm', 'Energy Symbol Pattern', 'Common'],
    [20, 'pkm', 'Master Ball Pattern', 'Double Rare'],
    [5, 'pkm', 'Holofoil', null, 'Pikachu ex'],
    [0, 'ygo', 'Rare', null],
    [3, 'ygo', 'Super Rare', null],
    [5, 'ygo', 'Ultra Rare', null],
    [10, 'ygo', 'Secret Rare', null],
    [30, 'ygo', 'Ultra Rare (Overframe)', null],
    [10, 'rush', 'Secret Rare', null],
    [30, 'rush', 'Over Rush Rare (Special Red Version)', null],
    [0, 'mtg', 'Uncommon (Foil)', null],
    [4, 'mtg', 'Rare (Foil)', null],
    [8, 'mtg', 'Mythic', null],
    [27, 'mtg', 'Special (Foil)', null],
    [0, 'op', 'C', null],
    [5, 'op', 'SR', null],
    [20, 'op', 'SEC', null]
  ])('gives %i points: %s %s / %s', (points, game, rarity, printedRarity, name = 'Pikachu') => {
    const r = row({ game, rarity, printedRarity, name })
    expect(rowPoints(r, defaultRules(game, 10))).toBe(points)
    expect(countsInBattle(r, defaultRules(game, 10))).toBe(points > 0)
  })

  it('starts on price, hits only, with both kinds of hit', () => {
    expect(defaultRules('pkm', 25)).toMatchObject({
      score: 'price',
      count: 'hits',
      byPrice: true,
      hitPrice: 25,
      byRarity: true
    })
    expect(RARITY_ROWS.pkm[0]).toMatchObject({ key: 'plain', points: 0, hit: false })
  })
})

describe('countsInBattle', () => {
  const rules = defaultRules('pkm', 10)

  it('counts only the rarities ticked', () => {
    const only = {
      ...rules,
      byPrice: false,
      rarities: Object.fromEntries(
        Object.entries(rules.rarities).map(([k, r]) => [k, { ...r, hit: k === 'sir' }])
      )
    }
    expect(countsInBattle(row({ rarity: 'Master Ball Pattern' }), only)).toBe(false)
    expect(countsInBattle(row({ printedRarity: 'Special Illustration Rare' }), only)).toBe(true)
  })

  it('counts by price from the hit price up', () => {
    const price = { ...rules, byRarity: false }
    expect(countsInBattle(row({ price: 10 }), price)).toBe(true)
    expect(countsInBattle(row({ price: 9.99 }), price)).toBe(false)
    expect(countsInBattle(row({ price: null, printedRarity: 'Double Rare' }), price)).toBe(false)
  })

  it('counts every known card when asked to, but never a guess or a card with no printing', () => {
    const all = { ...rules, count: 'all' as const }
    expect(countsInBattle(row({ price: 0.1 }), all)).toBe(true)
    expect(countsInBattle(row({ guess: true }), all)).toBe(false)
    expect(countsInBattle(row({ setKey: null }), all)).toBe(false)
  })
})

describe('sides', () => {
  it('names a side by its own name, its sets, or its place', () => {
    expect(sideName({ id: 's1', name: ' Mine ', sets: [set('A')] }, 0)).toBe('Mine')
    expect(
      sideName(
        { id: 's1', name: '', sets: [set('30th Celebration'), set('Classic Collection')] },
        0
      )
    ).toBe('30th Celebration + Classic Collection')
    expect(sideName({ id: 's2', name: '', sets: [] }, 1)).toBe('Side 2')
  })

  it('makes a side of each picked set, six at most', () => {
    const sides = sidesFromSets(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(set))
    expect(sides).toHaveLength(6)
    expect(sides[1]).toEqual({ id: 's2', name: '', sets: [set('B')] })
  })

  it('splits a box in two by hand', () => {
    const s = splitABox('pkm', 10)
    expect(s.assign).toBe('manual')
    expect(s.sides.map((x) => x.name)).toEqual(['Left half', 'Right half'])
    expect(setupError(s)).toBeNull()
  })

  it('drops sets no longer picked, and starts over with too few sides', () => {
    const s = bySet([set('A'), set('B')], [set('C')], [set('D')])
    expect(fitToSets(s, [set('A'), set('C')]).sides.map((x) => x.sets)).toEqual([
      [set('A')],
      [set('C')]
    ])
    expect(fitToSets(s, [set('A'), set('X')]).sides).toEqual(sidesFromSets([set('A'), set('X')]))
    const manual = splitABox('pkm', 10)
    expect(fitToSets(manual, [])).toBe(manual)
  })
})

describe('setupError', () => {
  it('says what stops a battle starting', () => {
    expect(setupError(bySet([set('A')]))).toBe('A battle needs at least two sides.')
    expect(setupError(bySet([set('A')], []))).toBe('Give every side at least one set.')
    const s = bySet([set('A')], [set('B')])
    expect(setupError(s)).toBeNull()
    const none = { ...s, rules: { ...s.rules, byPrice: false, byRarity: false } }
    expect(setupError(none)).toBe('Pick at least one way to score a hit.')
    expect(setupError({ ...none, rules: { ...none.rules, count: 'all' } })).toBeNull()
  })
})

describe('parseSetup', () => {
  const good = bySet([set('A')], [set('B')])
  const json = (v: unknown): unknown => JSON.parse(JSON.stringify(v))

  it('reads back what was saved', () => expect(parseSetup(json(good), 'pkm')).toEqual(good))

  it('refuses what is not a setup', () => {
    const seven = {
      ...good,
      sides: Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, name: '', sets: [] }))
    }
    for (const v of [null, 'x', {}, seven]) expect(parseSetup(v, 'pkm')).toBeNull()
  })

  it('fills in missing or bad rarity rows and drops unknown ones', () => {
    const rarities: Record<string, unknown> = {
      ...good.rules.rarities,
      bogus: { hit: true, points: 1 }
    }
    delete rarities.sir
    const bad: Record<string, unknown> = {
      'double-rare': -1,
      'ace-spec': 2.5,
      'shiny-rare': 1000,
      'ultra-rare': '5'
    }
    for (const [k, points] of Object.entries(bad)) rarities[k] = { hit: false, points }
    const got = parseSetup(json({ ...good, rules: { ...good.rules, rarities } }), 'pkm')!.rules
      .rarities
    expect(got.bogus).toBeUndefined()
    expect(got.sir).toEqual({ hit: true, points: 30 })
    expect(Object.keys(bad).map((k) => got[k])).toEqual(
      [5, 6, 8, 10].map((points) => ({ hit: false, points }))
    )
  })

  it('keeps a set on the first side that lists it', () => {
    const twice = bySet([set('A')], [set('A'), set('B')])
    expect(parseSetup(json(twice), 'pkm')!.sides.map((s) => s.sets)).toEqual([
      [set('A')],
      [set('B')]
    ])
  })
})
