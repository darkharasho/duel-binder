import type { SqlDb } from '../db/sql'
import { getMeta } from '../db/meta'
import { rarityRank } from '../../shared/scan/rarity'
import { bestNameMatch, normalizeName, type NameEntry } from '../../shared/scan/names'
import { LANGUAGES, type Language } from '../../shared/languages'
import { parsePrice } from '../../shared/pricing'
import type { ScanPrinting } from '../../shared/scan/types'
import type { CollectorNumber } from '../../shared/scan/collectorNumber'
import { gameOfId, mtgImageId } from '../../shared/games/ids'
import { opPrintingImageId } from '../../shared/games/onePiece'
import { rushPrintingImageId } from '../../shared/games/rush'
import { twinPrice } from './enTwin'
import { isMarketOnly, MARKET_ONLY_PRICE } from './priceRule'
import { LOCAL, type Scope } from './scope'
import { shownPrinting } from './shownPrinting'
import { lookRepresentative, mtgLookKey, type MagicLookRow } from '../../shared/scan/magicLook'

interface PrintingRow {
  printingId: number
  cardId: number
  name: string
  frameType: string
  setName: string
  setCode: string
  rarity: string
  variant: string | null
  language: Language
  rawPrice: number | null
  localName: string | null
  printedRarity: string | null
  /** card_printings.set_rarity_code: a One Piece printing's Bandai id, which names its own art. */
  rarityCode: string
}

const select = (
  scope: Scope
): string => `SELECT p.id AS printingId, p.card_id AS cardId, c.name AS name, c.frame_type AS frameType,
  p.set_name AS setName, p.set_code AS setCode, p.set_rarity AS rarity, p.variant AS variant, p.language AS language, p.set_rarity_code AS rarityCode,
  CASE WHEN ${isMarketOnly} THEN ${MARKET_ONLY_PRICE} WHEN p.language = 'en' THEN COALESCE(p.market_price, ip.price, p.set_price) ELSE COALESCE(ip.price, ${twinPrice(scope)}) END AS rawPrice,
  pc.local_name AS localName, pc.rarity AS printedRarity
  FROM card_printings p JOIN cards c ON c.id = p.card_id AND +c.game = ${scope.game}
  LEFT JOIN intl_prices ip ON ip.printing_id = p.id AND ${scope.ebayPrices}
  LEFT JOIN pokemon_cards pc ON pc.card_id = p.card_id
  WHERE +p.game = ${scope.game} AND p.contributed = 0 AND ${shownPrinting(scope)}`

const languageRank = (l: Language): number => LANGUAGES.findIndex((x) => x.code === l)

/** A card name as unseenTwins compares it: its letters and digits, or as it is with none. */
const nameKey = (name: string): string => normalizeName(name) || name

/**
 * The series of each card's sets, by card; null for a card with a set of no series on record
 * (or no set at all), which is then taken to share any series. Empty for a database whose sets
 * have no series column (the built catalog the photo gate reads; the app's has it since V36).
 */
function seriesOf(db: SqlDb, cardIds: number[], scope: Scope): Map<number, Set<string> | null> {
  const out = new Map<number, Set<string> | null>()
  const hasSeries = db
    .prepare(`SELECT 1 FROM pragma_table_info('sets') WHERE name = 'series'`)
    .get()
  if (!hasSeries) return out
  for (let i = 0; i < cardIds.length; i += 500) {
    const chunk = cardIds.slice(i, i + 500)
    const rows = db
      .prepare(
        `SELECT DISTINCT p.card_id AS cardId, s.series AS series FROM card_printings p
         LEFT JOIN sets s ON s.game = p.game AND s.language = p.language AND s.set_name = p.set_name
         WHERE +p.game = ${scope.game} AND p.card_id IN (${chunk.map(() => '?').join(',')})`
      )
      .all(...chunk) as { cardId: number; series: string | null }[]
    for (const r of rows) {
      const seen = out.get(r.cardId)
      if (seen === null) continue
      if (r.series === null) out.set(r.cardId, null)
      else out.set(r.cardId, (seen ?? new Set()).add(r.series))
    }
  }
  return out
}

