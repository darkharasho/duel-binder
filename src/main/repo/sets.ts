import type { SqlDb } from '../db/sql'
import { RARITY_LABEL } from '../db/schema'
import { pickDefaultCode, setNumber, setPrefix } from '../../shared/sets'
import type {
  ChecklistCard,
  ChecklistRarity,
  SetChecklist,
  SetNameEntry,
  SetSummary
} from '../../shared/types'
import type { Language } from '../../shared/languages'
import type { GameId } from '../../shared/games'
import { RUSH_RARITIES } from '../../shared/games/rush'
import { setImageKey } from '../../shared/setImages'
import { addEntry, CollectionError } from './collection'
import { trimToOwned } from './folders'
import { parseTypes, printingArtImageId } from './cards'
import { LOCAL, scopeGame, type Scope } from './scope'
import { twinPrice } from './enTwin'
import { isMarketOnly, MARKET_ONLY_PRICE } from './priceRule'
import { shownPrinting } from './shownPrinting'
import { catalogRollup } from './rollup'

interface SummaryDbRow {
  language: Language
  set_name: string
  s_code: string | null
  // The lowest code, skipping uncoded printings; null when none has one.
  min_code: string | null
  tcg_date: string | null
  image_url: string | null
  image_key: string | null
  pack_key: string | null
  logo_key: string | null
  /** Pokémon only: the set's own TCGdex logo (`image_key`), when TCGdex has one. */
  pkm_logo_key: string | null
  is_pkm: 0 | 1
  list_rows: number | null
  unmatched_rows: number | null
  series: string | null
  total_cards: number
  owned_cards: number
  total_rarities: number
  owned_rarities: number
}

const SET_ART = `s.set_code AS s_code, s.tcg_date, s.image_url, s.image_key, COALESCE(pa.image_key, pp.image_key, CASE WHEN p.game = 'op' THEN s.image_key END) AS pack_key,
         COALESCE(sl.image_key, kl.image_key, pl.image_key) AS logo_key,
         CASE WHEN p.game = 'pkm' AND s.image_url IS NOT NULL THEN s.image_key END AS pkm_logo_key,
         p.game = 'pkm' AS is_pkm,
         s.list_rows, s.unmatched_rows, s.series`

const SET_JOINS = `LEFT JOIN sets s ON s.game = p.game AND s.language = p.language AND s.set_name = p.set_name
  LEFT JOIN pack_art pa ON p.game = 'ygo' AND p.language = 'en' AND pa.set_name = p.set_name
  LEFT JOIN set_logos sl ON p.game = 'ygo' AND p.language = 'en' AND sl.set_name = p.set_name
  LEFT JOIN konami_logos kl ON p.game = 'ygo' AND p.language = 'en' AND kl.set_name = p.set_name
  LEFT JOIN pokemon_set_art pp ON p.game = 'pkm' AND pp.language = p.language AND pp.set_name = p.set_name
    AND pp.kind = 'pack' AND pp.sort_order = 0
  LEFT JOIN pokemon_set_art pl ON p.game = 'pkm' AND pl.language = p.language AND pl.set_name = p.set_name
    AND pl.kind = 'logo' AND pl.sort_order = 0`

/**
 * What the rarity count counts: a card's rarity, and for Magic each version of it too. A Magic
 * card's borderless, showcase and full-art versions share a rarity name ("Mythic (Foil)") but
 * are different cards to collect, with their own art and price (FRA 444 $10, FRA 453 $366).
 * Matches checklistCards' split.
 */
const VERSION_KEY = `p.card_id || '|' || p.set_rarity || CASE WHEN p.game = 'mtg' THEN '|' || p.set_code ELSE '' END`

