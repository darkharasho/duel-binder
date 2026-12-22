import { chaseTier } from './chaseRarity'
import type { GameId } from './games'

/**
 * Rip battle: the scan window's scoreboard pitting the picked sets against each other. Only hits
 * score, by their price or by fixed rarity points (docs/superpowers/specs/2026-12-17-rip-battle-design.md).
 */
export type BattleMode = 'price' | 'rarity'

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

export interface BattleSide {
  key: string
  setName: string
  /** The set's code ("SV10"), for a short label; filled in by the caller, null when unknown. */
  code: string | null
  score: number
  hits: number
  /** The hit worth the most a copy in the battle's mode. */
  best: { name: string; value: number } | null
}

export interface Battle {
  mode: BattleMode
  /** The hit price scored with; a change re-scores without anyone pulling. */
  hitPrice: number
  sides: BattleSide[]
  /** The side alone in front; null on a tie or before anything scores. */
  leader: string | null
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
const PKM_POINTS: Record<string, number> = {
  'double rare': 5,
  'ace spec rare': 6,
  'shiny rare': 8,
  'ultra rare': 10,
  // Simplified Chinese prints the Ultra Rare slot as Super Rare.
  'super rare': 10,
  'illustration rare': 12,
  'shiny ultra rare': 15,
  'hyper rare': 25,
  'special illustration rare': 30,
  'black white rare': 40,
  'mega hyper rare': 40,
  'classic collection': 5
}
/** Any other printed rarity above the plain ones. */
const PKM_OTHER = 5

/** Sets with a pattern reverse in every pack, so their patterns never score. */
const PATTERN_EVERY_PACK = new Set(['Ascended Heroes'])

/** A Pokémon version's pattern points: Master Ball 15, any other ball or Energy Symbol 5. */
function patternPoints(version: string, setName: string | null): number {
  if (setName && PATTERN_EVERY_PACK.has(setName)) return 0
  if (/master ball pattern/i.test(version)) return 15
  return /\b(ball|energy symbol) pattern/i.test(version) ? 5 : 0
}

/** The rarity before a version or finish: "Rare" of "Rare (Foil)". */
const base = (rarity: string): string => rarity.split(' (')[0].trim().toLowerCase()

const tierPoints = (tier: number, one: number, two: number): number =>
  tier === 2 ? two : tier === 1 ? one : 0

/** A pull's rarity points; 0 for the plain rarities, which never score. */
export function battlePoints(
  row: Pick<BattleRow, 'game' | 'name' | 'rarity' | 'printedRarity'> &
    Partial<Pick<BattleRow, 'setKey'>>
): number {
  const rarity = (row.rarity ?? '').trim()
  switch (row.game) {
    case 'pkm': {
      const setName = row.setKey ? row.setKey.slice(row.setKey.indexOf('|') + 1) : null
      const pattern = patternPoints(rarity, setName)
      // Every Classic Collection card is a hit; 30th Classic Collection's carry no printed rarity.
      const printedRarity =
        row.printedRarity ??
        (setName && /classic collection/i.test(setName) ? 'Classic Collection' : null)
      if (printedRarity === null)
        // The version says nothing of the card's rarity ("Holofoil"), so only the name can.
        return tierPoints(chaseTier('pkm', '', row.name), 5, 20) + pattern
      const printed = printedRarity.trim().toLowerCase()
      if (PKM_PLAIN.has(printed)) return pattern
      return (PKM_POINTS[printed] ?? PKM_OTHER) + pattern
    }
    case 'ygo':
    case 'rush': {
      const top = tierPoints(chaseTier(row.game, rarity, row.name), 10, 30)
      if (top) return top
      const b = base(rarity)
      return b === 'super rare' ? 3 : b === 'ultra rare' ? 5 : 0
    }
    case 'mtg': {
      const b = base(rarity)
      const pts = /^(special|bonus)$/.test(b) ? 25 : b === 'mythic' ? 8 : b === 'rare' ? 2 : 0
      return pts > 0 && /foil/i.test(rarity) ? pts + 2 : pts
    }
    case 'op':
      return tierPoints(chaseTier('op', rarity, row.name), 5, 20)
  }
}

/** A hit: a known card in a set, above its game's plain rarities or at the hit price or more. */
export const isBattleHit = (row: BattleRow, hitPrice: number): boolean =>
  !row.guess &&
  row.setKey !== null &&
  (battlePoints(row) > 0 || (row.price !== null && row.price >= hitPrice))

/** Each picked set's hits and score, in the order picked. */
export function battleScore(
  rows: BattleRow[],
  sets: { key: string; setName: string }[],
  mode: BattleMode,
  hitPrice: number
): Battle {
  const sides = sets.map((s): BattleSide => ({
    key: s.key,
    setName: s.setName,
    code: null,
    score: 0,
    hits: 0,
    best: null
  }))
  const byKey = new Map(sides.map((s) => [s.key, s]))
  for (const row of rows) {
    const side = row.setKey === null ? undefined : byKey.get(row.setKey)
    if (!side || !isBattleHit(row, hitPrice)) continue
    const value = mode === 'price' ? (row.price ?? 0) : battlePoints(row)
    side.score += value * row.quantity
    side.hits += row.quantity
    if (side.best === null || value > side.best.value) side.best = { name: row.name, value }
  }
  const top = Math.max(0, ...sides.map((s) => s.score))
  const leaders = sides.filter((s) => s.score === top)
  return { mode, hitPrice, sides, leader: top > 0 && leaders.length === 1 ? leaders[0].key : null }
}
