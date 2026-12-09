import type { SqlDb } from '../db/sql'
import { RARITY_LABEL } from '../db/schema'
import type {
  CardDetail,
  CardImage,
  CardRow,
  CardSearchResult,
  MagicFacts,
  OnePieceFacts,
  PokemonFacts,
  Printing,
  RushFacts
} from '../../shared/types'
import { byGame, gameOfId, mtgImageId, type GameId } from '../../shared/games'
import { MAGIC_LANGUAGE_COUNT, magicNameSearchKey } from '../../shared/games/magic'
import { opPrintingImageId } from '../../shared/games/onePiece'
import { rushPrintingImageId } from '../../shared/games/rush'
import { isLanguage, LANGUAGES } from '../../shared/languages'
import { setPrice } from './priceRule'
import { shownPrinting } from './shownPrinting'
import { LOCAL, scopeGame, type Scope } from './scope'
import { pokemonNamedNumber, pokemonNumberMatch } from './pkmFilters'
import { buildFtsQuery } from './fts'
import { matchTerms } from './searchTerms'
import { spellsName, termIds, termNarrowing } from './queryPrintings'
import { fieldSearch } from './queryFields'
import { termWords } from '../../shared/search/terms'
import { nearNameWords } from './nearNames'

export { buildFtsQuery }

export interface CardDbRow {
  id: number
  name: string
  type: string
  frame_type: string
  race: string
  attribute: string | null
  level: number | null
  linkval: number | null
  atk: number | null
  def: number | null
  archetype: string | null
  desc: string
  tcgplayer_price: number | null
  /** Set when the query LEFT JOINs pokemon_cards as `pc` (see POKEMON_COLS); null on Yu-Gi-Oh! rows. */
  pk_category?: string | null
  pk_hp?: number | null
  pk_types?: string | null
  pk_stage?: string | null
  pk_rarity?: string | null
  pk_illustrator?: string | null
  pk_local_name?: string | null
  /** Set when the query reads onepiece_cards as `oc` (see gameFactsRead); absent on the other games. */
  op_number?: string | null
  op_card_type?: string | null
  op_colors?: string | null
  op_cost?: number | null
  op_life?: number | null
  op_power?: number | null
  op_counter?: number | null
  op_attribute?: string | null
  op_traits?: string | null
  op_block_icon?: number | null
  /** Set when the query reads mtg_cards as `mc` (see gameFactsRead); absent on the other games. */
  mtg_oracle_id?: string | null
  mtg_type_line?: string | null
  mtg_types?: string | null
  mtg_mana_cost?: string | null
  mtg_mana_value?: number | null
  mtg_colors?: string | null
  mtg_oracle_text?: string | null
  mtg_power?: string | null
  mtg_toughness?: string | null
  mtg_loyalty?: string | null
  mtg_defense?: string | null
  mtg_artist?: string | null
  mtg_local_name?: string | null
  mtg_color_identity?: string | null
  mtg_layout?: string | null
  /** Set when the query reads rush_cards as `rc` (see gameFactsRead); absent on the other games. */
  rush_page_id?: number | null
  rush_card_type?: string | null
  rush_attribute?: string | null
  rush_types?: string | null
  rush_level?: number | null
  rush_atk?: number | null
  rush_def?: number | null
  rush_maximum_atk?: number | null
  rush_legend?: number | null
  rush_requirement?: string | null
  rush_effect?: string | null
  rush_ja_name?: string | null
  rush_archseries?: string | null
}

/** The pokemon_cards columns rowToCard reads, from a `LEFT JOIN pokemon_cards pc ON pc.card_id = c.id`. */
export const POKEMON_COLS = `pc.category AS pk_category, pc.hp AS pk_hp, pc.types AS pk_types, pc.stage AS pk_stage,
  pc.rarity AS pk_rarity, pc.illustrator AS pk_illustrator, pc.local_name AS pk_local_name`

