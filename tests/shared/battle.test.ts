import { describe, expect, it } from 'vitest'
import type { GameId } from '../../src/shared/games'
import { battlePoints, battleScore, isBattleHit, type BattleRow } from '../../src/shared/battle'

const pkm = (printedRarity: string | null, rarity = 'Holofoil', name = 'Pikachu') => ({
  game: 'pkm' as const,
  name,
  rarity,
  printedRarity
})

describe('battlePoints', () => {
  it('scores Pokémon printed rarities from the table', () => {
    expect(battlePoints(pkm('Double Rare'))).toBe(5)
    expect(battlePoints(pkm('ACE SPEC Rare'))).toBe(6)
    expect(battlePoints(pkm('Shiny Rare'))).toBe(8)
    expect(battlePoints(pkm('Ultra Rare'))).toBe(10)
    expect(battlePoints(pkm('Illustration Rare'))).toBe(12)
    expect(battlePoints(pkm('Shiny Ultra Rare'))).toBe(15)
    expect(battlePoints(pkm('Hyper Rare'))).toBe(25)
    expect(battlePoints(pkm('Special Illustration Rare'))).toBe(30)
    expect(battlePoints(pkm('Black White Rare'))).toBe(40)
    expect(battlePoints(pkm('Mega Hyper Rare'))).toBe(40)
    expect(battlePoints(pkm('Super Rare'))).toBe(10)
    expect(battlePoints(pkm('Some New Rare'))).toBe(5)
  })

  it('gives plain Pokémon nothing, patterns their own points on top', () => {
    for (const r of ['Common', 'Uncommon', 'Rare', 'Holo Rare', 'Promo', ''])
      expect(battlePoints(pkm(r))).toBe(0)
    expect(battlePoints(pkm('Common', 'Reverse Holofoil'))).toBe(0)
    expect(battlePoints(pkm('Common', 'Cosmos Holo'))).toBe(0)
    expect(battlePoints(pkm('Common', 'Set Logo Reverse Holofoil'))).toBe(0)
    expect(battlePoints(pkm('Common', 'Poke Ball Pattern'))).toBe(5)
    expect(battlePoints(pkm('Uncommon', 'Master Ball Pattern'))).toBe(15)
    expect(battlePoints(pkm('Common', 'Dusk Ball Pattern'))).toBe(5)
    expect(battlePoints(pkm('Common', 'Energy Symbol Pattern'))).toBe(5)
    expect(battlePoints(pkm('Double Rare', 'Master Ball Pattern'))).toBe(20)
  })

  it("doesn't score 30th Celebration's every-pack Pikachu", () => {
    expect(battlePoints(pkm('Pikachu Rare', '30th Anniversary Holofoil'))).toBe(0)
    expect(battlePoints(pkm('Pikachu Rare', 'Holofoil'))).toBe(0)
  })

  it("doesn't score Ascended Heroes' every-pack patterns, but does other sets'", () => {
    const asc = (rarity: string, printed = 'Common') => ({
      ...pkm(printed, rarity),
      setKey: 'en|Ascended Heroes'
    })
    expect(battlePoints(asc('Poke Ball Pattern'))).toBe(0)
    expect(battlePoints(asc('Dusk Ball Pattern'))).toBe(0)
    expect(battlePoints(asc('Energy Symbol Pattern'))).toBe(0)
    expect(battlePoints(asc('Holofoil', 'Illustration Rare'))).toBe(12)
    expect(
      battlePoints({ ...pkm('Common', 'Poke Ball Pattern'), setKey: 'en|Prismatic Evolutions' })
    ).toBe(5)
    expect(battlePoints({ ...pkm('Common', 'Master Ball Pattern'), setKey: 'en|Black Bolt' })).toBe(
      15
    )
  })

  it('scores every Classic Collection card', () => {
    expect(battlePoints(pkm('Classic Collection'))).toBe(5)
    expect(battlePoints({ ...pkm(null), setKey: 'en|30th Classic Collection' })).toBe(5)
    expect(
      battlePoints({
        ...pkm(null, '30th Anniversary Holofoil'),
        setKey: 'en|30th Classic Collection'
      })
    ).toBe(5)
  })

  it('falls back to the card name with no printed rarity', () => {
    expect(battlePoints(pkm(null, 'Holofoil', 'Pikachu ex'))).toBe(5)
    expect(battlePoints(pkm(null, 'Holofoil', 'Pikachu'))).toBe(0)
    expect(battlePoints(pkm(null, 'Master Ball Pattern', 'Pikachu'))).toBe(15)
  })

  it('scores Yu-Gi-Oh!, Rush, Magic and One Piece', () => {
    const g = (game: GameId, rarity: string): number =>
      battlePoints({ game, name: 'X', rarity, printedRarity: null })
    expect(g('ygo', 'Common')).toBe(0)
    expect(g('ygo', 'Rare')).toBe(0)
    expect(g('ygo', 'Super Rare')).toBe(3)
    expect(g('ygo', 'Ultra Rare')).toBe(5)
    expect(g('ygo', 'Secret Rare')).toBe(10)
    expect(g('ygo', 'Starlight Rare')).toBe(30)
    expect(g('ygo', 'Ultra Rare (Overframe)')).toBe(30)
    expect(g('rush', 'Super Rare')).toBe(3)
    expect(g('rush', 'Over Rush Rare (Special Red Version)')).toBe(30)
    expect(g('mtg', 'Uncommon (Foil)')).toBe(0)
    expect(g('mtg', 'Rare')).toBe(2)
    expect(g('mtg', 'Rare (Foil)')).toBe(4)
    expect(g('mtg', 'Mythic')).toBe(8)
    expect(g('mtg', 'Special (Foil)')).toBe(27)
    expect(g('op', 'SR')).toBe(5)
    expect(g('op', 'SEC')).toBe(20)
    expect(g('op', 'C')).toBe(0)
  })
})

