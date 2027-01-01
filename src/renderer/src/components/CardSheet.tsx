import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ChevronLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetPortal } from '@/components/ui/sheet'
import { CardFloatContext, SwipeNavContext, type PanelNav } from '@/components/panelNav'
import { useCardLayout } from '@/lib/phoneFrame'
import { isPhone } from '@/lib/platform'
import { prefersReducedMotion, useSwipe, type SwipeHandlers } from '@/lib/useSwipe'
import { cn } from '@/lib/utils'

/** Share of the width an edge swipe must pass to go back. */
const BACK_SHARE = 0.35
/** Share of the width a swipe across the card must pass to step. */
const STEP_SHARE = 0.25
/** A release this fast (px/ms) counts as a flick, whatever the distance. */
const FLICK = 0.5
/** A flick still has to travel this far, so a tap's wobble isn't one. */
const FLICK_MIN = 30
/**
 * A flick back from the edge has to travel further: a thumb starting a scroll near the edge often
 * moves sideways first, and a short flick there closing the card is the worst misread.
 */
const BACK_FLICK_MIN = 80
const SETTLE = 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 220ms ease-out'
/** How long the swiped card takes to leave the rest of the way. */
const EXIT_MS = 160
/** The swiped card carries on off the screen, like a card slid off the top of a hand. */
const EXIT = `transform ${EXIT_MS}ms cubic-bezier(0.4, 0, 1, 1)`
/** The next card slides in from the far side and eases to rest. */
const ENTER = 'transform 280ms cubic-bezier(0.16, 1, 0.3, 1)'

/** How far the card follows a drag toward a missing neighbour: a little, then less and less. */
const rubberBand = (dx: number): number => Math.sign(dx) * 48 * (1 - Math.exp(-Math.abs(dx) / 160))

/** Moves `el` to `x` at once. */
function place(el: HTMLElement | null, x: number): void {
  if (!el) return
  el.style.transition = 'none'
  el.style.transform = x === 0 ? '' : `translateX(${x}px)`
}

/** Eases `el` back to where it sat; at once when motion is reduced. */
function settle(el: HTMLElement | null): void {
  if (!el) return
  el.style.transition = prefersReducedMotion() ? 'none' : SETTLE
  el.style.transform = ''
  el.style.opacity = ''
}

/** Slides `el` in from `from` px to the side; at once when motion is reduced. */
function enter(el: HTMLElement | null, from: number): void {
  if (!el) return
  if (prefersReducedMotion()) return place(el, 0)
  place(el, from)
  // Commit the start position before the transition, or the browser skips straight to the end.
  void el.getBoundingClientRect()
  el.style.transition = ENTER
  el.style.transform = ''
}

/** Slides `el` on, off to `x`. */
function leave(el: HTMLElement | null, x: number): void {
  if (!el) return
  el.style.transition = EXIT
  el.style.transform = `translateX(${x}px)`
}

/** Sets how solid `el` is, at once. */
function fade(el: HTMLElement | null, opacity: number): void {
  if (!el) return
  el.style.transition = 'none'
  el.style.opacity = String(Math.max(0, opacity))
}

/** Puts `el` back where it sat, at once, with nothing left of a swipe. */
function clear(el: HTMLElement | null): void {
  if (!el) return
  el.style.transition = ''
  el.style.transform = ''
  el.style.opacity = ''
}

/** Slides `el` off to the right, `width` px. */
function slideAway(el: HTMLElement, width: number): void {
  el.style.transition = SETTLE
  el.style.transform = `translateX(${width}px)`
}

/** How far down the sheet the details start, under its back bar: past the card, if it's in there. */
function detailsStart(sheet: HTMLElement): number {
  const header = sheet.querySelector('[data-slot=sheet-header]')
  const bar = sheet.firstElementChild
  if (!header || !bar) return 0
  const top = header.getBoundingClientRect().top - sheet.getBoundingClientRect().top
  return Math.max(0, top + sheet.scrollTop - bar.clientHeight)
}

/**
 * Scrolls the details to `past` px in, or to the sheet's top if they weren't that far. The field
 * being typed in stays in view.
 */
function scrollDetails(sheet: HTMLElement, past: number): void {
  sheet.scrollTop = past > 0 ? detailsStart(sheet) + past : 0
  const field = document.activeElement
  if (!field?.matches('input, textarea') || !sheet.contains(field)) return
  const box = sheet.getBoundingClientRect()
  const { top, bottom } = field.getBoundingClientRect()
  if (top < box.top + (sheet.firstElementChild?.clientHeight ?? 0) || bottom > box.bottom)
    sheet.scrollTop += (top + bottom - box.top - box.bottom) / 2
}

