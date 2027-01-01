import { useCallback, useLayoutEffect, useRef } from 'react'

/** How often the place is noted while the page scrolls or its lists change. */
const NOTE_MS = 200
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

/** A page as it was when the scanner opened over it. */
interface Left {
  page: string
  place: Place | null
  scrollTop: number
  width: number
}

/** The top of what can be seen: below the pinned header row, where there is one. */
function viewTop(main: HTMLElement): number {
  const pinned = main.querySelector('[data-page-header][data-pinned]')
  return pinned ? pinned.getBoundingClientRect().bottom : main.getBoundingClientRect().top
}

/** The first of a list's items at least half in view. */
function topItem(items: Element[], top: number): Element | undefined {
  const inView = (r: DOMRect): boolean => r.height > 0 && r.top + r.height / 2 > top
  // By halves, as this runs mid-scroll and a list can be thousands long.
  let low = 0
  let high = items.length
  while (low < high) {
    const mid = (low + high) >> 1
    const r = items[mid].getBoundingClientRect()
    // Hidden, or in a row of no height, it doesn't say which way to go: look at each instead.
    if (r.height === 0) return items.find((item) => inView(item.getBoundingClientRect()))
    if (inView(r)) high = mid
    else low = mid + 1
  }
  return items[low]
}

/**
 * The place at the top of the page. None at the very top, which stays there. A list that stays put
 * beside the page is marked `data-keep-place="off"`.
 */
function placeOf(main: HTMLElement): Place | null {
  if (main.scrollTop <= 0) return null
  const top = viewTop(main)
  for (const list of main.querySelectorAll('ul')) {
    // Above the view, or kept mounted but hidden.
    if (list.getBoundingClientRect().bottom <= top) continue
    if (list.closest('[data-keep-place="off"]')) continue
    const item = topItem([...list.children], top)
    if (!item) continue
    const r = item.getBoundingClientRect()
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
 * the page hears of a fold it is already laid out anew, so the place is noted as the page moves.
 * A page with no list keeps its offset. Another `page` starts over, with nothing held.
 *
 * While `away` the page is hidden behind the scanner. Call the returned function just before, while
 * it's still laid out: it goes back to that offset after, or to that item if the phone was folded.
 */
export function useKeepPlace(
  ref: React.RefObject<HTMLElement | null>,
  page: string,
  away = false
): () => void {
  const left = useRef<Left | null>(null)
  const look = useRef<(() => Left) | null>(null)
  useLayoutEffect(() => {
    const main = ref.current
    if (!main || away) return
    let width = main.clientWidth
    let place: Place | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let frame = 0

    const note = (): void => {
      if (frame || main.clientWidth !== width) return
      // Where a fold left it: keep the same item, or each fold would drift to the start of its row.
      if (place?.item.isConnected && main.scrollTop > 0) {
        const r = place.item.getBoundingClientRect()
        // Hidden since, it always seems to be where it was.
        if (r.height > 0 && Math.abs(r.top - place.seen) < 2) return
      }
      place = placeOf(main)
    }
    // The last one comes after the page has stopped.
    const moved = (): void => {
      timer ??= setTimeout(() => {
        timer = undefined
        note()
      }, NOTE_MS)
    }

    const release = (): void => {
      if (!frame) return
      cancelAnimationFrame(frame)
      frame = 0
      if (!place) return
      const item = find(main, place)
      if (item) {
        place.seen = item.getBoundingClientRect().top
        return
      }
      // Never found: the same offset, as if nothing had been held.
      main.scrollTop = place.scrollTop
      place = null
    }
    const hold = (held: Place, since: number): void => {
      const age = performance.now() - since
      frame = requestAnimationFrame(() => hold(held, since))
      const item = find(main, held)
      if (item) {
        held.item = item
        const r = item.getBoundingClientRect()
        // Hidden since, it has no place to go by.
        const off = r.height > 0 ? r.top - viewTop(main) - held.at * r.height : 0
        if (Number.isFinite(off) && Math.abs(off) >= 1) main.scrollTop += off
        if (age >= HOLD_MS) release()
      } else if (held.key === undefined || age >= WAIT_MS) release()
      // The end of the list, so it grows.
      else main.scrollTop = main.scrollHeight
    }

    const was = left.current
    left.current = null
    if (was?.page === page) {
      place = was.place
      main.scrollTop = was.scrollTop
      // Laid out anew, or its list isn't all there yet.
      if (place && (width !== was.width || Math.abs(main.scrollTop - was.scrollTop) > 1))
        hold(place, performance.now())
    }
    look.current = () => {
      note()
      return { page, place, scrollTop: main.scrollTop, width }
    }

    const resized = new ResizeObserver(() => {
      if (main.clientWidth === width) return
      width = main.clientWidth
      cancelAnimationFrame(frame)
      if (place) hold(place, performance.now())
    })
    resized.observe(main)
    // A list sorted or filtered anew has other items there.
    const changed = new MutationObserver(moved)
    changed.observe(main, { childList: true, subtree: true })
    main.addEventListener('scroll', moved, { passive: true })
    // A finger takes over at once.
    const taking = ['touchstart', 'touchmove', 'wheel']
    for (const type of taking) main.addEventListener(type, release, { passive: true })
    return () => {
      look.current = null
      clearTimeout(timer)
      release()
      resized.disconnect()
      changed.disconnect()
      main.removeEventListener('scroll', moved)
      for (const type of taking) main.removeEventListener(type, release)
    }
  }, [ref, page, away])
  return useCallback(() => {
    left.current = look.current?.() ?? null
  }, [])
}
