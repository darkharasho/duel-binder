import { useLayoutEffect, useRef } from 'react'
import type { Page } from '@/components/AppShell'
import { NAV_GROUPS } from '@/components/navPages'
import { useGame } from '@/lib/game'
import { cn } from '@/lib/utils'
import { groupPages, type TabGroup } from './groups'
import { noteTapped, takeTapped } from './tapped'

/** How much of the next label shows past the current one, in px. */
const PEEK = 24

/** How far each group's row is scrolled. Every page draws its own row, so the next one starts there. */
const scrolled: Record<TabGroup, number> = { cards: 0, catalog: 0 }

/** A group's pages as text tabs under a page's title, scrolling sideways where they don't fit. */
export function GroupTabs({
  group,
  page,
  onNavigate
}: {
  group: TabGroup
  page: Page
  onNavigate: (page: Page) => void
}): React.JSX.Element {
  const { def } = useGame()
  const row = useRef<HTMLElement>(null)
  // Only the row scrolls. scrollIntoView would move the page too, when a fold brings the tabs back.
  useLayoutEffect(() => {
    const el = row.current
    const current = el?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!el || !current) return
    el.scrollLeft = scrolled[group]
    const box = el.getBoundingClientRect()
    const tab = current.getBoundingClientRect()
    if (tab.left < box.left) el.scrollLeft -= box.left - tab.left + PEEK
    else if (tab.right > box.right) el.scrollLeft += tab.right - box.right + PEEK
    if (takeTapped(page)) current.focus({ preventScroll: true })
  }, [group, page])
  return (
    <nav
      ref={row}
      aria-label={NAV_GROUPS.find((g) => g.id === group)?.heading}
      onScroll={(e) => void (scrolled[group] = e.currentTarget.scrollLeft)}
      // Out to the page's edges, so labels scroll off them. The first starts under the title.
      className="-mx-4 -mt-1.5 -mb-2 flex grow basis-full overflow-x-auto overscroll-x-contain px-1.5 [scrollbar-width:none]"
    >
      {groupPages(group, def).map(({ page: p, label }) => (
        <button
          key={p}
          type="button"
          aria-current={page === p ? 'page' : undefined}
          onClick={() => {
            if (p !== page) noteTapped(p)
            onNavigate(p)
          }}
          className={cn(
            'relative flex h-11 shrink-0 items-center whitespace-nowrap px-2.5 text-[15px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
            page === p && 'font-semibold'
          )}
        >
          {label}
          {page === p && (
            <span
              aria-hidden
              className="absolute inset-x-2.5 bottom-1.5 h-0.5 rounded-full bg-foreground"
            />
          )}
        </button>
      ))}
    </nav>
  )
}