describe('isBattleHit', () => {
  const row = (o: Partial<BattleRow>): BattleRow => ({
    setKey: 'en|A',
    game: 'pkm',
    name: 'P',
    rarity: 'Holofoil',
    printedRarity: 'Holo Rare',
    price: 1,
    quantity: 1,
    guess: false,
    ...o
  })

  it('is a hit by rarity or by price, never a plain cheap card', () => {
    expect(isBattleHit(row({ printedRarity: 'Double Rare' }), 10)).toBe(true)
    expect(isBattleHit(row({ price: 15 }), 10)).toBe(true)
    expect(isBattleHit(row({}), 10)).toBe(false)
    expect(isBattleHit(row({ printedRarity: 'Special Illustration Rare', price: null }), 10)).toBe(
      true
    )
  })

  it('never counts a best guess or a row with no printing', () => {
    expect(isBattleHit(row({ printedRarity: 'Double Rare', guess: true }), 10)).toBe(false)
    expect(isBattleHit(row({ printedRarity: 'Double Rare', setKey: null }), 10)).toBe(false)
  })
})

describe('battleScore', () => {
  const sets = [
    { key: 'en|BLK', setName: 'Black Bolt' },
    { key: 'en|WHT', setName: 'White Flare' }
  ]
  const r = (setKey: string | null, o: Partial<BattleRow> = {}): BattleRow => ({
    setKey,
    game: 'pkm',
    name: 'P',
    rarity: 'Holofoil',
    printedRarity: 'Double Rare',
    price: 2,
    quantity: 1,
    guess: false,
    ...o
  })

  it('sums hits per picked set in price mode, quantity counted, others ignored', () => {
    const b = battleScore(
      [
        r('en|BLK', { price: 3, quantity: 2 }),
        r('en|WHT', { price: 10, name: 'Big' }),
        r('en|WHT', { printedRarity: 'Common', price: 0.1 }),
        r('en|OTHER', { price: 99 }),
        r(null, { price: 99 }),
        r('en|BLK', { price: 50, guess: true }),
        r('en|WHT', { printedRarity: 'Special Illustration Rare', price: null })
      ],
      sets,
      'price',
      10
    )
    expect(b.mode).toBe('price')
    expect(b.sides.map((s) => [s.key, s.setName, s.score, s.hits, s.code])).toEqual([
      ['en|BLK', 'Black Bolt', 6, 2, null],
      ['en|WHT', 'White Flare', 10, 2, null]
    ])
    expect(b.leader).toBe('en|WHT')
    expect(b.sides[1].best).toEqual({ name: 'Big', value: 10 })
  })

  it('sums points in rarity mode; a price-only hit scores 0 but counts', () => {
    const b = battleScore(
      [r('en|BLK', { printedRarity: 'Holo Rare', price: 20 }), r('en|WHT')],
      sets,
      'rarity',
      10
    )
    expect(b.sides.map((s) => [s.score, s.hits])).toEqual([
      [0, 1],
      [5, 1]
    ])
    expect(b.leader).toBe('en|WHT')
  })

  it('has no leader on a tie or before any score, and no best without hits', () => {
    const empty = battleScore([], sets, 'price', 10)
    expect(empty.leader).toBeNull()
    expect(empty.sides.every((s) => s.best === null && s.score === 0)).toBe(true)
    expect(battleScore([r('en|BLK'), r('en|WHT')], sets, 'rarity', 10).leader).toBeNull()
  })
})
