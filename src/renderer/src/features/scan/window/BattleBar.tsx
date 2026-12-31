import { Fragment, useEffect, useRef, useState } from 'react'
import type { BattleBoard, BoardSide } from '@shared/battle'
import { formatUsd } from '@/lib/format'
import { cn } from '@/lib/utils'
import { SIDE_COLORS } from '../battle/sideColors'
import { battleEvent, type BattleEvent } from './battleEvents'
import { countText, scoreText } from './battleText'

/** The leader's shimmer, laid over its colour. */
const SHIMMER =
  'linear-gradient(100deg,transparent 30%,rgb(255 255 255 / 0.55) 50%,transparent 70%)'
/** How long a hit's "+" and a lead change stay up. */
const FLOAT_MS = 1800
const BANNER_MS = 2500

const gainText = (battle: BattleBoard, gain: number): string =>
  battle.score === 'price' ? `+${formatUsd(gain)}` : `+${gain}`
const chaseText = (battle: BattleBoard): string | null => {
  const side = battle.sides.find((s) => s.key === battle.chase?.key)
  if (!battle.chase || !side) return null
  return `${side.name} needs ${scoreText(battle, battle.chase.need)} to win`.toUpperCase()
}

const fill = (i: number, lead: boolean): React.CSSProperties => ({
  backgroundImage: lead
    ? `${SHIMMER}, ${SIDE_COLORS[i % SIDE_COLORS.length]}`
    : SIDE_COLORS[i % SIDE_COLORS.length],
  backgroundSize: lead ? '200% 100%, 100% 100%' : undefined,
  animation: lead ? 'battle-shimmer 2s linear infinite' : undefined
})

/** The latest celebration and a key that remounts it, so a repeat plays again. */
interface Shown extends BattleEvent {
  n: number
  /** The side that has just started ripping. */
  swapped: string | null
}

function useBattleEvents(battle: BattleBoard | null): Shown | null {
  const prev = useRef<BattleBoard | null>(null)
  const streak = useRef<{ key: string | null; n: number }>({ key: null, n: 0 })
  const [shown, setShown] = useState<Shown | null>(null)
  const serial = useRef(0)
  // Only a new celebration replaces the timer: the same scores sent again (with every settings
  // change) must not cancel the one taking the last celebration down.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (battle === null) {
      prev.current = null
      streak.current = { key: null, n: 0 }
      return
    }
    if (prev.current !== null && prev.current.id !== battle.id) {
      // Another battle: what the last one was celebrating is over.
      prev.current = null
      streak.current = { key: null, n: 0 }
      clearTimeout(timer.current)
      setShown(null)
    }
    const e = battleEvent(prev.current, battle, streak.current)
    const swapped = prev.current && prev.current.active !== battle.active ? battle.active : null
    prev.current = battle
    if (e.gainer !== null) streak.current = { key: e.gainer, n: e.streak }
    if (e.gainer === null && swapped === null) return
    setShown({ ...e, swapped, n: ++serial.current })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setShown(null), BANNER_MS)
  }, [battle])
  return shown
}

/** A line under the bars, centred. */
const LINE = 'absolute top-0 left-1/2 whitespace-nowrap rounded-full px-[1.2vw] py-[0.25vw]'
const POP =
  'animate-[battle-pop_2500ms_both] motion-reduce:-translate-x-1/2 motion-reduce:animate-none'

/**
 * The rip battle's scoreboard across the top of the scan window: two to six sides on a bar each,
 * filled against the leader's, with a VS between. Two mirror each other round it.
 */