// One row per distinct (language, set_name); callers limit it to the scope's game with `p.game = <game>`.
// A (card, rarity) pair is keyed as "<card_id>|<rarity>"; card_id is an integer, so the first "|"
// always ends it. Yu-Gi-Oh! pack art and logos are English only, keyed by set name alone; Pokémon
// pack art and fallback logos come from pokemon_set_art, per language; a One Piece set's pack shot
// is its own sets.image_key (an 'ob-' key). A Magic set has no pack or logo key: its art is its
// symbol, sets.image_key (an 'ms-' key, shared by every set showing that symbol). Every art join
// above is keyed to its own game, so it can't pick up a Yu-Gi-Oh! row by set name.
// Ownership is an uncorrelated IN list (built once, then a keyed lookup per printing). A LEFT JOIN
// to the owned printings made SQLite scan them for every printing (~1 s on a full catalog).
const summary = (scope: Scope): string => {
  const owned = `p.id IN (SELECT printing_id FROM collection_entries e WHERE ${scope.where('e')})`
  return `
  SELECT p.language, p.set_name, MIN(NULLIF(p.set_code, '')) AS min_code, ${SET_ART},
         COUNT(DISTINCT p.card_id) AS total_cards,
         COUNT(DISTINCT CASE WHEN ${owned} THEN p.card_id END) AS owned_cards,
         COUNT(DISTINCT ${VERSION_KEY}) AS total_rarities,
         COUNT(DISTINCT CASE WHEN ${owned} THEN ${VERSION_KEY} END)
           AS owned_rarities
  FROM card_printings p
  ${SET_JOINS}`
}

/**
 * Each set's headline card: its hit, the dearest card with art to show. With no prices (a set not
 * out yet, most Chinese sets) it's the rarest printing instead, lowest code first, skipping 000
 * bonus cards. Its artwork identifies the set better than a pack photo. Pokémon keeps its rarity on
 * the card; its printings' set_rarity is the finish.
 */
/**
 * How a Sets query names the printing's game: `p.game`, so the desktop's ix_printings_game_set
 * (SCHEMA_V46) reads only that game's printings, where that index exists; else `+p.game`, as the
 * portal needs, whose `(game, catalog_seq)` feed indexes a bare `p.game = ?` would walk instead.
 */
function gameTerm(db: SqlDb): string {
  try {
    const row = db
      .prepare(
        "SELECT 1 AS ok FROM sqlite_master WHERE type = 'index' AND name = 'ix_printings_game_set'"
      )
      .get()
    return row ? 'p.game' : '+p.game'
  } catch {
    return '+p.game'
  }
}

/**
 * Rush Duel's cover rank, by the word before a ' (' ("Rush Rare (Special Red Version)" is a Rush
 * Rare): the rarest in RUSH_RARITIES first, then anything it doesn't name.
 */
const RUSH_RANK = `CASE
          CASE WHEN instr(p.set_rarity, ' (') > 0
            THEN substr(p.set_rarity, 1, instr(p.set_rarity, ' (') - 1)
            ELSE p.set_rarity END
          ${[...RUSH_RARITIES]
            .reverse()
            .map((r, i) => `WHEN '${r}' THEN ${i + 1}`)
            .join('\n          ')}
          ELSE ${RUSH_RARITIES.length + 1} END`

