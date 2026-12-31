import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArtWash } from '@/components/ArtWash'
import { ArtWashContext, createWashStore, type WashStore } from '@/components/artWashContext'
import type { NavigateFn, Page } from '@/components/AppShell'
import { MainScrollContext, type MainScroll } from '@/components/mainScroll'
import { PageSwitch, PagesAddCard, usePages } from '@/components/pageSwitch'
import { Sidebar } from '@/components/Sidebar'
import { AccountNotices } from '@/features/account/AccountNotices'
import type { EngineFactory } from '@/features/scan/engine'
import { api, mutationInvalidationKeys } from '@/lib/api'
import { useFriendsOverview } from '@/lib/friends'
import { GameProvider, pageInGame, useGame } from '@/lib/game'
import type { GameId } from '@shared/games'
import {
  GroupTabsContext,
  PageToggleContext,
  PhoneFrameContext,
  TallWindowContext
} from '@/lib/phoneFrame'
import { PageAreaContext } from '@/lib/usePageWide'
import { cn } from '@/lib/utils'
import { closeDialog, closeOpenInPage, useBackHandler } from './backButton'
import { usePhone } from './context'
import type { PhoneStore } from './data/store'
import { keepRows } from './keepRows'
import { refreshAllFingerprints } from './refreshFingerprints'
import { ScannerScreen } from './ScannerScreen'
import { Settings } from './Settings'
import { StatusLine } from './StatusLine'
import { useReloadAsGamesLand } from './useCatalogStatus'
import { ContributeScreen } from './training/ContributeScreen'
import { trainingOutbox } from './training/outbox'
import { UpdateBanner } from './UpdateBanner'
import { useHomeIdleSwitch } from './liveUpdateSwitch'
import { AccountButton } from './nav/AccountButton'
import { BottomTabs } from './nav/BottomTabs'
import { groupOf, type TabGroup } from './nav/groups'
import { GroupTabs } from './nav/GroupTabs'
import { PageToggle } from './nav/PageToggle'
import { Rail } from './nav/Rail'
import { useKeepPlace } from './useKeepPlace'
import { usePhoneFrame } from './usePhoneFrame'

/**
 * How big the page's cards are beside the sidebar: on an open Duo (a 667 px page) five fit across
 * the Collection and six across a set.
 */
const SIDEBAR_CARD_SCALE = 0.71

