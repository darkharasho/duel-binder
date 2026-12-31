import { RARITY_ROWS, defaultRarities, isPoints, type RarityRules } from '@shared/battleSetup'
import type { GameId } from '@shared/games'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { NumberInput } from './NumberInput'

/** Which of a game's rarities are hits, and what each is worth. */
export function RarityTable({
  game,
  rules,
  hits,
  points,
  onChange
}: {
  game: GameId
  rules: RarityRules
  /** Shows the ticks for what is a hit. */
  hits: boolean
  /** Shows the points. */
  points: boolean
  onChange: (rules: RarityRules) => void
}): React.JSX.Element {
  const set = (key: string, patch: Partial<RarityRules[string]>): void =>
    onChange({ ...rules, [key]: { ...rules[key], ...patch } })
  const rows = RARITY_ROWS[game].filter((r) => points || !r.bonus)
  return (
    <section aria-label="Rarities" className="rounded-xl border border-white/[0.08]">
      <div className="flex items-center gap-3 border-b border-white/[0.06] px-3 py-1.5 text-xs text-muted-foreground">
        <span className="flex-1">Rarity</span>
        {hits && <span className="w-8 text-center">Hit</span>}
        {points && <span className="w-20">Points</span>}
        <Button variant="ghost" size="xs" onClick={() => onChange(defaultRarities(game))}>
          Reset points
        </Button>
      </div>
      <ul className="px-3 py-1">
        {rows.map((r) => (
          <li key={r.key} className="flex h-9 items-center gap-3 text-sm">
            <span className="min-w-0 flex-1 truncate" title={r.label}>
              {r.label}
            </span>
            {hits && (
              <span className="flex w-8 justify-center">
                {!r.bonus && (
                  <Checkbox
                    aria-label={`${r.label} is a hit`}
                    checked={rules[r.key].hit}
                    onCheckedChange={(on) => set(r.key, { hit: on === true })}
                  />
                )}
              </span>
            )}
            {points && (
              <NumberInput
                label={`Points for ${r.label}`}
                value={rules[r.key].points}
                valid={isPoints}
                onCommit={(n) => set(r.key, { points: n })}
              />
            )}
            {/* Lines the columns up under the header's button. */}
            <span aria-hidden className="w-[5.5rem] shrink-0" />
          </li>
        ))}
      </ul>
    </section>
  )
}