/**
 * [`${cardId}|${language}`, the twin's set code] for each of cardIds with an art twin the scanner can't see
 * (ScanPrinting.unseenTwin): a card of the same name and illustrator with no artwork, or only a
 * tcgplayer product photo, a poor reference (often a 403, or matched far behind the card it
 * reprints), and a printing in that language. A Japanese card may be named in English or
 * Japanese, and names are compared by their letters ("Tapu Lele-GX", "Umbreon ☆").
 * With no illustrator on record for either card (a set TCGdex doesn't have yet), a shared name
 * says little: such a twin counts only when a set of each is in one series, as a set's stamped
 * promos are (Delta Reign's Masquerain and MEP 111), and an old trainer kit's card of the name isn't.
 * A set with no series on record keeps the twin.
 */
function unseenTwins(
  db: SqlDb,
  cardIds: number[],
  scope: Scope
): { key: string; code: string; twinId: number }[] {
  type Row = {
    cardId: number
    name: string
    localName: string | null
    illustrator: string | null
    twinId: number
    twinName: string
    twinLocal: string | null
  }
  const marks = cardIds.map(() => '?').join(',')
  const columns = `pc.card_id AS cardId, c.name AS name, pc.local_name AS localName,
    pc.illustrator AS illustrator, t.card_id AS twinId, tc.name AS twinName, t.local_name AS twinLocal`
  const artless = `(t.image_url IS NULL OR t.image_url LIKE 'https://tcgplayer-cdn.%') AND t.card_id <> pc.card_id`
  // CROSS JOIN keeps these orders: the few cards asked for first, then their twins by index. A card
  // with an illustrator finds its twins by it. One with none (every Chinese card) by its name or
  // local name, as the name check below compares them: by illustrator alone, it would read every
  // other artless card with none, ~15,000, at ~40 ms a card.
  const rows = [
    ...(db
      .prepare(
        `SELECT ${columns}
         FROM pokemon_cards pc CROSS JOIN cards c CROSS JOIN pokemon_cards t CROSS JOIN cards tc
         WHERE pc.card_id IN (${marks}) AND pc.illustrator IS NOT NULL AND c.id = pc.card_id
           AND t.illustrator = pc.illustrator AND ${artless} AND tc.id = t.card_id`
      )
      .all(...cardIds) as Row[]),
    ...(db
      .prepare(
        `SELECT ${columns}
         FROM pokemon_cards pc CROSS JOIN cards c CROSS JOIN cards tc CROSS JOIN pokemon_cards t
         WHERE pc.card_id IN (${marks}) AND pc.illustrator IS NULL AND c.id = pc.card_id
           AND tc.name COLLATE NOCASE IN (c.name, COALESCE(pc.local_name, c.name))
           AND t.card_id = tc.id AND t.illustrator IS NULL AND ${artless}`
      )
      .all(...cardIds) as Row[]),
    ...(db
      .prepare(
        `SELECT ${columns}
         FROM pokemon_cards pc CROSS JOIN cards c CROSS JOIN pokemon_cards t CROSS JOIN cards tc
         WHERE pc.card_id IN (${marks}) AND pc.illustrator IS NULL AND c.id = pc.card_id
           AND t.local_name = COALESCE(pc.local_name, c.name) COLLATE NOCASE
           AND t.illustrator IS NULL AND ${artless} AND tc.id = t.card_id`
      )
      .all(...cardIds) as Row[])
  ].filter(
    (r, i, all) => all.findIndex((o) => o.cardId === r.cardId && o.twinId === r.twinId) === i
  )
  const named = rows.filter(
    (r) =>
      nameKey(r.name) === nameKey(r.twinName) ||
      (r.localName ?? r.name) === (r.twinLocal ?? r.twinName)
  )
  const unknown = named.filter((r) => r.illustrator === null)
  const series = unknown.length
    ? seriesOf(db, [...new Set(unknown.flatMap((r) => [r.cardId, r.twinId]))], scope)
    : new Map<number, Set<string> | null>()
  const sameSeries = (a: number, b: number): boolean => {
    const x = series.get(a)
    const y = series.get(b)
    return !x || !y || [...x].some((s) => y.has(s))
  }
  const twins = named.filter((r) => r.illustrator !== null || sameSeries(r.cardId, r.twinId))
  if (!twins.length) return []
  const ids = [...new Set(twins.map((t) => t.twinId))]
  const languages = db
    .prepare(
      `SELECT DISTINCT p.card_id AS cardId, p.language AS language, p.set_code AS setCode
       FROM card_printings p
       WHERE p.card_id IN (${ids.map(() => '?').join(',')}) AND ${shownPrinting(scope)}`
    )
    .all(...ids) as { cardId: number; language: string; setCode: string }[]
  return twins.flatMap((t) =>
    languages
      .filter((l) => l.cardId === t.twinId)
      .map((l) => ({ key: `${t.cardId}|${l.language}`, code: l.setCode, twinId: t.twinId }))
  )
}