const passed = (
  dx: number,
  velocity: number,
  width: number,
  share: number,
  flickMin = FLICK_MIN
): boolean =>
  Math.abs(dx) > width * share ||
  (Math.abs(velocity) > FLICK && Math.abs(dx) > flickMin && Math.sign(velocity) === Math.sign(dx))

/**
 * The right-hand sheet a card panel renders into. Pages keep one mounted around whichever panel
 * is open, so stepping between cards swaps the panel without the sheet sliding out and back.
 * On the phone it fills the screen, or in a wide sidebar frame leaves the page in view with the card
 * floating over it, with a back button in place of the close button; a swipe from its left edge goes
 * back, and a swipe across the card or the details steps to the neighbours. The phone's layouts are
 * one tree, so folding and turning keep the open card and what's typed.
 */
export function CardSheet({
  onClose,
  children
}: {
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const phone = isPhone()
  const layout = useCardLayout()
  const beside = layout === 'beside'
  const [sheet, setSheet] = useState<HTMLDivElement | null>(null)
  const page = useRef<HTMLDivElement>(null)
  // The floating card: the space it has, what the swipes move, and where PanelCardArt draws it.
  const [space, setSpace] = useState<HTMLDivElement | null>(null)
  const floating = useRef<HTMLDivElement>(null)
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const nav = useRef<PanelNav | undefined>(undefined)
  const registerNav = useCallback((n: PanelNav | undefined) => {
    nav.current = n
  }, [])
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined)
  // Set while a swiped card slides off, so a second swipe can't start mid-step.
  const stepping = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(
    () => () => {
      clearTimeout(leaving.current)
      clearTimeout(stepping.current)
    },
    []
  )
  // How far the details are scrolled, kept as the card moves in or out from above them. With the
  // card still in view, the top.
  const past = useRef(0)
  const laidOut = useRef(layout)
  useLayoutEffect(() => {
    if (!sheet || laidOut.current === layout) return
    laidOut.current = layout
    // The finger may have been mid-swipe, and useSwipe drops that touch. A step or a swipe back that
    // has started finishes by itself.
    if (!stepping.current && !leaving.current)
      for (const el of [sheet, page.current, floating.current]) clear(el)
    scrollDetails(sheet, past.current)
  }, [sheet, layout])
  // The back bar is clear over the card's glow, and frosts once the page scrolls under it, the
  // same glass as the page headers. It reaches up under the status bar, so nothing scrolls by in a
  // strip above it.
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    if (!sheet) return
    const onScroll = (): void => {
      setScrolled(sheet.scrollTop > 4)
      past.current = sheet.scrollTop - detailsStart(sheet)
    }
    onScroll()
    sheet.addEventListener('scroll', onScroll, { passive: true })
    return () => sheet.removeEventListener('scroll', onScroll)
  }, [sheet])
  // Touches are ignored while the sheet slides away after a swipe back.
  const [isLeaving, setLeaving] = useState(false)

  const stepFor = (dx: number): (() => void) | undefined =>
    dx < 0 ? nav.current?.next : nav.current?.prev

  const swipes: SwipeHandlers = {
    enabled: phone && !isLeaving,
    layout,
    // Where the sheet rests: 0 when it fills the screen.
    left: () => sheet?.offsetLeft ?? 0,
    onDrag: (zone, dx) => {
      if (zone === 'edge') {
        place(sheet, Math.max(0, dx))
        // The floating card goes with the panel by fading, not by moving over the page.
        fade(floating.current, 1 - Math.max(0, dx) / (sheet?.clientWidth || window.innerWidth))
      } else if (!stepping.current) {
        const x = stepFor(dx) ? dx : rubberBand(dx)
        place(page.current, x)
        place(floating.current, x)
      }
    },
    onRelease: (zone, dx, velocity, dy) => {
      // How far things slide: the whole sheet. How far a finger must go: a share of the card's
      // part, without the side panel's padding for the strip beside it.
      const width = sheet?.clientWidth || window.innerWidth
      const reach = page.current?.clientWidth || width
      if (zone === 'edge') {
        // A swipe that ended up more up-and-down than sideways was a scroll that started sideways.
        const back = dx > Math.abs(dy) && passed(dx, velocity, reach, BACK_SHARE, BACK_FLICK_MIN)
        if (!back) {
          settle(sheet)
          return settle(floating.current)
        }
        if (prefersReducedMotion() || !sheet) return onClose()
        slideAway(sheet, width)
        if (floating.current) {
          floating.current.style.transition = SETTLE
          floating.current.style.opacity = '0'
        }
        setLeaving(true)
        leaving.current = setTimeout(onClose, 220)
        return
      }
      if (stepping.current) return
      const step = stepFor(dx)
      const el = page.current
      const card = floating.current
      if (!step || !passed(dx, velocity, reach, STEP_SHARE)) {
        settle(el)
        return settle(card)
      }
      if (prefersReducedMotion() || !el) {
        step()
        place(el, 0)
        return place(card, 0)
      }
      // The swipe carries this card off the screen, then the next slides in from the other side.
      const side = Math.sign(dx)
      // The floating card crosses the space it has, and goes behind the panel's edge.
      const across = space?.clientWidth || width
      leave(el, side * width)
      leave(card, side * across)
      stepping.current = setTimeout(() => {
        stepping.current = undefined
        // Render the next card before it slides in, or the slide plays out on an empty panel
        // while React catches up, and the card just appears at the end.
        flushSync(step)
        enter(el, -side * width)
        enter(card, -side * across)
      }, EXIT_MS)
    }
  }
  useSwipe(sheet, swipes)
  // The same swipes from the floating card. It has no edge to go back from.
  useSwipe(space, { ...swipes, zones: ['body'], left: () => 0, edgeWidth: 0 })

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      {phone ? (
        <>
          <SheetContent
            ref={setSheet}
            data-layout={beside ? 'side-panel' : 'full-screen'}
            showCloseButton={false}
            // The sheet covers the page or leaves it in view, so the page isn't blurred behind it (iOS
            // repaints that blur every frame of the slide); and a quicker, eased-out slide feels lighter.
            // Beside a floating card the page is dimmed more, so the card stands out.
            overlayClassName={cn('backdrop-blur-none', beside && 'bg-black/70')}
            className={cn(
              'h-dvh max-w-none touch-pan-y gap-0 overflow-x-hidden overflow-y-auto overscroll-y-none border-0 pb-[env(safe-area-inset-bottom)] pr-[env(safe-area-inset-right)] data-[state=open]:duration-[240ms] data-[state=open]:ease-out sm:max-w-none',
              beside
                ? 'w-[calc(380px+env(safe-area-inset-right))]'
                : 'inset-0 w-full pl-[env(safe-area-inset-left)]'
            )}
          >
            <div
              data-scrolled={scrolled || undefined}
              className="sticky top-0 z-10 px-2 pt-[calc(env(safe-area-inset-top)+0.25rem)] pb-1 transition-[background-color,box-shadow,backdrop-filter] duration-200 data-[scrolled]:shadow-[0_1px_0_rgb(255_255_255/0.06)] data-[scrolled]:bg-background/60 data-[scrolled]:backdrop-blur-xl"
            >
              <Button variant="ghost" className="touch-target" onClick={onClose}>
                <ChevronLeft />
                Back
              </Button>
            </div>
            <SwipeNavContext.Provider value={registerNav}>
              <CardFloatContext.Provider value={slot}>
                <div ref={page}>{children}</div>
              </CardFloatContext.Provider>
            </SwipeNavContext.Provider>
          </SheetContent>
          {/* The card's space, left of the panel. Always there, so that turning with a dialog open
            doesn't put it over the dialog. Taps beside the card fall through and close. Its height
            is the window's without the keyboard, so typing doesn't move the card. */}
          <SheetPortal>
            <div
              ref={setSpace}
              aria-hidden
              data-testid="card-float"
              className={cn(
                'pointer-events-none fixed left-0 top-0 right-[calc(380px+env(safe-area-inset-right))] z-50 h-[var(--window-h,100dvh)] overflow-clip',
                !beside && 'hidden'
              )}
            >
              <div
                ref={floating}
                className="size-full pt-[calc(env(safe-area-inset-top)+1.5rem)] pr-6 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] pl-[calc(env(safe-area-inset-left)+1.5rem)]"
              >
                <div
                  ref={setSlot}
                  className="flex size-full items-center justify-center [container-type:size] duration-[240ms] ease-out animate-in fade-in-0 zoom-in-95 motion-reduce:animate-none"
                />
              </div>
            </div>
          </SheetPortal>
        </>
      ) : (
        <SheetContent className="w-[420px] overflow-y-auto sm:max-w-[420px]">
          {children}
        </SheetContent>
      )}
    </Sheet>
  )
}
