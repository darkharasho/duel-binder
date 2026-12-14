import type { SqlDb } from '../../../src/main/db/sql'
import { getMeta, setMeta } from '../../../src/main/db/meta'
import { askingPrice, isSingleCard, keptPrices } from '../../ebay-prices/src/price.js'
import { rushRaritiesIn } from '../../ebay-prices/src/set.js'
import { NOT_A_CARD, onePieceCallsLeft } from './onePieceSweep'
import {
  BAD_CONDITION,
  FAKE,
  MAX_SPREAD,
  MIN_SELLERS,
  SEVERAL,
  SLAB,
  SPREAD_SELLERS,
  pokemonCallsLeft,
  readSweepDay,
  yugiohDue,
  yugiohReserve
} from './pokemonSweep'
import {
  DAY_MS,
  RUSH_KEY_PREFIX,
  SWEEP_DAILY_CALLS,
  SWEEP_RESERVE,
  SweepRateLimited,
  WEEK_MS,
  readCalls,
  utcDay,
  type PokemonListing,
  type PokemonListings,
  type SweepClient
} from './sweep'

/**
 * The weekly eBay sweep of Japanese Rush Duel cards. TCGplayer sells no Japanese Rush, so eBay is
 * their only price, and a wrong price is worse than none: a listing counts only if its title is one
 * raw single with one Rush code in the swept set, and it prices a printing only when its code and
 * rarity words point at exactly that printing. Each seller counts once, and a price needs
 * MIN_SELLERS of them.
 *
 * Off unless RUSH_SWEEP_DAILY_CALLS (wrangler.toml) is set. Budget: it shares SWEEP_DAILY_CALLS and
 * takes only what Yu-Gi-Oh!, Pokémon and One Piece can't need; see `runRushSweep`. Rows live in
 * price_sweeps with `rush:` keys, by set (`rush:KP01`).
 */

export const RUSH_SWEEP_LANGUAGES = ['ja'] as const
/** A higher setting is a typo, not a plan. */
export const RUSH_MAX_DAILY_CALLS = 200
/** Browse calls a set can cost (the price Worker's RUSH_MAX_PAGES). */
export const RUSH_SET_CALLS = 3
/** Sets per alarm. */
export const RUSH_SWEEP_BATCH = 6
/** Days the queue is spread over, as Pokémon's. */
export const RUSH_SWEEP_DAYS = 6

const LISTED_META = 'price_sweeps_rush_listed_at'
const DAY_META = 'sweep_rush_day'

/** The setting's value: a whole number of calls, or 0 (off) for anything else. */
export function rushDailyCalls(raw: string | undefined): number {
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? Math.min(n, RUSH_MAX_DAILY_CALLS) : 0
}

/** `RD/KP01-JP023` → `KP01`; null for any other code. */
export function rushSetOf(code: string): string | null {
  const m = /^RD\/([A-Z0-9]{3,5})-JP\d{3}$/.exec(code)
  return m ? m[1] : null
}

const JAPANESE_CODE = /(?<![A-Za-z0-9])(?:RD\/)?([A-Z0-9]{3,5})-JP(\d{3})(?![0-9])/gi
const OTHER_LANGUAGE =
  /\benglish\b|\beng?\b|\bchinese\b|\bcn\b|\bkorean\b|\bkr\b|\bthai\b|\bfrench\b|\basian?\b|中文|한국|韓国/i
/** Event and special printings that are not the catalog's. "Gold" stays: it is Gold Rush Rare. */
const OTHER_PRINTING =
  /\b(?:promos?|stamp(?:ed)?|pre-?release|championship|champion|flagship|winners?|finalists?|regionals?|tournament|event|serial|signed|signature|autograph|errors?|misprints?|jumbo|oversized?|judge|staff)\b/i

export interface RushParsedListing {
  /** The printed code, `RD/KP01-JP023`. */
  code: string
  rarity: string | null
}

/**
 * What one title is a listing of, or null unless it is plainly one raw single with one Japanese Rush
 * code, in `set`. `rarity` is the catalog rarity its words name, null for none or for two.
 */
export function parseRushListing(title: string, set: string): RushParsedListing | null {
  if (OTHER_LANGUAGE.test(title) || !isSingleCard(title)) return null
  if ([SLAB, SEVERAL, NOT_A_CARD, FAKE, BAD_CONDITION, OTHER_PRINTING].some((re) => re.test(title)))
    return null
  const found = [...title.matchAll(JAPANESE_CODE)]
  const codes = new Set(found.map((m) => `RD/${m[1].toUpperCase()}-JP${m[2]}`))
  if (codes.size !== 1) return null
  const code = [...codes][0]
  if (rushSetOf(code) !== set) return null
  // Blank every spelling of the code out, so its own letters are never read as a rarity word.
  const rest = title.replace(JAPANESE_CODE, ' ')
  const rarities = rushRaritiesIn(rest)
  // Two rarities named: the title is about neither.
  if (rarities.length > 1) return null
  return { code, rarity: rarities[0] ?? null }
}

