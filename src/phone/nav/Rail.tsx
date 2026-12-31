import { useEffect, useRef, useState } from 'react'
import type { Page } from '@/components/AppShell'
import { navGroups, SETTINGS_PAGE, type NavGroup, type NavPage } from '@/components/navPages'
import { useFriendsAvailable } from '@/lib/friends'
import { useGame } from '@/lib/game'
import { cn } from '@/lib/utils'
import { badgeText } from './requests'

/** Where the rail starts, in px. iOS keeps the taps above it for the clock and battery. */
const RAIL_TOP = 178
/** The tallest a row gets, in px. Any more, in a tall window, and the icons drift apart. */
const ROW_MAX = 52
/** The rest of the pill, in px: its two ends, and a separator before each group but the first. */
const PILL_ENDS = 8
const SEPARATOR = 7
/** Scan and the gap above it, in px. */
const SCAN = 54
/** How long to hold an icon for its name. */
const HOLD_MS = 500
/** How far (CSS px) a finger may drift and still be holding. */
const HOLD_DRIFT = 10
/** How long after a hold its click may still come. */
const CLICK_MS = 400

/** Pages with no icon, and the icon that stands for each. Sessions has none. */
const SHOWN_AS: Partial<Record<Page, Page>> = { graded: 'collection', pokedex: 'sets' }
const NO_ICON = new Set<Page>(['graded', 'pokedex', 'sessions', 'scan'])

/** A held icon's name, and how far down the rail it goes. */
type Held = { label: string; top: number }

/**
 * Holding an icon shows its name until the finger lifts or moves, and doesn't open the page.
 * Returns what's shown and the handlers for one icon.
 */
function useHold(): {
  held: Held | null
  holdable: (label: string, open: () => void) => React.ComponentProps<'button'>
} {
  const [held, setHeld] = useState<Held | null>(null)
  const holding = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const forgetting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // The finger on an icon. Others are ignored until it's gone.
  const finger = useRef<{ id: number; x: number; y: number } | null>(null)
  // The name was shown, so the click that may follow isn't a tap.
  const skipClick = useRef(false)
  useEffect(
    () => () => {
      clearTimeout(holding.current)
      clearTimeout(forgetting.current)
    },
    []
  )

  const stop = (): void => {
    clearTimeout(holding.current)
    setHeld(null)
  }
  const gone = (e: React.PointerEvent): void => {
    if (finger.current?.id !== e.pointerId) return
    finger.current = null
    stop()
    // No click may follow, as after a scroll or a long hold on iOS; a later one is a new tap.
    clearTimeout(forgetting.current)
    forgetting.current = setTimeout(() => (skipClick.current = false), CLICK_MS)
  }
  const holdable = (label: string, open: () => void): React.ComponentProps<'button'> => ({
    onPointerDown: (e) => {
      // A first finger means any before it has gone, whatever was heard of it.
      if (finger.current && finger.current.id !== e.pointerId && !e.isPrimary) return
      stop()
      clearTimeout(forgetting.current)
      skipClick.current = false
      finger.current = null
      if (e.button !== 0) return
      const button = e.currentTarget
      finger.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
      holding.current = setTimeout(() => {
        skipClick.current = true
        const r = button.getBoundingClientRect()
        setHeld({ label, top: r.top + r.height / 2 - RAIL_TOP })
      }, HOLD_MS)
    },
    onPointerMove: (e) => {
      const from = finger.current
      if (from?.id !== e.pointerId) return
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > HOLD_DRIFT) stop()
    },
    onPointerUp: gone,
    onPointerCancel: gone,
    onPointerLeave: gone,
    // Android's long press would open its own menu.
    onContextMenu: (e) => e.preventDefault(),
    onClick: () => {
      if (!skipClick.current) open()
      skipClick.current = false
    }
  })
  return { held, holdable }
}

/**
 * A closed folding iPhone's navigation: a slim pill of icons in the strip under the clock, in the
 * desktop sidebar's order, with Scan at the bottom. Sized in px, so large text can't push icons
 * out; in a short window the icons scroll and Scan stays put. The lit icon goes back to its page's
 * list.
 */
