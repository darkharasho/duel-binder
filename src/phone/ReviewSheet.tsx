import { useEffect, useMemo, useRef, useState } from 'react'
import { printingNoun } from '@shared/games'
import {
  ChevronDownIcon,
  MinusIcon,
  PlusIcon,
  StarIcon,
  TriangleAlertIcon,
  XIcon
} from 'lucide-react'
import { CardArt } from '@/components/CardArt'
import { useReverseLook } from '@/components/useReverseLook'
import { photoFor } from '@/features/scan/scanLook'
import { useScanLanguage } from '@/features/scan/pickerOptions'
import { useScanHub } from '@/features/scan/ScanHub'
import { choicesFor, flagText, pickerLabel, setLabelFor } from '@/features/scan/ScanRowItem'
import { OptionLabel } from '@/features/scan/SearchPicker'
import type { ScanRow } from '@/features/scan/session'
import { ClearSessionDialog, SlabsHeldNote, useSessionCommit } from '@/features/scan/SessionList'
import { SlabRowActions } from '@/features/scan/SlabRowActions'
import { plural } from '@/features/scan/scanText'
import { formatUsd } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useBackHandler } from './backButton'
import { PrintingSheet } from './PrintingSheet'
import {
  GLASS,
  listValue,
  priceOf,
  priceRange,
  printingOf,
  versionToPick
} from '@/features/scan/scanLook'

/** A drag shorter than this is a tap. */
const TAP_PX = 8
/** How far the handle is dragged down before it closes the sheet. */
const SWITCH_PX = 48
/** How far the sheet itself is pulled down before it closes. */
const PULL_CLOSE_PX = 80

/**
 * Pulling the sheet down by touch closes it, from anywhere on it: its header and footer at
 * once, its list only when the list is scrolled to the top (otherwise the pull scrolls it).
 * Native listeners, since React's touchmove is passive and couldn't stop the list's own scroll
 * (or its bounce) taking the pull. `onDrag` hears the distance, 0 when the pull ends.
 */
function usePullToClose(
  sheetRef: React.RefObject<HTMLElement | null>,
  listRef: React.RefObject<HTMLElement | null>,
  onDrag: (dy: number) => void,
  onClose: () => void
): void {
  const latest = useRef({ onDrag, onClose })
  useEffect(() => {
    latest.current = { onDrag, onClose }
  })
  useEffect(() => {
    const sheet = sheetRef.current
    if (!sheet) return
    let startY: number | null = null
    let fromList = false
    let pulling = false
    let dy = 0
    const start = (e: TouchEvent): void => {
      startY = e.touches.length === 1 ? e.touches[0].clientY : null
      fromList = !!listRef.current?.contains(e.target as Node)
      pulling = false
      dy = 0
    }
    const move = (e: TouchEvent): void => {
      if (startY === null) return
      dy = e.touches[0].clientY - startY
      if (!pulling) {
        // Upward, or a list with room to scroll back up: a scroll, not a pull.
        if (dy < 0 || (fromList && (listRef.current?.scrollTop ?? 0) > 0)) {
          startY = null
          return
        }
        // Taken from the first move down, so the list never starts its bounce.
        if (e.cancelable) e.preventDefault()
        if (dy <= TAP_PX) return
        pulling = true
      }
      if (e.cancelable) e.preventDefault()
      latest.current.onDrag(dy)
    }
    const end = (): void => {
      if (pulling) {
        latest.current.onDrag(0)
        if (dy > PULL_CLOSE_PX) latest.current.onClose()
      }
      startY = null
      pulling = false
    }
    sheet.addEventListener('touchstart', start, { passive: true })
    sheet.addEventListener('touchmove', move, { passive: false })
    sheet.addEventListener('touchend', end)
    sheet.addEventListener('touchcancel', end)
    return () => {
      sheet.removeEventListener('touchstart', start)
      sheet.removeEventListener('touchmove', move)
      sheet.removeEventListener('touchend', end)
      sheet.removeEventListener('touchcancel', end)
    }
  }, [sheetRef, listRef])
}

