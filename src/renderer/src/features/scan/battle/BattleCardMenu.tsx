import { ChevronDownIcon, Swords } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { SIDE_COLORS } from './sideColors'

/** The side a card is on in the rip battle, and the menu that changes it. */
export function BattleCardMenu({
  cardName,
  side,
  sides,
  manual,
  onMove,
  onMoveFrom
}: {
  cardName: string
  /** The id of its side; null for none. */
  side: string | null
  sides: { id: string; name: string }[]
  /** Whether sides are swapped by hand, so a late swap can be put right from a card on. */
  manual: boolean
  /** Puts the card on a side; null leaves it out. */
  onMove: (to: string | null) => void
  onMoveFrom: (to: string) => void
}): React.JSX.Element {
  const at = sides.findIndex((s) => s.id === side)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Battle side for ${cardName}`}
        className="flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-full border border-white/[0.12] px-2 text-xs hover:bg-white/[0.08]"
      >
        {at < 0 ? (
          <Swords aria-hidden className="size-3 shrink-0 text-white/50" />
        ) : (
          <span
            aria-hidden
            className="size-2.5 shrink-0 rounded-full"
            style={{ backgroundImage: SIDE_COLORS[at % SIDE_COLORS.length] }}
          />
        )}
        <span className="truncate">{at < 0 ? 'No side' : sides[at].name}</span>
        <ChevronDownIcon aria-hidden className="size-3 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {sides
          .filter((s) => s.id !== side)
          .map((s) => (
            <DropdownMenuItem key={s.id} onSelect={() => onMove(s.id)}>
              Move to {s.name}
            </DropdownMenuItem>
          ))}
        {manual && (
          <>
            <DropdownMenuSeparator />
            {sides.map((s) => (
              <DropdownMenuItem key={s.id} onSelect={() => onMoveFrom(s.id)}>
                Move this and everything after it to {s.name}
              </DropdownMenuItem>
            ))}
          </>
        )}
        {side !== null && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onMove(null)}>Leave out of battle</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
