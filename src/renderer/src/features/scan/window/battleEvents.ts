import type { Battle } from '@shared/battle'

/** What changed between two scoreboards, for the bar to celebrate. */
export interface BattleEvent {
  /** The one side that scored a hit; null for none, a removal, or more than one at once. */
  gainer: string | null
  /** How much its score rose (0 for a hit by price alone in rarity mode). */
  gain: number
  /** Hits in a row from the same side; non-hits between don't break it, another side's hit does. */
  streak: number
  /** The crown went from one side to another (not to or from a tie). */
  leadChange: boolean
}

/** prev null is the first battle a window sees, which it shows without fanfare. */
export function battleEvent(
  prev: Battle | null,
  next: Battle,
  prevStreak: { key: string | null; n: number }
): BattleEvent {
  if (prev === null) return { gainer: null, gain: 0, streak: 0, leadChange: false }
  const before = new Map(prev.sides.map((s) => [s.key, s]))
  const rose = next.sides.filter((s) => {
    const was = before.get(s.key)
    return was !== undefined && (s.hits > was.hits || s.score > was.score)
  })
  const one = rose.length === 1 ? rose[0] : null
  const gainer = one?.key ?? null
  const gain = one ? Math.max(0, one.score - (before.get(one.key)?.score ?? 0)) : 0
  const streak = gainer === null ? prevStreak.n : gainer === prevStreak.key ? prevStreak.n + 1 : 1
  const leadChange = prev.leader !== null && next.leader !== null && next.leader !== prev.leader
  return { gainer, gain, streak, leadChange }
}
