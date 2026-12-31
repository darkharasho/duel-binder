import type { BattleBoard, BattleRow, BoardSide } from '@shared/battle'
import {
  countsInBattle,
  parseSetup,
  rowPoints,
  setupError,
  sideName,
  type BattleRules,
  type BattleSetup
} from '@shared/battleSetup'
import type { GameId } from '@shared/games'
import { scanSetKey } from '@shared/scanWindow'

/** A row of the scan list, as the battle scores it. */
export interface LogRow {
  /** The list row's key. */
  key: string
  /** When it was scanned. */
  at: number
  row: BattleRow
}

export interface BattleEntry extends LogRow {
  /** The row's key, or for copies added to the collection one of their own (`key+n`). */
  id: string
  /** The side it was given; null goes by its set. */
  side: string | null
  /** Left out of the battle by hand. */
  out: boolean
  /** Added to the collection (or kept past a cleared list): it no longer follows the list. */
  saved: boolean
  /** A best guess added as it was, that the streamer has since put on a side. */
  accepted: boolean
}

/** A battle and every card it holds: what the scoreboard is worked out from. */
export interface BattleState {
  id: string
  game: GameId
  setup: BattleSetup
  over: boolean
  /** An ended battle put away: only its cards are remembered, so the next doesn't take them. */
  dismissed?: true
  /** The side ripping, in a manual battle. */
  active: string
  entries: BattleEntry[]
  /** List rows from before this battle that an earlier one had, or that it was started without. */
  past: string[]
  /** Goes up when the streamer changes the score by hand, so the scoreboard doesn't celebrate. */
  rev: number
}

const entryOf = (card: LogRow, side: string | null): BattleEntry => ({
  ...card,
  id: card.key,
  side,
  out: false,
  saved: false,
  accepted: false
})

const hasSide = (s: BattleState, id: string): boolean => s.setup.sides.some((x) => x.id === id)

/**
 * A new battle. By set, it takes the cards on the list (none when fresh), except what an earlier
 * battle had; a manual one starts empty.
 */
export function startBattle(
  game: GameId,
  setup: BattleSetup,
  rows: LogRow[],
  prev: BattleState | null,
  fresh: boolean
): BattleState {
  const had = new Set(prev ? [...prev.past, ...prev.entries.map((e) => e.key)] : [])
  const past = rows.map((r) => r.key).filter((k) => fresh || had.has(k))
  const skip = new Set(past)
  const rev = (prev?.rev ?? 0) + 1
  return {
    // Each start raises rev, so no two of a game's battles share one.
    id: `${game}-${rev}`,
    game,
    setup,
    over: false,
    active: setup.sides[0].id,
    entries:
      setup.assign === 'set'
        ? rows.filter((r) => !skip.has(r.key)).map((r) => entryOf(r, null))
        : [],
    past,
    rev
  }
}

/** A card just scanned or added by hand. */
export const pullCard = (s: BattleState, card: LogRow): BattleState =>
  s.over
    ? s
    : {
        ...s,
        entries: [...s.entries, entryOf(card, s.setup.assign === 'manual' ? s.active : null)]
      }

const FIELDS = [
  'setKey',
  'game',
  'name',
  'rarity',
  'printedRarity',
  'price',
  'quantity',
  'guess'
] as const satisfies readonly (keyof BattleRow)[]
const sameRow = (a: BattleRow, b: BattleRow): boolean => FIELDS.every((f) => a[f] === b[f])

/** Brings the cards still on the list up to date with it, and drops the ones taken off. */
export function syncRows(s: BattleState, rows: LogRow[]): BattleState {
  const now = new Map(rows.map((r) => [r.key, r.row]))
  let changed = false
  const entries = s.entries.flatMap((e) => {
    if (e.saved) return [e]
    const row = now.get(e.key)
    if (row && sameRow(row, e.row)) return [e]
    changed = true
    return row ? [{ ...e, row }] : []
  })
  return changed ? { ...s, entries } : s
}

