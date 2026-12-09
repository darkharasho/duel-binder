import type { Language } from '@shared/languages'
import { canonRarity, isJunkRarity, isNewArtNote } from '../ygo/rarity'

export interface SetListRow {
  code: string
  name: string
  rarities: string[]
  /** The row's art variant from `// description::(...)`, e.g. "Overframe"; absent for the plain card. */
  variant?: string
  /**
   * The row's print note (4th field, or the list's `print=`) says "New artwork": the printing shows
   * an art YGOPRODeck doesn't have yet. Absent otherwise.
   */
  newArt?: true
}
export interface ParsedSetList {
  setPage: string | null
  rows: SetListRow[]
}
export interface Infobox {
  image: string | null
  dates: Record<string, string>
}

const RARITIES: Record<string, string> = {
  C: 'Common',
  R: 'Rare',
  SR: 'Super Rare',
  UR: 'Ultra Rare',
  ScR: 'Secret Rare',
  UtR: 'Ultimate Rare',
  GR: 'Ghost Rare',
  HFR: 'Holofoil Rare',
  PScR: 'Prismatic Secret Rare',
  QCScR: 'Quarter Century Secret Rare',
  CR: "Collector's Rare",
  SPR: 'Short Print',
  SSP: 'Super Short Print',
  NR: 'Normal Rare',
  GUR: 'Gold Rare',
  PlR: 'Platinum Rare',
  StR: 'Starlight Rare',
  '10000ScR': '10000 Secret Rare',
  // Checked against Yugipedia's abbreviation redirects. "MR" is not here: on Yugipedia it is
  // Magic Ruler, the set; Millennium Rare is "MLR".
  MLR: 'Millennium Rare',
  GMR: 'Grand Master Rare',
  NPR: 'Normal Parallel Rare',
  UPR: 'Ultra Parallel Rare',
  ScPR: 'Secret Parallel Rare',
  EScR: 'Extra Secret Rare',
  HGR: 'Holographic Rare',
  GScR: 'Gold Secret Rare',
  PGR: 'Premium Gold Rare',
  SFR: 'Starfoil Rare',
  SHR: 'Shatterfoil Rare',
  KCR: 'Kaiba Corporation Rare',
  // Spelled as YGOPRODeck's printings spell them most often.
  PlScR: 'Platinum Secret Rare',
  DNPR: 'Duel Terminal Normal Parallel Rare',
  DUPR: 'Duel Terminal Ultra Parallel Rare',
  SP: 'Short Print',
  URPR: "Ultra Rare (Pharaoh's Rare)",
  GGR: 'Ghost/Gold Rare'
}

export function normalizeRarity(raw: string): string {
  return canonRarity(Object.hasOwn(RARITIES, raw) ? RARITIES[raw] : raw)
}

export function splitRarities(raw: string | undefined): string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '' && !isJunkRarity(s))
    .map(normalizeRarity)
}

/**
 * The variant a row's `// description::(...)` note names. Yugipedia's "extended art" is the card art
 * running over the frame: an overframe, as the English TCGplayer variants are labelled.
 */
function variantFromComment(comment: string): string | undefined {
  const m = /description::\s*\(?([^()]*?)\)?\s*$/.exec(comment)
  const note = m?.[1].trim()
  if (!note) return undefined
  if (/^extended art$/i.test(note)) return 'Overframe'
  if (/^alternate art$/i.test(note)) return 'Alternate Art'
  const manga = MANGA_NOTE.exec(note)
  if (manga) return manga[1] ? `${MANGA_STYLE}, ${mangaTone(manga[1])}` : MANGA_STYLE
  return note[0].toUpperCase() + note.slice(1)
}

/**
 * Manga-Style cards (YAC1) come in colour and monochrome. Set lists say only "Manga-Style";
 * card galleries say "Manga Style - Color" or "Manga Style - Monochrome".
 */
export const MANGA_STYLE = 'Manga-Style'
export const MANGA_TONES = ['Color', 'Monochrome'] as const
const MANGA_NOTE = /^manga[- ]style(?:\s*[-,]\s*(colou?r|monochrome|black (?:and|&) white))?$/i
const mangaTone = (raw: string): (typeof MANGA_TONES)[number] =>
  /^colou?r$/i.test(raw) ? 'Color' : 'Monochrome'

/** The variant stored for a plain printing whose set list marks it "New artwork". */
export const NEW_ART_VARIANT = 'New artwork'
const NEW_ART = /^new art(work)?$/i

