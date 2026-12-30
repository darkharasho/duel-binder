import {
  startTransition,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  AwardIcon,
  BookOpenIcon,
  CircleDotIcon,
  EllipsisIcon,
  HeartIcon,
  HistoryIcon,
  HouseIcon,
  LayersIcon,
  LayoutGridIcon,
  LibraryIcon,
  ScanLineIcon,
  SearchIcon,
  SettingsIcon,
  UsersIcon,
  type LucideIcon
} from 'lucide-react'
import { ArtWash } from '@/components/ArtWash'
import { ArtWashContext, createWashStore, type WashStore } from '@/components/artWashContext'
import type { Page } from '@/components/AppShell'
import { MainScrollContext, type MainScroll } from '@/components/mainScroll'
import { PageSwitch, PagesAddCard, usePages } from '@/components/pageSwitch'
import { Sidebar } from '@/components/Sidebar'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet'
import { AccountNotices } from '@/features/account/AccountNotices'
import type { EngineFactory } from '@/features/scan/engine'
import { GameSegments } from '@/components/GameSwitch'
import { api, mutationInvalidationKeys } from '@/lib/api'
import { useFriendsOverview } from '@/lib/friends'
import { GameProvider, pageInGame, useGame } from '@/lib/game'
import type { GameId } from '@shared/games'
import { PhoneFrameContext } from '@/lib/phoneFrame'
import { PageAreaContext } from '@/lib/usePageWide'
import { cn } from '@/lib/utils'
import { useBackHandler } from './backButton'
import { usePhone } from './context'
import type { PhoneStore } from './data/store'
import { refreshAllFingerprints } from './refreshFingerprints'
import { ScannerScreen } from './ScannerScreen'
import { Settings } from './Settings'
import { StatusLine } from './StatusLine'
import { useReloadAsGamesLand } from './useCatalogStatus'
import { ContributeScreen } from './training/ContributeScreen'
import { trainingOutbox } from './training/outbox'
import { UpdateBanner } from './UpdateBanner'
import { useHomeIdleSwitch } from './liveUpdateSwitch'
import { Rail } from './nav/Rail'
import { useKeepPlace } from './useKeepPlace'
import { usePhoneFrame } from './usePhoneFrame'

const TABS: { page: Page; label: string; icon: LucideIcon }[] = [
  { page: 'dashboard', label: 'Home', icon: HouseIcon },
  { page: 'collection', label: 'Collection', icon: LibraryIcon },
  { page: 'scan', label: 'Scan', icon: ScanLineIcon },
  { page: 'sets', label: 'Sets', icon: LayoutGridIcon }
]
const MORE: { page: Page; label: string; icon: LucideIcon }[] = [
  { page: 'binders', label: 'Binders', icon: BookOpenIcon },
  { page: 'decks', label: 'Decks', icon: LayersIcon },
  { page: 'sessions', label: 'Sessions', icon: HistoryIcon },
  { page: 'graded', label: 'Graded', icon: AwardIcon },
  { page: 'pokedex', label: 'Pokédex', icon: CircleDotIcon },
  { page: 'wishlist', label: 'Wishlist', icon: HeartIcon },
  { page: 'browse', label: 'Browse', icon: SearchIcon },
  { page: 'friends', label: 'Friends', icon: UsersIcon },
  { page: 'settings', label: 'Settings', icon: SettingsIcon }
]
/** The tab bar's grid by column count: the tabs plus More (5 with Scan, 4 without). */
const GRID_COLS: Record<number, string> = { 4: 'grid-cols-4', 5: 'grid-cols-5' }
/**
 * How big the page's cards are beside the sidebar: on an open Duo (a 667 px page) five fit across
 * the Collection and six across a set.
 */
const SIDEBAR_CARD_SCALE = 0.71
const IN_MORE = new Set<Page>(MORE.map((m) => m.page))

/** Sends any training photos (and deletes) waiting from earlier; never throws. */
function drainTraining(store: PhoneStore, userId: number): void {
  // No IndexedDB (jsdom, or a browser that lacks it): nothing can be waiting.
  if (typeof indexedDB === 'undefined') return
  try {
    void trainingOutbox()
      .drain(userId, {
        upload: (id, label, jpeg) => store.trainingUpload(id, label, jpeg),
        remove: (id) => store.trainingDelete(id)
      })
      .catch(() => undefined)
  } catch {
    // Best effort: the next start or the next time online tries again.
  }
}

