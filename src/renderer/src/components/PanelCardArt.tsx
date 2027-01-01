import { useContext, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Repeat2 } from 'lucide-react'
import { CardArt } from '@/components/CardArt'
import {
  CardFloatContext,
  usePanelNavKeys,
  useSwipeNav,
  type PanelNav
} from '@/components/panelNav'
import { TiltCard } from '@/components/TiltCard'
import { cssAspect } from '@shared/games'
import { Button } from '@/components/ui/button'
import { SheetPortal } from '@/components/ui/sheet'
import { useCardAspect } from '@/lib/game'
import { useCardLayout } from '@/lib/phoneFrame'
import { isPhone } from '@/lib/platform'
import { cn } from '@/lib/utils'
import type { ReverseLook } from '@shared/reverseHolo'

interface PanelCardArtProps {
  imageId: number
  printingId?: number | null
  alt: string
  /** Previous/next card arrows (and arrow keys; swipes on the phone); none when omitted. */
  nav?: PanelNav
  /** A two-faced card's flip control, on the art; none when omitted. `back`: the back is shown. */
  flip?: { back: boolean; onFlip: () => void }
  /** A Pokémon Reverse Holofoil printing's look, drawn over the card (not its glow). */
  reverse?: ReverseLook | null
  /** Drawn instead of the card: a graded copy in its case. No flip or reverse look then. */
  slab?: React.ReactNode
}

/** A slab's case and label make it taller than its card: its width is about this much less. */
const SLAB_NARROWER = 0.87

function NavArrow({
  dir,
  step,
  large,
  srOnly
}: {
  dir: 'prev' | 'next'
  step: (() => void) | undefined
  large?: boolean
  /** Kept for screen readers (whose swipes never reach the page) but not shown. */
  srOnly?: boolean
}): React.JSX.Element {
  const Icon = dir === 'prev' ? ChevronLeft : ChevronRight
  return (
    <Button
      variant="outline"
      size={large ? 'icon-lg' : 'icon-sm'}
      aria-label={dir === 'prev' ? 'Previous card' : 'Next card'}
      disabled={!step}
      onClick={step}
      className={cn(
        'pointer-events-auto shrink-0 rounded-full',
        large && '[&_svg]:size-5',
        srOnly && 'sr-only'
      )}
    >
      <Icon />
    </Button>
  )
}

/** Longer than a click takes to follow the finger's lift. */
const CLICK_MS = 500

/**
 * Whether the tap under way began with a menu or dialog open over the panel, which Radix turns off
 * then. The menu closes during the tap, so its click can land on what was under it.
 */
function useTapUnderMenu(phone: boolean): React.RefObject<boolean> {
  const under = useRef(false)
  useEffect(() => {
    if (!phone) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const down = (): void => {
      clearTimeout(timer)
      under.current = !!document.querySelector('[role=dialog][style*="pointer-events: none"]')
    }
    // Forgotten after its click: a screen reader's click can come with no press before it.
    const up = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => (under.current = false), CLICK_MS)
    }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('pointerup', up, true)
    document.addEventListener('pointercancel', up, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('pointerup', up, true)
      document.removeEventListener('pointercancel', up, true)
    }
  }, [phone])
  return under
}

/**
 * Turns the card over: a small round button on the art's top right corner, tilting with it. On the
 * phone it takes a finger's 44 px (not by touch-target, whose position would undo this one's), is
 * nearly solid, as a blur over a moving card is slow on iOS, and takes taps only when the card does.
 */
function FlipButton({
  flip,
  large,
  srOnly
}: {
  flip: NonNullable<PanelCardArtProps['flip']>
  large?: boolean
  /** Kept for screen readers but not shown, where the one on the card is hidden from them. */
  srOnly?: boolean
}): React.JSX.Element {
  const label = flip.back ? 'Show front face' : 'Show back face'
  const phone = isPhone()
  const floating = phone && large
  const underMenu = useTapUnderMenu(phone)
  return (
    <Button
      type="button"
      variant="outline"
      size={large ? 'icon' : 'icon-sm'}
      aria-label={label}
      title={label}
      onClick={() => {
        if (!underMenu.current) flip.onFlip()
      }}
      // The floating one is outside the dialog, which would take the focus back to a field being typed
      // in, and close and open the keyboard. So the focus never leaves it.
      onMouseDown={floating ? (e) => e.preventDefault() : undefined}
      className={
        srOnly
          ? 'sr-only'
          : cn(
              'absolute right-[4%] top-[3%] z-10 rounded-full shadow-md',
              phone
                ? "bg-background/95 after:absolute after:content-['']"
                : 'pointer-events-auto bg-background/80 backdrop-blur-sm',
              phone && (floating ? 'after:-inset-[5px]' : 'after:-inset-[7px]')
            )
      }
    >
      <Repeat2 />
    </Button>
  )
}

/**
 * A side panel's card: floated large over the blurred page to the panel's left, or at the top of
 * the panel when the window is too narrow for that, small on desktop and as wide as a phone allows.
 * On the phone the frame and the window's shape choose, not a width: see useCardLayout.
 */
