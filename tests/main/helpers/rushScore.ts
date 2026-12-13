import type { ScanOutcome } from '../../../src/renderer/src/features/scan/resolve'

export interface RushTruth {
  /** 'RD/KP16-JP025' */
  code: string
  /** The printing's set_rarity: 'Secret Rare'. */
  rarity: string
}

export interface RushScore {
  /** right, wrong, unsure or none. */
  result: 'right' | 'wrong' | 'unsure' | 'none'
  /** Right by a rarity pick whose choices include the photo's rarity (counted on its own line). */
  rarityPick: boolean
  /** Unsure with the photo's printing among the choices. */
  inOptions: boolean
  why: string
}

/**
 * The Rush gate's scoring (spec step 5): right is the photo's code with its rarity, or a rarity
 * pick offering it. Wrong is another code (so another card) or a claimed wrong rarity, and a
 * rarity pick that doesn't offer the photo's rarity, since the user couldn't pick it. A printing
 * pick is unsure: never wrong, never toward the floor.
 */
export function scoreRush(outcome: ScanOutcome, truth: RushTruth): RushScore {
  const score = (
    result: RushScore['result'],
    why = '',
    extra: Partial<RushScore> = {}
  ): RushScore => ({ result, rarityPick: false, inOptions: false, why, ...extra })
  if (outcome.kind !== 'recognized') return score(outcome.kind)
  const { item } = outcome
  const code = truth.code.toUpperCase()
  const isOwn = (o: { setCode: string; rarity: string }): boolean =>
    o.setCode.toUpperCase() === code && o.rarity === truth.rarity
  if (item.flag === 'pick-printing')
    return score('unsure', '', { inOptions: item.options.some(isOwn) })
  if ((item.setCode ?? '').toUpperCase() !== code) return score('wrong', 'code')
  if (item.flag === 'check-rarity')
    return item.options.some(isOwn)
      ? score('right', '', { rarityPick: true })
      : score('wrong', 'rarity not offered')
  return item.rarity === truth.rarity ? score('right') : score('wrong', 'rarity')
}
