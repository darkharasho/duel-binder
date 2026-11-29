import { ascPattern } from '@shared/scan/ascPattern'
import { reverseVersion } from '@shared/scan/reverseHolo'
import type { ScanDraft, ScanPrinting } from '@shared/scan/types'
import type { RawSignals } from './engine'
import type { ResolveContext } from './resolve'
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
 * A draft of an English Ascended Heroes card set to the reverse its foil symbol shows (ascPattern):
 * Energy Symbol Pattern, or the card's other pattern, its ball or a Team Rocket card's R; else to
 * Normal when its body reads plain against the reference (reverseVersion, desktop only); else left
 * flagged. Its options lose the leftover row either way.
 * `item` itself when the step doesn't apply: a graded slab or art found only by the holder search
 * (the window is off there), a card of another set, or one whose own versions aren't Energy
 * Symbol Pattern plus exactly one other pattern. The caller leaves out a best guess.
 */
export function applyAscPattern(
  item: ScanDraft,
  raw: Pick<RawSignals, 'slab' | 'artVia'> & { version?: VersionCues | null },
  refs: ResolveContext['reverseRefs']
): ScanDraft {
  if (raw.slab || raw.artVia === 'holder') return item
  const options = dropAscLeftover(item.options)
  const mine = options.filter((o) => o.cardId === item.cardId && isAsc(o))
  const energy = mine.find((o) => o.rarity === ENERGY)
  const balls = mine.filter((o) => isBall(o.rarity))
  const rocket = mine.find((o) => o.rarity === 'Reverse Holofoil')
  const other = balls.length === 1 && !rocket ? balls[0] : !balls.length ? rocket : undefined
  if (!energy || !other) return item
  const otherKind = isBall(other.rarity) ? 'ball' : 'rocket'
  const cues = raw.version
  const read = ascPattern(cues?.asc?.[item.imageId], otherKind)
  const named = (p: ScanPrinting): ScanDraft => ({
    ...item,
    options,
    printingId: p.printingId,
    setCode: p.setCode,
    rarity: p.rarity,
    flag: null
  })
  if (read === 'energy') return named(energy)
  if (read === otherKind) return named(other)
  const ref = refs && cues?.body ? refs(item.imageId) : null
  const normal = mine.find((o) => o.rarity === 'Normal')
  if (ref && normal && reverseVersion(cues!.body, ref) === 'Normal') return named(normal)
  // Still flagged; a draft set to the dropped row moves to one of the card's real versions.
  if (options.some((o) => o.printingId === item.printingId)) return { ...item, options }
  const { printingId, setCode, rarity } = normal ?? energy
  return { ...item, options, printingId, setCode, rarity }
}
