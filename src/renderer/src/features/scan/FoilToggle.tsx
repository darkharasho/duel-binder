import { SparklesIcon, StarIcon } from 'lucide-react'
import { rarityShort } from '@shared/rarityAbbr'
import { cn } from '@/lib/utils'
import { rarityTwin } from './rarityTwin'
import { finishTwin } from './resolveMagic'
import { reverseTwin } from './reverseCheck'
import type { ScanRow } from './session'

/**
 * A row's finish switch: picks the same printing in the other finish, as picking it from the
 * printing list would (its price and collection entry follow). A Magic row gets "Foil", shown
 * only when its printing comes in both finishes; a Pokémon row gets "RH" (reverse holo), shown
 * only when its printing has a reverse-holo twin (or, on a reverse, a non-reverse one). A Yu-Gi-Oh!
 * or Rush row gets its code's higher rarity, named short ("ScR", "SPR"), shown only when the code
 * comes in exactly two rarities (rarityTwin); pressed while the row is on the higher one.
 */
export function FoilToggle({
  row,
  onPick,
  disabled = false,
  className
}: {
  row: Pick<ScanRow, 'game' | 'printingId' | 'options'>
  onPick: (printingId: number) => void
  disabled?: boolean
  className?: string
}): React.JSX.Element | null {
  if (row.printingId === null) return null
  const game = row.game ?? 'ygo'
  if (game === 'ygo' || game === 'rush') return <RarityToggle {...{ row, onPick, disabled, className }} />
  if (game !== 'mtg' && game !== 'pkm') return null
  const pokemon = row.game === 'pkm'
  const current = row.options.find((o) => o.printingId === row.printingId)
  const twin = current && (pokemon ? reverseTwin : finishTwin)(current, row.options)
  if (!current || !twin) return null
  const on = pokemon
    ? current.rarity === 'Reverse Holofoil'
    : / \((Foil|Etched Foil)\)$/.test(current.rarity)
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={pokemon ? 'Reverse holo' : undefined}
      disabled={disabled}
      onClick={() => onPick(twin.printingId)}
      className={toggleLook(on, className)}
    >
      {pokemon ? (
        <StarIcon aria-hidden className="size-3.5 shrink-0" />
      ) : (
        <SparklesIcon aria-hidden className="size-3.5 shrink-0" />
      )}
      {pokemon ? 'RH' : 'Foil'}
    </button>
  )
}

const toggleLook = (on: boolean, className?: string): string =>
  cn(
    'flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs disabled:opacity-40',
    on
      ? 'border-amber-300/50 bg-amber-300/15 text-amber-200'
      : 'border-white/[0.12] bg-white/[0.08] text-white/75 hover:bg-white/[0.14]',
    className
  )

function RarityToggle({
  row,
  onPick,
  disabled,
  className
}: {
  row: Pick<ScanRow, 'printingId' | 'options'>
  onPick: (printingId: number) => void
  disabled: boolean
  className?: string
}): React.JSX.Element | null {
  const current = row.options.find((o) => o.printingId === row.printingId)
  const pair = current && rarityTwin(current, row.options)
  if (!current || !pair) return null
  const on = pair.higher === current
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={pair.higher.rarity}
      title={pair.higher.rarity}
      disabled={disabled}
      onClick={() => onPick(pair.twin.printingId)}
      className={toggleLook(on, className)}
    >
      <SparklesIcon aria-hidden className="size-3.5 shrink-0" />
      {rarityShort(pair.higher.rarity)}
    </button>
  )
}
