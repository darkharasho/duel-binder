import { Children, useContext, useLayoutEffect, useRef, useState } from 'react'
import {
  GroupTabsContext,
  PageToggleContext,
  useCompactLayout,
  useRailFrame,
  useTabsFrame
} from '@/lib/phoneFrame'
import { isPhone } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { GamePill } from './GameSwitch'
import { PAGE_TITLE, PinnedContext } from './pageHeaderContext'

/** The title's size in the phone's compact layout, also on a wide page (a large phone on its side). */
const COMPACT_TITLE = 'text-[44px] @min-[900px]/page:text-[44px]'
/** The same in the tabs frame. The leading again, as a size drops the one before it. */
const TABS_TITLE = `${COMPACT_TITLE} leading-[.8]`
/** Gap between the top of the page and the pinned row, in px. */
const PIN_GAP = 12

/**
 * Not in the phone's compact layout: once the title scrolls away, keeps the header's `[data-pin]`
 * row (the search and Filters bar, or a binder's Back line) at the top of the page. The whole
 * header is sticky with a negative top, so everything above the pin row scrolls off and the row
 * stays. Returns the sticky top (null when there is nothing to pin) and whether the row is
 * currently held.
 */
function usePin(
  ref: React.RefObject<HTMLDivElement | null>,
  on: boolean
): {
  top: number | null
  pinned: boolean
} {
  const [top, setTop] = useState<number | null>(null)
  const [pinned, setPinned] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!on || !el) return
    const pin = (): HTMLElement | null => el.querySelector<HTMLElement>('[data-pin]')
    const measure = (): void => {
      const row = pin()
      setTop(
        row ? PIN_GAP - (row.getBoundingClientRect().top - el.getBoundingClientRect().top) : null
      )
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    const scroller = el.closest('[data-main-scroll]')
    const isHeld = (): boolean => {
      const row = pin()
      // A page kept mounted but hidden (the Sets list under an open set) has no boxes: never held.
      if (!row || !scroller || row.getClientRects().length === 0) return false
      const scrollerTop = scroller.getBoundingClientRect().top
      const fromTop = row.getBoundingClientRect().top - scrollerTop
      return scroller.scrollTop > 0 && fromTop <= PIN_GAP + 0.5
    }
    const onScroll = (): void => setPinned(isHeld())
    // Closing Scan shows the page again, and the shell then scrolls it back to where it was. So a
    // row held before is let go of only after that, or what's behind it would fade in again.
    let later = 0
    if (isHeld()) setPinned(true)
    else later = requestAnimationFrame(onScroll)
    scroller?.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelAnimationFrame(later)
      ro.disconnect()
      scroller?.removeEventListener('scroll', onScroll)
    }
  }, [ref, on])
  const held = on && top !== null && pinned
  return { top: on ? top : null, pinned: held }
}

/**
 * The title of a page that draws its own heading, with the page's buttons at the right. In the
 * phone's tabs frame it's laid out as `PageHeader` does a `title`: the game pill beside it, the
 * group's tabs under it, and the buttons below those. With no `title`, only the buttons.
 */
export function PageTitle({
  title,
  children
}: {
  title?: string
  children?: React.ReactNode
}): React.JSX.Element {
  const tabs = useTabsFrame()
  const groupTabs = useContext(GroupTabsContext)
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-3',
        tabs && 'flex-wrap gap-x-2',
        // The tabs reach a little below their box, so what a page puts next needs room.
        tabs && groupTabs && !children && 'mb-3'
      )}
    >
      {title && <h1 className={cn(PAGE_TITLE, tabs && TABS_TITLE)}>{title}</h1>}
      {tabs && title && <GamePill />}
      {tabs && title && groupTabs}
      {children}
    </div>
  )
}

export interface PageStat {
  label: string
  value: React.ReactNode
}

