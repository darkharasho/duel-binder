import type { LucideIcon } from 'lucide-react'
import type { Page } from '@/components/AppShell'
import { NAV_GROUPS, type NavGroup } from '@/components/navPages'
import { pageInGame, useGame } from '@/lib/game'
import { cn } from '@/lib/utils'
import { groupOf, groupPage, groupPages, type TabGroup } from './groups'
import { badgeText } from './requests'

/** The bar's grid by column count: 5 with Scan, 4 without. */
const GRID_COLS: Record<number, string> = { 4: 'grid-cols-4', 5: 'grid-cols-5' }

type Tab = {
  label: string
  icon: LucideIcon
  /** The page it opens, or the group it opens the last page of. */
  to: { page: Page } | { group: TabGroup }
}

/** A tab for a group of one page, or for the group itself. */
function tabOf(id: NavGroup['id']): Tab {
  const { heading, pages } = NAV_GROUPS.find((g) => g.id === id)!
  const { page, label, icon } = pages[0]
  return id === 'cards' || id === 'catalog'
    ? { label: heading ?? label, icon, to: { group: id } }
    : { label, icon, to: { page } }
}
const TABS = (['home', 'cards', 'scanner', 'catalog', 'social'] as const).map(tabOf)

/**
 * A regular phone's navigation: five tabs along the bottom, with Scan raised. My cards and Catalog
 * open on the page last used in them, and the lit tab goes back to its page's list. The scanner is
 * full screen, so the bar hides there.
 */
export function BottomTabs({
  page,
  onNavigate,
  onReturn,
  last,
  requests
}: {
  page: Page
  onNavigate: (page: Page) => void
  /** The lit tab was tapped. */
  onReturn: () => void
  /** The page last used in each group. */
  last: Partial<Record<TabGroup, Page>>
  /** Friend requests waiting. */
  requests: number
}): React.JSX.Element {
  const { def } = useGame()
  const tabs = TABS.filter(({ to }) =>
    'group' in to ? groupPages(to.group, def).length > 0 : pageInGame(to.page, def)
  )
  return (
    <nav
      aria-label="Tabs"
      className={cn(
        'relative z-40 shrink-0 pb-[env(safe-area-inset-bottom)]',
        page === 'scan' && 'hidden'
      )}
    >
      <div className={cn('mx-auto grid h-16 max-w-lg items-end', GRID_COLS[tabs.length])}>
        {tabs.map(({ label, icon: Icon, to }) => {
          const current = 'group' in to ? groupOf(page) === to.group : page === to.page
          const open = (): void =>
            current
              ? onReturn()
              : onNavigate('group' in to ? groupPage(to.group, last, def) : to.page)
          if ('page' in to && to.page === 'scan')
            return (
              <button
                key={label}
                type="button"
                aria-label={label}
                aria-current={current ? 'page' : undefined}
                onClick={open}
                className="flex h-full flex-col items-center justify-end gap-1 pb-2 text-[11px] font-medium"
              >
                <span
                  aria-hidden
                  className={cn(
                    '-mt-6 flex size-14 items-center justify-center rounded-full shadow-lg transition-colors',
                    current ? 'bg-chip-on text-chip-on-ink' : 'bg-chip text-foreground'
                  )}
                >
                  <Icon className="size-6" />
                </span>
                <span className={current ? 'font-semibold' : undefined}>{label}</span>
              </button>
            )
          const waiting = 'page' in to && to.page === 'friends' ? requests : 0
          return (
            <button
              key={label}
              type="button"
              aria-label={
                waiting > 0
                  ? `${label}, ${waiting} ${waiting === 1 ? 'request' : 'requests'}`
                  : label
              }
              aria-current={current ? 'page' : undefined}
              onClick={open}
              className={cn(
                'relative flex h-full flex-col items-center justify-end gap-1 pb-2 text-[11px] font-medium transition-colors',
                current && 'font-semibold'
              )}
            >
              <Icon aria-hidden className="size-6" />
              {label}
              {current && (
                <span
                  aria-hidden
                  className="absolute bottom-0.5 h-1 w-5 rounded-full bg-foreground"
                />
              )}
              {waiting > 0 && (
                <span
                  aria-hidden
                  // In px, from the right: large text on a narrow phone can't push it off the bar.
                  className="absolute right-[max(4px,calc(50%-26px))] top-2 rounded-full bg-chip-on px-[5px] font-mono text-[10px] font-semibold leading-4 text-chip-on-ink"
                >
                  {badgeText(waiting)}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </nav>
  )
}