/** Keeps copies of a list row that were added to the collection, as they are now. */
export function bankCopies(s: BattleState, key: string, copies: number): BattleState {
  const live = s.entries.find((e) => e.key === key && !e.saved)
  if (!live || copies < 1) return s
  const n = Math.min(copies, live.row.quantity)
  const saved: BattleEntry = {
    ...live,
    id: `${key}+${s.entries.filter((e) => e.key === key && e.saved).length + 1}`,
    row: { ...live.row, quantity: n },
    saved: true
  }
  const left = live.row.quantity - n
  return {
    ...s,
    entries: s.entries.flatMap((e) =>
      e !== live ? [e] : left > 0 ? [saved, { ...e, row: { ...e.row, quantity: left } }] : [saved]
    )
  }
}

/** Keeps every card as it is now, whatever happens to the list. */
export const bankAll = (s: BattleState): BattleState =>
  s.entries.filter((e) => !e.saved).reduce((next, e) => bankCopies(next, e.key, e.row.quantity), s)

const place = (e: BattleEntry, to: string | null): BattleEntry =>
  to === null
    ? { ...e, out: true }
    : { ...e, side: to, out: false, accepted: e.accepted || (e.saved && e.row.guess) }

/** Puts one card on a side, or leaves it out (null). A list row the battle hasn't had joins it. */
export function moveCard(s: BattleState, card: LogRow, id: string, to: string | null): BattleState {
  if (to !== null && !hasSide(s, to)) return s
  const entries = s.entries.some((e) => e.id === id)
    ? s.entries.map((e) => (e.id === id ? place(e, to) : e))
    : [...s.entries, place(entryOf(card, null), to)]
  return { ...s, entries, rev: s.rev + 1 }
}

/**
 * The fix for a late swap: a card and everything scanned after it goes to a side, which is then
 * the one ripping. Cards left out by hand stay out.
 */
export function moveFrom(
  s: BattleState,
  card: LogRow,
  id: string,
  to: string,
  rows: LogRow[]
): BattleState {
  if (!hasSide(s, to)) return s
  const moved = moveCard(s, card, id, to)
  const known = new Set(moved.entries.map((e) => e.key))
  const from = moved.entries.findIndex((e) => e.id === id)
  const { at } = moved.entries.find((e) => e.id === id) ?? card
  const entries = moved.entries.map((e, i) =>
    !e.out && (e.at > at || (e.at === at && i > from)) ? { ...e, side: to } : e
  )
  // An ended battle takes no more cards.
  const later = s.over ? [] : rows
  const joined = later.filter((r) => !known.has(r.key) && r.at > at).map((r) => entryOf(r, to))
  return { ...moved, entries: [...entries, ...joined], active: to }
}

export const swapTo = (s: BattleState, side: string): BattleState =>
  s.over || s.setup.assign !== 'manual' || s.active === side || !hasSide(s, side)
    ? s
    : { ...s, active: side }

/** New rules and side names; every card is scored again. */
export const editBattle = (
  s: BattleState,
  rules: BattleRules,
  names: Record<string, string>
): BattleState => ({
  ...s,
  setup: {
    ...s.setup,
    rules,
    sides: s.setup.sides.map((x) => ({ ...x, name: names[x.id] ?? x.name }))
  },
  rev: s.rev + 1
})

export const endBattle = (s: BattleState): BattleState => (s.over ? s : { ...s, over: true })

/** Takes an ended battle up again, as it was. */
export const resumeBattle = (s: BattleState): BattleState => (s.over ? { ...s, over: false } : s)

/** Puts an ended battle away. */
export const dismissBattle = (s: BattleState): BattleState =>
  s.over ? { ...s, dismissed: true } : s

