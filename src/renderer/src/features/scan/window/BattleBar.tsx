import { useEffect, useRef, useState } from 'react'
import type { Battle, BattleSide } from '@shared/battle'
import { formatUsd } from '@/lib/format'
import { cn } from '@/lib/utils'
import { battleEvent, type BattleEvent } from './battleEvents'

/** Each set's colours by picked order: the bar's gradient. */
const PALETTE = [
  'linear-gradient(90deg,#3d3ab8,#8f8cff)',
  'linear-gradient(90deg,#c98a12,#ffd36b)',
  'linear-gradient(90deg,#1f8a5b,#5be0a0)',
  'linear-gradient(90deg,#b8366c,#ff7fb0)',
  'linear-gradient(90deg,#1b7f9c,#6fd8f2)',
  'linear-gradient(90deg,#b4531f,#ffa26b)'
]
/** The leader's shimmer, laid over its colour. */
const SHIMMER =
  'linear-gradient(100deg,transparent 30%,rgb(255 255 255 / 0.55) 50%,transparent 70%)'
/** How long a hit's "+" and a lead change stay up. */
const FLOAT_MS = 1800
const BANNER_MS = 2500
/** From this many sets, labels are set codes. */
const CODES_FROM = 5

const scoreText = (battle: Battle, score: number): string =>
  battle.mode === 'price' ? formatUsd(score) : `${score} pts`
const gainText = (battle: Battle, gain: number): string =>
  battle.mode === 'price' ? `+${formatUsd(gain)}` : `+${gain}`
const hitsText = (n: number): string => (n === 1 ? '1 hit' : `${n} hits`)

const fill = (i: number, lead: boolean): React.CSSProperties => ({
  backgroundImage: lead
    ? `${SHIMMER}, ${PALETTE[i % PALETTE.length]}`
    : PALETTE[i % PALETTE.length],
  backgroundSize: lead ? '200% 100%, 100% 100%' : undefined,
  animation: lead ? 'battle-shimmer 2s linear infinite' : undefined
})

/** The latest celebration and a key that remounts it, so a repeat plays again. */
interface Shown extends BattleEvent {
  n: number
}

function useBattleEvents(battle: Battle | null): Shown | null {
  const prev = useRef<Battle | null>(null)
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
    const e = battleEvent(prev.current, battle, streak.current)
    prev.current = battle
    if (e.gainer !== null) streak.current = { key: e.gainer, n: e.streak }
    if (e.gainer === null && !e.leadChange) return
    setShown({ ...e, n: ++serial.current })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setShown(null), BANNER_MS)
  }, [battle])
  return shown
}

/**
 * The rip battle's scoreboard across the top of the scan window: two sets face off on mirrored
 * bars round a VS badge; three or more share one bar by their part of the total.
 */
export function BattleBar({ battle }: { battle: Battle | null }): React.JSX.Element | null {
  const shown = useBattleEvents(battle)
  if (battle === null) return null
  const two = battle.sides.length === 2
  return (
    <div
      role="status"
      aria-label="Rip battle"
      className="pointer-events-none absolute inset-x-[2vw] top-[1.5vw] text-[clamp(0.7rem,1.3vw,1.4rem)] font-extrabold tracking-wide text-white [text-shadow:0_2px_6px_rgb(0_0_0/0.8)]"
    >
      {two ? <Versus battle={battle} shown={shown} /> : <Shared battle={battle} shown={shown} />}
      {shown?.leadChange && (
        <div
          key={`lead-${shown.n}`}
          className="absolute top-[5.5vw] left-1/2 rounded-full bg-rose-500 px-[1.2vw] py-[0.3vw] text-[0.8em] font-black tracking-[0.15em] animate-[battle-pop_2500ms_both] motion-reduce:animate-none"
        >
          LEAD CHANGE!
        </div>
      )}
      {shown && shown.streak >= 2 && shown.gainer !== null && (
        <div
          key={`streak-${shown.n}`}
          className="absolute top-[4.5vw] right-0 text-right text-[1.4em] leading-none font-black text-amber-300 italic [text-shadow:0_2px_0_#a3121e] animate-in fade-in zoom-in-50 duration-300"
        >
          {shown.streak} HIT
          <small className="block text-[0.45em] tracking-[0.25em] text-white not-italic">
            STREAK
          </small>
        </div>
      )}
    </div>
  )
}

