import type { BattleBoard } from '@shared/battle'

/** What changed between two scoreboards, for the bar to celebrate. */
export interface BattleEvent {
  /** The one side that scored a hit; null for none, a removal, or more than one at once. */
  gainer: string | null
  /** How much its score rose (0 for a hit by price alone in rarity mode). */
  gain: number
  /** Hits in a row from the same side; non-hits between don't break it, another side's hit does. */
  streak: number
  /** A pull took the crown from another side (not to or from a tie). */
  leadChange: boolean
}

/** prev null is the first battle a window sees, which it shows without fanfare. */
export function battleEvent(
  prev: BattleBoard | null,
  next: BattleBoard,
  prevStreak: { key: string | null; n: number }
): BattleEvent {
  if (prev === null) return { gainer: null, gain: 0, streak: 0, leadChange: false }
  // Re-scored by the streamer, not by a pull: nothing to celebrate.
  if (prev.rev !== next.rev)
    return { gainer: null, gain: 0, streak: prevStreak.n, leadChange: false }
  const before = new Map(prev.sides.map((s) => [s.key, s]))
  // A new hit; a score rising alone is a price arriving for a hit already counted.
  const rose = next.sides.filter((s) => {
    const was = before.get(s.key)
    return was !== undefined && s.hits > was.hits
  })
  // A card changing sides (a corrected set) is no pull.
  const fell = next.sides.some((s) => s.hits < (before.get(s.key)?.hits ?? 0))
  const only = rose.length === 1 && !fell ? rose[0] : null
  const gain = only ? Math.max(0, only.score - (before.get(only.key)?.score ?? 0)) : 0
  // With every card counted, one worth nothing is no event.
  const gainer = only && (gain > 0 || next.count === 'hits') ? only.key : null
  const streak = gainer === null ? prevStreak.n : gainer === prevStreak.key ? prevStreak.n + 1 : 1
  // Only a pull flashes it: a price arriving or a removal moves the crown quietly.
  const leadChange =
    gainer !== null && prev.leader !== null && next.leader !== null && next.leader !== prev.leader
  return { gainer, gain, streak, leadChange }
}