/** The side a card is on: the one it was given, else its set's; null for none. */
export function sideOf(s: BattleState, e: BattleEntry): string | null {
  if (e.out) return null
  if (e.side !== null) return e.side
  return s.setup.sides.find((x) => x.sets.some((y) => scanSetKey(y) === e.row.setKey))?.id ?? null
}

/** Whether a card is in the score. */
export const isCounted = (s: BattleState, e: BattleEntry): boolean =>
  sideOf(s, e) !== null &&
  countsInBattle(e.accepted ? { ...e.row, guess: false } : e.row, s.setup.rules)

/** What one copy of a card scores when it counts. */
export const valueOf = (s: BattleState, e: BattleEntry): number =>
  s.setup.rules.score === 'price' ? (e.row.price ?? 0) : rowPoints(e.row, s.setup.rules)

/** To the cent, so sums of prices compare as they read. */
const cents = (n: number): number => Math.round(n * 100) / 100

/** The scoreboard. */
export function boardOf(s: BattleState): BattleBoard {
  const { sides: setups, rules, assign } = s.setup
  const sides = setups.map((x, i): BoardSide => ({
    key: x.id,
    name: sideName(x, i),
    score: 0,
    hits: 0,
    best: null
  }))
  const byKey = new Map(sides.map((x) => [x.key, x]))
  for (const e of s.entries) {
    const side = isCounted(s, e) ? byKey.get(sideOf(s, e)!) : undefined
    if (!side) continue
    const value = valueOf(s, e)
    side.score = cents(side.score + value * e.row.quantity)
    side.hits += e.row.quantity
    if (side.best === null || value > side.best.value) side.best = { name: e.row.name, value }
  }
  const top = Math.max(...sides.map((x) => x.score))
  const leaders = sides.filter((x) => x.score === top)
  const active = assign === 'manual' && !s.over ? byKey.get(s.active) : undefined
  return {
    score: rules.score,
    count: rules.count,
    sides,
    leader: top > 0 && leaders.length === 1 ? leaders[0].key : null,
    active: active?.key ?? null,
    chase:
      active && active.score < top
        ? {
            key: active.key,
            need: cents(top - active.score + (rules.score === 'price' ? 0.01 : 1))
          }
        : null,
    over: s.over,
    id: s.id,
    rev: s.rev
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const textOrNull = (v: unknown): boolean => v === null || typeof v === 'string'

const isEntry = (v: unknown, game: GameId): v is BattleEntry =>
  isObject(v) &&
  typeof v.id === 'string' &&
  typeof v.key === 'string' &&
  typeof v.at === 'number' &&
  textOrNull(v.side) &&
  typeof v.out === 'boolean' &&
  typeof v.saved === 'boolean' &&
  typeof v.accepted === 'boolean' &&
  isObject(v.row) &&
  v.row.game === game &&
  typeof v.row.name === 'string' &&
  textOrNull(v.row.setKey) &&
  textOrNull(v.row.rarity) &&
  textOrNull(v.row.printedRarity) &&
  (v.row.price === null || typeof v.row.price === 'number') &&
  typeof v.row.quantity === 'number' &&
  typeof v.row.guess === 'boolean'

/** A saved battle of `game`; null when it isn't one. */
export function parseBattle(v: unknown, game: GameId): BattleState | null {
  if (!isObject(v) || v.game !== game) return null
  const setup = parseSetup(v.setup, game)
  if (!setup || setupError(setup) || !setup.sides.some((x) => x.id === v.active)) return null
  if (typeof v.id !== 'string' || typeof v.over !== 'boolean' || typeof v.rev !== 'number')
    return null
  if (!Array.isArray(v.entries) || !v.entries.every((e) => isEntry(e, game))) return null
  if (!Array.isArray(v.past) || !v.past.every((k) => typeof k === 'string')) return null
  return {
    id: v.id,
    game,
    setup,
    over: v.over,
    ...(v.dismissed === true ? { dismissed: true as const } : {}),
    active: v.active as string,
    entries: v.entries,
    past: v.past,
    rev: v.rev
  }
}
