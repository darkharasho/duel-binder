import { rushId } from '../../../src/shared/games/ids'
import { rushPrintingFile, type RushPage } from '../../../src/main/yugipedia/rush'
import { rushRarityAbbr } from '../../../src/shared/games/rush'
import { setPrefix } from '../../../src/shared/sets'
import { cardKind } from '../../../src/main/sync/tokens'
import type { TokenPage } from '../../../src/main/yugipedia/parse'

/** One Rush Duel card page, with the file names its gallery shows and each file's page id. */
export interface RushSource {
  pageId: number
  title: string
  page: RushPage
  galleryFiles: string[]
  /** File name (as in galleryFiles) to its Yugipedia file page id. */
  filePageIds: Map<string, number>
}

export interface RushCardRow {
  id: number
  name: string
  type: string
  frameType: string
  race: string
  attribute: string | null
  level: number | null
  atk: number | null
  def: number | null
  desc: string
  /** The rush_cards row. */
  rush: {
    pageId: number
    jaName: string | null
    cardType: string
    property: string | null
    attribute: string | null
    types: string
    level: number | null
    atk: number | null
    def: number | null
    maximumAtk: number | null
    legend: number
    requirement: string | null
    effect: string | null
    archseries: string
  }
}

export interface RushImageRow {
  imageId: number
  cardId: number
  sortOrder: number
  /** The rush_images row. */
  file: string
  proof: number
}

export interface RushPrintingRow {
  cardId: number
  setName: string
  setCode: string
  setRarity: string
  /** `<ABBR>:<file page id>` for a printing with an image of its own or a proof; else `<ABBR>`. */
  setRarityCode: string
}

export interface RushSetRow {
  setName: string
  setCode: string
}

export interface RushRows {
  cards: RushCardRow[]
  images: RushImageRow[]
  printings: RushPrintingRow[]
  sets: RushSetRow[]
  /** Cards or images left out, each with its reason (an id outside rushId's range). */
  skipped: string[]
}

/** A Rush page in the shape cardKind reads, with `rush` ignored. */
function asTokenPage(p: RushPage): TokenPage {
  return {
    image: p.image,
    attribute: p.attribute,
    race: null,
    level: p.level,
    atk: p.atk,
    def: p.def,
    archetype: null,
    text: '',
    printings: p.printings,
    printed: true,
    cardType: p.cardType === 'Monster' ? null : p.cardType,
    property: p.property,
    types: p.types,
    rank: null,
    linkArrows: null,
    rush: false
  }
}

const byName = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true })

/** Tries rushId, noting the reason instead of throwing when the id is out of range. */
function idOf(pageId: number, what: string, skipped: string[]): number | null {
  try {
    return rushId(pageId)
  } catch {
    skipped.push(`${what}: page id ${pageId} is out of range`)
    return null
  }
}

/**
 * Catalog rows from parsed pages. A card is rushId(page id). A printing is one `jp_sets` line and
 * rarity; it points at the scan of its own rarity, else at its code's proof. Rarities of one code
 * share one proof file, so several printings may name one image, which is written once.
 * An id outside rushId's range skips that card (or image, leaving its printings without one).
 */
export function rushRows(sources: RushSource[]): RushRows {
  const out: RushRows = { cards: [], images: [], printings: [], sets: [], skipped: [] }
  const sets = new Map<string, RushSetRow>()
  for (const src of [...sources].sort((a, b) => a.pageId - b.pageId)) {
    const { page } = src
    const cardId = idOf(src.pageId, `card "${src.title}"`, out.skipped)
    if (cardId === null) continue
    const kind = cardKind(asTokenPage(page), false) ?? {
      type: 'Monster',
      frameType: 'effect',
      race: '',
      level: page.level,
      linkval: null
    }
    out.cards.push({
      id: cardId,
      name: src.title,
      type: kind.type,
      frameType: kind.frameType,
      race: kind.race,
      attribute: page.attribute,
      level: kind.level,
      atk: page.atk,
      def: page.def,
      desc: [page.requirement, page.effect].filter((x): x is string => !!x).join('\n'),
      rush: {
        pageId: src.pageId,
        jaName: page.jaName,
        cardType: page.cardType,
        property: page.property,
        attribute: page.attribute,
        types: JSON.stringify(page.types),
        level: page.level,
        atk: page.atk,
        def: page.def,
        maximumAtk: page.maximumAtk,
        legend: page.legend ? 1 : 0,
        requirement: page.requirement,
        effect: page.effect,
        archseries: JSON.stringify(page.archseries)
      }
    })

    // The card's images: one per file a printing shows, once each.
    const images = new Map<string, { id: number; pageId: number; proof: boolean }>()
    const imageFor = (file: string, proof: boolean): number | null => {
      const known = images.get(file)
      if (known) return known.pageId
      const pageId = src.filePageIds.get(file)
      if (pageId === undefined) return null
      const id = idOf(pageId, `image "${file}"`, out.skipped)
      if (id === null) return null
      images.set(file, { id, pageId, proof })
      return pageId
    }
    const seen = new Set<string>()
    for (const p of page.printings) {
      const key = `${p.setName}|${p.code}|${p.rarity}`
      if (seen.has(key)) continue
      seen.add(key)
      const abbr = rushRarityAbbr(p.rarity)
      const hit = abbr === null ? null : rushPrintingFile(src.galleryFiles, p.code, abbr)
      const pageId = hit ? imageFor(hit.file, hit.proof) : null
      out.printings.push({
        cardId,
        setName: p.setName,
        setCode: p.code,
        setRarity: p.rarity,
        setRarityCode: `${abbr ?? ''}${pageId === null || abbr === null ? '' : `:${pageId}`}`
      })
      const prefix = setPrefix(p.code)
      if (!sets.has(p.setName)) sets.set(p.setName, { setName: p.setName, setCode: prefix })
    }
    if (page.image && src.filePageIds.has(page.image))
      imageFor(page.image, /-OP\.[a-z]+$/i.test(page.image))

    const files = [...images.keys()].sort((a, b) =>
      a === page.image ? -1 : b === page.image ? 1 : byName(a, b)
    )
    files.forEach((file, i) => {
      const img = images.get(file)!
      out.images.push({ imageId: img.id, cardId, sortOrder: i, file, proof: img.proof ? 1 : 0 })
    })
  }
  out.sets = [...sets.values()].sort((a, b) => byName(a.setName, b.setName))
  return out
}