const coversSql = (scope: Scope, game = '+p.game'): string => `
  WITH per_card AS (
    SELECT p.language, p.set_name, p.card_id, MIN(p.set_code) AS code,
      MAX(CASE WHEN ${isMarketOnly} THEN ${MARKET_ONLY_PRICE}
        ELSE COALESCE(p.market_price, ip.price, p.set_price) END) AS price,
      MIN(CASE WHEN p.game = 'pkm' AND pc.image_url IS NULL AND pc.art_twin_id IS NULL
        AND pc.traditional_twin_id IS NULL
        THEN 1 ELSE 0 END) AS no_art,
      MIN(CASE
        WHEN p.game = 'pkm' THEN CASE
          WHEN pc.rarity LIKE '%Hyper%' THEN 1
          WHEN pc.rarity LIKE '%Special illustration%' THEN 2
          WHEN pc.rarity LIKE '%Secret%' THEN 3
          WHEN pc.rarity LIKE '%Ultra%' THEN 4
          WHEN pc.rarity LIKE '%Illustration%' THEN 5
          WHEN pc.rarity LIKE '%Character%' THEN 6
          WHEN pc.rarity LIKE '%Shiny%' THEN 7
          WHEN pc.rarity LIKE '%Triple%' OR pc.rarity LIKE '%Double%' OR pc.rarity LIKE '%Super%' THEN 8
          WHEN pc.rarity LIKE '%Holo%' THEN 9
          WHEN pc.rarity LIKE '%Rare%' THEN 10
          ELSE 11 END
        -- Magic, by the word before a ' (' (Rare (Foil) is a Rare): Bonus, Special, Mythic, Rare, Uncommon, Common.
        WHEN p.game = 'mtg' THEN CASE
          CASE WHEN instr(p.set_rarity, ' (') > 0 THEN substr(p.set_rarity, 1, instr(p.set_rarity, ' (') - 1)
            ELSE p.set_rarity END
          WHEN 'Bonus' THEN 1
          WHEN 'Special' THEN 2
          WHEN 'Mythic' THEN 3
          WHEN 'Rare' THEN 4
          WHEN 'Uncommon' THEN 5
          WHEN 'Common' THEN 6
          ELSE 7 END
        WHEN p.game = 'rush' THEN ${RUSH_RANK}
        WHEN p.set_rarity LIKE '%Starlight%' THEN 1
        WHEN p.set_rarity LIKE '%Quarter Century%' THEN 2
        WHEN p.set_rarity LIKE '%Ghost%' THEN 3
        WHEN p.set_rarity LIKE '%Ultimate%' THEN 4
        WHEN p.set_rarity LIKE '%Collector%' THEN 5
        WHEN p.set_rarity LIKE '%Secret%' THEN 6
        WHEN p.set_rarity LIKE '%Ultra%' THEN 7
        WHEN p.set_rarity LIKE '%Super%' THEN 8
        WHEN p.set_rarity LIKE '%Rare%' THEN 9
        ELSE 10 END) AS rank
    FROM card_printings p
    LEFT JOIN intl_prices ip ON ip.printing_id = p.id AND ${scope.ebayPrices}
    LEFT JOIN pokemon_cards pc ON pc.card_id = p.card_id AND p.game = 'pkm'
    WHERE ${game} = ${scope.game} AND p.missing_from_api = 0 AND p.contributed = 0 %WHERE%
    GROUP BY p.language, p.set_name, p.card_id),
  ranked AS (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY language, set_name
      ORDER BY no_art, price IS NULL, price DESC, rank, code LIKE '%000', code, card_id) AS rn
    FROM per_card)
  SELECT r.language, r.set_name,
    (SELECT ci.image_id FROM card_images ci WHERE ci.card_id = r.card_id AND +ci.game = ${scope.game}
     ORDER BY ci.sort_order, ci.image_id LIMIT 1) AS image_id
  FROM ranked r WHERE r.rn = 1`

function coverImages(
  db: SqlDb,
  scope: Scope,
  only?: { language: Language; setName: string }
): Map<string, number> {
  const sql = coversSql(scope, gameTerm(db)).replace(
    '%WHERE%',
    only ? 'AND p.language = ? AND p.set_name = ?' : ''
  )
  const rows = (
    only ? db.prepare(sql).all(only.language, only.setName) : db.prepare(sql).all()
  ) as { language: string; set_name: string; image_id: number | null }[]
  const out = new Map<string, number>()
  for (const r of rows) if (r.image_id !== null) out.set(`${r.language}|${r.set_name}`, r.image_id)
  return out
}