export function PanelCardArt({
  imageId,
  printingId,
  alt,
  nav,
  flip: flipProp,
  reverse,
  slab
}: PanelCardArtProps): React.JSX.Element {
  usePanelNavKeys(nav)
  useSwipeNav(nav)
  const aspect = useCardAspect(imageId)
  // The phone steps by swiping across the card (CardSheet), so its arrows are one pair for
  // screen readers only, outside both layouts so they exist at every width; the layouts
  // show arrows on desktop alone.
  const phone = isPhone()
  const layout = useCardLayout()
  const beside = phone && layout === 'beside'
  const float = useContext(CardFloatContext)
  const arrows = phone ? undefined : nav
  // The large card's width is capped by the window's height at the card's own aspect.
  const aspectVar = {
    '--card-aspect': slab
      ? `calc(${cssAspect(aspect)} * ${SLAB_NARROWER})`
      : `calc(${cssAspect(aspect)})`
  } as React.CSSProperties
  const flip = slab ? undefined : flipProp
  const large = (touch: boolean): React.JSX.Element => (
    <TiltCard
      maxTilt={10}
      touch={touch}
      glareClassName={slab ? 'rounded-[4%]' : 'rounded-[14px]'}
      className={cn(
        'pointer-events-auto min-w-0 [perspective:1400px]',
        // The box around it is the room there is, inside the insets (see CardSheet).
        touch
          ? cn(
              'w-[min(26rem,100cqw,calc(100cqh*var(--card-aspect)))] touch-none',
              // With a menu or dialog open over the panel, Radix turns the panel off; the card goes
              // with it, so a touch here only closes what's open.
              "[[role=dialog][style*='pointer-events:_none']~*_&]:pointer-events-none"
            )
          : 'w-[min(26rem,calc((100vh-6rem)*var(--card-aspect)))]'
      )}
    >
      {slab ? (
        <div className="drop-shadow-[0_30px_40px_rgb(0_0_0/0.6)]">{slab}</div>
      ) : (
        <CardArt
          imageId={imageId}
          printingId={printingId}
          size="full"
          priority
          alt=""
          className="w-full rounded-[14px] shadow-[0_30px_80px_rgb(0_0_0/0.65)]"
          reverse={reverse}
        />
      )}
      {flip && <FlipButton flip={flip} large />}
    </TiltCard>
  )
  return (
    <>
      {phone && nav && (
        <>
          <NavArrow dir="prev" step={nav.prev} srOnly />
          <NavArrow dir="next" step={nav.next} srOnly />
        </>
      )}
      {/* The panel's own part ends here: the card floats beside it, hidden from screen readers. */}
      {beside && flip && <FlipButton flip={flip} srOnly />}
      {beside &&
        float &&
        createPortal(
          <div style={aspectVar} className="contents">
            {large(true)}
          </div>,
          float
        )}
      {!beside && (
        <div
          style={aspectVar}
          className={cn(
            'relative flex items-center justify-center gap-3',
            !phone && 'min-[900px]:hidden'
          )}
        >
          {arrows && <NavArrow dir="prev" step={arrows.prev} />}
          {/* A phone's full-screen card floats over a soft, blurred glow of its own art. */}
          {phone && (
            <div
              aria-hidden="true"
              data-testid="card-glow"
              className="pointer-events-none absolute inset-x-6 inset-y-4 -z-10 scale-110 opacity-60 blur-3xl saturate-150"
            >
              <CardArt
                imageId={imageId}
                printingId={printingId}
                size="full"
                alt=""
                className="h-full w-full object-cover"
              />
            </div>
          )}
          {/* That card fills the sheet, leaving room for the gap and the drawer's title. An upright
            tablet's stops at 60% of the height below the status bar, so enough of the drawer shows. */}
          <TiltCard
            touch={phone}
            className={
              !phone
                ? 'w-48'
                : layout === 'tall'
                  ? 'w-[min(100%,calc((var(--window-h,100dvh)-env(safe-area-inset-top))*0.6*var(--card-aspect)))]'
                  : 'w-[min(100%,calc((100dvh-13rem)*var(--card-aspect)))]'
            }
          >
            {slab ?? (
              <CardArt
                imageId={imageId}
                printingId={printingId}
                size="full"
                priority
                alt={alt}
                className="w-full"
                reverse={reverse}
              />
            )}
            {flip && <FlipButton flip={flip} />}
          </TiltCard>
          {arrows && <NavArrow dir="next" step={arrows.next} />}
        </div>
      )}
      {/* Portalled out of the sliding panel so it isn't moved by the panel's transform. The phone's
          has its own place, above. */}
      {!phone && (
        <SheetPortal>
          <div
            style={aspectVar}
            className="pointer-events-none fixed inset-y-0 left-0 right-[420px] z-50 hidden items-center justify-center gap-6 p-12 duration-500 animate-in fade-in-0 zoom-in-90 min-[900px]:flex"
          >
            {arrows && <NavArrow dir="prev" step={arrows.prev} large />}
            {large(false)}
            {arrows && <NavArrow dir="next" step={arrows.next} large />}
          </div>
        </SheetPortal>
      )}
    </>
  )
}