/**
 * Once the app is ready: a sync, the card data still to come down (the account's other games after
 * first run) and the daily check, the fingerprints, persistent storage and the training photo
 * outbox. The card data and the outbox go on again whenever the phone comes back online.
 */
function useReadyChecks(): void {
  const { store, user } = usePhone()
  const qc = useQueryClient()
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    // Asked once; the status line warns while it isn't granted.
    void navigator.storage?.persist?.().catch(() => false)
    void api.account.syncNow().catch(() => undefined)
    void store
      .updateCatalog()
      .then((changed) => {
        if (!changed) return
        for (const queryKey of mutationInvalidationKeys) void qc.invalidateQueries({ queryKey })
        void qc.invalidateQueries({ queryKey: ['card'] })
      })
      .catch(() => undefined)
    void refreshAllFingerprints(store).catch(() => undefined)
    drainTraining(store, user.id)
  }, [store, qc, user.id])
  useReloadAsGamesLand()
  useEffect(() => {
    const online = (): void => {
      drainTraining(store, user.id)
      // A download cut off by going offline picks up where it stopped.
      void store.updateCatalog().catch(() => undefined)
    }
    window.addEventListener('online', online)
    return () => window.removeEventListener('online', online)
  }, [store, user.id])
}

/**
 * The phone app once signed in and set up: the desktop's pages (the same page switch as the
 * desktop shell) beside the desktop's sidebar where there's room, beside a rail of icons where a
 * strip runs down the right side, else above a bottom tab bar. It opens on Home, once the game
 * shown is known. `engineFactory` is for tests.
 */
export function PhoneShell({
  engineFactory
}: {
  engineFactory?: EngineFactory
}): React.JSX.Element {
  return (
    <GameProvider fallback={<div className="fixed inset-0 bg-background" />}>
      <Shell engineFactory={engineFactory} />
    </GameProvider>
  )
}