export interface RushSetPrinting {
  id: number
  /** The printed code (`RD/KP01-JP023`). */
  code: string
  /** The catalog rarity, as written (`Rush Rare (Special Red Version)`). */
  rarity: string
  /** False for a printing that must not take a price (missing from the API, or market-priced); it still counts as one of the code's printings. */
  eligible?: boolean
}

/** A colour or "Ver." word: a seller naming a version. "Blue-Eyes" and "Red-Eyes" are card names. */
const VERSION_WORD = /(?<![A-Za-z0-9-])(?:red|blue|purple|black|version|ver)(?![A-Za-z0-9-])/i

/**
 * The prices one set's listings support, by printing id. A listing prices a printing only when its
 * code has that one printing, or its rarity words name exactly one printing of the code.
 */
export function rushSetPrices(
  items: PokemonListing[],
  printings: RushSetPrinting[],
  set: string
): Map<number, { price: number; listingCount: number }> {
  // code -> rarity -> the one printing of that rarity (null: two or more)
  const byCode = new Map<string, Map<string, RushSetPrinting | null>>()
  const counts = new Map<string, number>()
  for (const p of printings) {
    let rarities = byCode.get(p.code)
    if (!rarities) byCode.set(p.code, (rarities = new Map()))
    rarities.set(p.rarity, rarities.has(p.rarity) ? null : p)
    counts.set(p.code, (counts.get(p.code) ?? 0) + 1)
  }
  // printing id -> seller -> their cheapest copy
  const seen = new Map<number, Map<string, number>>()
  for (const item of items) {
    if (!item.seller || !Number.isFinite(item.price)) continue
    const parsed = parseRushListing(item.title, set)
    if (!parsed) continue
    const rarities = byCode.get(parsed.code)
    if (!rarities) continue
    let p: RushSetPrinting | null | undefined
    if (parsed.rarity !== null) {
      // "Rush Rare Red" or "UR Blue" may be the version printing, spelled short: when the code has one
      // of this rarity, a version word keeps the listing off the plain printing.
      const versioned = [...rarities.keys()].some((r) => r.startsWith(`${parsed.rarity} (`))
      if (versioned && VERSION_WORD.test(item.title.replace(JAPANESE_CODE, ' '))) continue
      p = rarities.get(parsed.rarity)
    } else if (counts.get(parsed.code) === 1) p = [...rarities.values()][0]
    if (!p || p.eligible === false) continue
    let sellers = seen.get(p.id)
    if (!sellers) seen.set(p.id, (sellers = new Map()))
    sellers.set(item.seller, Math.min(sellers.get(item.seller) ?? Infinity, item.price))
  }
  const out = new Map<number, { price: number; listingCount: number }>()
  for (const [id, sellers] of seen) {
    const asked = [...sellers.values()]
    const { price, listingCount } = askingPrice(asked)
    if (price === null || listingCount < MIN_SELLERS) continue
    const kept = keptPrices(asked)
    if (listingCount < SPREAD_SELLERS && kept[kept.length - 1] / kept[0] > MAX_SPREAD) continue
    out.set(id, { price, listingCount })
  }
  return out
}

/**
 * Lists every Japanese Rush set, at most once a UTC hour, so a set someone has just added goes to the
 * head of the queue the same day. As with One Piece, `owned` marks a set with a live collection entry;
 * `released` is its newest Japanese release date (the catalog's, from Yugipedia), so never-swept sets
 * go newest first. swept_at is never touched.
 */