const STEP =
  'flex size-10 items-center justify-center rounded-full active:bg-chip disabled:opacity-40'

/** One scanned card: art, code and price, its printing, how many, and remove. */
function ReviewRow({ row, disabled }: { row: ScanRow; disabled: boolean }): React.JSX.Element {
  const { session, flashed, folder } = useScanHub()
  const language = useScanLanguage()
  const choices = useMemo(() => choicesFor(row, language), [row, language])
  const price = priceOf(row)
  const range = versionToPick(row) ? priceRange(row) : null
  const current = printingOf(row)
  const picked = choices.find((c) => c.key === String(current))
  const chosen = row.options.find((o) => o.printingId === current)
  const reverse = useReverseLook(row, chosen?.rarity, chosen?.setCode)
  const flag = flagText(row)
  const where = setLabelFor(row)
  return (
    <li
      className={cn(
        'flex gap-3 rounded-[20px] p-2.5',
        GLASS,
        (row.flag || row.guess) && 'border-amber-400/45',
        row.slab && 'border-sky-400/45',
        row.key === flashed && 'scan-reread'
      )}
    >
      <CardArt
        imageId={row.imageId}
        printingId={photoFor(row)}
        size="small"
        alt=""
        className="w-12 shrink-0 self-start"
        reverse={reverse}
      />
      <div className="min-w-0 flex-1 text-[13px] leading-[18px]">
        <p className="truncate text-[15px] font-semibold leading-5">{row.name}</p>
        <p className="truncate text-muted-foreground">
          {where && <span className={cn(row.setCode && 'font-mono text-xs')}>{where}</span>}
          {where && (price != null || range) && ' · '}
          {price != null && (
            <span
              aria-label={`Price of ${row.name}`}
              className="font-mono text-emerald-400 tabular-nums"
            >
              {formatUsd(price)}
            </span>
          )}
          {range && (
            <span aria-label={`Price range of ${row.name}`} className="font-mono tabular-nums">
              {formatUsd(range.low)} – {formatUsd(range.high)}
            </span>
          )}
        </p>
        <PrintingSheet
          label={pickerLabel(row)}
          title={printingNoun(row.game ?? 'ygo') === 'version' ? 'Version' : 'Printing'}
          value={current === null ? null : String(current)}
          options={choices}
          onPick={(v) => session.setPrinting(row.key, Number(v))}
          searchPlaceholder="Search code, rarity or set"
          disabled={disabled}
          className="mt-1.5 h-8 max-w-full gap-1.5 rounded-full bg-chip px-2.5 text-xs active:bg-chip-on active:text-chip-on-ink"
        >
          <StarIcon aria-hidden className="size-3.5 shrink-0" />
          {picked ? (
            <OptionLabel option={picked} compact />
          ) : (
            <span className="truncate text-muted-foreground">
              {`Choose a ${printingNoun(row.game ?? 'ygo')}`}
            </span>
          )}
          <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
        </PrintingSheet>
        {flag && (
          <p className="mt-1 flex items-center gap-1 text-xs text-amber-300">
            <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
            {flag}
          </p>
        )}
        {row.slab && (
          <SlabRowActions
            row={row}
            disabled={disabled}
            folderUid={folder ?? undefined}
            onAdded={() => session.takeOne(row.key)}
            onNotSlab={() => session.setSlab(row.key, false)}
          />
        )}
        {row.error && <p className="mt-1 text-xs text-destructive">{row.error}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end justify-between gap-1">
        <button
          type="button"
          aria-label={`Remove ${row.name}`}
          disabled={disabled}
          onClick={() => session.remove(row.key)}
          className="-mr-1 -mt-1 flex size-10 items-center justify-center rounded-full active:bg-chip disabled:opacity-40"
        >
          <XIcon aria-hidden className="size-4" />
        </button>
        <div className={cn('flex items-center rounded-full', GLASS)}>
          <button
            type="button"
            aria-label={`One fewer ${row.name}`}
            disabled={disabled}
            onClick={() => session.setQuantity(row.key, row.quantity - 1)}
            className={STEP}
          >
            <MinusIcon aria-hidden className="size-4" />
          </button>
          <span
            aria-label={`Quantity of ${row.name}`}
            className="w-5 text-center font-mono text-sm font-semibold tabular-nums"
          >
            {row.quantity}
          </span>
          <button
            type="button"
            aria-label={`One more ${row.name}`}
            disabled={disabled}
            onClick={() => session.setQuantity(row.key, row.quantity + 1)}
            className={STEP}
          >
            <PlusIcon aria-hidden className="size-4" />
          </button>
        </div>
      </div>
    </li>
  )
}

/**
 * The full scanned list as a near full-height glass sheet over the blurred camera, closed by
 * tapping its handle or pulling the sheet down: each card with its printing and count, then Clear and Add.
 * `stream`: the drawer of a stream, shorter (a side panel sideways) with the camera left clear,
 * and showing only the cards to check until All is chosen. Add still covers the whole list.
 */
export function ReviewSheet({
  onClose,
  stream = false
}: {
  onClose: () => void
  stream?: boolean
}): React.JSX.Element {
  useBackHandler(true, onClose)
  const { session } = useScanHub()
  const { addable, slabs, commit } = useSessionCommit()
  // A slab waits on the user as a flag does: it is one to check.
  const toCheck = (r: ScanRow): boolean => flagText(r) !== null || r.slab === true
  const [checkOnly, setCheckOnly] = useState(() => session.rows.some(toCheck))
  const shown = stream && checkOnly ? session.rows.filter(toCheck) : session.rows
  const [clearing, setClearing] = useState(false)
  const [dy, setDy] = useState(0)
  const start = useRef<number | null>(null)
  const dragged = useRef(false)
  const sheetRef = useRef<HTMLElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  usePullToClose(
    sheetRef,
    listRef,
    (d) => {
      // A pull ends in a click on the handle too; only a tap closes.
      if (d > 0) dragged.current = true
      setDy(d)
    },
    onClose
  )

  const { value, priced, unpriced } = listValue(session.rows)

  // A mouse drags the handle; a finger pulls the whole sheet (usePullToClose).
  const onPointerDown = (e: React.PointerEvent): void => {
    if (e.pointerType !== 'mouse') return
    start.current = e.clientY
    dragged.current = false
  }
  const onPointerMove = (e: React.PointerEvent): void => {
    if (start.current === null) return
    const d = e.clientY - start.current
    if (Math.abs(d) > TAP_PX) dragged.current = true
    setDy(d)
  }
  const onPointerUp = (): void => {
    if (start.current === null) return
    if (dragged.current && dy > SWITCH_PX) onClose()
    start.current = null
    setDy(0)
  }
  const onClick = (): void => {
    // A drag ends in a click too; only a tap closes.
    if (dragged.current) {
      dragged.current = false
      return
    }
    onClose()
  }

  return (
    <>
      {!stream && (
        <div
          aria-hidden
          className="absolute inset-0 z-20 bg-black/40 animate-in fade-in"
          onClick={onClose}
        />
      )}
      <section
        ref={sheetRef}
        aria-labelledby="phone-review-title"
        // A pull that ended away from the handle mustn't swallow the next tap on it.
        onTouchStart={() => (dragged.current = false)}
        style={dy > 0 ? { transform: `translateY(${dy}px)` } : undefined}
        className={cn(
          dy === 0 && 'transition-transform duration-200',
          'absolute z-30 flex flex-col rounded-t-[28px] bg-popover shadow-2xl animate-in slide-in-from-bottom duration-200',
          stream
            ? 'inset-x-0 bottom-0 h-[60%] landscape:inset-y-0 landscape:right-0 landscape:left-auto landscape:h-full landscape:w-[45%] landscape:rounded-l-[28px] landscape:rounded-tr-none landscape:border-l landscape:border-t-0 landscape:pt-[env(safe-area-inset-top)] landscape:pr-[max(0.75rem,env(safe-area-inset-right))]'
            : 'inset-x-0 bottom-0 top-[calc(env(safe-area-inset-top)+0.75rem)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]'
        )}
      >
        <button
          type="button"
          aria-label="Close review"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClick={onClick}
          className="flex h-7 shrink-0 touch-none items-center justify-center"
        >
          <span aria-hidden className="h-1.5 w-10 rounded-full bg-white/25" />
        </button>
        <header className="flex shrink-0 items-end justify-between px-[18px] pb-3">
          <div>
            <p className="text-xs text-muted-foreground">This scan</p>
            <h2 id="phone-review-title" className="font-display text-[44px] leading-none">
              Review
            </h2>
          </div>
          <div className="text-right">
            <p className="text-xs text-muted-foreground tabular-nums">
              <span className="font-mono">{session.total}</span>{' '}
              {session.total === 1 ? 'card' : 'cards'} ·{' '}
              <span className="font-mono">{session.rows.length}</span>{' '}
              {session.rows.length === 1 ? 'entry' : 'entries'}
            </p>
            {priced > 0 && (
              <p
                aria-label="Value of the list"
                className="font-mono text-xl font-bold leading-7 tabular-nums"
              >
                {formatUsd(value)}
              </p>
            )}
            {priced > 0 && unpriced > 0 && (
              <p className="text-xs text-muted-foreground tabular-nums">
                <span className="font-mono">{unpriced}</span> {unpriced === 1 ? 'card' : 'cards'}{' '}
                with no price
              </p>
            )}
          </div>
        </header>
        {stream && (
          <div className="flex shrink-0 gap-2 px-[18px] pb-3">
            {[
              ['To check', true],
              ['All', false]
            ].map(([label, only]) => (
              <button
                key={String(label)}
                type="button"
                aria-pressed={checkOnly === only}
                onClick={() => setCheckOnly(only as boolean)}
                className={cn(
                  'h-8 rounded-full px-3.5 text-[13px] font-medium active:bg-chip-on active:text-chip-on-ink',
                  checkOnly === only ? 'bg-chip-on text-chip-on-ink' : 'bg-chip'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div ref={listRef} className="min-h-0 flex-1 overflow-auto overscroll-contain px-3">
          {shown.length === 0 ? (
            <p className="px-2 py-10 text-center text-sm text-muted-foreground">
              {session.rows.length === 0 ? 'Cards you scan show up here.' : 'Nothing to check.'}
            </p>
          ) : (
            <ul aria-label="This session" className="flex flex-col gap-2 pb-3">
              {shown.map((row) => (
                <ReviewRow key={row.key} row={row} disabled={session.committing} />
              ))}
            </ul>
          )}
        </div>
        <SlabsHeldNote slabs={slabs} />
        <footer className="flex shrink-0 gap-2.5 px-3.5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            disabled={session.rows.length === 0 || session.committing}
            onClick={() => setClearing(true)}
            className={cn(
              'h-[52px] rounded-full bg-chip px-5 text-sm font-medium active:bg-chip-on active:text-chip-on-ink disabled:opacity-40'
            )}
          >
            Clear
          </button>
          <button
            type="button"
            disabled={addable === 0 || session.committing}
            onClick={() => void commit()}
            className="h-[52px] flex-1 rounded-full bg-chip-on text-[15px] font-bold text-chip-on-ink shadow-lg disabled:opacity-40"
          >
            Add {plural(addable, 'card', 'cards')}
          </button>
        </footer>
      </section>
      <ClearSessionDialog open={clearing} onOpenChange={setClearing} />
    </>
  )
}