/**
 * Attaches each card's artwork ids and sorts by set code, then language, then rarity tier; with
 * twins, marks a Pokémon printing's unseenTwin (a scan of every card with no artwork per card,
 * so only for the few cards an art match brings).
 */
function withImages(db: SqlDb, rows: PrintingRow[], scope: Scope, twins = false): ScanPrinting[] {
  const ids = [...new Set(rows.map((r) => r.cardId))]
  const images = new Map<number, number[]>()
  // Cards and languages with an art twin the scanner can't see (ScanPrinting.unseenTwin).
  const twinned = new Map<string, { codes: string[]; ids: Set<number> }>()
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    if (twins) {
      for (const { key, code, twinId } of unseenTwins(db, chunk, scope)) {
        const twin = twinned.get(key) ?? { codes: [], ids: new Set() }
        twin.codes.push(code)
        twin.ids.add(twinId)
        twinned.set(key, twin)
      }
    }
    const found = db
      .prepare(
        `SELECT card_id AS cardId, image_id AS imageId FROM card_images
         WHERE +game = ${scope.game} AND card_id IN (${chunk.map(() => '?').join(',')})
         ORDER BY card_id, sort_order`
      )
      .all(...chunk) as { cardId: number; imageId: number }[]
    for (const f of found) {
      const list = images.get(f.cardId)
      if (list) list.push(f.imageId)
      else images.set(f.cardId, [f.imageId])
    }
  }
  const twinIds = [...new Set([...twinned.values()].flatMap((t) => [...t.ids]))]
  const twinImages = new Map<number, number[]>()
  for (let i = 0; i < twinIds.length; i += 500) {
    const chunk = twinIds.slice(i, i + 500)
    const found = db
      .prepare(
        `SELECT card_id AS cardId, image_id AS imageId FROM card_images
         WHERE +game = ${scope.game} AND card_id IN (${chunk.map(() => '?').join(',')})`
      )
      .all(...chunk) as { cardId: number; imageId: number }[]
    for (const f of found)
      twinImages.set(f.cardId, [...(twinImages.get(f.cardId) ?? []), f.imageId])
  }
  return rows
    .map(({ rawPrice, localName, printedRarity, rarityCode, ...r }) => {
      const twin = twinned.get(`${r.cardId}|${r.language}`)
      const cardImages = images.get(r.cardId) ?? []
      // A One Piece or Magic printing has art of its own (a parallel's, a reprint's): only that,
      // when the catalog has it, so art matched picks the printing and not just the card, and a
      // printing named by its code is added with its own art.
      const game = gameOfId(r.cardId)
      const own =
        game === 'op'
          ? opPrintingImageId(r.language, rarityCode)
          : game === 'mtg' && rarityCode
            ? mtgImageId(rarityCode)
            : game === 'rush' && rarityCode
              ? rushPrintingImageId(rarityCode)
              : null
      return {
        ...r,
        price: parsePrice(rawPrice),
        imageIds: own !== null && cardImages.includes(own) ? [own] : cardImages,
        // Only where the catalog has one, so a Yu-Gi-Oh printing is as it always was.
        ...(localName ? { localName } : {}),
        ...(printedRarity ? { printedRarity } : {}),
        ...(twin
          ? {
              unseenTwin: true as const,
              unseenTwinCodes: twin.codes,
              // A twin with no artwork has nothing to compare, so it leaves this short of the count.
              unseenTwinImages: [...twin.ids].flatMap((id) => twinImages.get(id)?.[0] ?? [])
            }
          : {})
      }
    })
    .sort(byPrinting)
}