function toSummary(r: SummaryDbRow, covers: Map<string, number>): SetSummary {
  // A Pokémon logo is TCGdex's, else the Pokémon TCG API's; a pack only stands in where there's neither.
  const logo = r.is_pkm ? (r.pkm_logo_key ?? r.logo_key) : r.logo_key
  return {
    language: r.language,
    setName: r.set_name,
    setCode: r.s_code ? r.s_code : r.min_code ? setPrefix(r.min_code) : '',
    tcgDate: r.tcg_date,
    imageKey: r.image_key ?? setImageKey(r.image_url),
    packImageKey: r.pack_key,
    logoImageKey: logo,
    coverImageId: covers.get(`${r.language}|${r.set_name}`) ?? null,
    totalCards: r.total_cards,
    ownedCards: r.owned_cards,
    totalRarities: r.total_rarities,
    ownedRarities: r.owned_rarities,
    listRows: r.list_rows,
    unmatchedRows: r.unmatched_rows,
    series: r.series
  }
}

/** Completion summary of every (language, set); English first within a name. */
/** Source URL of a stored set image key: a Yugipedia set image or logo, an official pack render, a Konami logo, or a One Piece pack shot. */
export function findSetImageUrl(db: SqlDb, key: string): string | null {
  const row = db
    .prepare(
      `SELECT image_url FROM sets WHERE image_key = ?
       UNION ALL SELECT image_url FROM pack_art WHERE image_key = ?
       UNION ALL SELECT image_url FROM set_logos WHERE image_key = ?
       UNION ALL SELECT image_url FROM konami_logos WHERE image_key = ? LIMIT 1`
    )
    .get(key, key, key, key) as { image_url: string | null } | undefined
  return row?.image_url ?? null
}

/** Source URL of a Pokémon set art key (a Bulbagarden pack image or a Pokémon TCG API logo). */
export function findPokemonSetArtUrl(db: SqlDb, key: string): string | null {
  const row = db
    .prepare('SELECT image_url FROM pokemon_set_art WHERE image_key = ? LIMIT 1')
    .get(key) as { image_url: string } | undefined
  return row?.image_url ?? null
}

export function listSets(db: SqlDb, scope: Scope = LOCAL): SetSummary[] {
  const covers = coverImages(db, scope)
  return (
    db
      .prepare(
        `${summary(scope)} WHERE +p.game = ${scope.game} AND p.contributed = 0 AND ${shownPrinting(scope)} GROUP BY p.language, p.set_name ORDER BY p.set_name, p.language <> 'en', p.language`
      )
      .all() as SummaryDbRow[]
  ).map((r) => toSummary(r, covers))
}

/** Bump when `catalogSets` or `toSummary` change what they produce: stored rollups aren't rebuilt otherwise. */
const SETS_ROLLUP = 5

/** Where listSetsFast stores a game's catalog Sets list. */
export const setsRollupKey = (game: GameId): string => `sets:${SETS_ROLLUP}:${game}`

/**
 * listSets as the catalog alone has it: nobody owns anything and a flagged Pokémon printing isn't
 * listed. Each set's counts are taken before the art joins, which would otherwise run per printing.
 */
export function catalogSets(db: SqlDb, scope: Scope): SetSummary[] {
  const rows = db
    .prepare(
      `WITH p AS (
         SELECT p.game, p.language, p.set_name, MIN(NULLIF(p.set_code, '')) AS min_code,
           COUNT(DISTINCT p.card_id) AS total_cards,
           COUNT(DISTINCT ${VERSION_KEY}) AS total_rarities
         FROM card_printings p
         WHERE ${gameTerm(db)} = ${scope.game} AND p.contributed = 0 AND (p.game <> 'pkm' OR p.missing_from_api = 0)
         GROUP BY p.language, p.set_name)
       SELECT p.language, p.set_name, p.min_code, ${SET_ART}, p.total_cards, 0 AS owned_cards,
         p.total_rarities, 0 AS owned_rarities
       FROM p ${SET_JOINS}
       ORDER BY p.set_name, p.language <> 'en', p.language`
    )
    .all() as SummaryDbRow[]
  const covers = coverImages(db, scope)
  return rows.map((r) => toSummary(r, covers))
}

