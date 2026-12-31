import { sideName } from '@shared/battleSetup'
import { formatUsd } from '@/lib/format'
import { useScanHub } from '../ScanHub'
import { BattleCardMenu } from './BattleCardMenu'
import { isCounted, sideOf, valueOf, type BattleEntry } from './log'

/** Every card of the battle by side, those already added to the collection included. */
export function BattleCards(): React.JSX.Element | null {
  const { battle } = useScanHub()
  const { state } = battle
  if (!state) return null
  const sides = state.setup.sides.map((s, i) => ({ id: s.id, name: sideName(s, i) }))
  const price = state.setup.rules.score === 'price'
  // Newest first, as the scan list.
  const cards = state.entries.toReversed().map((entry) => ({
    entry,
    side: sideOf(state, entry),
    counted: isCounted(state, entry)
  }))
  const groups = [
    ...sides.map((s) => ({ ...s, cards: cards.filter((c) => c.counted && c.side === s.id) })),
    {
      id: 'uncounted',
      name: 'Not counted',
      cards: cards.filter((c) => !c.counted && !c.entry.out)
    },
    { id: 'out', name: 'Left out', cards: cards.filter((c) => c.entry.out) }
  ].filter((g) => g.cards.length > 0)

  const worth = (e: BattleEntry): string => {
    if (price && e.row.price === null) return 'No price'
    const n = valueOf(state, e) * e.row.quantity
    return price ? formatUsd(n) : `${n} pts`
  }

  if (groups.length === 0)
    return <p className="py-8 text-center text-sm text-muted-foreground">No cards yet.</p>
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <section key={g.id} aria-label={g.name}>
          <h3 className="mb-1 text-sm font-semibold">{g.name}</h3>
          <ul className="flex flex-col">
            {g.cards.map(({ entry: e, side, counted }) => (
              <li
                key={e.id}
                className="flex h-10 items-center gap-3 border-b border-white/[0.06] text-sm last:border-b-0"
              >
                <span className="min-w-0 flex-1 truncate">
                  <span>{e.row.name}</span>
                  {e.row.quantity > 1 && (
                    <span className="text-muted-foreground"> ×{e.row.quantity}</span>
                  )}
                  {e.row.guess && !e.accepted && (
                    <span className="text-xs text-amber-300"> Best guess</span>
                  )}
                </span>
                {counted && <span className="shrink-0 tabular-nums">{worth(e)}</span>}
                <span className="flex w-36 min-w-0 shrink-0 justify-end">
                  <BattleCardMenu
                    cardName={e.row.name}
                    // A guess that doesn't count can be put on the side it was pulled for.
                    side={!counted && e.saved && e.row.guess ? null : side}
                    sides={sides}
                    manual={state.setup.assign === 'manual'}
                    onMove={(to) => battle.move(e.key, e.id, to)}
                    onMoveFrom={(to) => battle.moveFrom(e.key, e.id, to)}
                  />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