/** Set code, then language, then rarity tier. */
const byPrinting = (a: ScanPrinting, b: ScanPrinting): number =>
  a.setCode.localeCompare(b.setCode) ||
  languageRank(a.language) - languageRank(b.language) ||
  rarityRank(a.rarity) - rarityRank(b.rarity) ||
  a.printingId - b.printingId

export function printingsByCode(db: SqlDb, code: string, scope: Scope = LOCAL): ScanPrinting[] {
  const rows = db
    .prepare(`${select(scope)} AND p.set_code = ? COLLATE NOCASE`)
    .all(code) as PrintingRow[]
  return withImages(db, rows, scope)
}

interface NumberEntry {
  id: number
  total: string | null
  abbrev: string
}

// The game's printings by printed number, rebuilt only when the catalog version or game changes.
const numberCache = new WeakMap<
  object,
  { version: string | null; game: string; byNumber: Map<string, NumberEntry[]> }
>()

const stripZeros = (s: string): string => s.toUpperCase().replace(/^0+/, '')

/** A Pokémon set_code is "{abbrev} {localId}/{official}" or "{abbrev} {localId}" (scripts/catalog/pokemon/write.ts). */
function numberIndex(db: SqlDb, scope: Scope): Map<string, NumberEntry[]> {
  const version = getMeta(db, 'db_version')
  const { game } = db.prepare(`SELECT ${scope.game} AS game`).get() as { game: string }
  const hit = numberCache.get(db)
  if (hit && hit.version === version && hit.game === game) return hit.byNumber
  const rows = db
    .prepare(
      `SELECT p.id, p.set_code AS code FROM card_printings p WHERE +p.game = ${scope.game} AND p.contributed = 0`
    )
    .all() as { id: number; code: string }[]
  const byNumber = new Map<string, NumberEntry[]>()
  for (const { id, code } of rows) {
    const space = code.indexOf(' ')
    if (space < 0) continue
    const rest = code.slice(space + 1)
    const slash = rest.indexOf('/')
    const key = stripZeros(slash < 0 ? rest : rest.slice(0, slash))
    const entry = {
      id,
      total: slash < 0 ? null : stripZeros(rest.slice(slash + 1)),
      abbrev: code.slice(0, space).toUpperCase()
    }
    const list = byNumber.get(key)
    if (list) list.push(entry)
    else byNumber.set(key, [entry])
  }
  numberCache.set(db, { version, game, byNumber })
  return byNumber
}

/**
 * The Pokémon printings with this printed number (leading zeros ignored). A read total must equal
 * the code's total, so a code with no total (a promo) matches only when no total was read. The
 * abbreviation narrows the match only when some printing carries it (a card may print "PAL" where
 * TCGdex says "SV2"); otherwise the number alone decides.
 */
export function printingsByNumber(
  db: SqlDb,
  n: CollectorNumber,
  scope: Scope = LOCAL
): ScanPrinting[] {
  let found = numberIndex(db, scope).get(stripZeros(n.number)) ?? []
  if (n.total !== null) {
    const total = stripZeros(n.total)
    found = found.filter((e) => e.total === total)
  }
  if (n.setAbbrev) {
    const abbrev = n.setAbbrev.toUpperCase()
    const same = found.filter((e) => e.abbrev === abbrev)
    if (same.length) found = same
  }
  const ids = found.map((e) => e.id)
  const rows: PrintingRow[] = []
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    rows.push(
      ...(db
        .prepare(`${select(scope)} AND p.id IN (${chunk.map(() => '?').join(',')})`)
        .all(...chunk) as PrintingRow[])
    )
  }
  return withImages(db, rows, scope)
}