/** The onepiece_cards columns rowToCard reads, from a `LEFT JOIN onepiece_cards oc ON oc.card_id = c.id`. */
export const ONEPIECE_COLS = `oc.number AS op_number, oc.card_type AS op_card_type, oc.colors AS op_colors,
  oc.cost AS op_cost, oc.life AS op_life, oc.power AS op_power, oc.counter AS op_counter,
  oc.attribute AS op_attribute, oc.traits AS op_traits, oc.block_icon AS op_block_icon`

/** The rush_cards columns rowToCard reads, from a `LEFT JOIN rush_cards rc ON rc.card_id = c.id`. */
export const RUSH_COLS = `rc.page_id AS rush_page_id, rc.card_type AS rush_card_type, rc.attribute AS rush_attribute,
  rc.types AS rush_types, rc.level AS rush_level, rc.atk AS rush_atk, rc.def AS rush_def,
  rc.maximum_atk AS rush_maximum_atk, rc.legend AS rush_legend, rc.requirement AS rush_requirement,
  rc.effect AS rush_effect, rc.ja_name AS rush_ja_name, rc.archseries AS rush_archseries`

const NO_ONEPIECE = { cols: '', join: '' }

/** The mtg_cards columns rowToCard reads, from a `LEFT JOIN mtg_cards mc ON mc.card_id = c.id`. */
export const MTG_COLS = `mc.oracle_id AS mtg_oracle_id, mc.type_line AS mtg_type_line, mc.types AS mtg_types,
  mc.mana_cost AS mtg_mana_cost, mc.mana_value AS mtg_mana_value, mc.colors AS mtg_colors,
  mc.oracle_text AS mtg_oracle_text, mc.power AS mtg_power, mc.toughness AS mtg_toughness,
  mc.loyalty AS mtg_loyalty, mc.defense AS mtg_defense, mc.local_name AS mtg_local_name,
  mc.color_identity AS mtg_color_identity, mc.layout AS mtg_layout`

/**
 * What a card query adds to read a game's own facts: `, ONEPIECE_COLS` (One Piece) or `, MTG_COLS`
 * (Magic) after its last column, and the matching join after the join of `c`. Nothing on the
 * other games, so their reads skip the join.
 */
export const gameFactsRead = (game: GameId): { cols: string; join: string } =>
  byGame(game, {
    ygo: NO_ONEPIECE,
    pkm: NO_ONEPIECE,
    op: { cols: `, ${ONEPIECE_COLS}`, join: 'LEFT JOIN onepiece_cards oc ON oc.card_id = c.id' },
    mtg: { cols: `, ${MTG_COLS}`, join: 'LEFT JOIN mtg_cards mc ON mc.card_id = c.id' },
    rush: { cols: `, ${RUSH_COLS}`, join: 'LEFT JOIN rush_cards rc ON rc.card_id = c.id' }
  })

export function parseTypes(json: string | null | undefined): string[] {
  try {
    const v: unknown = JSON.parse(json ?? '[]')
    return Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string') : []
  } catch {
    return []
  }
}

function pokemonFacts(row: CardDbRow): PokemonFacts | undefined {
  if (row.pk_category === null || row.pk_category === undefined) return undefined
  return {
    category: row.pk_category,
    hp: row.pk_hp ?? null,
    types: parseTypes(row.pk_types),
    stage: row.pk_stage ?? null,
    rarity: row.pk_rarity ?? null,
    illustrator: row.pk_illustrator ?? null,
    localName: row.pk_local_name ?? null
  }
}

function onePieceFacts(row: CardDbRow): OnePieceFacts | undefined {
  if (row.op_number === null || row.op_number === undefined) return undefined
  return {
    cardType: row.op_card_type ?? '',
    colors: parseTypes(row.op_colors),
    cost: row.op_cost ?? null,
    life: row.op_life ?? null,
    power: row.op_power ?? null,
    counter: row.op_counter ?? null,
    attribute: parseTypes(row.op_attribute),
    traits: parseTypes(row.op_traits),
    blockIcon: row.op_block_icon ?? null,
    number: row.op_number
  }
}