/** A set's summary with the scope's ownership; null when it lists no printing. */
function setSummary(
  db: SqlDb,
  setName: string,
  language: Language,
  scope: Scope
): SetSummary | null {
  const row = db
    .prepare(
      `${summary(scope)} WHERE +p.game = ${scope.game} AND p.contributed = 0 AND ${shownPrinting(scope)} AND p.language = ? AND p.set_name = ? GROUP BY p.language, p.set_name`
    )
    .get(language, setName) as SummaryDbRow | undefined
  return row ? toSummary(row, coverImages(db, scope, { language, setName })) : null
}

/**
 * What listSets returns, without its full scan of the catalog: the catalog's part comes from a
 * rollup and the scope's ownership, always read live, goes on top. A set holding an owned flagged
 * Pokémon printing (see shownPrinting) lists rows the rollup left out, so it's read on its own.
 */
export function listSetsFast(
  db: SqlDb,
  scope: Scope = LOCAL,
  /** The catalog's part when the caller already has it (a background rollup build that couldn't store it). */
  known?: SetSummary[]
): SetSummary[] {
  const game = scopeGame(db, scope)
  const catalog =
    known ?? catalogRollup(db, setsRollupKey(game), game, () => catalogSets(db, scope))
  const owned = db
    .prepare(
      `SELECT p.language, p.set_name, COUNT(DISTINCT p.card_id) AS cards,
         COUNT(DISTINCT ${VERSION_KEY}) AS rarities,
         MAX(p.game = 'pkm' AND p.missing_from_api = 1) AS flagged
       FROM collection_entries e JOIN card_printings p ON p.id = e.printing_id AND +p.game = ${scope.game}
       WHERE ${scope.where('e')} AND p.contributed = 0
       GROUP BY p.language, p.set_name`
    )
    .all() as {
    language: Language
    set_name: string
    cards: number
    rarities: number
    flagged: 0 | 1
  }[]
  const byKey = new Map(owned.map((o) => [`${o.language}|${o.set_name}`, o]))
  const sets = catalog.map((s) => {
    const o = byKey.get(`${s.language}|${s.setName}`)
    if (!o) return s
    return o.flagged
      ? (setSummary(db, s.setName, s.language, scope) ?? s)
      : { ...s, ownedCards: o.cards, ownedRarities: o.rarities }
  })
  // A set only flagged printings are left of isn't in the rollup at all.
  const listed = new Set(catalog.map((s) => `${s.language}|${s.setName}`))
  const extra = owned.filter((o) => o.flagged && !listed.has(`${o.language}|${o.set_name}`))
  if (extra.length === 0) return sets
  for (const o of extra) {
    const s = setSummary(db, o.set_name, o.language, scope)
    if (s) sets.push(s)
  }
  const rank = (s: SetSummary): string => `${s.language === 'en' ? 0 : 1}${s.language}`
  return sets.sort((a, b) => cmp(a.setName, b.setName) || cmp(rank(a), rank(b)))
}

/** Where listSetNames stores a game's set names. Bump with SETS_ROLLUP. */
export const setNamesRollupKey = (game: GameId): string => `setNames:${SETS_ROLLUP}:${game}`

/**
 * Every set of the scope's game by name, language and code, from the catalog alone: what labels a
 * set name in the Collection and Browse filters, a small part of the Sets list (Yu-Gi-Oh!'s is
 * 2 MB). `known` is the catalog's Sets list when the caller already has it.
 */
export function listSetNames(
  db: SqlDb,
  scope: Scope = LOCAL,
  known?: SetSummary[]
): SetNameEntry[] {
  const game = scopeGame(db, scope)
  return catalogRollup(db, setNamesRollupKey(game), game, () =>
    (known ?? catalogRollup(db, setsRollupKey(game), game, () => catalogSets(db, scope))).map(
      (s) => ({ language: s.language, setName: s.setName, setCode: s.setCode })
    )
  )
}

