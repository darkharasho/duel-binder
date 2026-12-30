import { toast } from 'sonner'
import logoMark from '@/assets/logo-mark.svg'
import type { NavigateFn, Page } from '@/components/AppShell'
import { Button } from '@/components/ui/button'
import { useContribute } from '@/features/training/contributeContext'
import { useAccountUser } from '@/lib/accountUser'
import { api } from '@/lib/api'
import { useFriendsAvailable, useFriendsOverview } from '@/lib/friends'
import { useGame } from '@/lib/game'
import { isMac, isWeb } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { SidebarGameSwitch } from './GameSwitch'
import { navGroups, SETTINGS_PAGE } from './navPages'

// Plain ink text over the wash, fully opaque. The active link grows and gets a dot to its left.
const ITEM =
  'relative flex items-center gap-2 rounded-sm py-[3px] text-left text-[15px] font-normal text-foreground transition-colors duration-150 hover:underline focus-visible:outline-2 focus-visible:outline-ring'
/** A row tall enough for a finger. */
const TOUCH_ITEM = 'min-h-[34px]'

const GROUP_HEADING =
  'font-mono text-[10.5px] font-medium uppercase tracking-[1.5px] text-foreground'

/**
 * The logo, game switch, pages and Add card down the left side. `touch` is the phone's: finger-sized
 * rows, no keyboard hint, no Admin, and the scanner listed.
 */
export function Sidebar({
  page,
  onNavigate,
  onAddCard,
  touch = false
}: {
  page: Page
  onNavigate: NavigateFn
  onAddCard: () => void
  touch?: boolean
}): React.JSX.Element {
  const friendsAvailable = useFriendsAvailable()
  const { testerGame, open: contribute } = useContribute()
  const { def, available } = useGame()
  const requests = useFriendsOverview().data?.incoming.length ?? 0
  // The portal flags only the owner's account as admin.
  const { user } = useAccountUser()
  const groups = navGroups({ def, friends: friendsAvailable, scan: touch || !isWeb() })
  const row = touch ? TOUCH_ITEM : undefined
  return (
    <aside
      className={cn(
        'flex w-[200px] shrink-0 flex-col pl-6 pr-3',
        // Taller rows, so tighter around them: an open iPhone Duo's height just holds every page.
        touch ? 'gap-1' : 'gap-5 pb-5 pt-3'
      )}
    >
      <div className={cn('flex flex-col items-start', touch ? 'gap-1' : 'gap-3')}>
        <div className="-ml-1 flex items-center gap-2">
          <img
            src={logoMark}
            alt=""
            className={cn('h-auto shrink-0', touch ? 'w-7' : 'w-[34px]')}
          />
          <span
            className={cn(
              'whitespace-nowrap font-display',
              touch ? 'text-[20px]' : 'text-[24px]',
              // After the size, or tailwind-merge drops it.
              'leading-none'
            )}
          >
            Duel Binder
          </span>
        </div>
        {available.length > 1 && <SidebarGameSwitch touch={touch} />}
      </div>
      <nav
        aria-label="Main"
        className="-ml-6 -mr-1 flex min-h-0 flex-1 flex-col overflow-y-auto pl-6 pr-1"
      >
        {groups.map(({ id, heading, pages }) => (
          <div key={id} role="group" aria-label={heading} className="flex flex-col">
            {heading && (
              <h2 className={cn(GROUP_HEADING, touch ? 'mt-1 leading-none' : 'mb-1 mt-4')}>
                {heading}
              </h2>
            )}
            {pages.map(({ page: p, label }) => (
              <NavItem
                key={p}
                className={row}
                indent={heading !== undefined}
                label={label}
                active={page === p}
                onClick={() => onNavigate(p)}
                badge={p === 'friends' ? requests : 0}
              />
            ))}
          </div>
        ))}
      </nav>
      <Button
        type="button"
        variant="outline"
        onClick={onAddCard}
        className={cn('px-4', !touch && 'justify-between')}
      >
        Add card
        {!touch && <kbd className="font-mono text-xs font-normal">{isMac() ? '⌘K' : 'Ctrl K'}</kbd>}
      </Button>
      <div className="-mt-2 flex flex-col pt-2">
        {testerGame !== undefined && (
          <button
            type="button"
            onClick={() => {
              // The scanner lets go of the camera first.
              if (page === 'scan') onNavigate('dashboard')
              contribute(testerGame)
            }}
            className={cn(ITEM, row)}
          >
            Contribute photos
          </button>
        )}
        {/* Only the admin accounts see this. The desktop opens the admin page in the app, its
            sections as tabs along the top; the web goes to the portal's /admin page instead. */}
        {!touch && user?.admin && (
          <div role="group" aria-label="Admin" className="flex flex-col">
            <NavItem
              label="Admin"
              active={page === 'admin'}
              onClick={() =>
                api.admin
                  ? onNavigate('admin')
                  : void api.account
                      .openAdmin()
                      .catch((e: unknown) =>
                        toast.error(e instanceof Error ? e.message : "Couldn't open the dashboard")
                      )
              }
            />
          </div>
        )}
        <NavItem
          className={row}
          label={SETTINGS_PAGE.label}
          active={page === SETTINGS_PAGE.page}
          onClick={() => onNavigate(SETTINGS_PAGE.page)}
        />
      </div>
    </aside>
  )
}

function NavItem({
  label,
  active,
  onClick,
  badge = 0,
  indent = false,
  className
}: {
  label: string
  active: boolean
  onClick: () => void
  badge?: number
  /** Set in from its group heading. */
  indent?: boolean
  className?: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={
        badge > 0 ? `${label}, ${badge} ${badge === 1 ? 'request' : 'requests'}` : undefined
      }
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(ITEM, className, indent && 'ml-3', active && 'text-base font-extrabold')}
    >
      {active && (
        <span
          aria-hidden
          className="absolute -left-3.5 top-1/2 size-[7px] -translate-y-1/2 rounded-full bg-foreground"
        />
      )}
      {label}
      {badge > 0 && (
        <span
          aria-hidden
          className="rounded-full bg-primary px-1.5 text-[11px] font-semibold leading-4 text-primary-foreground"
        >
          {badge}
        </span>
      )}
    </button>
  )
}
