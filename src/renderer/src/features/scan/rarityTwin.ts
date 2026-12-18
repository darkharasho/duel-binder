import { chaseTier } from '@shared/chaseRarity'
import { rushRarityRank } from '@shared/games/rush'
import { rarityFamily, rarityRank } from '@shared/scan/rarity'
import type { ScanPrinting } from '@shared/scan/types'

/**
 * The printing's other rarity, when its code comes in exactly two (a Super Rare and its Secret Rare
 * twin, a Common and its Super Parallel Rare): the same card, code, language and variant in the
 * other rarity, and which of the two is the higher (Rush rarities ranked by rushRarityRank). A code
 * in more than two looks past its top chases (a Starlight, a Prismatic or Quarter Century Secret,
 * an Over Rush: chaseTier 2) to its usual two, an Ultra Rare and its Secret Rare say; a chase row
 * then has no one twin, and is changed from the printing list. Null for one rarity or three
 * besides the chases, for two that are one rarity in two variants, or when the other rarity has
 * no one printing to switch to.
 */
export function rarityTwin(
  p: ScanPrinting,
  all: ScanPrinting[]
): { twin: ScanPrinting; higher: ScanPrinting } | null {
  const code = p.setCode.toUpperCase()
  const same = all.filter(
    (o) => o.cardId === p.cardId && o.language === p.language && o.setCode.toUpperCase() === code
  )
  const rush = code.startsWith('RD/')
  let pool = same
  if (new Set(same.map((o) => o.rarity)).size !== 2) {
    const chase = (rarity: string): boolean => chaseTier(rush ? 'rush' : 'ygo', rarity) === 2
    if (chase(p.rarity)) return null
    pool = same.filter((o) => !chase(o.rarity))
  }
  const rarities = new Set(pool.map((o) => o.rarity))
  if (rarities.size !== 2) return null
  const other = pool.filter((o) => o.rarity !== p.rarity)
  if (rarityFamily(other[0].rarity) === rarityFamily(p.rarity)) return null
  const twins = other.filter((o) => (o.variant ?? null) === (p.variant ?? null))
  if (twins.length !== 1) return null
  const [twin] = twins
  const rank = rush ? rushRarityRank : rarityRank
  return { twin, higher: rank(twin.rarity) > rank(p.rarity) ? twin : p }
}
