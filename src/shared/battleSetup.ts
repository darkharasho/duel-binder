import { rarityKeys, type BattleRow } from './battle'
import type { GameId } from './games'
import { isLanguage } from './languages'
import { scanSetKey, type ScanSet } from './scanWindow'
import { englishSetName } from './setNames'

/** One line of a game's points table: a rarity (or a few alike) that scores the same. */
export interface RarityRow {
  key: string
  label: string
  points: number
  /** Whether a card of it is a hit; a card can fall in two rows, and either makes it one. */
  hit: boolean
  /** Only adds points: never a hit by itself. */
  bonus?: true
}

export type RarityRules = Record<string, { hit: boolean; points: number }>

export interface BattleRules {
  score: 'price' | 'points'
  count: 'hits' | 'all'
  byPrice: boolean
  hitPrice: number
  byRarity: boolean
  rarities: RarityRules
}

export interface SideSetup {
  id: string
  /** Blank to go by its sets, or its place. */
  name: string
  /** The sets that score for it; unused in a manual battle. */
  sets: ScanSet[]
}

export interface BattleSetup {
  /** What puts a card on a side: its set, or whichever side is ripping. */
  assign: 'set' | 'manual'
  sides: SideSetup[]
  rules: BattleRules
}

export const MIN_SIDES = 2
export const MAX_SIDES = 6
export const MAX_POINTS = 999

const row = (key: string, label: string, points: number): RarityRow => ({
  key,
  label,
  points,
  hit: true
})
const PLAIN: RarityRow = {
  key: 'plain',
  label: 'Common and other plain rarities',
  points: 0,
  hit: false
}

/** Each game's points table with its default points (rarityKeys says which rows a card is in). */
export const RARITY_ROWS: Record<GameId, RarityRow[]> = {
  pkm: [
    PLAIN,
    row('double-rare', 'Double Rare', 5),
    row('ace-spec', 'ACE SPEC Rare', 6),
    row('shiny-rare', 'Shiny Rare', 8),
    row('ultra-rare', 'Ultra Rare', 10),
    row('illustration-rare', 'Illustration Rare', 12),
    row('shiny-ultra', 'Shiny Ultra Rare', 15),
    row('hyper-rare', 'Hyper Rare', 25),
    row('sir', 'Special Illustration Rare', 30),
    row('black-white', 'Black White Rare', 40),
    row('mega-hyper', 'Mega Hyper Rare', 40),
    row('classic', 'Classic Collection', 5),
    row('other', 'Any other rarity', 5),
    row('named-ex', 'ex and similar (no rarity printed)', 5),
    row('master-ball', 'Master Ball pattern', 15),
    row('other-pattern', 'Other ball and energy patterns', 5)
  ],
  ygo: [
    PLAIN,
    row('super', 'Super Rare', 3),
    row('ultra', 'Ultra Rare', 5),
    row('tier-1', 'Secret, Ultimate and similar', 10),
    row('tier-2', 'Starlight, Quarter Century, overframe and similar', 30)
  ],
  rush: [
    PLAIN,
    row('super', 'Super Rare', 3),
    row('ultra', 'Ultra Rare', 5),
    row('tier-1', 'Secret Rare', 10),
    row('tier-2', 'Over Rush and Gold Rush', 30)
  ],
  mtg: [
    PLAIN,
    row('rare', 'Rare', 2),
    row('mythic', 'Mythic', 8),
    row('special', 'Special and Bonus', 25),
    { key: 'foil', label: 'Foil bonus', points: 2, hit: false, bonus: true }
  ],
  op: [PLAIN, row('tier-1', 'SR and parallels', 5), row('tier-2', 'SEC, SP and manga', 20)]
}

export const defaultRarities = (game: GameId): RarityRules =>
  Object.fromEntries(RARITY_ROWS[game].map((r) => [r.key, { hit: r.hit, points: r.points }]))

export const defaultRules = (game: GameId, hitPrice: number): BattleRules => ({
  score: 'price',
  count: 'hits',
  byPrice: true,
  hitPrice,
  byRarity: true,
  rarities: defaultRarities(game)
})

export const sidesFromSets = (sets: ScanSet[]): SideSetup[] =>
  sets.slice(0, MAX_SIDES).map((s, i) => ({ id: `s${i + 1}`, name: '', sets: [s] }))

