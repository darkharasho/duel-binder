import { describe, expect, it } from 'vitest'
import type { GameId } from '../../src/shared/games'
import type { BattleRow } from '../../src/shared/battle'
import { defaultRules, rowPoints } from '../../src/shared/battleSetup'

/** A card's points by its game's default table. */
const battlePoints = (row: Partial<BattleRow> & Pick<BattleRow, 'game' | 'name'>): number =>
  rowPoints(
    {
      setKey: 'en|A',
      rarity: null,
      printedRarity: null,
      price: null,
      quantity: 1,
      guess: false,
      ...row
    },
    defaultRules(row.game, 10)
  )

const pkm = (printedRarity: string | null, rarity = 'Holofoil', name = 'Pikachu') => ({
  game: 'pkm' as const,
  name,
  rarity,
  printedRarity
})

describe('default points', () => {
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