interface PrintingDbRow {
  id: number
  card_id: number
  set_code: string
  set_rarity: string
  set_rarity_code: string
  language: string
  name: string
  type: string
  image_id: number | null
  set_price: number | null
  card_price: number | null
  atk: number | null
  def: number | null
  level: number | null
  card_rarity: string | null
  hp: number | null
  card_types: string | null
  card_stage: string | null
}

interface EntryDbRow {
  id: number
  printing_id: number
  quantity: number
  updated_at: string
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** Most recently updated entry (ties: highest id). */
function latest(entries: EntryDbRow[]): number | null {
  let best: EntryDbRow | null = null
  for (const e of entries) {
    if (
      !best ||
      e.updated_at > best.updated_at ||
      (e.updated_at === best.updated_at && e.id > best.id)
    )
      best = e
  }
  return best?.id ?? null
}

/**
 * A checklist printing's own price. English: TCGplayer market, then eBay, then YGOPRODeck's set price
 * (stale on thin markets, so last, as in entryPrice). Other
 * European languages: their eBay price (intl_prices), else the English twin's market price as an estimate.
 * Asian languages: only their eBay price, never the English card's TCGplayer price, which is a different
 * product (an OCG Prismatic Secret is not a $0.16 TCG common); unpriced stays null.
 */
export const printingPrice = (scope: Scope): string =>
  `CASE WHEN ${isMarketOnly} THEN ${MARKET_ONLY_PRICE} WHEN p.language = 'en' THEN COALESCE(p.market_price, ip.price, p.set_price) ELSE COALESCE(ip.price, ${twinPrice(scope)}) END`

/** The dearest printing price among the rows; null when none has one. */
function maxPrice(rows: PrintingDbRow[]): number | null {
  const prices = rows.map((r) => r.set_price).filter((v): v is number => v !== null && v > 0)
  return prices.length > 0 ? Math.max(...prices) : null
}

const sum = (entries: EntryDbRow[]): number => entries.reduce((n, e) => n + e.quantity, 0)

/** `imageId` when it is one of the card's images, else null (also for a null `imageId`). */
function cardImage(db: SqlDb, imageId: number | null, cardId: number, scope: Scope): number | null {
  if (imageId === null) return null
  const row = db
    .prepare(
      `SELECT image_id FROM card_images WHERE image_id = ? AND card_id = ? AND +game = ${scope.game}`
    )
    .get(imageId, cardId) as { image_id: number } | undefined
  return row?.image_id ?? null
}

/** Checklist cards of a set, optionally limited to one card, sorted by number (nulls last) then name. */
function checklistCards(
  db: SqlDb,
  setName: string,
  language: Language,
  cardId: number | undefined,
  scope: Scope
): ChecklistCard[] {
  const cardFilter = cardId === undefined ? '' : ' AND p.card_id = ?'
  const params = cardId === undefined ? [language, setName] : [language, setName, cardId]
  const game = scopeGame(db, scope)
  const pkm = game === 'pkm'
  const mtg = game === 'mtg'
  const printings = db
    .prepare(
      `SELECT p.id, p.card_id, p.set_code, ${RARITY_LABEL} AS set_rarity, p.set_rarity_code, p.language, c.name, c.type,
              ${printingPrice(scope)} AS set_price,
              CASE WHEN p.language = 'en' THEN c.tcgplayer_price END AS card_price,
              c.atk, c.def, COALESCE(c.level, c.linkval) AS level,
              (SELECT i.image_id FROM card_images i WHERE i.card_id = c.id AND +i.game = ${scope.game}
               ORDER BY i.sort_order, i.image_id LIMIT 1) AS image_id,
              pc.rarity AS card_rarity, pc.hp, pc.types AS card_types, pc.stage AS card_stage
       FROM card_printings p JOIN cards c ON c.id = p.card_id AND +c.game = ${scope.game}
       LEFT JOIN intl_prices ip ON ip.printing_id = p.id AND ${scope.ebayPrices}
       LEFT JOIN pokemon_cards pc ON pc.card_id = p.card_id AND ${scope.game} = 'pkm'
       WHERE +p.game = ${scope.game} AND p.contributed = 0 AND ${shownPrinting(scope)} AND p.language = ? AND p.set_name = ?${cardFilter}`
    )
    .all(...params) as PrintingDbRow[]
  const entries = db
    .prepare(
      `SELECT e.id, e.printing_id, e.quantity, e.updated_at
       FROM collection_entries e JOIN card_printings p ON p.id = e.printing_id AND +p.game = ${scope.game}
       WHERE ${scope.where('e')} AND p.language = ? AND p.set_name = ?${cardFilter}`
    )
    .all(...params) as EntryDbRow[]

  const entriesByPrinting = new Map<number, EntryDbRow[]>()
  for (const e of entries) {
    const list = entriesByPrinting.get(e.printing_id) ?? []
    list.push(e)
    entriesByPrinting.set(e.printing_id, list)
  }
  const byCard = new Map<number, PrintingDbRow[]>()
  for (const p of printings) {
    const list = byCard.get(p.card_id) ?? []
    list.push(p)
    byCard.set(p.card_id, list)
  }

  const cards: ChecklistCard[] = []
  for (const [id, rows] of byCard) {
    // Magic: one entry per version (rarity and code), as VERSION_KEY counts them.
    const byRarity = new Map<string, PrintingDbRow[]>()
    for (const p of rows) {
      const key = mtg ? `${p.set_rarity}|${p.set_code}` : p.set_rarity
      const list = byRarity.get(key) ?? []
      list.push(p)
      byRarity.set(key, list)
    }
    const rarities: ChecklistRarity[] = [...byRarity]
      .sort(
        ([a, pa], [b, pb]) =>
          cmp(pa[0].set_rarity, pb[0].set_rarity) ||
          (setNumber(pa[0].set_code).number ?? 0) - (setNumber(pb[0].set_code).number ?? 0) ||
          cmp(a, b)
      )
      .map(([key, ps]) => {
        const rarity = ps[0].set_rarity
        const codes = ps
          .map((p) => {
            const art = cardImage(db, printingArtImageId({ ...p, contributed: 0 }), id, scope)
            return {
              printingId: p.id,
              setCode: p.set_code,
              owned: sum(entriesByPrinting.get(p.id) ?? []),
              ...(art !== null ? { imageId: art } : {})
            }
          })
          .sort((a, b) => cmp(a.setCode, b.setCode))
        const rarityEntries = ps.flatMap((p) => entriesByPrinting.get(p.id) ?? [])
        const version = mtg ? setNumber(ps[0].set_code) : null
        return {
          rarity,
          ...(version ? { key, number: version.number, numberLabel: version.label } : {}),
          owned: sum(rarityEntries),
          price: maxPrice(ps),
          codes,
          defaultPrintingId: codes[pickDefaultCode(codes)].printingId,
          entryId: latest(rarityEntries)
        }
      })

    let lowest: { number: number | null; label: string } = { number: null, label: '' }
    for (const p of rows) {
      const n = setNumber(p.set_code)
      if (n.number !== null && (lowest.number === null || n.number < lowest.number)) lowest = n
    }
    const cardEntries = rows.flatMap((p) => entriesByPrinting.get(p.id) ?? [])
    // One Piece: the art of the card's first version in the set, by label (the base L before
    // L (Alternate Art)), when the card has that image; else its base image. The rows here are
    // never contributed.
    const first = [...rows].sort(
      (a, b) => cmp(a.set_rarity, b.set_rarity) || cmp(a.set_code, b.set_code)
    )[0]
    const art = cardImage(db, printingArtImageId({ ...first, contributed: 0 }), id, scope)
    cards.push({
      cardId: id,
      name: rows[0].name,
      type: rows[0].type,
      number: lowest.number,
      numberLabel: lowest.label,
      imageId: art ?? rows[0].image_id ?? 0,
      owned: sum(cardEntries),
      entryId: latest(cardEntries),
      rarities,
      price: maxPrice(rows) ?? rows[0].card_price,
      atk: rows[0].atk,
      def: rows[0].def,
      level: rows[0].level,
      // Pokémon only: the card's own rarity, apart from its finishes in `rarities`.
      ...(pkm
        ? {
            cardRarity: rows[0].card_rarity,
            hp: rows[0].hp,
            pokemonTypes: parseTypes(rows[0].card_types),
            pokemonStage: rows[0].card_stage
          }
        : {})
    })
  }
  return cards.sort((a, b) => {
    if (a.number !== b.number) {
      if (a.number === null) return 1
      if (b.number === null) return -1
      return a.number - b.number
    }
    return a.name.localeCompare(b.name)
  })
}

/** The set's summary and checklist; null when no printing has that set_name in that language. */
export function getChecklist(
  db: SqlDb,
  setName: string,
  language: Language,
  scope: Scope = LOCAL
): SetChecklist | null {
  const set = setSummary(db, setName, language, scope)
  return set ? { set, cards: checklistCards(db, setName, language, undefined, scope) } : null
}

/**
 * Adds one copy of a printing (original art; a One Piece version its own art) or removes one
 * (an entry with that art first, else the most recently updated). Removing with no entry is a no-op.
 * Returns the printing's card as it now appears in the set's checklist.
 */
export function adjustPrinting(
  db: SqlDb,
  setName: string,
  language: Language,
  printingId: number,
  delta: 1 | -1,
  now = new Date(),
  scope: Scope = LOCAL
): ChecklistCard {
  if (delta !== 1 && delta !== -1) throw new CollectionError('Adjustment must be +1 or -1')
  return db.transaction(() => {
    const p = db
      .prepare(
        `SELECT card_id, set_name, language, set_rarity_code, contributed FROM card_printings
         WHERE id = ? AND +game = ${scope.game}`
      )
      .get(printingId) as
      | {
          card_id: number
          set_name: string
          language: Language
          set_rarity_code: string
          contributed: number
        }
      | undefined
    if (!p || p.set_name !== setName || p.language !== language)
      throw new CollectionError(`Printing ${printingId} is not in ${setName} (${language})`)
    // One Piece: the printing's own art, when the card has that image; else the original art.
    const own = cardImage(db, printingArtImageId(p), p.card_id, scope)
    const image =
      own !== null
        ? { image_id: own }
        : (db
            .prepare(
              `SELECT image_id FROM card_images WHERE card_id = ? AND +game = ${scope.game}
               ORDER BY sort_order, image_id LIMIT 1`
            )
            .get(p.card_id) as { image_id: number } | undefined)

    if (delta === 1) {
      if (!image) throw new CollectionError('The card has no image')
      addEntry(db, { printingId, imageId: image.image_id, quantity: 1 }, now, scope)
    } else {
      const entry = db
        .prepare(
          `SELECT id, quantity, image_id AS imageId FROM collection_entries WHERE printing_id = ? AND ${scope.where('collection_entries')}
           ORDER BY image_id = ? DESC, updated_at DESC, id DESC LIMIT 1`
        )
        .get(printingId, image?.image_id ?? null) as
        { id: number; quantity: number; imageId: number } | undefined
      if (entry && entry.quantity > 1) {
        db.prepare(
          `UPDATE collection_entries SET quantity = quantity - 1, updated_at = ?, ${scope.touch} WHERE id = ?`
        ).run(now.toISOString(), entry.id)
      } else if (entry) {
        scope.deleteEntry(db, entry.id, now.toISOString())
      }
      if (entry) trimToOwned(db, printingId, entry.imageId, null, now, scope)
    }
    return checklistCards(db, setName, language, p.card_id, scope)[0]
  })()
}