export function BattleBar({ battle }: { battle: BattleBoard | null }): React.JSX.Element | null {
  const shown = useBattleEvents(battle)
  if (battle === null) return null
  const top = Math.max(0, ...battle.sides.map((s) => s.score))
  const two = battle.sides.length === 2
  const swapped = battle.sides.find((s) => s.key === shown?.swapped)
  const chase = chaseText(battle)
  return (
    <div
      role="status"
      aria-label="Rip battle"
      className={cn(
        'pointer-events-none absolute inset-x-[2vw] top-[1.2vw] font-extrabold tracking-wide text-white [text-shadow:0_2px_6px_rgb(0_0_0/0.8)]',
        two ? 'text-[clamp(0.7rem,1.3vw,1.4rem)]' : 'text-[clamp(0.6rem,1.1vw,1.2rem)]'
      )}
    >
      <div className={cn('flex items-end', two ? 'gap-[1vw]' : 'gap-[0.6vw]')}>
        {battle.sides.map((s, i) => (
          <Fragment key={s.key}>
            {i > 0 && (
              <div
                className={cn(
                  'grid shrink-0 place-items-center rounded-full bg-[radial-gradient(#ff5a3d,#a3121e)] font-black italic shadow-[0_0_1.5vw_rgb(255_61_61/0.6)]',
                  two ? 'size-[3.4vw] min-h-8 min-w-8 text-[1.1em]' : 'size-[2vw] text-[0.8em]'
                )}
              >
                VS
              </div>
            )}
            <Side battle={battle} side={s} place={i} top={top} mirrored={two} shown={shown} />
          </Fragment>
        ))}
      </div>
      <div className="relative mt-[0.4vw]">
        {/* One line at a time: the crown moving, then whose turn it is, then what they need. */}
        {shown?.leadChange ? (
          <div
            key={`lead-${shown.n}`}
            className={cn(LINE, POP, 'bg-rose-500 text-[0.9em] font-black tracking-[0.15em]')}
          >
            LEAD CHANGE!
          </div>
        ) : swapped ? (
          <div
            key={`swap-${shown?.n}`}
            data-testid="swap-flash"
            className={cn(
              LINE,
              POP,
              'bg-white text-[1.1em] font-black text-black [text-shadow:none]'
            )}
          >
            {swapped.name.toUpperCase()}
          </div>
        ) : (
          chase && (
            <div
              className={cn(
                LINE,
                'max-w-[60vw] -translate-x-1/2 truncate bg-black/65 text-[0.9em] text-amber-300 tabular-nums'
              )}
            >
              {chase}
            </div>
          )
        )}
        {shown && shown.streak >= 2 && shown.gainer !== null && (
          <div
            key={`streak-${shown.n}`}
            className="absolute top-0 right-0 text-right text-[1.4em] leading-none font-black text-amber-300 italic [text-shadow:0_2px_0_#a3121e] animate-in fade-in zoom-in-50 duration-300"
          >
            {battle.count === 'all' ? (
              `${shown.streak} IN A ROW`
            ) : (
              <>
                {shown.streak} HIT
                <small className="block text-[0.45em] tracking-[0.25em] text-white not-italic">
                  STREAK
                </small>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** One side: its name, score and count over its bar, which says when it's the one ripping. */
function Side({
  battle,
  side,
  place,
  top,
  mirrored,
  shown
}: {
  battle: BattleBoard
  side: BoardSide
  place: number
  /** The leader's score, which fills its bar. */
  top: number
  /** One of two, facing each other round the VS; more read left to right, on two lines. */
  mirrored: boolean
  shown: Shown | null
}): React.JSX.Element {
  const lead = battle.leader === side.key
  const active = battle.active === side.key
  const right = mirrored && place === 1
  const score = <span className="tabular-nums">{scoreText(battle, side.score)}</span>
  const count = (
    <span className="shrink-0 text-[0.8em] font-semibold text-white/75">
      {countText(battle, side.hits)}
    </span>
  )
  const name = (
    <span className={cn('flex min-w-0 gap-[0.4vw]', right && 'flex-row-reverse')}>
      <span className="truncate">{side.name}</span>
      {lead && <span className="shrink-0">👑</span>}
    </span>
  )
  const hit = shown?.gainer === side.key
  return (
    <div
      data-testid={`side-${side.key}`}
      className={cn(
        'relative min-w-0 flex-1',
        hit && 'animate-[battle-shake_400ms] motion-reduce:animate-none'
      )}
    >
      {mirrored ? (
        <div
          className={cn(
            'mb-[0.3vw] flex items-baseline justify-between gap-[0.6vw]',
            right && 'flex-row-reverse'
          )}
        >
          {name}
          <span
            className={cn('flex shrink-0 items-baseline gap-[0.6vw]', right && 'flex-row-reverse')}
          >
            {score}
            {count}
          </span>
        </div>
      ) : (
        <div className="mb-[0.3vw] leading-tight">
          {name}
          <span className="flex items-baseline gap-[0.5vw]">
            {score}
            {count}
          </span>
        </div>
      )}
      <div
        className={cn(
          'relative h-[1.2vw] min-h-3 -skew-x-[18deg] overflow-hidden border-2 bg-black/60',
          active ? 'border-white shadow-[0_0_1.2vw_rgb(255_255_255/0.75)]' : 'border-white/25'
        )}
      >
        <div
          data-testid={`fill-${side.key}`}
          className={cn(
            'h-full transition-[width] duration-700',
            mirrored && place === 0 && 'ml-auto'
          )}
          style={{ width: `${top > 0 ? (side.score / top) * 100 : 0}%`, ...fill(place, lead) }}
        />
        {active && (
          <span className="absolute inset-0 grid skew-x-[18deg] place-items-center text-[clamp(0.45rem,0.75vw,0.85rem)] leading-none font-black tracking-[0.2em] whitespace-nowrap">
            RIPPING NOW
          </span>
        )}
      </div>
      {hit && shown.gain > 0 && (
        <span
          key={`float-${shown.n}`}
          className="absolute top-full left-1/2 -translate-x-1/2 text-[1.3em] text-amber-300 animate-[battle-float_1800ms_both] motion-reduce:animate-none"
          style={{ animationDuration: `${FLOAT_MS}ms` }}
        >
          {gainText(battle, shown.gain)}
        </span>
      )}
    </div>
  )
}
