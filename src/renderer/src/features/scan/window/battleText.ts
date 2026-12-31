import type { BattleBoard } from '@shared/battle'
import { formatUsd } from '@/lib/format'

type Scored = Pick<BattleBoard, 'score' | 'count'>

/** A score as the battle counts it: "$121.55" or "30 pts". */
export const scoreText = (battle: Scored, n: number): string =>
  battle.score === 'price' ? formatUsd(n) : `${n} pts`

/** How many cards count: "5 hits", or "5 cards" when every one does. */
export const countText = (battle: Scored, n: number): string => {
  const word = battle.count === 'all' ? 'card' : 'hit'
  return `${n} ${word}${n === 1 ? '' : 's'}`
}
