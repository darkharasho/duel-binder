import { useEffect, useRef, useState } from 'react'
import type { Page } from '@/components/AppShell'
import { navGroups, SETTINGS_PAGE, type NavGroup, type NavPage } from '@/components/navPages'
import { useFriendsAvailable } from '@/lib/friends'
import { useGame } from '@/lib/game'
import { cn } from '@/lib/utils'

/** Where the rail starts, in px. iOS keeps the taps above it for the clock and battery. */
const RAIL_TOP = 178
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
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const start = useRef<{ x: number; y: number } | null>(null)
  // The name was shown, so the click that may follow isn't a tap.
  const skipClick = useRef(false)
  useEffect(() => () => clearTimeout(timer.current), [])

  const end = (): void => {
    clearTimeout(timer.current)
    start.current = null
    setHeld(null)
  }
  const holdable = (label: string, open: () => void): React.ComponentProps<'button'> => ({
    onPointerDown: (e) => {
      end()
      skipClick.current = false
      if (e.button !== 0) return
      const button = e.currentTarget
      start.current = { x: e.clientX, y: e.clientY }
      timer.current = setTimeout(() => {
        skipClick.current = true
        const r = button.getBoundingClientRect()
        setHeld({ label, top: r.top + r.height / 2 - RAIL_TOP })
      }, HOLD_MS)
    },
    onPointerMove: (e) => {
      const from = start.current
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > HOLD_DRIFT) end()
    },
    onPointerUp: () => {
      end()
      // iOS may send no click after a long hold; a later one is a new tap.
      timer.current = setTimeout(() => (skipClick.current = false), CLICK_MS)
    },
    onPointerCancel: end,
    onPointerLeave: end,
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
 * out; in a short window the icons scroll and Scan stays put.
 */
export function Rail({
  page,
  onNavigate,
  requests
}: {
  page: Page
  onNavigate: (page: Page) => void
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
  return (
    <nav
      aria-label="Main"
      style={{ top: `${RAIL_TOP}px` }}
      className="fixed right-0 bottom-[max(12px,env(safe-area-inset-bottom))] flex w-[env(safe-area-inset-right)] flex-col items-center select-none [-webkit-touch-callout:none]"
    >
      <div className="flex max-h-full w-[56px] flex-col items-center rounded-full bg-black/25 p-[4px]">
        <div className="flex min-h-0 w-full flex-1 flex-col overflow-y-auto overscroll-contain rounded-t-full [scrollbar-width:none]">
          {rows.map((row, i) => (
            <div key={row[0].page} className="flex flex-col">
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
                    className="relative flex h-[40px] shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    {...holdable(label, () => onNavigate(p))}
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
                        {waiting}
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
