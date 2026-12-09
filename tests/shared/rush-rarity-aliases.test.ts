import { describe, expect, it } from 'vitest'
import { RUSH_RARITY_ABBR } from '../../src/shared/games/rush'
import { RUSH_RARITY_ALIASES, rushRarityOf } from '../../workers/ebay-prices/src/set.js'

describe('the price Worker reads every Rush rarity', () => {
  it.each(Object.entries(RUSH_RARITY_ABBR))(
    '%s (%s) has an alias and its own name reads back',
    (rarity, abbr) => {
      expect(RUSH_RARITY_ALIASES[abbr]).toBe(rarity)
      // A bare "Rare" is too common a word in titles to read; the abbreviation R does it.
      if (rarity !== 'Rare') expect(rushRarityOf(` ${rarity} `)).toBe(rarity)
      expect(rushRarityOf(` ${abbr} `)).toBe(rarity)
    }
  )

  it('names nothing the catalog lacks', () => {
    const known = new Set(Object.keys(RUSH_RARITY_ABBR))
    for (const r of Object.values(RUSH_RARITY_ALIASES)) expect(known.has(r)).toBe(true)
  })
})