export function refreshRushQueue(db: SqlDb, now: Date): number {
  const hour = now.toISOString().slice(0, 13)
  if (getMeta(db, LISTED_META) === hour) return 0
  const codes = db.prepare(
    `SELECT p.set_code, p.set_name,
       EXISTS (SELECT 1 FROM collection_entries e WHERE e.printing_id = p.id AND e.deleted_at IS NULL) AS owned
     FROM card_printings p WHERE p.language = ? AND +p.game = 'rush' AND p.contributed = 0`
  )
  const dates = db.prepare(
    "SELECT set_name, MAX(tcg_date) AS d FROM sets WHERE language = ? AND game = 'rush' GROUP BY set_name"
  )
  const upsert = db.prepare(
    `INSERT INTO price_sweeps (key, language, owned, released) VALUES (?, ?, ?, ?)
     ON CONFLICT(key, language) DO UPDATE SET owned = excluded.owned, released = excluded.released
     WHERE price_sweeps.owned IS NOT excluded.owned OR price_sweeps.released IS NOT excluded.released`
  )
  let n = 0
  db.transaction(() => {
    for (const language of RUSH_SWEEP_LANGUAGES) {
      const released = new Map<string, string>()
      for (const r of dates.all(language) as { set_name: string; d: string | null }[])
        if (r.d) released.set(r.set_name, r.d)
      // set -> owned, and its newest release date (a prefix may span several set names)
      const sets = new Map<string, { owned: boolean; d: string | null }>()
      for (const r of codes.all(language) as {
        set_code: string
        set_name: string
        owned: number
      }[]) {
        const set = rushSetOf(r.set_code)
        if (!set) continue
        const prev = sets.get(set) ?? { owned: false, d: null }
        const d = released.get(r.set_name) ?? null
        sets.set(set, {
          owned: prev.owned || r.owned === 1,
          d: d !== null && (prev.d === null || d > prev.d) ? d : prev.d
        })
      }
      for (const [set, { owned, d }] of sets) {
        upsert.run(`${RUSH_KEY_PREFIX}${set}`, language, owned ? 1 : 0, d)
        n++
      }
    }
    setMeta(db, LISTED_META, hour)
  })()
  return n
}

/**
 * A set's Japanese printings, all of them, so a code's printing count is true; `eligible` marks the
 * ones that may take a price (in the API, no market price). The plus signs keep the planner on the
 * set-code index.
 */
export const RUSH_PRINTINGS_SQL = `SELECT p.id AS id, p.set_code AS code, p.set_rarity AS rarity,
    (+p.missing_from_api = 0 AND p.market_price IS NULL) AS eligible
  FROM card_printings p
  WHERE +p.language = 'ja' AND +p.game = 'rush' AND p.set_code LIKE ? AND +p.contributed = 0`

/** Writes one set's result. Never erases: a card with no good listings this week keeps its last price. */
export function assignRushSweep(
  db: SqlDb,
  set: string,
  language: string,
  result: PokemonListings,
  now: Date
): { priced: number } {
  const printings = (
    db.prepare(RUSH_PRINTINGS_SQL).all(`RD/${set}-%`) as (Omit<RushSetPrinting, 'eligible'> & {
      eligible: number
    })[]
  ).map((p) => ({ ...p, eligible: p.eligible === 1 }))
  const prices = rushSetPrices(result.items, printings, set)
  const checkedAt = result.checkedAt ?? now.toISOString()
  const upsert = db.prepare(
    `INSERT INTO intl_prices (printing_id, price, listing_count, checked_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(printing_id) DO UPDATE SET price = excluded.price,
       listing_count = excluded.listing_count, checked_at = excluded.checked_at`
  )
  db.transaction(() => {
    for (const [id, p] of prices) upsert.run(id, p.price, p.listingCount, checkedAt)
    db.prepare(
      'UPDATE price_sweeps SET swept_at = ?, calls = calls + ? WHERE key = ? AND language = ?'
    ).run(now.toISOString(), result.calls ?? 1, `${RUSH_KEY_PREFIX}${set}`, language)
  })()
  return { priced: prices.size }
}

/**
 * One alarm's Rush sweep. Runs only if `dailyCalls` is on and no Yu-Gi-Oh! prefix is due. It spends
 * only what is left after Yu-Gi-Oh!'s reserve and what Pokémon and One Piece may still spend today of
 * their own daily calls, so none of those sweeps changes; it stands down if the eBay quota is unknown
 * or near the reserve. Its calls count on the shared day. Returns sets swept and calls spent.
 */
