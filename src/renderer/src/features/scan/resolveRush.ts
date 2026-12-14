import { rushRarityRank } from '@shared/games/rush'
import { findRushCodes } from '@shared/scan/rushCode'
import {
  ART_FAR_DISTANCE,
  ART_MATCH_DEPTH,
  ART_MAX_DISTANCE,
  ART_MAX_DISTANCE_IN_SET,
  RUSH_ART_MIN_MARGIN,
  RUSH_SAME_ART
} from '@shared/scan/thresholds'
import type { ScanDraft, ScanPrinting } from '@shared/scan/types'
import type { RawSignals } from './engine'
import type { ResolveContext, ScanOutcome } from './resolve'
import { oneDigitApart } from './resolveOnePiece'

/**
 * Rush Duel cards (game 'rush'). A printing is a code ("RD/KP16-JP025") and a rarity; a code
 * often comes in several rarities with the same art (a Secret Rare and its Super Rare twin), and a
 * card is often reprinted under other codes. Printings with a Yugipedia scan of their own have
 * that image only; the rest borrow every image of the card (scan.ts).
 *
 * So a frame is read as: the card, by a code read on the band when exactly one read code is in
 * the catalog, else by the closest art when it leads every other card's by RUSH_ART_MIN_MARGIN. A
 * read one digit off confident art's code is taken as misread (the art stands); one that names
 * another card otherwise is unsure. Then the code: the read one, else the card's only code, else
 * the picked set's, else the one whose own art leads every other code's by more than
 * RUSH_SAME_ART, else the user picks the printing. Then the rarity (settleRarity). A row whose
 * printing is unsettled is a version to pick (scanLook.ts): never priced as known. One whose rarity
 * alone is unsettled is its most common rarity, flagged to check.
 */
