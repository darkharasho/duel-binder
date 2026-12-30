import { useLayoutEffect } from 'react'

/** The page has to have rested this long before its place is noted. */
const REST_MS = 100
/** How long a place is held after a fold, while the new layout settles. */
const HOLD_MS = 600
/** How long to wait for an item the list hasn't mounted again yet. */
const WAIT_MS = 1500

/** The item at the top of the page. */
interface Place {
  item: Element
  /** Its `data-nav-key`, to find it by if it is mounted anew. */
  key?: string
  /** Its top, down from the top of the view, as a share of its height. */
  at: number
  /** Its top as last seen, in px. Anywhere else, and the page has moved. */
  seen: number
  scrollTop: number
}

/** The top of what can be seen: below the pinned header row, where there is one. */
function viewTop(main: HTMLElement): number {
  const pinned = main.querySelector('[data-page-header][data-pinned]')
  return pinned ? pinned.getBoundingClientRect().bottom : main.getBoundingClientRect().top
}

/** The first list item at least half in view. None at the top of a page, which stays at its top. */
function placeOf(main: HTMLElement): Place | null {
  if (main.scrollTop <= 0) return null
  const top = viewTop(main)
  for (const item of main.querySelectorAll('li')) {
    const r = item.getBoundingClientRect()
    // A list kept mounted but hidden has no height.
    if (r.height === 0 || r.top + r.height / 2 <= top) continue
    const key = item.querySelector<HTMLElement>('[data-nav-key]')?.dataset.navKey
    return { item, key, at: (r.top - top) / r.height, seen: r.top, scrollTop: main.scrollTop }
  }
  return null
}

function find(main: HTMLElement, { item, key }: Place): Element | null {
  if (item.isConnected) return item
  if (key === undefined) return null
  return main.querySelector(`[data-nav-key="${CSS.escape(key)}"]`)?.closest('li') ?? null
}

/**
 * Keeps the item at the top of `main` there when its width changes (folding, unfolding, turning),
 * as other columns and row heights would put other cards at the same scroll offset. By the time
 * the page hears of a fold it is already laid out anew, so the place is noted whenever the page
 * comes to rest. A page with no list keeps its offset.
 */
export function useKeepPlace(ref: React.RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const main = ref.current
    if (!main) return
    let width = main.clientWidth
    let place: Place | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let frame = 0

    const note = (): void => {
      if (frame || main.clientWidth !== width) return
      // Where a fold left it: keep the same item, or each fold would drift to the start of its row.
      if (place?.item.isConnected && main.scrollTop > 0) {
        if (Math.abs(place.item.getBoundingClientRect().top - place.seen) < 2) return
      }
      place = placeOf(main)
    }
    const rest = (): void => {
      clearTimeout(timer)
      timer = setTimeout(note, REST_MS)
    }

    const release = (): void => {
      cancelAnimationFrame(frame)
      frame = 0
      if (place) place.seen = place.item.getBoundingClientRect().top
    }
    const hold = (held: Place, since: number): void => {
      const age = performance.now() - since
      const item = find(main, held)
      if (item) {
        held.item = item
        const r = item.getBoundingClientRect()
        const off = r.top - viewTop(main) - held.at * r.height
        if (Math.abs(off) >= 1) main.scrollTop += off
      } else {
        // The end of the list, so it grows; the same offset if the item never comes.
        main.scrollTop = age < WAIT_MS ? main.scrollHeight : held.scrollTop
      }
      if (age >= (item ? HOLD_MS : WAIT_MS)) return release()
      frame = requestAnimationFrame(() => hold(held, since))
    }

    const resized = new ResizeObserver(() => {
      if (main.clientWidth === width) return
      width = main.clientWidth
      cancelAnimationFrame(frame)
      if (place) hold(place, performance.now())
    })
    resized.observe(main)
    // A list sorted or filtered anew has other items there.
    const changed = new MutationObserver(rest)
    changed.observe(main, { childList: true, subtree: true })
    main.addEventListener('scroll', rest, { passive: true })
    // A finger takes over at once.
    const letGo = (): void => {
      if (frame) release()
    }
    main.addEventListener('touchstart', letGo, { passive: true })
    main.addEventListener('wheel', letGo, { passive: true })
    return () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      resized.disconnect()
      changed.disconnect()
      main.removeEventListener('scroll', rest)
      main.removeEventListener('touchstart', letGo)
      main.removeEventListener('wheel', letGo)
    }
  }, [ref])
}