/** The page Scan was opened from, kept hidden behind it. */
interface Behind {
  page: Page
  game: GameId
  /** The page area's width then: the scanner, which needs no room for the frame, is wider. */
  width: number
}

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
  const { page, showPage, onNavigate: navigate } = pages
  const scan = page === 'scan'
  const [behind, setBehind] = useState<Behind | null>(null)
  // The page in view, or the one hidden behind the scanner.
  const shown = scan ? (behind?.page ?? 'dashboard') : page
  const { frame, tall } = usePhoneFrame()
  const sidebar = frame === 'sidebar'
  const tabbed = frame === 'tabs'
  const rail = frame === 'rail'
  // Noted in every frame, so a phone unfolded and folded again still has it.
  const [last, setLast] = useState<Partial<Record<TabGroup, Page>>>({})
  const group = groupOf(shown)
  if (group && last[group] !== shown) setLast({ ...last, [group]: shown })
  const { user } = usePhone()
  const requests = useFriendsOverview().data?.incoming.length ?? 0
  const { game, def, setGame } = useGame()
  useReadyChecks()
  useHomeIdleSwitch(page)
  // A switch to a game without this page (Scan) goes Home.
  useEffect(() => {
    if (!pageInGame(page, def)) navigate('dashboard')
  }, [page, def, navigate])

  const mainRef = useRef<HTMLElement>(null)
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
  // Each page opens at its top. Before the next line, which puts a page back where it was.
  useLayoutEffect(() => {
    scroll.set(0)
  }, [page, scroll])
  const leavePlace = useKeepPlace(mainRef, `${game} ${shown}`, scan)

  const qc = useQueryClient()
  const releaseRows = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!scan) return
    return () => {
      releaseRows.current?.()
      releaseRows.current = null
    }
  }, [scan])
  const onNavigate = useCallback<NavigateFn>(
    (next, opts) => {
      if (next !== 'scan') return navigate(next, opts)
      if (page === 'scan') return
      // An open card first, while its page can still close it.
      closeDialog()
      leavePlace()
      releaseRows.current?.()
      releaseRows.current = keepRows(qc)
      setBehind({ page, game, width: area?.getBoundingClientRect().width ?? 0 })
      showPage('scan')
    },
    [navigate, showPage, leavePlace, qc, page, game, area]
  )
  /** Back to the page Scan was opened from, as it was; opened anew if the game changed meanwhile. */
  const closeScan = (): void => {
    if (behind?.game === game) return showPage(behind.page)
    navigate(pageInGame(shown, def) ? shown : 'dashboard')
  }

  // The scanner is full screen in every frame.
  const beside = !tabbed && !scan
  // On the root, as the toasts are outside the shell.
  useLayoutEffect(() => {
    if (!beside) return
    const root = document.documentElement
    root.style.setProperty('--toast-lift', '1rem')
    return () => void root.style.removeProperty('--toast-lift')
  }, [beside])
  const groupTabs = useMemo(
    () =>
      tabbed && group ? <GroupTabs group={group} page={shown} onNavigate={onNavigate} /> : null,
    [tabbed, group, shown, onNavigate]
  )
  const pageToggle = useMemo(
    () => (rail ? <PageToggle page={shown} onNavigate={onNavigate} def={def} /> : null),
    [rail, shown, onNavigate, def]
  )
  // The lit tab or icon: out of an open set, binder, deck or friend, else to the top. Nothing opens
  // anew, so what's typed stays.
  const onReturn = (): void => {
    if (!closeOpenInPage()) scroll.set(0)
  }
  // Android's back from any other page goes Home, and from Scan to the page behind; from Home it
  // leaves.
  useBackHandler(page !== 'dashboard', scan ? closeScan : () => onNavigate('dashboard'))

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
      <TallWindowContext.Provider value={tall}>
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
              <Sidebar
                page={page}
                onNavigate={(p, opts) => (p === page ? onReturn() : onNavigate(p, opts))}
                onAddCard={() => pages.openAdd()}
                touch
              />
            </div>
          )}
          <div
            ref={setArea}
            data-page-width={scan ? behind?.width : undefined}
            className="@container/page flex min-h-0 flex-1 flex-col"
          >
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
                    <GroupTabsContext.Provider value={groupTabs}>
                      <PageToggleContext.Provider value={pageToggle}>
                        <PageSwitch
                          pages={{ ...pages, onNavigate }}
                          behind={shown}
                          // Only what the frame's own navigation leaves out.
                          account={
                            tabbed && (
                              <AccountButton user={user} onOpen={() => onNavigate('settings')} />
                            )
                          }
                          onOpenSessions={
                            !sidebar && pageInGame('sessions', def)
                              ? () => onNavigate('sessions')
                              : undefined
                          }
                          scan={
                            <ScannerScreen
                              engineFactory={engineFactory}
                              onClose={closeScan}
                              onOpenSettings={() => onNavigate('settings')}
                              onOpenSessions={() => onNavigate('sessions')}
                            />
                          }
                          settings={<Settings onContribute={(g) => void openContribute(g)} />}
                        />
                      </PageToggleContext.Provider>
                    </GroupTabsContext.Provider>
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

          {/* There while the scanner is open too, but hidden. */}
          {tabbed && (
            <BottomTabs
              page={page}
              onNavigate={onNavigate}
              onReturn={onReturn}
              last={last}
              requests={requests}
            />
          )}

          {/* In the strip under the clock, clear of the page. */}
          {beside && !sidebar && (
            <Rail page={page} onNavigate={onNavigate} onReturn={onReturn} requests={requests} />
          )}

          <PagesAddCard pages={pages} />
        </div>
      </TallWindowContext.Provider>
    </PhoneFrameContext.Provider>
  )
}

/** The art wash, reading the store the pages set. */
function ShellWash({ store, enabled }: { store: WashStore; enabled: boolean }): React.JSX.Element {
  const wash = useSyncExternalStore(store.subscribe, store.get)
  return <ArtWash wash={wash} enabled={enabled} />
}