export async function resolveRushSignals(
  raw: RawSignals,
  ctx: ResolveContext
): Promise<ScanOutcome> {
  if (!raw.found) return { kind: 'none' }
  let read = await readCode(raw, ctx)
  const artCard = await confidentCard(raw, ctx)
  if (read && artCard !== null && read.cardId !== artCard) {
    const codes = (await ctx.lookups.printingsForCards([artCard])).map((p) => p.setCode)
    const sans = (c: string): string => c.replace(/^RD\//i, '')
    // The code's digits are small and soft; art that far ahead of every other card isn't.
    if (!codes.some((c) => oneDigitApart(sans(read!.code), sans(c)))) return { kind: 'unsure' }
    read = null
  }
  const item = read
    ? await byCode(read.printings, raw, ctx)
    : artCard !== null
      ? await byArt(artCard, raw, ctx)
      : null
  if (item) return { kind: 'recognized', item }
  const [top] = raw.art
  return top && top.distance > ART_FAR_DISTANCE ? { kind: 'none', far: true } : { kind: 'unsure' }
}

interface Read {
  code: string
  cardId: number
  printings: ScanPrinting[]
}

/** The code read on the band, when exactly one code read is in the catalog. */
async function readCode(raw: RawSignals, ctx: ResolveContext): Promise<Read | null> {
  const codes = [...new Set(raw.codeTexts.flatMap((t) => findRushCodes(t)))]
  const found: Read[] = []
  for (const code of codes) {
    const printings = await ctx.lookups.printingsByCode(code)
    if (printings.length) found.push({ code, cardId: printings[0].cardId, printings })
  }
  return found.length === 1 ? found[0] : null
}

/**
 * The card of the closest artwork, when it is close enough and RUSH_ART_MIN_MARGIN ahead of the
 * closest artwork of any other card. An artwork missing from the catalog counts as another card.
 * With no other card in sight, the margin is unlimited if every candidate was ranked, else it
 * runs to the last match.
 */
async function confidentCard(raw: RawSignals, ctx: ResolveContext): Promise<number | null> {
  const [top] = raw.art
  const maxDistance = ctx.setPrintings ? ART_MAX_DISTANCE_IN_SET : ART_MAX_DISTANCE
  if (!top || top.distance > maxDistance) return null
  const cards = await ctx.lookups.cardsForImages(raw.art.map((a) => a.imageId))
  const cardOf = new Map(cards.map((c) => [c.imageId, c.cardId]))
  const card = cardOf.get(top.imageId)
  if (card === undefined) return null
  const rival = raw.art.find((a) => cardOf.get(a.imageId) !== card)
  const last = raw.art[raw.art.length - 1]
  const margin = rival
    ? rival.distance - top.distance
    : raw.art.length < ART_MATCH_DEPTH
      ? Infinity
      : last.distance - top.distance
  return margin >= RUSH_ART_MIN_MARGIN ? card : null
}

/** Lowest price first, unpriced last. */
const byPrice = (a: ScanPrinting, b: ScanPrinting): number =>
  (a.price ?? Infinity) - (b.price ?? Infinity)

/** The printings of a code read: the rarity settles among them. */
async function byCode(
  printings: ScanPrinting[],
  raw: RawSignals,
  ctx: ResolveContext
): Promise<ScanDraft | null> {
  const set = ctx.setPrintings && new Set(ctx.setPrintings.map((p) => p.printingId))
  const otherSet = set !== null && !printings.some((p) => set.has(p.printingId))
  return draft(printings, raw, ctx, 'code', otherSet)
}

/** The card's code, from its art (see resolveRushSignals), or a pick across its codes. */
async function byArt(
  cardId: number,
  raw: RawSignals,
  ctx: ResolveContext
): Promise<ScanDraft | null> {
  const all = await ctx.lookups.printingsForCards([cardId])
  if (!all.length) return null
  let codes = groupByCode(all)
  if (codes.length > 1 && ctx.setPrintings) {
    const set = new Set(ctx.setPrintings.map((p) => p.printingId))
    const inSet = codes.filter((c) => c.some((p) => set.has(p.printingId)))
    if (inSet.length) codes = inSet
  }
  if (codes.length > 1) codes = byOwnArt(codes, all, raw)
  if (codes.length === 1) return draft(codes[0], raw, ctx, 'art', false)
  const options = codes.flat()
  const [first] = codes
    .map((c) => [...c].sort(byPrice)[0])
    .sort((a, b) => a.setCode.localeCompare(b.setCode))
  return toDraft(first, options, raw, 'pick-printing', 'art')
}

function groupByCode(printings: ScanPrinting[]): ScanPrinting[][] {
  const out = new Map<string, ScanPrinting[]>()
  for (const p of printings) {
    const key = p.setCode.toUpperCase()
    out.set(key, [...(out.get(key) ?? []), p])
  }
  return [...out.values()]
}

/**
 * The image each printing has to itself: its only image, when no other printing of the card lists
 * it. A printing that borrows the card's images has none.
 */
export function ownImages(all: ScanPrinting[]): Map<number, number> {
  const count = new Map<number, number>()
  for (const p of all) for (const id of new Set(p.imageIds)) count.set(id, (count.get(id) ?? 0) + 1)
  const out = new Map<number, number>()
  for (const p of all) {
    const [only] = p.imageIds
    if (p.imageIds.length === 1 && count.get(only) === 1) out.set(p.printingId, only)
  }
  return out
}

/**
 * The code whose closest own image leads every other code's by more than RUSH_SAME_ART, alone;
 * else all of `codes`. An image not matched counts as farther than the last match.
 */
function byOwnArt(codes: ScanPrinting[][], all: ScanPrinting[], raw: RawSignals): ScanPrinting[][] {
  const own = ownImages(all)
  const distanceOf = new Map(raw.art.map((a) => [a.imageId, a.distance]))
  const beyond = (raw.art[raw.art.length - 1]?.distance ?? 0) + 1
  const closest = codes.map((c) =>
    Math.min(
      Infinity,
      ...c.flatMap((p) => {
        const id = own.get(p.printingId)
        return id === undefined ? [] : [distanceOf.get(id) ?? beyond]
      })
    )
  )
  const best = closest.indexOf(Math.min(...closest))
  if (closest[best] === Infinity) return codes
  const leads = closest.every((d, i) => i === best || d - closest[best] > RUSH_SAME_ART)
  return leads ? [codes[best]] : codes
}

/** A code's printings as a draft, its rarity settled (settleRarity) or left to check. */
async function draft(
  printings: ScanPrinting[],
  raw: RawSignals,
  ctx: ResolveContext,
  via: 'code' | 'art',
  otherSet: boolean
): Promise<ScanDraft | null> {
  const { printing, certain } = await settleRarity(printings, raw, ctx)
  // An unsettled rarity outranks another set: 'other-set' would price the row as known.
  const flag = !certain ? 'check-rarity' : otherSet ? 'other-set' : null
  return toDraft(printing, printings, raw, flag, via)
}

/**
 * The printing among a code's `printings` the frame shows, and whether that is certain: when the
 * code comes in one rarity, or when every printing has an image of its own, the closest is close
 * enough to be a match, leads every other rarity's by RUSH_ART_MIN_MARGIN, and their arts are more
 * than RUSH_SAME_ART apart (artDistance). Never by foil or price, and never by the scan settings'
 * rarity (defaultRarity): that one setting is Yu-Gi-Oh!'s, hidden for Rush, so a Rush tester could
 * neither see nor clear it. Otherwise the most common rarity (rushRarityRank; the cheaper of a
 * tie), to be checked: the rarity toggle switches it.
 */
export async function settleRarity(
  printings: ScanPrinting[],
  raw: RawSignals,
  ctx: Pick<ResolveContext, 'setPrintings' | 'artDistance'>
): Promise<{ printing: ScanPrinting; certain: boolean }> {
  const sorted = [...printings].sort(byPrice)
  const rarities = [...new Set(sorted.map((p) => p.rarity))]
  if (rarities.length === 1) return { printing: sorted[0], certain: true }
  const byArt = await rarityByArt(sorted, raw, ctx)
  if (byArt) return { printing: byArt, certain: true }
  // A stable sort: among one rarity, the cheapest stays first.
  const common = [...sorted].sort((a, b) => rushRarityRank(a.rarity) - rushRarityRank(b.rarity))
  return { printing: common[0], certain: false }
}

/** The printing whose own art clearly tells it from every other rarity's (see settleRarity). */
async function rarityByArt(
  printings: ScanPrinting[],
  raw: RawSignals,
  { setPrintings, artDistance }: Pick<ResolveContext, 'setPrintings' | 'artDistance'>
): Promise<ScanPrinting | null> {
  if (!artDistance) return null
  const maxDistance = setPrintings ? ART_MAX_DISTANCE_IN_SET : ART_MAX_DISTANCE
  const images = printings.map((p) => p.imageIds)
  if (images.some((i) => i.length !== 1)) return null
  if (new Set(images.map(([id]) => id)).size !== printings.length) return null
  const distanceOf = new Map(raw.art.map((a) => [a.imageId, a.distance]))
  const beyond = (raw.art[raw.art.length - 1]?.distance ?? 0) + 1
  const d = (p: ScanPrinting): number => distanceOf.get(p.imageIds[0]) ?? beyond
  const best = printings.filter((p) => distanceOf.has(p.imageIds[0])).sort((a, b) => d(a) - d(b))[0]
  if (!best || d(best) > maxDistance) return null
  const others = printings.filter((p) => p.rarity !== best.rarity)
  if (others.some((o) => d(o) - d(best) < RUSH_ART_MIN_MARGIN)) return null
  for (const o of others) {
    const apart = await artDistance(best.imageIds[0], o.imageIds[0])
    if (apart === null || apart <= RUSH_SAME_ART) return null
  }
  return best
}

function toDraft(
  printing: ScanPrinting,
  options: ScanPrinting[],
  raw: RawSignals,
  flag: ScanDraft['flag'],
  via: 'code' | 'art'
): ScanDraft | null {
  const matched = new Set(raw.art.map((a) => a.imageId))
  const imageId =
    printing.imageIds.find((id) => matched.has(id)) ?? printing.imageIds[0] ?? raw.art[0]?.imageId
  if (imageId === undefined) return null
  return {
    game: 'rush',
    cardId: printing.cardId,
    name: printing.name,
    imageId,
    printingId: printing.printingId,
    setCode: printing.setCode,
    rarity: printing.rarity,
    options,
    flag,
    via
  }
}