const SET_LIST_OPEN = /\{\{[Ss]et list\|/

/**
 * Whether a list page holds no list of its own, only its subpages' ("Mattel Action Figure promotional
 * cards" pulls in its Series 1–3 lists, which are listed pages themselves).
 */
export function onlyTranscludesLists(wikitext: string): boolean {
  return !SET_LIST_OPEN.test(wikitext) && /\{\{\s*Set Card Lists:[^{}]+\}\}/.test(wikitext)
}

export function parseSetList(wikitext: string): ParsedSetList | null {
  const lines = wikitext.split(/\r?\n/)
  const rows: SetListRow[] = []
  let found = false
  let i = 0
  while (i < lines.length) {
    // The wiki doesn't care about the case of a template name's first letter.
    const open = SET_LIST_OPEN.exec(lines[i])
    if (!open) {
      i++
      continue
    }
    found = true
    const header = lines[i].slice(open.index + open[0].length)
    const params = new Map<string, string>()
    for (const part of header.split('|')) {
      const eq = part.indexOf('=')
      if (eq > 0) params.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim())
    }
    const noCode =
      params
        .get('options')
        ?.split(',')
        .map((s) => s.trim())
        .includes('noabbr') ?? false
    const fallback = splitRarities(params.get('rarities'))
    const listPrint = params.get('print') ?? ''
    i++
    for (; i < lines.length; i++) {
      let line = lines[i].trim()
      let closes = false
      if (line.startsWith('}}')) {
        i++
        break
      }
      if (line === '' || line.startsWith('<!--')) continue
      if (line.endsWith('}}')) {
        closes = true
        line = line.slice(0, -2)
      }
      const slash = line.indexOf('//')
      const variant = slash === -1 ? undefined : variantFromComment(line.slice(slash + 2))
      if (slash !== -1) line = line.slice(0, slash)
      line = line.trim()
      if (line !== '') {
        const fields = line.split(';').map((s) => s.trim())
        const code = noCode ? '' : (fields.shift() ?? '')
        // "{{=}}" is the wiki's escape for "=" in a template argument ("Damage {{=}} Reptile").
        const name = (fields[0] ?? '').replaceAll('{{=}}', '=')
        if (name !== '') {
          // A slot holding only a note or quantity ("New", "2") is no rarity: the list's default
          // stands in, and with none the row stays out. A truly empty slot is a Common.
          const slot = fields[1] ?? ''
          const own = splitRarities(slot)
          const onlyJunk = own.length === 0 && slot.split(',').some((s) => s.trim() !== '')
          const rarities = own.length
            ? own
            : fallback.length
              ? fallback
              : onlyJunk
                ? []
                : ['Common']
          if (rarities.length === 0) {
            if (closes) {
              i++
              break
            }
            continue
          }
          const row: SetListRow = { code, name, rarities }
          if (variant) row.variant = variant
          if (NEW_ART.test(fields[2] || listPrint) || slot.split(',').some(isNewArtNote))
            row.newArt = true
          rows.push(row)
        }
      }
      if (closes) {
        i++
        break
      }
    }
  }
  if (!found) return null
  const page = /\{\{Set page header\s*\|\s*set\s*=\s*([^|}\n]+)/.exec(wikitext)
  return { setPage: page ? page[1].trim() : null, rows }
}

export function listTitleParts(title: string): { setName: string; suffix: string } | null {
  const m = /^Set Card Lists:(.+) \(([^()]+)\)$/.exec(title)
  return m ? { setName: m[1], suffix: m[2] } : null
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december'
]

export function parseReleaseDate(raw: string): string | null {
  const m = /^\s*([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})\s*$/.exec(raw)
  if (!m) return null
  const month = MONTHS.indexOf(m[1].toLowerCase()) + 1
  if (month === 0) return null
  return `${m[3]}-${String(month).padStart(2, '0')}-${m[2].padStart(2, '0')}`
}

export function parseInfobox(wikitext: string): Infobox | null {
  const start = wikitext.indexOf('{{Infobox set')
  if (start === -1) return null
  const dates: Record<string, string> = {}
  let image: string | null = null
  for (const line of wikitext.slice(start).split(/\r?\n/).slice(1)) {
    if (line.startsWith('}}')) break
    const m = /^\|\s*([^=|]+?)\s*=\s*(.*?)\s*$/.exec(line)
    if (!m) continue
    if (m[1] === 'image') image = m[2] === '' ? null : m[2]
    else if (m[1].endsWith('_release_date')) {
      const d = parseReleaseDate(m[2])
      if (d) dates[m[1]] = d
    }
  }
  return { image, dates }
}

const DATE_FIELDS: Record<Language, string[]> = {
  en: [],
  ja: ['jp_release_date'],
  ko: ['kr_release_date'],
  de: ['de_release_date', 'fr/de/it/sp_release_date', 'eu_release_date'],
  fr: ['fr_release_date', 'fr/de/it/sp_release_date', 'eu_release_date'],
  it: ['it_release_date', 'fr/de/it/sp_release_date', 'eu_release_date'],
  es: ['sp_release_date', 'fr/de/it/sp_release_date', 'eu_release_date'],
  pt: ['pt_release_date', 'eu_release_date'],
  ru: [],
  'zh-hans': ['sc_release_date'],
  'zh-hant': ['tc_release_date'],
  ae: ['ae_release_date'],
  'ja-asia': ['ja_release_date']
}

export function releaseDateFor(box: Infobox, language: Language): string | null {
  for (const f of DATE_FIELDS[language]) if (box.dates[f]) return box.dates[f]
  return null
}

/** What a card page says of a token. English printings only: other languages come from set lists. */
export interface TokenPage {
  /** The first scan the page shows, as a file name; null when it names none. */
  image: string | null
  attribute: string | null
  /** The first of `types`, e.g. "Thunder" for "Thunder / Normal"; null when that is just Normal. */
  race: string | null
  level: number | null
  atk: number | null
  def: number | null
  archetype: string | null
  text: string
  printings: { code: string; setName: string; rarity: string }[]
  /** Whether the page lists a printing in any language: an anime-only token lists none. */
  printed: boolean
  /** `card_type` as written ("Token", "Spell", "Counter", "Duel Marker"...); null for a monster. */
  cardType: string | null
  /** A Spell's or Trap's property ("Normal", "Field"...); null for a monster. */
  property: string | null
  /** Every part of `types`: ["Fairy", "Synchro", "Effect"]. */
  types: string[]
  /** An Xyz Monster's Rank, which it has in place of a Level. */
  rank: number | null
  /** How many Link Arrows a Link Monster has. */
  linkArrows: number | null
  /** A Rush Duel card, which the catalog doesn't hold. */
  rush: boolean
}

/** Set fields of English printings; old sets give North America and Europe their own. */
const ENGLISH_SETS = ['en_sets', 'na_sets', 'eu_sets', 'au_sets', 'oc_sets']
const IMAGE_FILE = /\.(png|jpe?g|gif|webp)$/i

/** The fields of a page's {{CardTable2}}, a value running over the lines after its `| name =`. */
export function cardTable(wikitext: string): Map<string, string> | null {
  // The wiki reads {{Cardtable2 as the same template (a few pages are written that way).
  const start = wikitext.search(/\{\{Card[Tt]able2/)
  if (start === -1) return null
  const fields = new Map<string, string>()
  let key: string | null = null
  for (const line of wikitext.slice(start).split(/\r?\n/).slice(1)) {
    if (line.startsWith('}}')) break
    const m = /^\|\s*(\w+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m) {
      key = m[1]
      fields.set(key, m[2])
    } else if (key) {
      fields.set(key, `${fields.get(key)}\n${line}`.trim())
    }
  }
  return fields
}

/**
 * The password on a card page's {{CardTable2}}, which is YGOPRODeck's id for the card; null when
 * it has none, as Rush Duel cards, tip cards and some promos don't.
 */
export function parseCardPassword(wikitext: string): number | null {
  const raw = cardTable(wikitext)?.get('password')
  return raw !== undefined && /^\d{1,10}$/.test(raw) ? Number(raw) : null
}

/** Card text without its wiki markup. */
function plainText(wiki: string): string {
  return wiki
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/'{2,}/g, '')
    .trim()
}

const toInt = (raw: string | undefined): number | null =>
  raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : null

export function parseTokenPage(wikitext: string): TokenPage | null {
  const f = cardTable(wikitext)
  if (!f) return null
  const printings: TokenPage['printings'] = []
  for (const field of ENGLISH_SETS) {
    for (const line of (f.get(field) ?? '').split('\n')) {
      const [code = '', setName = '', rarities = ''] = line.split(';').map((s) => s.trim())
      for (const rarity of splitRarities(rarities))
        if (code && setName) printings.push({ code, setName, rarity })
    }
  }
  const printed = [...f].some(([k, v]) => k.endsWith('_sets') && v !== '')
  // Plain, or "1; <file>; <its artwork>" per line for several arts.
  const image = (f.get('image') ?? '')
    .split(/[\n;]/)
    .map((s) => s.trim())
    .find((s) => IMAGE_FILE.test(s))
  const types = (f.get('types') ?? '')
    .split('/')
    .map((t) => t.trim())
    .filter(Boolean)
  const race = types[0] ?? null
  const arrows = (f.get('link_arrows') ?? '').split(',').filter((a) => a.trim() !== '')
  return {
    image: image ?? null,
    attribute: f.get('attribute') || null,
    race: race === 'Normal' ? null : race,
    level: toInt(f.get('level')),
    atk: toInt(f.get('atk')),
    def: toInt(f.get('def')),
    archetype: f.get('archseries')?.split('\n')[0].trim() || null,
    text: plainText(f.get('text') ?? ''),
    printings,
    printed,
    cardType: f.get('card_type') || null,
    property: f.get('property') || null,
    types,
    rank: toInt(f.get('rank')),
    linkArrows: arrows.length > 0 ? arrows.length : null,
    // Rush Duel pages say so, or carry fields only Rush Duel cards have.
    rush: f.get('rush_duel') === 'yes' || f.has('requirement') || f.has('maximum_atk')
  }
}

/**
 * Each code's scan file on a card gallery page of `<gallery>` lines ("<file> | [[<code>]] ...").
 * A code's first file stands for it.
 */
export function parseGalleryCodes(wikitext: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const line of wikitext.split(/\r?\n/)) {
    const m = /^([^|]+?)\s*\|\s*\[\[([A-Z0-9]+-[A-Z0-9]+)\]\]/.exec(line)
    if (m && IMAGE_FILE.test(m[1]) && !out.has(m[2])) out.set(m[2], m[1])
  }
  return out
}
