import { CheckIcon, ChevronDownIcon, LoaderCircleIcon } from 'lucide-react'
import { DropdownMenu as DropdownMenuPrimitive } from 'radix-ui'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { GAMES, type GameId } from '@shared/games'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useGame } from '@/lib/game'
import { cn } from '@/lib/utils'

/** The game's colour dot. */
export function GameDot({
  game,
  className
}: {
  game: GameId
  className?: string
}): React.JSX.Element {
  return (
    <span
      aria-hidden
      className={cn('size-[7px] shrink-0 rounded-full', className)}
      style={{ backgroundColor: GAMES[game].color }}
    />
  )
}

/** The game's dot, or a spinner while the switch to it loads. */
function GameMark({ game, loading }: { game: GameId; loading: boolean }): React.JSX.Element {
  return loading ? (
    <LoaderCircleIcon aria-hidden className="size-3 shrink-0 animate-spin text-muted-foreground" />
  ) : (
    <GameDot game={game} />
  )
}

/** The game the switches show: the one being switched to, else the one shown. */
function useShownGame(): { game: GameId; loading: boolean } {
  const { game, switchingTo } = useGame()
  return { game: switchingTo ?? game, loading: switchingTo !== null }
}

/** Switches the game, saying so when the switch fails. */
function useSwitch(): (g: string) => void {
  const { game, switchingTo, setGame } = useGame()
  return (g) => {
    if (g === (switchingTo ?? game)) return
    setGame(g as GameId).catch((e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Couldn't switch the game")
    )
  }
}

/** The menu of games, with a ✓ on the one shown. */
function GameMenu({
  align,
  roomy = false
}: {
  align: 'start' | 'end'
  /** Finger-sized rows, for the phone. */
  roomy?: boolean
}): React.JSX.Element {
  const { available } = useGame()
  const { game } = useShownGame()
  const choose = useSwitch()
  return (
    <DropdownMenuContent align={align} className="min-w-44 border-0 bg-popover shadow-lg">
      <DropdownMenuRadioGroup value={game} onValueChange={choose}>
        {available.map((g) => (
          <DropdownMenuPrimitive.RadioItem
            key={g}
            value={g}
            className={cn(
              'relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden focus:bg-accent focus:text-accent-foreground',
              roomy && 'min-h-11 px-3 text-[15px]'
            )}
          >
            <GameDot game={g} />
            {GAMES[g].name}
            <DropdownMenuPrimitive.ItemIndicator className="ml-auto">
              <CheckIcon className="size-4" />
            </DropdownMenuPrimitive.ItemIndicator>
          </DropdownMenuPrimitive.RadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  )
}

/**
 * The desktop sidebar's game switch, a mono pill under the D mark showing the game, opening a menu
 * of games. Only for accounts with more than one game.
 */
export function SidebarGameSwitch(): React.JSX.Element {
  const { game, loading } = useShownGame()
  const def = GAMES[game]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Switch game, showing ${def.name}`}
          className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full bg-chip px-3 font-mono text-xs font-medium text-foreground transition-colors duration-150 hover:bg-chip/70 focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-chip/70"
        >
          <GameMark game={def.id} loading={loading} />
          {def.name}
          <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
        </button>
      </DropdownMenuTrigger>
      <GameMenu align="start" />
    </DropdownMenu>
  )
}

/** The phone's game chip for page headers: the game shown, opening the menu of games. */
export function GameChip({ className }: { className?: string }): React.JSX.Element {
  const { game, loading } = useShownGame()
  const def = GAMES[game]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={
            loading ? `Switching game to ${def.name}` : `Switch game, showing ${def.name}`
          }
          aria-busy={loading || undefined}
          // The chip is small to look at; its invisible ::after pad makes the tap target about
          // 44 pt, reaching into the header's padding, so a thumb near it still lands.
          className={cn(
            "relative inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-chip px-3 text-[13px] font-semibold transition-colors after:absolute after:-inset-x-3 after:-inset-y-2 after:content-[''] active:bg-chip-on active:text-chip-on-ink data-[state=open]:bg-chip-on data-[state=open]:text-chip-on-ink",
            className
          )}
        >
          <GameMark game={def.id} loading={loading} />
          {def.name}
          <ChevronDownIcon aria-hidden className="-mr-0.5 size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <GameMenu align="end" roomy />
    </DropdownMenu>
  )
}

/** The phone's More sheet switch: one segment per game, the one shown raised. */
export function GameSegments(): React.JSX.Element {
  const { available } = useGame()
  const { game, loading } = useShownGame()
  const choose = useSwitch()
  // Four or more names stack the dot over the name; they no longer all fit a 320 px phone, so the
  // row scrolls sideways rather than cut a name. Fewer keep the single row.
  const stacked = available.length > 3
  const row = useRef<HTMLDivElement>(null)
  // Bring the shown game's segment into view along the row; 'nearest' on both axes never moves
  // the page when it is already visible.
  useEffect(() => {
    if (!stacked) return
    row.current
      ?.querySelector<HTMLElement>('[aria-checked="true"]')
      ?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
  }, [stacked, game])
  return (
    <div
      role="radiogroup"
      aria-label="Game"
      ref={row}
      className={
        stacked
          ? 'flex gap-1 overflow-x-auto [scrollbar-width:none]'
          : 'grid auto-cols-fr grid-flow-col gap-1'
      }
    >
      {available.map((g) => (
        <button
          key={g}
          type="button"
          role="radio"
          aria-checked={g === game}
          aria-busy={(loading && g === game) || undefined}
          onClick={() => choose(g)}
          className={cn(
            stacked
              ? // Dot over name; the row scrolls, so a name is never cut or wrapped.
                'flex h-12 flex-1 shrink-0 flex-col items-center justify-center gap-1 whitespace-nowrap rounded-full px-2 text-[12px] font-semibold transition-colors'
              : 'flex h-10 items-center justify-center gap-2 rounded-full text-sm font-semibold transition-colors',
            g === game ? 'bg-chip-on text-chip-on-ink' : 'bg-chip'
          )}
        >
          <GameMark game={g} loading={loading && g === game} />
          {GAMES[g].name}
        </button>
      ))}
    </div>
  )
}