function magicFacts(row: CardDbRow): MagicFacts | undefined {
  if (row.mtg_oracle_id === null || row.mtg_oracle_id === undefined) return undefined
  return {
    typeLine: row.mtg_type_line ?? '',
    types: parseTypes(row.mtg_types),
    manaCost: row.mtg_mana_cost ?? null,
    manaValue: row.mtg_mana_value ?? null,
    colors: parseTypes(row.mtg_colors),
    oracleText: row.mtg_oracle_text ?? null,
    power: row.mtg_power ?? null,
    toughness: row.mtg_toughness ?? null,
    loyalty: row.mtg_loyalty ?? null,
    defense: row.mtg_defense ?? null,
    localName: row.mtg_local_name ?? null,
    colorIdentity: parseTypes(row.mtg_color_identity),
    layout: row.mtg_layout ?? 'normal',
    // Only the details read fills the artist (see getCardDetail); list rows leave it out.
    ...(row.mtg_artist !== undefined ? { artist: row.mtg_artist } : {})
  }
}

function rushFacts(row: CardDbRow): RushFacts | undefined {
  if (row.rush_page_id === null || row.rush_page_id === undefined) return undefined
  return {
    cardType: row.rush_card_type ?? '',
    attribute: row.rush_attribute ?? null,
    types: parseTypes(row.rush_types),
    level: row.rush_level ?? null,
    atk: row.rush_atk ?? null,
    def: row.rush_def ?? null,
    maximumAtk: row.rush_maximum_atk ?? null,
    legend: row.rush_legend === 1,
    requirement: row.rush_requirement ?? null,
    effect: row.rush_effect ?? null,
    jaName: row.rush_ja_name ?? null,
    archseries: parseTypes(row.rush_archseries)
  }
}

export interface PrintingDbRow {
  id: number
  card_id: number
  set_name: string
  set_code: string
  set_rarity: string
  set_rarity_code: string
  set_price: number | null
  /** The TCGplayer market price, when known; absent from queries that don't select it. */
  market_price?: number | null
  missing_from_api: number
  language: string
  /** Absent from queries that don't select it. */
  pkey?: string
  /** 1 for a client-contributed printing; absent from queries that don't select it. */
  contributed?: number
  /** The set's release date; absent from queries that don't select it. */
  release_date?: string | null
  /** The TCGplayer product id; absent from queries that don't select it. */
  tcg_product_id?: number | null
}

/**
 * A printing's own art image: a One Piece version's from its Bandai id, a Magic printing's from its
 * Scryfall id (its `set_rarity_code`). Null for other games, for a Magic printing without a Scryfall
 * id, and for a contributed printing, whose `set_rarity_code` is client-chosen and so never names art.
 */
export function printingArtImageId(
  row: Pick<PrintingDbRow, 'card_id' | 'language' | 'set_rarity_code' | 'contributed'>
): number | null {
  if (row.contributed === 1) return null
  const game = gameOfId(row.card_id)
  if (game === 'op') return opPrintingImageId(row.language, row.set_rarity_code ?? '')
  if (game === 'mtg') return row.set_rarity_code ? mtgImageId(row.set_rarity_code) : null
  if (game === 'rush') return row.set_rarity_code ? rushPrintingImageId(row.set_rarity_code) : null
  return null
}

export function rowToCard(row: CardDbRow): CardRow {
  const pokemon = pokemonFacts(row)
  const onePiece = onePieceFacts(row)
  const magic = magicFacts(row)
  const rush = rushFacts(row)
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    frameType: row.frame_type,
    race: row.race,
    attribute: row.attribute,
    level: row.level,
    linkval: row.linkval,
    atk: row.atk,
    def: row.def,
    archetype: row.archetype,
    desc: row.desc,
    tcgplayerPrice: row.tcgplayer_price,
    ...(pokemon ? { pokemon } : {}),
    ...(onePiece ? { onePiece } : {}),
    ...(magic ? { magic } : {}),
    ...(rush ? { rush } : {})
  }
}

