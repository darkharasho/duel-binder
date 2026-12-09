import { rushRarityAbbr } from '@shared/games/rush'
import { cardTable, splitRarities } from './parse'

/** What a Rush Duel card page says of the card and its Japanese printings. */
export interface RushPage {
  jaName: string | null
  cardType: 'Monster' | 'Spell' | 'Trap'
  /** A Spell's or Trap's property ("Normal", "Field"...); null for a monster. */
  property: string | null
  attribute: string | null
  /** Every part of `types`: ["Spellcaster", "Effect"]. */
  types: string[]
  level: number | null
  atk: number | null
  def: number | null
  /** A MAXIMUM monster's centre piece's ATK in Maximum Mode. */
  maximumAtk: number | null
  /** A LEGEND card, which the page's `misc` list calls a "Legend Card". */
  legend: boolean
  requirement: string | null
  effect: string | null
  archseries: string[]
  /** The first scan the page shows, as a file name. */
  image: string | null
  /** One per `jp_sets` line and rarity, the rarity as written (a bracketed version kept whole). */
  printings: { code: string; setName: string; rarity: string }[]
}

const IMAGE_FILE = /\.(png|jpe?g|gif|webp)$/i
const CARD_TYPES = ['Monster', 'Spell', 'Trap'] as const

/**
 * A field's lines. A key cardTable doesn't take as one ("m/s/t") runs into the field before it, so
 * its `| ...` line is dropped here.
 */
const fieldLines = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('|'))

/** A bulleted list ("* a\n* b") or a single value, as its items. */
const listItems = (raw: string | undefined): string[] =>
  fieldLines(raw)
    .map((l) => l.replace(/^\*+\s*/, '').trim())
    .filter(Boolean)

/** Wiki markup out: links to their text, ruby to its base text, bold/italic quotes, line breaks. */
function plain(wiki: string): string {
  return wiki
    .replace(/\{\{Ruby\|([^|{}]*)\|[^{}]*\}\}/g, '$1')
    .replaceAll('{{=}}', '=')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/'{2,}/g, '')
    .trim()
}

const text = (raw: string | undefined): string | null => {
  const t = plain(fieldLines(raw).join('\n'))
  return t === '' ? null : t
}

const toInt = (raw: string | undefined): number | null =>
  raw !== undefined && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : null

/** A Rush card page, or null when it has no {{CardTable2}} or no Japanese printing. */
export function parseRushPage(wikitext: string): RushPage | null {
  const f = cardTable(wikitext)
  if (!f) return null

  const printings: RushPage['printings'] = []
  for (const line of fieldLines(f.get('jp_sets'))) {
    const [code = '', setName = '', rarities = ''] = line
      .split('//')[0]
      .split(';')
      .map((s) => s.trim())
    if (!code || !setName) continue
    for (const rarity of splitRarities(rarities)) printings.push({ code, setName, rarity })
  }
  if (printings.length === 0) return null

  const rawType = f.get('card_type')?.trim() || 'Monster'
  const cardType = CARD_TYPES.find((t) => t === rawType)
  // "Non-game" and the like are no cards the catalog holds.
  if (!cardType) return null

  // Plain, or "1; <file>; <its artwork>" per line for several arts.
  const image = (f.get('image') ?? '')
    .split(/[\n;]/)
    .map((s) => s.trim())
    .find((s) => IMAGE_FILE.test(s))

  return {
    jaName: text(f.get('ja_name')),
    cardType,
    property: f.get('property')?.trim() || null,
    attribute: f.get('attribute')?.trim() || null,
    types: (f.get('types') ?? '')
      .split('/')
      .map((t) => t.trim())
      .filter(Boolean),
    level: toInt(f.get('level')),
    atk: toInt(f.get('atk')),
    def: toInt(f.get('def')),
    maximumAtk: toInt(f.get('maximum_atk')),
    legend: listItems(f.get('misc')).some((m) => /^legend card$/i.test(m)),
    requirement: text(f.get('requirement')),
    effect: text(f.get('text')),
    archseries: listItems(f.get('archseries')),
    image: image ?? null,
    printings
  }
}