function Float({
  battle,
  shown,
  side
}: {
  battle: Battle
  shown: Shown | null
  side: string
}): React.JSX.Element | null {
  if (shown?.gainer !== side || shown.gain <= 0) return null
  return (
    <span
      key={`float-${shown.n}`}
      className="absolute top-full left-1/2 -translate-x-1/2 text-[1.3em] text-amber-300 animate-[battle-float_1800ms_both] motion-reduce:animate-none"
      style={{ animationDuration: `${FLOAT_MS}ms` }}
    >
      {gainText(battle, shown.gain)}
    </span>
  )
}

const shake = (shown: Shown | null, key: string): string | false =>
  shown?.gainer === key && 'animate-[battle-shake_400ms] motion-reduce:animate-none'

function Versus({ battle, shown }: { battle: Battle; shown: Shown | null }): React.JSX.Element {
  const top = Math.max(0, ...battle.sides.map((s) => s.score))
  const half = (s: BattleSide, i: number): React.JSX.Element => {
    const lead = battle.leader === s.key
    const right = i === 1
    return (
      <div
        key={s.key}
        data-testid={`side-${s.key}`}
        className={cn('relative min-w-0 flex-1', shake(shown, s.key))}
      >
        <div
          className={cn('mb-[0.3vw] flex items-baseline gap-[0.6vw]', right && 'flex-row-reverse')}
        >
          <span className="truncate">{s.setName}</span>
          {lead && <span>👑</span>}
          <span
            className="ml-auto tabular-nums"
            style={right ? { marginLeft: 0, marginRight: 'auto' } : undefined}
          >
            {scoreText(battle, s.score)}
          </span>
          <span className="text-[0.8em] font-semibold text-white/75">{hitsText(s.hits)}</span>
        </div>
        <div className="h-[1.1vw] min-h-2 -skew-x-[18deg] overflow-hidden border-2 border-white/25 bg-black/60">
          <div
            className={cn('h-full transition-[width] duration-700', !right && 'ml-auto')}
            style={{ width: `${top > 0 ? (s.score / top) * 100 : 0}%`, ...fill(i, lead) }}
          />
        </div>
        <Float battle={battle} shown={shown} side={s.key} />
      </div>
    )
  }
  return (
    <div className="flex items-end gap-[1vw]">
      {half(battle.sides[0], 0)}
      <div className="grid size-[3.4vw] min-h-8 min-w-8 shrink-0 place-items-center rounded-full bg-[radial-gradient(#ff5a3d,#a3121e)] text-[1.1em] font-black italic shadow-[0_0_1.5vw_rgb(255_61_61/0.6)]">
        VS
      </div>
      {half(battle.sides[1], 1)}
    </div>
  )
}

function Shared({ battle, shown }: { battle: Battle; shown: Shown | null }): React.JSX.Element {
  const total = battle.sides.reduce((n, s) => n + s.score, 0)
  const share = (s: BattleSide): string =>
    `${total > 0 ? Math.round((s.score / total) * 1000) / 10 : Math.round(1000 / battle.sides.length) / 10}%`
  const codes = battle.sides.length >= CODES_FROM
  return (
    <div>
      {/* Labels share the width evenly, apart from the bar's slices, so a set with nothing yet
          keeps its name on screen; a swatch ties each to its slice's colour. */}
      <div className="mb-[0.3vw] flex gap-[0.8vw]">
        {battle.sides.map((s, i) => (
          <div
            key={s.key}
            data-testid={`side-${s.key}`}
            className={cn('relative min-w-0 flex-1', shake(shown, s.key))}
          >
            <span
              aria-hidden
              className="mr-[0.4vw] inline-block size-[0.8em] -skew-x-[18deg] align-middle"
              style={{ backgroundImage: PALETTE[i % PALETTE.length] }}
            />
            <span>{codes && s.code ? s.code : s.setName}</span>
            {battle.leader === s.key && <span> 👑</span>}
            <span className="block text-[0.85em] tabular-nums">{scoreText(battle, s.score)}</span>
            <Float battle={battle} shown={shown} side={s.key} />
          </div>
        ))}
      </div>
      <div className="flex h-[1.2vw] min-h-2 -skew-x-[18deg] overflow-hidden border-2 border-white/25 bg-black/60">
        {battle.sides.map((s, i) => (
          <div
            key={s.key}
            data-testid={`slice-${s.key}`}
            className="h-full border-r-2 border-black/60 transition-[width] duration-700 last:border-r-0"
            style={{ width: share(s), ...fill(i, battle.leader === s.key) }}
          />
        ))}
      </div>
    </div>
  )
}
