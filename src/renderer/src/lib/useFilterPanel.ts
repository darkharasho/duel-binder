import { useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react'
import { dialogOpen } from './backStack'
import { isPhone } from './platform'
import { PageAreaContext, usePageWide } from './usePageWide'

const KEY = 'filters.panelOpen'
/**
 * From this window width up (see usePageWide) the panel sits beside the page; below, it's a bottom
 * sheet (phones, narrow windows).
 */
const WIDE = 1024

// Set only when localStorage rejects a write, so the choice still holds for the session.
let memoryFallback: boolean | null = null

function readOpen(): boolean {
  if (memoryFallback !== null) return memoryFallback
  try {
    return localStorage.getItem(KEY) === 'open'
  } catch {
    return false
  }
}

const listeners = new Set<() => void>()
const subscribeOpen = (cb: () => void): (() => void) => {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

function writeOpen(open: boolean): void {
  try {
    localStorage.setItem(KEY, open ? 'open' : 'closed')
    memoryFallback = null
  } catch {
    memoryFallback = open // storage unavailable: remembered for this session only
  }
  listeners.forEach((cb) => cb())
}

/**
 * Whether a page's filter panel is open and how it shows. The side panel stays open from page to
 * page and between runs; a bottom sheet is opened each time and belongs to its page. On the phone,
 * what's open stays open as a tablet turns and one becomes the other. `shown` is false while the
 * page doesn't show its filters, so that no sheet opens over what's there instead.
 */
export function useFilterPanel(shown = true): {
  wide: boolean
  open: boolean
  setOpen: (open: boolean) => void
} {
  const wide = usePageWide(WIDE)
  const sideOpen = useSyncExternalStore(subscribeOpen, readOpen)
  // `carried` was the side panel until the page narrowed, so closing it closes that too.
  const [sheet, setSheet] = useState<'closed' | 'open' | 'carried'>('closed')
  // Until the page area is there, `wide` is only a guess from the window.
  const measured = useContext(PageAreaContext) !== null
  const [was, setWas] = useState<boolean | null>(null)
  if (measured && was !== wide) {
    setWas(wide)
    if (was && isPhone()) setSheet(sideOpen && shown && !dialogOpen() ? 'carried' : 'closed')
  }
  // The sheet the page widened with, now the side panel.
  const widened = wide && sheet !== 'closed' && isPhone()
  useEffect(() => {
    if (widened) writeOpen(true)
  }, [widened])
  // Handed over, so closing the side panel from another page closes it here too.
  if (widened && sideOpen) setSheet('closed')
  const setOpen = useCallback(
    (open: boolean) => {
      if (wide || (!open && sheet === 'carried')) writeOpen(open)
      // Elsewhere a sheet left open waits for the page to narrow again.
      if (!wide || isPhone()) setSheet(open && !wide ? 'open' : 'closed')
    },
    [wide, sheet]
  )
  return { wide, open: wide ? sideOpen || widened : sheet !== 'closed', setOpen }
}