/** One half of a booster box against the other. */
export const splitABox = (game: GameId, hitPrice: number): BattleSetup => ({
  assign: 'manual',
  sides: ['Left half', 'Right half'].map((name, i) => ({ id: `s${i + 1}`, name, sets: [] })),
  rules: defaultRules(game, hitPrice)
})

/** A by-set setup over the sets picked now: sets no longer picked leave it, and emptied sides go. */
export function fitToSets(setup: BattleSetup, picked: ScanSet[]): BattleSetup {
  if (setup.assign === 'manual') return setup
  const keys = new Set(picked.map(scanSetKey))
  const sides = setup.sides
    .map((s) => ({ ...s, sets: s.sets.filter((x) => keys.has(scanSetKey(x))) }))
    .filter((s) => s.sets.length > 0)
  return { ...setup, sides: sides.length >= MIN_SIDES ? sides : sidesFromSets(picked) }
}

/** What a side is called: its own name, else its sets', else its place. */
export const sideName = (side: SideSetup, index: number): string =>
  side.name.trim() ||
  side.sets.map((s) => englishSetName(s.setName)).join(' + ') ||
  `Side ${index + 1}`

/** Why the battle can't start, or null when it can. */
export function setupError({ assign, sides, rules }: BattleSetup): string | null {
  if (sides.length < MIN_SIDES) return 'A battle needs at least two sides.'
  if (assign === 'set' && sides.some((s) => s.sets.length === 0))
    return 'Give every side at least one set.'
  if (rules.count === 'hits' && !rules.byPrice && !rules.byRarity)
    return 'Pick at least one way to score a hit.'
  return null
}

/** A card's points: those of every row it falls in. */
export const rowPoints = (card: BattleRow, rules: BattleRules): number =>
  rarityKeys(card).reduce((n, k) => n + (rules.rarities[k]?.points ?? 0), 0)

/** Whether a card scores: a known card in a set, and a hit unless every card counts. */
export function countsInBattle(card: BattleRow, rules: BattleRules): boolean {
  if (card.guess || card.setKey === null) return false
  if (rules.count === 'all') return true
  return (
    (rules.byPrice && card.price !== null && card.price >= rules.hitPrice) ||
    (rules.byRarity && rarityKeys(card).some((k) => rules.rarities[k]?.hit))
  )
}

export const isPoints = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_POINTS

/** A hit price is any amount from nothing up. */
export const isHitPrice = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

const isScanSet = (v: unknown): v is ScanSet =>
  isObject(v) && typeof v.setName === 'string' && isLanguage(v.language)

function parseRules(v: unknown, game: GameId): BattleRules | null {
  if (!isObject(v)) return null
  const { score, count, byPrice, byRarity, hitPrice } = v
  if (score !== 'price' && score !== 'points') return null
  if (count !== 'hits' && count !== 'all') return null
  if (typeof byPrice !== 'boolean' || typeof byRarity !== 'boolean' || !isHitPrice(hitPrice))
    return null
  const saved = isObject(v.rarities) ? v.rarities : {}
  const rarities = defaultRarities(game)
  for (const [key, rule] of Object.entries(rarities)) {
    const was = saved[key]
    if (!isObject(was)) continue
    if (typeof was.hit === 'boolean') rule.hit = was.hit
    if (isPoints(was.points)) rule.points = was.points
  }
  return { score, count, byPrice, hitPrice, byRarity, rarities }
}

/** A saved setup, made whole for the game's table as it is now; null when it isn't one. */
export function parseSetup(v: unknown, game: GameId): BattleSetup | null {
  if (!isObject(v) || (v.assign !== 'set' && v.assign !== 'manual')) return null
  const rules = parseRules(v.rules, game)
  if (!rules || !Array.isArray(v.sides) || v.sides.length > MAX_SIDES) return null
  const ids = new Set<string>()
  const used = new Set<string>()
  const sides: SideSetup[] = []
  for (const s of v.sides as unknown[]) {
    if (!isObject(s) || typeof s.id !== 'string' || typeof s.name !== 'string') return null
    if (!Array.isArray(s.sets) || ids.has(s.id)) return null
    ids.add(s.id)
    const sets = s.sets.filter(isScanSet).filter((x) => {
      const fresh = !used.has(scanSetKey(x))
      used.add(scanSetKey(x))
      return fresh
    })
    sides.push({ id: s.id, name: s.name, sets })
  }
  return { assign: v.assign, sides, rules }
}
