import type { ScanDraft } from '@shared/scan/types'
import type { ScanRow } from './session'

/** The scanner's frosted glass: cards, chips and buttons over the blurred camera. */
export const GLASS = 'border border-white/[0.13] bg-white/[0.07] backdrop-blur-xl'

/**
 * A Pokémon card whose version the scanner couldn't tell, or a Rush Duel card whose printing it
 * couldn't: its printing is only a placeholder (the cheapest), so it has no price of its own, names
 * no rarity, and waits for its version to be picked. A Rush card whose rarity alone is unsure is
 * not one: like Yu-Gi-Oh!, it is its code's most common rarity, to check (the rarity toggle).
 */
export const versionToPick = (d: Pick<ScanDraft, 'game' | 'flag'>): boolean =>
  (d.game === 'pkm' || d.game === 'rush') && d.flag === 'pick-printing'

/** The row's printing, or null while it has none (none matched, or a version still to pick). */
export const printingOf = (row: Pick<ScanDraft, 'game' | 'flag' | 'printingId'>): number | null =>
  versionToPick(row) ? null : row.printingId

/** Rows saved before prices existed have no `price` key at all. */
export const priceOf = (row: ScanRow): number | null | undefined => {
  const printingId = printingOf(row)
  return printingId === null
    ? undefined
    : row.options.find((o) => o.printingId === printingId)?.price
}

/** The lowest and highest of the card's option prices, when they differ; for a version or printing still to pick. */
export function priceRange(
  row: Pick<ScanDraft, 'cardId' | 'options'>
): { low: number; high: number } | null {
  const prices = row.options.flatMap((o) =>
    o.cardId === row.cardId && o.price != null ? [o.price] : []
  )
  if (!prices.length) return null
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  return low === high ? null : { low, high }
}

/**
 * A scan list's value: the sum over rows with a price, and how many copies have none. Unpriced copies
 * are left out of `value`, never counted as $0, so the list can say so.
 */
export function listValue(rows: ScanRow[]): { value: number; priced: number; unpriced: number } {
  let value = 0
  let priced = 0
  let unpriced = 0
  for (const r of rows) {
    const p = priceOf(r)
    if (p == null) unpriced += r.quantity
    else {
      value += p * r.quantity
      priced++
    }
  }
  return { value, priced, unpriced }
}

/**
 * The printing whose own photo shows for a row, as for a collection entry (scanFor): only when
 * the row keeps its card's first artwork, so an alternate artwork the art match picked stays.
 * The photo is how a printing whose art YGOPRODeck doesn't have (Manga-Style, an overframe)
 * shows as itself.
 */
export function photoFor(
  row: Pick<ScanDraft, 'options' | 'printingId' | 'imageId'>
): number | null {
  const own = row.options.find((o) => o.printingId === row.printingId)
  return own && own.imageIds[0] === row.imageId ? own.printingId : null
}

/**
 * The photo the stream overlay and summary show for a draft (photoFor): when its printing is sure,
 * or when a reference scan told its art (artPrintings) though not its foil. An overframe is found
 * by its art family (overframe Ultra, Prismatic and Grand Master look alike), so it stays flagged
 * Check rarity; its family's photo is still its art, where the default art would be the plain card.
 */
export function shownPhoto(
  row: Pick<ScanDraft, 'options' | 'printingId' | 'imageId' | 'flag' | 'artPrintings'>
): number | null {
  const unsure = row.flag === 'pick-printing' || row.flag === 'check-rarity'
  if (unsure && !(row.printingId !== null && row.artPrintings?.includes(row.printingId)))
    return null
  return photoFor(row)
}