export function Rail({
  page,
  onNavigate,
  onReturn,
  requests
}: {
  page: Page
  onNavigate: (page: Page) => void
  /** The lit icon was tapped. */
  onReturn: () => void
  /** Friend requests waiting. */
  requests: number
}): React.JSX.Element {
  const { def } = useGame()
  const groups = navGroups({ def, friends: useFriendsAvailable(), scan: true })
  const { held, holdable } = useHold()
  const pages = (id: NavGroup['id']): readonly NavPage[] =>
    groups.find((g) => g.id === id)?.pages ?? []
  const scan = pages('scanner').find((p) => p.page === 'scan')
  const rows = [
    [...pages('home'), ...pages('cards')],
    pages('catalog'),
    [...pages('social'), SETTINGS_PAGE]
  ].map((row) => row.filter((p) => !NO_ICON.has(p.page)))
  const current = SHOWN_AS[page] ?? page
  const maxHeight =
    PILL_ENDS + rows.flat().length * ROW_MAX + (rows.length - 1) * SEPARATOR + (scan ? SCAN : 0)
  return (
    <nav
      aria-label="Main"
      style={{ top: `${RAIL_TOP}px` }}
      className="fixed right-0 bottom-[max(12px,env(safe-area-inset-bottom))] flex w-[env(safe-area-inset-right)] flex-col items-center select-none [-webkit-touch-callout:none]"
    >
      <div
        style={{ maxHeight }}
        className="flex h-full w-[56px] flex-col items-center rounded-full bg-black/25 p-[4px]"
      >
        <div className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto overscroll-contain rounded-t-full [scrollbar-width:none]">
          {rows.map((row, i) => (
            // Grows by its rows, so every row gets the same share of the spare room.
            <div
              key={row[0].page}
              style={{ flexGrow: row.length }}
              className="flex shrink-0 flex-col"
            >
              {i > 0 && (
                <div role="separator" className="mx-auto my-[3px] h-px w-[20px] bg-foreground/30" />
              )}
              {row.map(({ page: p, label, icon: Icon }) => {
                const waiting = p === 'friends' ? requests : 0
                return (
                  <button
                    key={p}
                    type="button"
                    aria-label={
                      waiting > 0
                        ? `${label}, ${waiting} ${waiting === 1 ? 'request' : 'requests'}`
                        : label
                    }
                    aria-current={current === p ? 'page' : undefined}
                    className="relative flex min-h-[40px] shrink-0 grow items-center justify-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    {...holdable(label, () => (current === p ? onReturn() : onNavigate(p)))}
                  >
                    {current === p && (
                      <span
                        aria-hidden
                        className="absolute left-[2px] size-[5px] rounded-full bg-foreground"
                      />
                    )}
                    <Icon
                      aria-hidden
                      strokeWidth={current === p ? 2.75 : 1.75}
                      className="size-[26px]"
                    />
                    {waiting > 0 && (
                      <span
                        aria-hidden
                        className="absolute top-[2px] right-[2px] rounded-full bg-chip-on px-[5px] font-mono text-[10px] font-semibold leading-[16px] text-chip-on-ink"
                      >
                        {badgeText(waiting)}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
        {scan && (
          <button
            type="button"
            aria-label={scan.label}
            aria-current={current === 'scan' ? 'page' : undefined}
            className={cn(
              'mt-[6px] flex size-[48px] shrink-0 items-center justify-center rounded-full bg-chip-on text-chip-on-ink',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
            )}
            {...holdable(scan.label, () => onNavigate('scan'))}
          >
            <scan.icon aria-hidden className="size-[26px]" />
          </button>
        )}
      </div>
      {/* Outside the list, which would cut it off. */}
      {held && (
        <div
          role="tooltip"
          style={{ top: held.top }}
          className="pointer-events-none absolute right-full -translate-y-1/2 whitespace-nowrap rounded-full bg-chip-on px-3 py-1.5 text-sm font-semibold text-chip-on-ink shadow-lg"
        >
          {held.label}
        </div>
      )}
    </nav>
  )
}
