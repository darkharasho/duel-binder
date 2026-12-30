import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Language } from '@shared/languages'
import type { AdminPageTab } from '@/features/admin/adminTabs'
import { pageInGame, useGame } from '@/lib/game'
import { isWeb } from '@/lib/platform'
import { track, trackOpen } from '@/lib/usage'
import { PageAreaContext } from '@/lib/usePageWide'
import { ArtWash } from './ArtWash'
import { ArtWashContext, type WashState } from './artWashContext'
import { MainScrollContext, type MainScroll } from './mainScroll'
import { Sidebar } from './Sidebar'
import { ArtDownloads } from './ArtDownloads'
import { SyncBanner } from './SyncBanner'
import { TitleBar } from './TitleBar'

export type Page =
  | 'dashboard'
  | 'collection'
  | 'graded'
  | 'wishlist'
  | 'binders'
  | 'decks'
  | 'pokedex'
  | 'browse'
  | 'scan'
  | 'sessions'
  | 'friends'
  | 'sets'
  | 'settings'
  | 'admin'
export type NavigateFn = (
  page: Page,
  opts?: {
    entryId?: number
    adminTab?: AdminPageTab
    set?: { setName: string; language: Language }
  }
) => void

interface AppShellProps {
  page: Page
  onNavigate: NavigateFn
  onAddCard: () => void
  children: React.ReactNode
}

export function AppShell({
  page,
  onNavigate,
  onAddCard,
  children
}: AppShellProps): React.JSX.Element {
  const { def } = useGame()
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
  const [wash, setWash] = useState<WashState | null>(null)
  // Each page opens at its top, not wherever the previous page was scrolled to.
  useLayoutEffect(() => {
    scroll.set(0)
  }, [page, scroll])
  useEffect(() => trackOpen(), [])
  useEffect(() => {
    if (page !== 'admin') track(`page:${page}`)
  }, [page])
  // A switch to a game without this page (Scan) leaves it.
  useEffect(() => {
    if (!pageInGame(page, def)) onNavigate('dashboard')
  }, [page, def, onNavigate])
  return (
    <div className="group/shell relative isolate flex h-screen flex-col overflow-hidden bg-background text-foreground tabular-nums">
      <ArtWash wash={wash} enabled={page !== 'scan'} />
      {!isWeb() && <TitleBar />}
      <div className="flex min-h-0 flex-1">
        <Sidebar page={page} onNavigate={onNavigate} onAddCard={onAddCard} />
        <div ref={setArea} className="@container/page relative flex min-w-0 flex-1 flex-col">
          <SyncBanner />
          <main ref={mainRef} data-main-scroll className="min-h-0 flex-1 overflow-auto">
            <ArtWashContext.Provider value={setWash}>
              <MainScrollContext.Provider value={scroll}>
                <PageAreaContext.Provider value={area}>{children}</PageAreaContext.Provider>
              </MainScrollContext.Provider>
            </ArtWashContext.Provider>
          </main>
          <ArtDownloads />
        </div>
      </div>
    </div>
  )
}
