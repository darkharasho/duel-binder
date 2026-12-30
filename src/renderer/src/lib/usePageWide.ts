import { createContext, useCallback, useContext, useSyncExternalStore } from 'react'

/** The desktop sidebar's width: a window rule is the same rule on a page area this much narrower. */
const SIDEBAR = 200

/**
 * The box around `<main>` in either shell: the CSS container named `page` that the `page-sm:`,
 * `page-lg:` and `page-xl:` variants ask. Null outside a shell, and until the box is mounted.
 */
export const PageAreaContext = createContext<HTMLElement | null>(null)

/**
 * True when the page has the room it has on the desktop in a window `windowPx` wide. Without a
 * page area it asks the window itself.
 */
export function usePageWide(windowPx: number): boolean {
  const area = useContext(PageAreaContext)
  const query = `(min-width: ${windowPx}px)`
  const subscribe = useCallback(
    (cb: () => void): (() => void) => {
      if (area) {
        const ro = new ResizeObserver(cb)
        ro.observe(area)
        return () => ro.disconnect()
      }
      const media = window.matchMedia?.(query)
      media?.addEventListener?.('change', cb)
      return () => media?.removeEventListener?.('change', cb)
    },
    [area, query]
  )
  const read = (): boolean =>
    area
      ? area.getBoundingClientRect().width >= windowPx - SIDEBAR
      : (window.matchMedia?.(query).matches ?? true)
  return useSyncExternalStore(subscribe, read)
}