export function printingsForSet(
  db: SqlDb,
  setName: string,
  language: Language,
  scope: Scope = LOCAL
): ScanPrinting[] {
  const rows = db
    .prepare(`${select(scope)} AND p.set_name = ? AND p.language = ?`)
    .all(setName, language) as PrintingRow[]
  return withImages(db, rows, scope)
}

export function printingsForCards(
  db: SqlDb,
  cardIds: number[],
  scope: Scope = LOCAL
): ScanPrinting[] {
  const ids = [...new Set(cardIds)]
  const rows: PrintingRow[] = []
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    rows.push(
      ...(db
        .prepare(`${select(scope)} AND p.card_id IN (${chunk.map(() => '?').join(',')})`)
        .all(...chunk) as PrintingRow[])
    )
  }
  return withImages(db, rows, scope, true)
}

/**
 * Rarities whose card has other art than its set's regular print: full art, gold, shiny. Chinese
 * and English names alike.
 */
const OWN_ART_RARITIES = [
  'Hyper Rare',
  'Super Rare',
  'Shiny Rare',
  'Shiny Ultra Rare',
  'Ultra Rare',
  'Illustration Rare',
  'Special Illustration Rare',
  'Character Rare',
  'Character Super Rare',
  'Secret Rare'
]
const ownArt = (column: string): string =>
  `(${column} IN (${OWN_ART_RARITIES.map((r) => `'${r}'`).join(',')}))`

/**
 * The Simplified Chinese printings of cards that show one of cardIds' art (`art_twin_id`, the
 * catalog's English twin, kept for this even once the card has art of its own: our copy of its
 * Chinese print, which isn't fingerprinted), each with the card it shows. Not
 * where one card is of an own-art rarity and the other isn't: the catalog links a Chinese
 * Illustration Rare to its regular English card by name and number, whose art it doesn't show.
 */
export function chineseOfArt(
  db: SqlDb,
  cardIds: number[],
  scope: Scope = LOCAL
): { twinId: number; printing: ScanPrinting }[] {
  const ids = [...new Set(cardIds)]
  const twinOf = new Map<number, number>()
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    const links = db
      .prepare(
        `SELECT z.card_id AS cardId, z.art_twin_id AS twinId FROM pokemon_cards z
         JOIN pokemon_cards e ON e.card_id = z.art_twin_id
         WHERE z.art_twin_id IN (${chunk.map(() => '?').join(',')})
           AND (z.rarity IS NULL OR ${ownArt('z.rarity')} = ${ownArt('e.rarity')})`
      )
      .all(...chunk) as { cardId: number; twinId: number }[]
    for (const l of links) twinOf.set(l.cardId, l.twinId)
  }
  const cards = [...twinOf.keys()]
  const rows: PrintingRow[] = []
  for (let i = 0; i < cards.length; i += 500) {
    const chunk = cards.slice(i, i + 500)
    rows.push(
      ...(db
        .prepare(
          `${select(scope)} AND p.language = 'zh-hans' AND p.card_id IN (${chunk.map(() => '?').join(',')})`
        )
        .all(...chunk) as PrintingRow[])
    )
  }
  return withImages(db, rows, scope).map((printing) => ({
    twinId: twinOf.get(printing.cardId)!,
    printing
  }))
}

interface MtgImageRow extends MagicLookRow {
  scryfall_id: string
  back_image_id: number | null
  art_from: string | null
  card_id: number
  lang: string
}

const mtgImages = (scope: Scope): string =>
  `SELECT m.image_id, m.scryfall_id, m.illustration_id, m.frame, m.border_color, m.full_art,
     m.back_image_id, m.art_from, i.card_id, COALESCE(c.lang, '') AS lang
   FROM mtg_images m JOIN card_images i ON i.image_id = m.image_id AND +i.game = ${scope.game}
   LEFT JOIN mtg_cards c ON c.card_id = i.card_id`