/**
 * A page's header, first in a `p-8` page (`page-sm:p-4` when the page area is narrow). It has no
 * box: the page's art wash shows through. On desktop the title scrolls away but a child marked
 * `data-pin` (the FilterBar marks itself) stays pinned at the top; while held, a copy of the wash
 * (fixed to the window, see `.pin-fade` in index.css) sits behind it so cards scrolling under stay
 * out of the way; the phone's sidebar frame has frosted glass there instead (`.pin-glass`). In the
 * phone's compact layout it all scrolls away. `title` is the big condensed heading (96 px,
 * 56 px in a page area under 900 px); `stats` sit right-aligned beside it, a mono value over a
 * mono label. Pages that draw their own heading pass it as the first child. In the phone's rail
 * frame the game switch is a pill under the title, before the stats, with the Graded or Pokédex
 * switch beside it. In its tabs frame the pill is beside the title, with the group's tabs under
 * both; a page that draws its own heading does that with `PageTitle`, and one opened from a page (a
 * set, a binder) has neither. Elsewhere the switch is in the sidebar. A page that puts the pill in a
 * row of its own passes `pill={false}`.
 */
export function PageHeader({
  className,
  title,
  stats,
  pill = true,
  children
}: {
  className?: string
  title?: string
  stats?: PageStat[]
  pill?: boolean
  children?: React.ReactNode
}): React.JSX.Element {
  const compact = useCompactLayout()
  const rail = useRailFrame()
  const tabs = useTabsFrame()
  const groupTabs = useContext(GroupTabsContext)
  const toggle = useContext(PageToggleContext)
  const ref = useRef<HTMLDivElement>(null)
  const { top, pinned } = usePin(ref, !compact)
  const heading =
    title || stats?.length ? (
      <div
        className={cn(
          rail
            ? 'flex flex-wrap items-center gap-3'
            : tabs
              ? 'flex flex-wrap items-center justify-between gap-x-2 gap-y-3'
              : compact
                ? 'flex flex-col items-start gap-y-3'
                : 'flex flex-wrap items-end justify-between gap-x-8 gap-y-3'
        )}
      >
        {title && (
          <h1
            className={cn(
              PAGE_TITLE,
              'min-w-0 break-words',
              compact && COMPACT_TITLE,
              rail && 'basis-full',
              tabs && TABS_TITLE
            )}
          >
            {title}
          </h1>
        )}
        {(rail || tabs) && pill && <GamePill />}
        {rail && pill && toggle}
        {tabs && groupTabs}
        {stats && stats.length > 0 && (
          <dl
            className={cn(
              'flex gap-8',
              compact ? 'justify-start gap-6 text-left' : 'ml-auto text-right',
              tabs && 'basis-full'
            )}
          >
            {stats.map((s) => (
              <div key={s.label} className="flex flex-col-reverse">
                <dt className="font-mono text-[10.5px] uppercase tracking-[1.5px]">{s.label}</dt>
                <dd
                  className={cn(
                    'font-mono font-medium leading-none',
                    compact ? 'text-[22px]' : 'text-[30px]'
                  )}
                >
                  {s.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    ) : null
  // One keyed list in every frame, so neither a fold nor a child that comes or goes remounts others.
  const parts = Children.toArray(children)
  if (rail && pill && !heading)
    parts.splice(
      1,
      0,
      <div key="game" className="flex flex-wrap items-center gap-3 empty:hidden">
        <GamePill />
        {toggle}
      </div>
    )
  const body = (
    <>
      {heading}
      {parts}
    </>
  )
  return (
    <div
      ref={ref}
      data-page-header
      data-pinned={pinned || undefined}
      className={cn(
        'space-y-3 pb-3',
        compact ? 'relative' : top !== null && 'sticky z-20',
        className
      )}
      style={top !== null ? { top } : undefined}
    >
      {top !== null && (
        // Not a box: the wash itself, lined up with the window, from the window's top edge to a
        // little below the row, where it fades out.
        <div
          aria-hidden
          data-pin-fade
          className={cn(
            'pointer-events-none absolute bottom-[-44px] -z-10 transition-opacity duration-150',
            // The copy needs a fixed background, which iOS lacks, and the wash's colours on the
            // root, which the phone doesn't set (see ArtWash). Its narrow pages have less margin.
            isPhone() ? 'pin-glass -inset-x-8 page-sm:-inset-x-4' : 'pin-fade -inset-x-8',
            !pinned && 'opacity-0'
          )}
          style={{ top: -top }}
        />
      )}
      <PinnedContext.Provider value={pinned}>{body}</PinnedContext.Provider>
    </div>
  )
}
