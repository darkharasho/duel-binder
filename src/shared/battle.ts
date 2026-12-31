import { chaseTier } from './chaseRarity'
import type { GameId } from './games'

/** One session row, reduced to what scoring needs. */
export interface BattleRow {
  /** scanSetKey of the row's chosen printing's set; null with no printing yet. */
  setKey: string | null
  /** 'ygo' when the row has none. */
  game: GameId
  name: string
  /** The row's rarity; a Pokémon row's is its version ("Poke Ball Pattern"). */
  rarity: string | null
  /** A Pokémon printing's rarity as printed ("Special Illustration Rare"); null elsewhere or unknown. */
  printedRarity: string | null
  price: number | null
  quantity: number
  guess: boolean
}

/** Plain rarities, plus 30th Celebration's Pikachu Rare: a Pikachu comes in every pack. */
const PKM_PLAIN = new Set([
  '',
  'common',
  'uncommon',
  'rare',
  'holo rare',
  'promo',
  'none',
  'pikachu rare'
])
/** A printed rarity's row in the points table. */
const PKM_ROWS: Record<string, string> = {
  'double rare': 'double-rare',
  'ace spec rare': 'ace-spec',
  'shiny rare': 'shiny-rare',
  'ultra rare': 'ultra-rare',
  // Simplified Chinese prints the Ultra Rare slot as Super Rare.
  'super rare': 'ultra-rare',
  'illustration rare': 'illustration-rare',
  'shiny ultra rare': 'shiny-ultra',
  'hyper rare': 'hyper-rare',
  'special illustration rare': 'sir',
  'black white rare': 'black-white',
  'mega hyper rare': 'mega-hyper',
  'classic collection': 'classic'
}

/** Sets with a pattern reverse in every pack, so their patterns never score. */
const PATTERN_EVERY_PACK = new Set(['Ascended Heroes'])

/** The row of a Pokémon version's pattern: Master Ball, or any other ball or Energy Symbol. */
function patternRow(version: string, setName: string | null): string[] {
  if (setName && PATTERN_EVERY_PACK.has(setName)) return []
  if (/master ball pattern/i.test(version)) return ['master-ball']
  return /\b(ball|energy symbol) pattern/i.test(version) ? ['other-pattern'] : []
}

/** The rarity before a version or finish: "Rare" of "Rare (Foil)". */
const base = (rarity: string): string => rarity.split(' (')[0].trim().toLowerCase()

/**
 * The rows of its game's points table (RARITY_ROWS) a card falls in: its rarity's, 'plain' for the
 * rarities every pack holds, then its pattern's or foil's.
 */
export function rarityKeys(
  row: Pick<BattleRow, 'game' | 'name' | 'rarity' | 'printedRarity'> &
    Partial<Pick<BattleRow, 'setKey'>>
): string[] {
  const rarity = (row.rarity ?? '').trim()
  switch (row.game) {
    case 'pkm': {
      const setName = row.setKey ? row.setKey.slice(row.setKey.indexOf('|') + 1) : null
      const pattern = patternRow(rarity, setName)
      // Every Classic Collection card is a hit; 30th Classic Collection's carry no printed rarity.
      const printedRarity =
        row.printedRarity ??
        (setName && /classic collection/i.test(setName) ? 'Classic Collection' : null)
      if (printedRarity === null)
        // The version says nothing of the card's rarity ("Holofoil"), so only the name can.
        return [chaseTier('pkm', '', row.name) ? 'named-ex' : 'plain', ...pattern]
      const printed = printedRarity.trim().toLowerCase()
      return [PKM_PLAIN.has(printed) ? 'plain' : (PKM_ROWS[printed] ?? 'other'), ...pattern]
    }
    case 'ygo':
    case 'rush': {
      const tier = chaseTier(row.game, rarity, row.name)
      if (tier) return [`tier-${tier}`]
      const b = base(rarity)
      return [b === 'super rare' ? 'super' : b === 'ultra rare' ? 'ultra' : 'plain']
    }
    case 'mtg': {
      const b = base(rarity)
      const key = /^(special|bonus)$/.test(b) ? 'special' : /^(mythic|rare)$/.test(b) ? b : null
      if (key === null) return ['plain']
      return /foil/i.test(rarity) ? [key, 'foil'] : [key]
    }
    case 'op': {
      const tier = chaseTier('op', rarity, row.name)
      return [tier ? `tier-${tier}` : 'plain']
    }
  }
}

/** One side of the scoreboard. */
export interface BoardSide {
  key: string
  name: string
  score: number
  /** Copies that count: hits, or every card when all of them do. */
  hits: number
  /** The card worth the most a copy. */
  best: { name: string; value: number } | null
}

/** The scoreboard as the scan window draws it. */
export interface BattleBoard {
  score: 'price' | 'points'
  count: 'hits' | 'all'
  sides: BoardSide[]
  /** The side alone in front; null on a tie or before anything scores. */
  leader: string | null
  /** The side ripping, in a manual battle still on. */
  active: string | null
  /** What the side ripping must still score to win, while it trails. */
  chase: { key: string; need: number } | null
  /** Ended: the scoreboard is down and only the summary shows it. */
  over: boolean
  /** The battle's own, so another one's scores aren't taken for pulls. */
  id: string
  /** Changes when the streamer, not a pull, changed the score. */
  rev: number
}