function Shell({ engineFactory }: { engineFactory?: EngineFactory }): React.JSX.Element {
  const pages = usePages('dashboard')
  const { page, onNavigate } = pages
  const frame = usePhoneFrame()
  const sidebar = frame === 'sidebar'
  const tabbed = frame === 'tabs'
  const [moreOpen, setMoreOpen] = useState(false)
  // Another frame takes the tab bar away, and its sheet with it.
  if (!tabbed && moreOpen) setMoreOpen(false)
  const requests = useFriendsOverview().data?.incoming.length ?? 0
  const { game, def, available, setGame } = useGame()
  // Scan only for a game that has it; on Pokémon the raised Scan tab goes.
  const tabs = TABS.filter((t) => pageInGame(t.page, def))
  const more = MORE.filter((m) => pageInGame(m.page, def))
  useReadyChecks()
  useHomeIdleSwitch(page)
  // A switch to a game without this page (Scan) goes Home.
  useEffect(() => {
    if (!pageInGame(page, def)) onNavigate('dashboard')
  }, [page, def, onNavigate])

  const mainRef = useRef<HTMLElement>(null)
  useKeepPlace(mainRef, `${game} ${page}`)
  const scroll = useMemo<MainScroll>(
    () => ({
      get: () => mainRef.current?.scrollTop ?? 0,
      set: (top) => {
        if (mainRef.current) mainRef.current.scrollTop = top
      }
    }),
    []
  )
  // The box pages lay out by. Not <main> itself: its scrollbar would change the measure.
  const [area, setArea] = useState<HTMLElement | null>(null)
  // Held outside the shell's state: a page's wash pick re-renders only the wash, not the page.
  const [washStore] = useState(createWashStore)
  // Each page opens at its top.
  useLayoutEffect(() => {
    scroll.set(0)
  }, [page, scroll])

  const scan = page === 'scan'
  // The scanner is full screen in every frame.
  const beside = !tabbed && !scan
  // On the root, as the toasts are outside the shell.
  useLayoutEffect(() => {
    if (!beside) return
    const root = document.documentElement
    root.style.setProperty('--toast-lift', '1rem')
    return () => void root.style.removeProperty('--toast-lift')
  }, [beside])
  const go = (next: Page): void => {
    setMoreOpen(false)
    onNavigate(next)
  }
  // From the More sheet: the sheet closes at once and the page (which can take a while to mount)
  // renders behind it as a transition, so the tap answers straight away.
  const goFromMore = (next: Page): void => {
    setMoreOpen(false)
    startTransition(() => onNavigate(next))
  }
  // Android's back from any other page (the scanner included) goes Home; from Home it leaves.
  useBackHandler(page !== 'dashboard', () => go('dashboard'))

  // Training photos for a tester game. Held here, outside the page switch's per-game remount, so
  // the switch to that game doesn't drop it.
  // Closing goes back to the game shown before, so a tester isn't left in the hidden game.
  const [contribute, setContribute] = useState<GameId | null>(null)
  const returnGame = useRef<GameId | null>(null)
  const openContribute = async (g: GameId): Promise<void> => {
    returnGame.current = g === game ? null : game
    await setGame(g)
    setContribute(g)
  }
  const closeContribute = (): void => {
    setContribute(null)
    const back = returnGame.current
    returnGame.current = null
    if (back !== null) void setGame(back)
  }
  // Registered after the page's, so back closes the screen first.
  useBackHandler(contribute !== null, closeContribute)

  // <main>, the status line and the sheets sit in the same place in every frame, so folding remounts
  // none of them: a frame's navigation comes and goes in a slot of its own beside them.
  return (
    <PhoneFrameContext.Provider value={frame}>
      <div
        data-phone-shell
        // Cards are the size that fits, not one picked on a build that offered sizes here.
        style={{ '--card-scale': sidebar ? SIDEBAR_CARD_SCALE : 1 } as React.CSSProperties}
        className={cn(
          'fixed inset-0 isolate flex flex-col overflow-hidden bg-background text-foreground tabular-nums',
          // A closed folding iPhone keeps its clock and battery in a strip down the right side, where
          // the system takes the taps. The scanner and Stream pad for it themselves.
          !scan && 'pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]',
          beside && sidebar && 'pl-[calc(200px+env(safe-area-inset-left))]'
        )}
      >
        <ShellWash store={washStore} enabled={!scan} />
        {beside && sidebar && (
          <div className="absolute inset-y-0 left-[env(safe-area-inset-left)] flex pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-[calc(0.5rem+env(safe-area-inset-top))]">
            <Sidebar page={page} onNavigate={go} onAddCard={() => pages.openAdd()} touch />
          </div>
        )}
        <div ref={setArea} className="@container/page flex min-h-0 flex-1 flex-col">
          <main
            ref={mainRef}
            data-main-scroll
            className={cn(
              'min-h-0 flex-1',
              // The scanner is full screen and pads for the notch itself. Elsewhere the scroll box
              // starts below the status bar, which the iOS app draws over the page: cards scrolling up
              // stop at its edge, and the wash (fixed to the whole window) shows behind the clock.
              scan
                ? 'overflow-hidden'
                : 'mt-[env(safe-area-inset-top)] overflow-auto overscroll-contain',
              // Pages run to the bottom edge, and their last row scrolls clear of the home indicator.
              beside &&
                (sidebar
                  ? 'pb-[env(safe-area-inset-bottom)]'
                  : 'pb-[calc(env(safe-area-inset-bottom)+16px)]')
            )}
          >
            <ArtWashContext.Provider value={washStore.set}>
              <MainScrollContext.Provider value={scroll}>
                <PageAreaContext.Provider value={area}>
                  <PageSwitch
                    pages={pages}
                    scan={
                      <ScannerScreen
                        engineFactory={engineFactory}
                        onClose={() => go('dashboard')}
                        onOpenSettings={() => go('settings')}
                      />
                    }
                    settings={<Settings onContribute={(g) => void openContribute(g)} />}
                  />
                </PageAreaContext.Provider>
              </MainScrollContext.Provider>
            </ArtWashContext.Provider>
          </main>
        </div>

        {contribute !== null && (
          <div className="fixed inset-0 z-50 bg-background pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
            <ContributeScreen
              game={contribute}
              onClose={closeContribute}
              engineFactory={engineFactory}
            />
          </div>
        )}

        {/* With no tab bar under them, they clear the home indicator themselves when one shows. */}
        <div
          data-notices
          className={cn('shrink-0', beside && 'not-empty:pb-[env(safe-area-inset-bottom)]')}
        >
          {/* The Android APK's newer version, when there is one. */}
          {!scan && <UpdateBanner />}
          {!scan && <AccountNotices />}

          {/* Only there while something waits or fails; pb-7 keeps it clear of the raised Scan button. */}
          {!scan && (
            <StatusLine
              className={cn('relative z-30 shrink-0', sidebar && 'px-8', tabbed && 'pb-7')}
            />
          )}
        </div>

        {/* The scanner is full screen; its × goes back to Home. */}
        {tabbed && (
          <nav
            aria-label="Tabs"
            className={cn(
              'relative z-40 shrink-0 pb-[env(safe-area-inset-bottom)]',
              scan && 'hidden'
            )}
          >
            <div className={cn('mx-auto grid h-16 max-w-lg items-end', GRID_COLS[tabs.length + 1])}>
              {tabs.map(({ page: p, label, icon: Icon }) =>
                p === 'scan' ? (
                  <button
                    key={p}
                    type="button"
                    aria-label={label}
                    aria-current={page === p ? 'page' : undefined}
                    onClick={() => go(p)}
                    className="flex h-full flex-col items-center justify-end gap-1 pb-2 text-[11px] font-medium"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        '-mt-6 flex size-14 items-center justify-center rounded-full shadow-lg transition-colors',
                        page === p ? 'bg-chip-on text-chip-on-ink' : 'bg-chip text-foreground'
                      )}
                    >
                      <Icon className="size-6" />
                    </span>
                    <span className={page === p ? 'font-semibold' : undefined}>{label}</span>
                  </button>
                ) : (
                  <TabButton
                    key={p}
                    label={label}
                    icon={Icon}
                    current={page === p}
                    onClick={() => go(p)}
                  />
                )
              )}
              <TabButton
                label="More"
                icon={EllipsisIcon}
                current={IN_MORE.has(page)}
                badge={requests}
                onClick={() => setMoreOpen(true)}
              />
            </div>
          </nav>
        )}

        {/* In the strip under the clock, clear of the page. */}
        {beside && !sidebar && <Rail page={page} onNavigate={go} requests={requests} />}

        <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
          {/* No backdrop blur and a short slide: fading a full-screen blur over the art wash made
            iPhones drop frames for the whole open and close, and taps waited on it. */}
          <SheetContent
            side="bottom"
            overlayClassName="bg-black/55 backdrop-blur-none"
            className="rounded-t-3xl border-0 bg-popover pb-[max(1rem,env(safe-area-inset-bottom))] data-[state=closed]:duration-150 data-[state=open]:duration-200"
          >
            <SheetHeader>
              <SheetTitle>More</SheetTitle>
              <SheetDescription className="sr-only">More pages</SheetDescription>
            </SheetHeader>
            {available.length > 1 && (
              <div className="px-4 pb-2">
                <GameSegments />
              </div>
            )}
            <div className="px-4">
              {more.map(({ page: p, label, icon: Icon }) => (
                <button
                  key={p}
                  type="button"
                  aria-label={p === 'friends' && requests > 0 ? undefined : label}
                  aria-current={page === p ? 'page' : undefined}
                  onClick={() => goFromMore(p)}
                  className="flex h-14 w-full items-center gap-4 text-left text-base active:bg-chip"
                >
                  <Icon aria-hidden className="size-5" />
                  {label}
                  {p === 'friends' && requests > 0 && (
                    <span className="ml-auto rounded-full bg-chip-on px-2 font-mono text-xs font-semibold leading-5 text-chip-on-ink">
                      <span className="sr-only">, </span>
                      {requests}
                      <span className="sr-only"> {requests === 1 ? 'request' : 'requests'}</span>
                    </span>
                  )}
                </button>
              ))}
            </div>
          </SheetContent>
        </Sheet>

        <PagesAddCard pages={pages} />
      </div>
    </PhoneFrameContext.Provider>
  )
}

/** The art wash, reading the store the pages set. */
function ShellWash({ store, enabled }: { store: WashStore; enabled: boolean }): React.JSX.Element {
  const wash = useSyncExternalStore(store.subscribe, store.get)
  return <ArtWash wash={wash} enabled={enabled} />
}

function TabButton({
  label,
  icon: Icon,
  current,
  badge = 0,
  onClick
}: {
  label: string
  icon: LucideIcon
  current: boolean
  badge?: number
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={current ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'relative flex h-full flex-col items-center justify-end gap-1 pb-2 text-[11px] font-medium transition-colors',
        current && 'font-semibold'
      )}
    >
      <Icon aria-hidden className="size-6" />
      {label}
      {current && (
        <span aria-hidden className="absolute bottom-0.5 h-1 w-5 rounded-full bg-foreground" />
      )}
      {badge > 0 && (
        <span
          aria-hidden
          className="absolute left-1/2 top-2 ml-2 rounded-full bg-chip-on px-1.5 font-mono text-[10px] font-semibold leading-4 text-chip-on-ink"
        >
          {badge}
        </span>
      )}
    </button>
  )
}