export async function runRushSweep(
  db: SqlDb,
  client: SweepClient | null,
  now: Date,
  dailyCalls: number,
  pokemonDailyCalls: number,
  onePieceDailyCalls: number
): Promise<{ swept: number; calls: number }> {
  const stopped = { swept: 0, calls: 0 }
  if (!client || dailyCalls <= 0) return stopped
  refreshRushQueue(db, now)
  if (yugiohDue(db, now)) return stopped
  const today = utcDay(now)
  const dueBefore = new Date(now.getTime() - WEEK_MS).toISOString()

  const day = readSweepDay(db, DAY_META, today)
  const used = readCalls(db, today)
  const reserve =
    yugiohReserve(db, now) +
    pokemonCallsLeft(db, now, pokemonDailyCalls) +
    onePieceCallsLeft(db, now, onePieceDailyCalls)
  const calls = Math.min(dailyCalls - day.calls, SWEEP_DAILY_CALLS - used - reserve)
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS n FROM price_sweeps WHERE key LIKE '${RUSH_KEY_PREFIX}%'`)
      .get() as { n: number }
  ).n
  const limit = Math.min(
    RUSH_SWEEP_BATCH,
    Math.ceil(total / RUSH_SWEEP_DAYS) - day.sets,
    Math.floor(calls / RUSH_SET_CALLS)
  )
  if (limit <= 0) return stopped
  const batch = db
    .prepare(
      `SELECT key, language FROM price_sweeps
       WHERE key LIKE '${RUSH_KEY_PREFIX}%' AND (swept_at IS NULL OR swept_at < ?)
       ORDER BY owned DESC, swept_at, released DESC, key LIMIT ?`
    )
    .all(dueBefore, limit) as { key: string; language: string }[]
  if (batch.length === 0) return stopped
  const { remaining } = await client.quota()
  if (remaining === null) return stopped
  if (remaining <= SWEEP_RESERVE + reserve + batch.length * RUSH_SET_CALLS) return stopped

  let swept = 0
  let spent = 0
  let limited = false
  for (const { key, language } of batch) {
    const set = key.slice(RUSH_KEY_PREFIX.length)
    let searched = false
    try {
      const result = await client.rushListings(set, language)
      searched = true
      spent += result.calls ?? 1
      assignRushSweep(db, set, language, result, now)
      swept++
    } catch (e) {
      // A failed search may have spent some of its pages before failing: count the most it could.
      if (!searched) spent += RUSH_SET_CALLS
      if (e instanceof SweepRateLimited) {
        limited = true
        break
      }
      console.error('Rush sweep failed', key, language, e instanceof Error ? e.message : '')
      // As Pokémon: due again in about a day, so a failure can't hold the head of the queue.
      db.prepare('UPDATE price_sweeps SET swept_at = ? WHERE key = ? AND language = ?').run(
        new Date(now.getTime() - 6 * DAY_MS).toISOString(),
        key,
        language
      )
    }
  }
  // A rate limit stops only this sweep for the day.
  setMeta(db, DAY_META, `${today}:${limited ? dailyCalls : day.calls + spent}:${day.sets + swept}`)
  setMeta(db, 'sweep_calls_day', `${today}:${used + spent}`)
  return { swept, calls: spent }
}

/** Sets one forced sweep may name. */
export const RUSH_FORCE_MAX_SETS = 6

export type RushForceResult =
  { set: string; priced: number; calls: number } | { set: string; error: string }

/**
 * Sweeps the named sets now (POST /admin/sweep/rush), past the daily set and call caps, for a set
 * someone wants priced today. It still stands down when the eBay quota is unknown or near the
 * reserve, and its calls count on the shared day and Rush's own, so the regular sweeps spend less.
 */
export async function forceRushSweep(
  db: SqlDb,
  client: SweepClient,
  sets: string[],
  now: Date
): Promise<RushForceResult[]> {
  const language = RUSH_SWEEP_LANGUAGES[0]
  const hasPrintings = db.prepare(`${RUSH_PRINTINGS_SQL} LIMIT 1`)
  const known = sets.filter((set) => hasPrintings.get(`RD/${set}-%`) !== undefined)
  const { remaining } = known.length > 0 ? await client.quota() : { remaining: null }
  const quotaOk = remaining !== null && remaining > SWEEP_RESERVE + known.length * RUSH_SET_CALLS
  const today = utcDay(now)
  const day = readSweepDay(db, DAY_META, today)
  const used = readCalls(db, today)

  const out: RushForceResult[] = []
  let spent = 0
  let swept = 0
  let limited = false
  for (const set of sets) {
    if (!known.includes(set)) out.push({ set, error: 'no Japanese Rush printings' })
    else if (!quotaOk) out.push({ set, error: 'eBay quota too low' })
    else if (limited) out.push({ set, error: 'rate limited' })
    else {
      db.prepare('INSERT OR IGNORE INTO price_sweeps (key, language) VALUES (?, ?)').run(
        `${RUSH_KEY_PREFIX}${set}`,
        language
      )
      try {
        const result = await client.rushListings(set, language)
        const calls = result.calls ?? 1
        spent += calls
        const { priced } = assignRushSweep(db, set, language, result, now)
        swept++
        out.push({ set, priced, calls })
      } catch (e) {
        spent += RUSH_SET_CALLS
        if (e instanceof SweepRateLimited) {
          limited = true
          out.push({ set, error: 'rate limited' })
        } else out.push({ set, error: e instanceof Error ? e.message : 'failed' })
      }
    }
  }
  if (spent > 0) {
    setMeta(db, DAY_META, `${today}:${day.calls + spent}:${day.sets + swept}`)
    setMeta(db, 'sweep_calls_day', `${today}:${used + spent}`)
  }
  return out
}