/** Why a Rush card page holds nothing the catalog keeps. */
export type RushSkipReason = 'not a card' | 'no Japanese printing'

/**
 * Why `parseRushPage` leaves a real card page out, or null when it doesn't (it reads the card)
 * or the page isn't one (no {{CardTable2}}: a problem, not a skip). Duel Markers, Skill Cards and
 * non-game pages aren't cards; announced cards (`RD/KP28-JP0??` with no rarity), English-only
 * prints and set-less event cards have no Japanese printing yet.
 */
export function rushSkipReason(wikitext: string): RushSkipReason | null {
  const f = cardTable(wikitext)
  if (!f || parseRushPage(wikitext)) return null
  const rawType = f.get('card_type')?.trim() || 'Monster'
  // "???": an announced card whose type isn't out yet.
  if (rawType !== '???' && !CARD_TYPES.some((t) => t === rawType)) return 'not a card'
  return 'no Japanese printing'
}

/** One entry of a card gallery's Japanese Rush block. */
export interface RushGalleryLine {
  code: string
  /** The rarity abbreviation as the file name has it; '' for a proof line that names none. */
  abbr: string
  /** An official proxy (`:: OP`). */
  proof: boolean
}

const GALLERY_OPEN = /^\{\{\s*[Cc]ard gallery\s*\|(.*)$/
const CARD_NUMBER = /^[/A-Za-z0-9]+-[A-Za-z0-9]+$/

/**
 * The entries of a card gallery's `{{Card gallery|region=JP|type=rush|` blocks. An entry is
 * `<number>; <set>; <rarity> :: <releases> // <options>`, as Module:Card gallery/File reads it.
 */
export function parseRushGallery(wikitext: string): RushGalleryLine[] {
  const out: RushGalleryLine[] = []
  let inBlock = false
  for (const raw of wikitext.split(/\r?\n/)) {
    const line = raw.trim()
    const open = GALLERY_OPEN.exec(line)
    if (open) {
      const params = new Map<string, string>()
      for (const part of open[1].split('|')) {
        const eq = part.indexOf('=')
        if (eq > 0) params.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim())
      }
      inBlock = params.get('region') === 'JP' && params.get('type')?.toLowerCase() === 'rush'
      continue
    }
    if (!inBlock) continue
    if (line.startsWith('}}')) {
      inBlock = false
      continue
    }
    const [entry, releases = ''] = line.split('//')[0].split('::')
    const [code = '', , rarity = ''] = entry.split(';').map((s) => s.trim())
    if (!CARD_NUMBER.test(code)) continue
    const proof = releases
      .split(',')
      .map((s) => s.trim())
      .includes('OP')
    out.push({ code, abbr: rushRarityAbbr(rarity) ?? rarity, proof })
  }
  return out
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The gallery file for a printing among a gallery's files: own scan first, else its -OP proof;
 * null if none or several. A file name holds the set prefix without its slash and the rarity
 * abbreviation (`<Name>-RDKP01-JP-RR.png`); a proof is `<Name>-RDKP01-JP-OP.png`, or carries the
 * abbreviation when its gallery line names a rarity (`-RR-OP`). Abbreviations match case-sensitively,
 * so SR never takes a ScR file.
 */
export function rushPrintingFile(
  files: string[],
  code: string,
  abbr: string
): { file: string; proof: boolean } | null {
  const dash = code.lastIndexOf('-')
  if (dash <= 0 || abbr === '') return null
  const prefix = escape(code.slice(0, dash).replaceAll('/', ''))
  const ext = '\\.(?:png|PNG|jpe?g|JPE?G)$'
  const own = new RegExp(`-${prefix}-JP-${escape(abbr)}${ext}`)
  const proof = new RegExp(`-${prefix}-JP-(?:${escape(abbr)}-)?OP${ext}`)
  for (const [re, isProof] of [
    [own, false],
    [proof, true]
  ] as const) {
    const hits = files.filter((f) => re.test(f))
    if (hits.length === 1) return { file: hits[0], proof: isProof }
    if (hits.length > 1) return null
  }
  return null
}