/** Rows of mtg_images matching `column IN (values)`, 500 values a query. */
function mtgImagesWhere(
  db: SqlDb,
  scope: Scope,
  column: string,
  values: (string | number)[]
): MtgImageRow[] {
  const out: MtgImageRow[] = []
  const all = [...new Set(values)]
  for (let i = 0; i < all.length; i += 500) {
    const chunk = all.slice(i, i + 500)
    out.push(
      ...(db
        .prepare(`${mtgImages(scope)} WHERE m.${column} IN (${chunk.map(() => '?').join(',')})`)
        .all(...chunk) as MtgImageRow[])
    )
  }
  return out
}

/**
 * Every Magic printing, in every language and finish, whose own image shows the look of one of
 * imageIds: the fingerprint file's ids, a look's representative front or its back_image_id. A
 * printing's own image is the mtg_images row of its Scryfall object (set_rarity_code); a row whose
 * art_from names another Scryfall object shows that object's look, and 'none' shows no art at all.
 * Each printing carries its own image (imageIds) and the ids its look is matched by (artIds: the
 * representative's front, then its back). Ids that are no Magic look are left out.
 *
 * Borrowed art is found through the illustration id the borrowing row shares with its source, as
 * all but a few dozen rows do; one with another illustration id is missed.
 */
export function printingsOfArt(
  db: SqlDb,
  imageIds: number[],
  scope: Scope = LOCAL
): ScanPrinting[] {
  if (!imageIds.length) return []
  const seeds = [
    ...mtgImagesWhere(db, scope, 'image_id', imageIds),
    ...mtgImagesWhere(db, scope, 'back_image_id', imageIds)
  ]
  if (!seeds.length) return []
  // The look a row shows: its own, its source's, or none.
  const sources = new Map<string, MtgImageRow>()
  const fetchSources = (rows: MtgImageRow[]): void => {
    const wanted = rows
      .map((r) => r.art_from)
      .filter((a): a is string => a !== null && a !== 'none' && !sources.has(a))
    for (const r of mtgImagesWhere(db, scope, 'scryfall_id', wanted)) sources.set(r.scryfall_id, r)
  }
  const lookOf = (r: MtgImageRow): string | null => {
    if (r.art_from === null) return mtgLookKey(r)
    if (r.art_from === 'none') return null
    const src = sources.get(r.art_from)
    return src && src.art_from === null ? mtgLookKey(src) : null
  }
  fetchSources(seeds)
  const keys = new Set(seeds.map(lookOf).filter((k): k is string => k !== null))
  if (!keys.size) return []
  const lookRows = (rows: MtgImageRow[]): MtgImageRow[] =>
    rows.map((r) => (r.art_from === null ? r : sources.get(r.art_from)!)).filter(Boolean)
  const illustrations = lookRows(seeds).flatMap((r) => r.illustration_id ?? [])
  const lone = lookRows(seeds)
    .filter((r) => r.illustration_id === null)
    .map((r) => r.image_id)
  const candidates = [
    ...mtgImagesWhere(db, scope, 'illustration_id', illustrations),
    ...mtgImagesWhere(db, scope, 'image_id', lone)
  ]
  fetchSources(candidates)
  const shown = new Map<number, { row: MtgImageRow; key: string }>()
  for (const r of candidates) {
    const key = lookOf(r)
    if (key !== null && keys.has(key)) shown.set(r.image_id, { row: r, key })
  }
  const reps = lookRepresentative(
    [...shown.values()].filter((s) => s.row.art_from === null).map((s) => s.row)
  )
  const artIdsOf = new Map(
    [...reps].map(([key, r]) => [
      key,
      r.back_image_id === null ? [r.image_id] : [r.image_id, r.back_image_id]
    ])
  )
  // A printing's own image, by card and (lowercase) Scryfall id.
  const own = new Map<string, { row: MtgImageRow; key: string }>()
  for (const s of shown.values()) own.set(`${s.row.card_id}|${s.row.scryfall_id.toLowerCase()}`, s)
  const cards = [...new Set([...shown.values()].map((s) => s.row.card_id))]
  const rows: PrintingRow[] = []
  for (let i = 0; i < cards.length; i += 500) {
    const chunk = cards.slice(i, i + 500)
    rows.push(
      ...(db
        .prepare(`${select(scope)} AND p.card_id IN (${chunk.map(() => '?').join(',')})`)
        .all(...chunk) as PrintingRow[])
    )
  }
  return rows
    .flatMap(({ rawPrice, localName, printedRarity, rarityCode, ...r }) => {
      const mine = own.get(`${r.cardId}|${(rarityCode ?? '').toLowerCase()}`)
      const artIds = mine && artIdsOf.get(mine.key)
      if (!mine || !artIds) return []
      return [
        {
          ...r,
          price: parsePrice(rawPrice),
          imageIds: [mine.row.image_id],
          artIds,
          ...(localName ? { localName } : {}),
          ...(printedRarity ? { printedRarity } : {})
        }
      ]
    })
    .sort(byPrinting)
}