export function rowToPrinting(row: PrintingDbRow): Printing {
  const artImageId = printingArtImageId(row)
  return {
    id: row.id,
    cardId: row.card_id,
    setName: row.set_name,
    setCode: row.set_code,
    setRarity: row.set_rarity,
    setRarityCode: row.set_rarity_code,
    setPrice: row.market_price ?? row.set_price,
    missingFromApi: row.missing_from_api === 1,
    language: isLanguage(row.language) ? row.language : 'en',
    ...(row.pkey ? { pkey: row.pkey } : {}),
    ...(row.release_date ? { releaseDate: row.release_date } : {}),
    ...(row.tcg_product_id != null ? { tcgProductId: row.tcg_product_id } : {}),
    ...(artImageId !== null ? { artImageId } : {})
  }
}

/** How many of a name search's best matches are put in date order. */
const NAME_POOL = 300

export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`)

/** At most this many version rows per matched term; all term rows together take at most half. */
const TERM_ROWS = 10

/**
 * Cards and versions a search finds: versions an approved term names first (narrowed by any set,
 * rarity, code or number words beside it), then the name search's card rows exactly as they have
 * always been, then versions the query's field words name ("trainer gallery charizard"). A version
 * row is a card row with `printingId` set; it never stands in for a card row. All within `limit`.
 */
export function searchCards(
  db: SqlDb,
  q: string,
  limit = 20,
  scope: Scope = LOCAL
): CardSearchResult[] {
  const text = q.trim()
  if (!text) return []
  const mtg = scopeGame(db, scope) === 'mtg'
  const versionIds = new Set<number>()
  const take = (ids: number[], room: number): number[] => {
    const out: number[] = []
    for (const id of ids) {
      if (out.length >= room) break
      if (versionIds.has(id)) continue
      versionIds.add(id)
      out.push(id)
    }
    return out
  }

  const { matches, rest } = matchTerms(db, scope, text)
  const termRows: CardSearchResult[] = []
  if (matches.length > 0) {
    // Field words beside the term narrow it; with none, the leftover words narrow it by name.
    const narrow = termNarrowing(db, scope, rest)
    const termRoom = Math.ceil(limit / 2)
    for (const m of matches) {
      const room = Math.min(TERM_ROWS, termRoom - termRows.length)
      if (room <= 0) break
      const ids = termIds(db, scope, m.term, narrow, room + versionIds.size)
      termRows.push(...versionRows(db, take(ids, room), scope, m.term.phrase))
    }
  }

  const cardRows = capRows(searchCardRows(db, text, limit, scope), limit - termRows.length, mtg)
  const used = termRows.length + (mtg ? new Set(cardRows.map((r) => r.name)).size : cardRows.length)
  let fieldRows: CardSearchResult[] = []
  const words = termWords(text)
  // A card row already spelling the whole query ("dark magician") is what was meant: no field rows.
  if (used < limit && !cardRows.some((r) => spellsName(words, r.name))) {
    const room = limit - used
    const hit = fieldSearch(db, scope, words, room + versionIds.size)
    if (hit) fieldRows = versionRows(db, take(hit.ids, room), scope)
  }
  const found = [...termRows, ...cardRows, ...fieldRows]
  return found.length > 0 ? found : nearMissRows(db, text, limit, scope)
}

/** Nothing matched: retry with each unknown name word swapped for its closest spelling. */
function nearMissRows(db: SqlDb, text: string, limit: number, scope: Scope): CardSearchResult[] {
  const words = termWords(text)
  const near = words.map((w) => nearNameWords(db, w, 1)[0])
  if (near.every((n) => n === undefined)) return []
  const fixed = words.map((w, i) => near[i] ?? w).join(' ')
  return capRows(
    searchCardRows(db, fixed, limit, scope),
    limit,
    scopeGame(db, scope) === 'mtg'
  ).map((r) => ({ ...r, nearMiss: fixed }))
}

/** The first `room` rows, or for Magic the rows of the first `room` names (its limit counts names). */
function capRows(rows: CardSearchResult[], room: number, mtg: boolean): CardSearchResult[] {
  if (room <= 0) return []
  if (!mtg) return rows.slice(0, room)
  const names = new Set<string>()
  return rows.filter((r) => {
    if (!names.has(r.name) && names.size >= room) return false
    names.add(r.name)
    return true
  })
}

/** One row per printing, in `ids` order; a printing the card panel doesn't list is left out. */
function versionRows(db: SqlDb, ids: number[], scope: Scope, term?: string): CardSearchResult[] {
  if (ids.length === 0) return []
  const rows = db
    .prepare(
      `SELECT p.id, p.card_id, p.language, p.set_name, p.set_code, ${RARITY_LABEL} AS set_rarity,
              p.set_rarity_code, p.contributed, c.name, c.type,
              COALESCE((SELECT image_id FROM card_images WHERE card_id = c.id AND +game = ${scope.game} AND sort_order = 0), c.id) AS default_image_id
       FROM card_printings p JOIN cards c ON c.id = p.card_id AND +c.game = ${scope.game}
       WHERE p.id IN (SELECT value FROM json_each(?)) AND +p.game = ${scope.game} AND ${shownPrinting(scope)}`
    )
    .all(JSON.stringify(ids)) as (Pick<
    PrintingDbRow,
    | 'id'
    | 'card_id'
    | 'language'
    | 'set_name'
    | 'set_code'
    | 'set_rarity'
    | 'set_rarity_code'
    | 'contributed'
  > & { name: string; type: string; default_image_id: number })[]
  const byId = new Map(rows.map((r) => [r.id, r]))
  return ids.flatMap((id) => {
    const r = byId.get(id)
    if (!r) return []
    return [
      {
        id: r.card_id,
        name: r.name,
        type: r.type,
        defaultImageId: r.default_image_id,
        matchedSetCode: r.set_code,
        printingId: r.id,
        setName: r.set_name,
        setCode: r.set_code,
        rarity: r.set_rarity,
        // The art the card panel shows for this printing: its own, else the card's first.
        imageId: printingArtImageId(r) ?? r.default_image_id,
        ...(term ? { term } : {})
      }
    ]
  })
}

/** The name search: cards whose name, number or set code matches, newest first. */
function searchCardRows(db: SqlDb, text: string, limit: number, scope: Scope): CardSearchResult[] {
  const mtg = scopeGame(db, scope) === 'mtg'
  // Every language of a Magic card is its own card under the English name, so Magic's limit counts
  // names: each query fetches enough rows for that many names in every language, and a name already
  // listed takes its other languages past the limit.
  const rowLimit = mtg ? limit * MAGIC_LANGUAGE_COUNT : limit
  const results: CardSearchResult[] = []
  const seen = new Set<number>()
  const names = new Set<string>()
  const push = (r: CardSearchResult): void => {
    if (seen.has(r.id)) return
    if (mtg ? !names.has(r.name) && names.size >= limit : results.length >= limit) return
    seen.add(r.id)
    names.add(r.name)
    results.push(r)
  }
  const defaultImage = `COALESCE((SELECT image_id FROM card_images WHERE card_id = c.id AND +game = ${scope.game} AND sort_order = 0), c.id)`

  const pkm = scopeGame(db, scope) === 'pkm'
  const pkmNumber = pkm ? pokemonNumberMatch(text, 'p.set_code') : null
  if (pkmNumber) {
    // A card number (45, 045, 45/193): only printings' numbers match, never names.
    const rows = db
      .prepare(
        `SELECT c.id, c.name, c.type, ${defaultImage} AS default_image_id, p.set_code AS matched
         FROM card_printings p JOIN cards c ON c.id = p.card_id AND +c.game = ${scope.game}
         WHERE +p.game = ${scope.game} AND p.contributed = 0 AND ${pkmNumber.sql}
         ORDER BY c.name, p.set_code, p.id LIMIT ?`
      )
      .all(...pkmNumber.params, rowLimit) as DbHit[]
    rows.forEach((r) => push(toResult(r)))
    return results
  }

  // A name or set code and a number ("Victini 102", "MEP 102"): one of a name's many printings.
  const named = pkm ? pokemonNamedNumber(text, 'p.set_code', 'p.card_id') : null
  if (named) {
    const rows = db
      .prepare(
        `SELECT c.id, c.name, c.type, ${defaultImage} AS default_image_id, p.set_code AS matched
         FROM card_printings p JOIN cards c ON c.id = p.card_id AND +c.game = ${scope.game}
         WHERE +p.game = ${scope.game} AND p.contributed = 0 AND ${named.sql}
         ORDER BY c.name, p.set_code, p.id LIMIT ?`
      )
      .all(...named.params, rowLimit) as DbHit[]
    rows.forEach((r) => push(toResult(r)))
  }

  if (text.includes('-') && !/\s/.test(text)) {
    const rows = db
      .prepare(
        `SELECT c.id, c.name, c.type, ${defaultImage} AS default_image_id, p.set_code AS matched
         FROM card_printings p JOIN cards c ON c.id = p.card_id AND +c.game = ${scope.game}
         WHERE +p.game = ${scope.game} AND p.contributed = 0 AND p.set_code LIKE ? ESCAPE '\\'
         ORDER BY p.set_code, p.id LIMIT ?`
      )
      .all(`${escapeLike(text)}%`, rowLimit) as DbHit[]
    rows.forEach((r) => push(toResult(r)))
  }

  const fts = buildFtsQuery(text)
  if (fts) {
    // Newest first: an exact name leads, then by the card's latest printing's set date (undated
    // last), then by relevance. Only the NAME_POOL best matches are dated, so a broad word stays cheap.
    const rows = db
      .prepare(
        `SELECT c.id, c.name, c.type, ${defaultImage} AS default_image_id, NULL AS matched,
           (SELECT MAX(COALESCE(s.tcg_date, es.tcg_date)) FROM card_printings p
            JOIN sets s ON s.game = p.game AND s.language = p.language AND s.set_name = p.set_name
            LEFT JOIN sets es ON es.game = s.game AND es.language = 'en' AND es.set_name = s.set_name
            WHERE p.card_id = c.id AND +p.game = ${scope.game} AND p.contributed = 0) AS newest
         FROM (SELECT cards_fts.rowid AS id, bm25(cards_fts) AS rank FROM cards_fts
               JOIN cards c0 ON c0.id = cards_fts.rowid
               WHERE cards_fts MATCH ? AND +c0.game = ${scope.game} ORDER BY rank LIMIT ${mtg ? NAME_POOL * MAGIC_LANGUAGE_COUNT : NAME_POOL}) f
         JOIN cards c ON c.id = f.id
         ORDER BY (c.name = ? COLLATE NOCASE) DESC, newest IS NULL, newest DESC, f.rank, c.name LIMIT ?`
      )
      .all(fts, text, rowLimit) as DbHit[]
    rows.forEach((r) => push(toResult(r)))
  }
  const localNames = byGame<{ table: string; col: string; text: string } | null>(
    scopeGame(db, scope),
    {
      ygo: null,
      pkm: { table: 'pokemon_cards', col: 'local_name', text },
      op: null,
      // Magic matches a lowercased copy: SQLite folds ASCII case only (magicNameSearchKey).
      mtg: { table: 'mtg_cards', col: 'local_name_search', text: magicNameSearchKey(text) },
      // Rush's Japanese name is a plain substring match.
      rush: { table: 'rush_cards', col: 'ja_name', text }
    }
  )
  if (localNames) {
    // A card's printed (local) name: Pokémon's Japanese name, a Magic printing's own language's.
    const rows = db
      .prepare(
        `SELECT c.id, c.name, c.type, ${defaultImage} AS default_image_id, NULL AS matched
         FROM ${localNames.table} lc JOIN cards c ON c.id = lc.card_id AND +c.game = ${scope.game}
         WHERE lc.${localNames.col} LIKE ? ESCAPE '\\' ORDER BY c.name LIMIT ?`
      )
      .all(`%${escapeLike(localNames.text)}%`, rowLimit) as DbHit[]
    rows.forEach((r) => push(toResult(r)))
  }
  return mtg ? withMagicLanguages(db, results) : results
}

const LANGUAGE_ORDER = new Map<string, number>(LANGUAGES.map((l, i) => [l.code, i]))

/**
 * Every language of a Magic card is its own card under the English name, so a name search finds
 * them all at once: each gets its language and printed name, and same-named cards sit together
 * where the first of them was found, English first, then in the language list's order.
 */
function withMagicLanguages(db: SqlDb, results: CardSearchResult[]): CardSearchResult[] {
  if (results.length === 0) return results
  const rows = db
    .prepare(
      `SELECT card_id, lang, local_name FROM mtg_cards WHERE card_id IN (${results.map(() => '?').join(',')})`
    )
    .all(...results.map((r) => r.id)) as {
    card_id: number
    lang: string
    local_name: string | null
  }[]
  const facts = new Map(rows.map((r) => [r.card_id, r]))
  const labelled = results.map((r): CardSearchResult => {
    const f = facts.get(r.id)
    if (!f || !isLanguage(f.lang)) return r
    return { ...r, language: f.lang, ...(f.local_name ? { localName: f.local_name } : {}) }
  })
  const firstAt = new Map<string, number>()
  labelled.forEach((r, i) => {
    if (!firstAt.has(r.name)) firstAt.set(r.name, i)
  })
  const langAt = (r: CardSearchResult): number =>
    r.language === undefined ? -1 : (LANGUAGE_ORDER.get(r.language) ?? LANGUAGES.length)
  return labelled
    .map((r, i) => ({ r, i }))
    .sort(
      (a, b) =>
        firstAt.get(a.r.name)! - firstAt.get(b.r.name)! || langAt(a.r) - langAt(b.r) || a.i - b.i
    )
    .map(({ r }) => r)
}

interface DbHit {
  id: number
  name: string
  type: string
  default_image_id: number
  matched: string | null
}

const toResult = (r: DbHit): CardSearchResult => ({
  id: r.id,
  name: r.name,
  type: r.type,
  defaultImageId: r.default_image_id,
  matchedSetCode: r.matched
})

/**
 * `[image id, the image id it shows]` of each card linked by `column`, only to `language`'s cards if
 * given. Art of its own wins.
 *
 * CROSS JOIN pins the loop order to start from the linked Pokémon cards: left to plain JOINs, SQLite
 * planned it from all of card_images (mostly Magic's), 66–82 ms on a full catalog against 4–22 ms.
 */
function artLinks(
  db: SqlDb,
  column: 'art_twin_id' | 'traditional_twin_id',
  language?: string
): [number, number][] {
  const rows = db
    .prepare(
      `SELECT i.image_id AS own, t.image_id AS twin FROM pokemon_cards p
       CROSS JOIN card_images i ON i.card_id = p.card_id AND i.sort_order = 0
       CROSS JOIN card_images t ON t.card_id = p.${column} AND t.sort_order = 0
       ${language ? `CROSS JOIN pokemon_cards l ON l.card_id = p.${column} AND l.source_id LIKE ?` : ''}
       WHERE p.${column} IS NOT NULL AND p.image_url IS NULL`
    )
    .all(...(language ? [`${language}/%`] : [])) as { own: number; twin: number }[]
  return rows.map((r) => [r.own, r.twin])
}

/**
 * Each card showing a twin's art (`art_twin_id`): mostly an English card's, of the same rules. Art
 * of its own wins even if a link is left over. Not scoped to a game or an owner: it is the
 * catalog's, and only ids. Older web pages read this over the portal and label all of it English,
 * so it never holds Traditional art; a set printed from a Japanese one links its Japanese prints,
 * which japaneseArt names (an older app calls that the right picture "English art").
 */
export function borrowedArt(db: SqlDb): [number, number][] {
  return artLinks(db, 'art_twin_id')
}

/** The part of borrowedArt that is a Japanese card's art: the card's own print in Japanese. */
export function japaneseArt(db: SqlDb): [number, number][] {
  return artLinks(db, 'art_twin_id', 'ja')
}

/** As borrowedArt, for Traditional Chinese art, which a card shows ahead of its English twin. */
export function traditionalArt(db: SqlDb): [number, number][] {
  return artLinks(db, 'traditional_twin_id')
}

interface ImageDbRow {
  image_id: number
  card_id: number
  sort_order: number
  /** Selected for a Magic card only. */
  back_image_id?: number | null
}

export function getCardDetail(db: SqlDb, cardId: number, scope: Scope = LOCAL): CardDetail | null {
  const op = gameFactsRead(scopeGame(db, scope))
  const row = db
    .prepare(
      `SELECT c.*, ${POKEMON_COLS}${op.cols} FROM cards c LEFT JOIN pokemon_cards pc ON pc.card_id = c.id
       ${op.join} WHERE c.id = ? AND +c.game = ${scope.game}`
    )
    .get(cardId) as CardDbRow | undefined
  if (!row) return null
  if (row.mtg_oracle_id !== undefined && row.mtg_oracle_id !== null) {
    const artists = db
      .prepare(
        `SELECT DISTINCT mi.artist AS a FROM card_images ci JOIN mtg_images mi ON mi.image_id = ci.image_id
         WHERE ci.card_id = ? AND mi.artist IS NOT NULL AND mi.artist <> '' ORDER BY mi.artist`
      )
      .all(cardId) as { a: string }[]
    row.mtg_artist = artists.length ? artists.map((r) => r.a).join(', ') : null
  }
  const printings = (
    db
      .prepare(
        `SELECT p.id, p.card_id, p.set_name, p.set_code, ${RARITY_LABEL} AS set_rarity, p.set_rarity_code,
                ${setPrice(scope.ebayPrices)} AS set_price, p.market_price, p.missing_from_api, p.language, p.pkey,
                p.tcg_product_id, COALESCE(rs.tcg_date, res.tcg_date) AS release_date
         FROM card_printings p
         LEFT JOIN sets rs ON rs.game = p.game AND rs.language = p.language AND rs.set_name = p.set_name
         LEFT JOIN sets res ON res.game = p.game AND res.language = 'en' AND res.set_name = p.set_name
         WHERE p.card_id = ? AND +p.game = ${scope.game} AND p.contributed = 0 AND ${shownPrinting(scope)}
         ORDER BY p.set_code, p.id`
      )
      .all(cardId) as PrintingDbRow[]
  ).map(rowToPrinting)
  // A Magic image may have a back face (a two-faced card); no other game's image has one.
  const magic = gameOfId(cardId) === 'mtg'
  const images = (
    db
      .prepare(
        `SELECT ci.image_id, ci.card_id, ci.sort_order${magic ? ', mi.back_image_id' : ''}
         FROM card_images ci ${magic ? 'LEFT JOIN mtg_images mi ON mi.image_id = ci.image_id' : ''}
         WHERE ci.card_id = ? AND +ci.game = ${scope.game} ORDER BY ci.sort_order`
      )
      .all(cardId) as ImageDbRow[]
  ).map((i): CardImage => ({
    imageId: i.image_id,
    cardId: i.card_id,
    sortOrder: i.sort_order,
    ...(i.back_image_id != null ? { backImageId: i.back_image_id } : {})
  }))
  return { card: rowToCard(row), printings, images }
}
