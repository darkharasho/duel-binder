import { ascPattern } from '@shared/scan/ascPattern'
import type { ScanDraft, ScanPrinting } from '@shared/scan/types'
import type { RawSignals } from './engine'
import type { VersionCues } from './vision/pokemonVersion'

const ENERGY = 'Energy Symbol Pattern'
const isBall = (rarity: string): boolean => / Ball Pattern$/.test(rarity)
const isAsc = (p: ScanPrinting): boolean => p.language === 'en' && p.setCode.startsWith('ASC ')

/**
 * Options without Ascended Heroes' leftover row: a card with a ball pattern is also listed with a
 * "Reverse Holofoil" no one sells (no product, no price), not a version of its own. A Team Rocket
 * card has no ball; its Reverse Holofoil is its R pattern, and stays.
 */
export function dropAscLeftover(options: ScanPrinting[]): ScanPrinting[] {
  const balled = new Set(options.filter((o) => isAsc(o) && isBall(o.rarity)).map((o) => o.cardId))
  return options.filter(
    (o) => !(isAsc(o) && o.rarity === 'Reverse Holofoil' && balled.has(o.cardId))
  )
}

/**
 * The card's two pattern reverses among options: its Energy Symbol Pattern and its other one, the
 * ball, or a Team Rocket card's R (its Reverse Holofoil). Null unless it is an English Ascended
 * Heroes card with Energy Symbol Pattern plus exactly one other pattern.
 */
export function ascPair(
  cardId: number,
  options: ScanPrinting[]
): { energy: ScanPrinting; other: ScanPrinting; kind: 'ball' | 'rocket' } | null {
  const mine = dropAscLeftover(options).filter((o) => o.cardId === cardId && isAsc(o))
  const energy = mine.find((o) => o.rarity === ENERGY)
  const balls = mine.filter((o) => isBall(o.rarity))
  const rocket = mine.find((o) => o.rarity === 'Reverse Holofoil')
  const other = balls.length === 1 && !rocket ? balls[0] : !balls.length ? rocket : undefined
  if (!energy || !other) return null
  return { energy, other, kind: isBall(other.rarity) ? 'ball' : 'rocket' }
}

/**
 * A draft of an English Ascended Heroes card set to the reverse its foil symbol shows (ascPattern):
 * Energy Symbol Pattern, or the card's other pattern (ascPair). Else left as it was, flagged
 * (useScanLoop settles its row once later frames name one), moved to its Normal or Holofoil when
 * it was on the leftover row. Its options lose the leftover row either way. No pattern is named
 * in a graded slab or on art found only by the holder search (the window is off there).
 * `item` itself when it has no such pair. The caller leaves out a best guess.
 */
export function applyAscPattern(
  item: ScanDraft,
  raw: Pick<RawSignals, 'slab' | 'artVia'> & { version?: VersionCues | null }
): ScanDraft {
  const pair = ascPair(item.cardId, item.options)
  if (!pair) return item
  const options = dropAscLeftover(item.options)
  const blind = raw.slab || raw.artVia === 'holder'
  const read = blind ? null : ascPattern(raw.version?.asc?.[item.imageId], pair.kind)
  const on = (p: ScanPrinting, flag: ScanDraft['flag']): ScanDraft => ({
    ...item,
    options,
    printingId: p.printingId,
    setCode: p.setCode,
    rarity: p.rarity,
    flag
  })
  if (read === 'energy') return on(pair.energy, null)
  if (read === pair.kind) return on(pair.other, null)
  // No Normal from the body check (reverseVersion): these reverses are foiled only in the
  // symbol, so their body reads plain (37 of Grimmeister's frames were read Normal).
  const mine = options.filter((o) => o.cardId === item.cardId)
  const kept = options.find((o) => o.printingId === item.printingId)
  const plain = mine.find((o) => o.rarity === 'Normal') ?? mine.find((o) => o.rarity === 'Holofoil')
  return on(kept ?? plain ?? pair.energy, item.flag)
}
