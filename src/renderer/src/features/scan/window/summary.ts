import type { ScanSummary, ScanSummaryCard } from '@shared/scanWindow'
import { listValue, priceOf, shownPhoto, versionToPick } from '../scanLook'
import type { ScanRow } from '../session'

/** How many pulls the summary's podium stands up. */
export const TOP_PULLS = 3

/** A Rush card whose rarity or printing is still to pick names none: its rarity is a placeholder's. */
const rarityOf = (row: ScanRow): string | null =>
  row.game === 'rush' && versionToPick(row) ? null : row.rarity

const card = (row: ScanRow): ScanSummaryCard => ({
  key: row.key,
  cardId: row.cardId,
  name: row.name,
  imageId: row.imageId,
  photoId: shownPhoto(row),
  detail: [row.setCode, rarityOf(row)].filter(Boolean).join(' · '),
  setCode: row.setCode,
  rarity: rarityOf(row),
  quantity: row.quantity,
  price: priceOf(row) ?? null,
  raw: row.slab === true,
  guess: row.guess === true
})

/**
 * The list as the summary screen shows it. Value and unpriced copies are the Review list's own, so
 * the two never disagree. A best guess counts towards the value as it does there, but like a pull
 * it never counts as a hit. The summary always has a hit though: the dearest card known to be in
 * hand, or with none of those priced a known card, or failing that the best guess. Its top
 * pulls are the hit and the dearest priced known cards after it, up to TOP_PULLS.
 */
export function sessionSummary(rows: ScanRow[], hitPrice: number): ScanSummary {
  const { value, unpriced } = listValue(rows)
  const list = rows.map(card).sort((a, b) => (b.price ?? -1) - (a.price ?? -1))
  const hit =
    list.find((c) => !c.guess && c.price != null) ?? list.find((c) => !c.guess) ?? list[0] ?? null
  // The hit, then the next dearest priced cards known to be in hand: a guess never stands on it.
  const top = hit
    ? [hit, ...list.filter((c) => c !== hit && !c.guess && c.price != null)].slice(0, TOP_PULLS)
    : []
  return {
    value,
    unpriced,
    cards: rows.reduce((n, r) => n + r.quantity, 0),
    hits: list.reduce(
      (n, c) => n + (!c.guess && c.price != null && c.price >= hitPrice ? c.quantity : 0),
      0
    ),
    hit,
    top,
    list
  }
}