/** Every artwork of a card printed in the language, for narrowing the art search to it. */
export function imagesForLanguage(db: SqlDb, language: Language, scope: Scope = LOCAL): number[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT i.image_id AS imageId FROM card_images i
       JOIN card_printings p ON p.card_id = i.card_id
       WHERE +i.game = ${scope.game} AND p.language = ?`
    )
    .all(language) as { imageId: number }[]
  return rows.map((r) => r.imageId)
}

/** The card of each known artwork, by image id; unknown ids are left out. */
export function cardsForImages(
  db: SqlDb,
  imageIds: number[],
  scope: Scope = LOCAL
): { imageId: number; cardId: number }[] {
  const ids = [...new Set(imageIds)]
  const out: { imageId: number; cardId: number }[] = []
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    out.push(
      ...(db
        .prepare(
          `SELECT image_id AS imageId, card_id AS cardId FROM card_images
           WHERE +game = ${scope.game} AND image_id IN (${chunk.map(() => '?').join(',')})`
        )
        .all(...chunk) as { imageId: number; cardId: number }[])
    )
  }
  return out.sort((a, b) => a.imageId - b.imageId)
}

// The game's name list, normalized for matching, is rebuilt only when the catalog version or game changes.
const nameCache = new WeakMap<
  object,
  { version: string | null; game: string; names: NameEntry[] }
>()

function cardNames(db: SqlDb, scope: Scope): NameEntry[] {
  const version = getMeta(db, 'db_version')
  const { game } = db.prepare(`SELECT ${scope.game} AS game`).get() as { game: string }
  const hit = nameCache.get(db)
  if (hit && hit.version === version && hit.game === game) return hit.names
  const rows = db.prepare('SELECT id, name FROM cards WHERE game = ?').all(game) as {
    id: number
    name: string
  }[]
  const names = rows.map((r) => ({ ...r, norm: normalizeName(r.name) }))
  nameCache.set(db, { version, game, names })
  return names
}

export function matchName(
  db: SqlDb,
  text: string,
  scope: Scope = LOCAL
): { cardId: number; name: string; score: number } | null {
  const names = cardNames(db, scope)
  const best = bestNameMatch(text, names)
  if (!best) return null
  const name = names.find((n) => n.id === best.id)?.name
  return name === undefined ? null : { cardId: best.id, name, score: best.score }
}

/**
 * The set codes ("OP01", "ST10", "P") before the dash in the game's printed numbers, for typing a
 * number. Magic's ("MH3", "PLST") come from its sets, which are what its codes start with: reading
 * them off its million printings took a second.
 */
export function numberPrefixes(db: SqlDb, scope: Scope = LOCAL): string[] {
  const { game } = db.prepare(`SELECT ${scope.game} AS game`).get() as { game: string }
  if (game === 'mtg')
    return (
      db
        .prepare("SELECT DISTINCT upper(set_code) AS c FROM sets WHERE game = 'mtg' ORDER BY c")
        .all() as { c: string }[]
    ).map((r) => r.c)
  const rows = db
    .prepare(
      `SELECT DISTINCT substr(set_code, 1, instr(set_code, '-') - 1) AS prefix FROM card_printings
       WHERE +game = ${scope.game} AND contributed = 0 AND instr(set_code, '-') > 1 ORDER BY prefix`
    )
    .all() as { prefix: string }[]
  return rows.map((r) => r.prefix)
}
