import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isGameId } from '@shared/games'
import type { GameId } from '@shared/games/types'
import { isLanguage } from '@shared/languages'
import { RARITY_TIERS } from '@shared/scan/rarity'
import {
  SCAN_FRAME_RATES,
  SCAN_ZOOM_MAX,
  isFromScanWindow,
  isPokemonLanguage,
  scanSetKey,
  type ScanFit,
  type ScanFrameRate,
  type ScanSet,
  type ScanSummary,
  type ScanWindowSettings,
  type ScanWindowState
} from '@shared/scanWindow'
import { api, queryKeys } from '@/lib/api'
import { unpricedIntl, useRequestPrices } from '@/lib/priceRequests'
import type { ScanDraft } from './resolve'
import { useScanSession } from './session'
import type { SlabRead } from '@shared/scan/slabLabel'
import { sessionSummary } from './window/summary'
import type { BattleBoard } from '@shared/battle'
import { useBattle, type HubBattle } from './battle/useBattle'
import { rememberedCamera } from './useCamera'
import { setScanTraceOn } from './scanTrace'
import { useAccountStatus } from '@/lib/account'

/**
 * Yu-Gi-Oh!'s keeps the key it always had, so an existing pick survives. Each holds the game's
 * picked sets as a list; one saved before several could be picked is a lone set (parseSets).
 */
const setKeyOf = (game: GameId): string => (game === 'ygo' ? 'scan.set' : `scan.set.${game}`)
/** The folder new scans are filed into, per game; no key is Unfiled. */
const folderKeyOf = (game: GameId): string => `scan.folder.${game}`
const RARITY_KEY = 'scan.defaultRarity'
const LANGUAGE_KEY = 'scan.pokemonLanguage'
const HIT_PRICE_KEY = 'scan.hitPrice'
const FIT_KEY = 'scan.fit'
const ZOOM_KEY = 'scan.zoom'
const FRAME_RATE_KEY = 'scan.frameRate'
const SEEN_KEY = 'scan.drafts.seen'
const DEFAULT_HIT_PRICE = 20
const HIGHLIGHT_MS = 1500
/** How long a row stays marked after a background rarity read changed it. */
export const READ_FLASH_MS = 900
/** Ids of counted scan-window pulls kept, to drop resends; far more than are ever in flight. */
const MAX_SEEN = 500
/** Tries at asking main whether the scan window is open, and the wait between them. */
const IS_OPEN_TRIES = 3
const IS_OPEN_RETRY_MS = 500

export interface ScanHub {
  session: ReturnType<typeof useScanSession>
  /** The row last counted, for 1.5 s, to highlight. */
  fresh: string | null
  /** The row a background rarity read just changed, for READ_FLASH_MS. */
  flashed: string | null
  open: boolean
  /** False until the app has learnt whether the scan window is already open. */
  openKnown: boolean
  /** Last state the open scan window reported; null while closed or before it reports. */
  state: ScanWindowState | null
  /** The folder this game's scans are filed into: a folder uid, or null for Unfiled. */
  folder: string | null
  setFolder(uid: string | null): void
  settings: ScanWindowSettings
  setSettings(patch: Partial<ScanWindowSettings>): void
  /** Counts a pull onto the list and highlights its row; the one path for both scanners. */
  count(draft: ScanDraft): string
  /**
   * Counts a card the user picked by hand, as a scan counts it, and has the open scan window show
   * it as it shows a card it scanned.
   */
  addByHand(draft: ScanDraft): string
  /** Takes a background rarity read onto a row the user hasn't touched, and flashes it. */
  reread(key: string, next: ScanDraft): void
  /** Notes what a counted slab's label was read as (useScanLoop's onSlabRead). */
  slabRead(key: string, read: SlabRead): void
  /** Hears each row a commit saves (key, copies); returns the unsubscribe. */
  onSaved: ReturnType<typeof useScanSession>['onSaved']
  openWindow(): Promise<void>
  retryCamera(): void
  retryScan(): void
  takePhoto(): void
  /** Whether the scan window shows the summary screen over the camera. */
  summaryOn: boolean
  toggleSummary(): void
  /** The shown game's rip battle: the scoreboard at the top of the scan window. */
  battle: HubBattle
}

function read<T>(key: string, parse: (raw: string) => T | null): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? null : parse(raw)
  } catch {
    return null
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Unavailable storage only costs the remembered choice.
  }
}

const parseOneSet = (v: unknown): ScanSet | null => {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
  return typeof o.setName === 'string' && isLanguage(o.language)
    ? { setName: o.setName, language: o.language }
    : null
}

/**
 * The picked sets saved: a list, or the single set saved before several could be picked, which
 * becomes a list of one. Anything unreadable in it is dropped, and a set listed twice kept once.
 */
// eslint-disable-next-line react-refresh/only-export-components -- exported for its tests
export const parseSets = (raw: string): ScanSet[] => {
  const v: unknown = JSON.parse(raw)
  const sets = (Array.isArray(v) ? v : [v]).map(parseOneSet).filter((x) => x !== null)
  return sets.filter((x, i) => sets.findIndex((y) => scanSetKey(y) === scanSetKey(x)) === i)
}

const readSets = (game: GameId): ScanSet[] => read(setKeyOf(game), parseSets) ?? []

const parseHitPrice = (raw: string): number | null => {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : null
}

const parseZoom = (raw: string): number | null => {
  const n = Number(raw)
  return n >= 1 && n <= SCAN_ZOOM_MAX ? n : null
}

const parseFrameRate = (raw: string): ScanFrameRate | null =>
  SCAN_FRAME_RATES.find((r) => String(r) === raw) ?? null

const initialSettings = (): ScanWindowSettings => ({
  deviceId: rememberedCamera(),
  paused: false,
  sets: readSets('ygo'),
  scanLanguage: read(LANGUAGE_KEY, (l) => (isPokemonLanguage(l) ? l : null)) ?? 'en',
  defaultRarity: read(RARITY_KEY, (r) => (RARITY_TIERS.includes(r) ? r : null)),
  hitPrice: read(HIT_PRICE_KEY, parseHitPrice) ?? DEFAULT_HIT_PRICE,
  fit: read(FIT_KEY, (f): ScanFit | null => (f === 'whole' || f === 'fill' ? f : null)) ?? 'fill',
  zoom: read(ZOOM_KEY, parseZoom) ?? 1,
  frameRate: read(FRAME_RATE_KEY, parseFrameRate) ?? 60
})

/**
 * The scan-window pulls already counted. The window resends a pull until it's acknowledged, so
 * the same one can arrive twice; kept in storage so a resend after this window reloads is
 * dropped too.
 */
function createSeen(): { has(id: string): boolean; add(id: string): void } {
  let ids: string[] =
    read(SEEN_KEY, (raw) => {
      const v: unknown = JSON.parse(raw)
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null
    }) ?? []
  return {
    has: (id) => ids.includes(id),
    add(id) {
      ids = [...ids, id].slice(-MAX_SEEN)
      write(SEEN_KEY, JSON.stringify(ids))
    }
  }
}

/** Asks main whether the scan window is open, a few times before giving up. */
async function askIsOpen(): Promise<boolean> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await window.api.scanWindow.isOpen()
    } catch (err) {
      if (attempt >= IS_OPEN_TRIES) throw err
      await new Promise((r) => setTimeout(r, IS_OPEN_RETRY_MS))
    }
  }
}

/**
 * The game shown, kept up as the app switches it. The hub sits above the pages (above the game
 * provider, on desktop), so it asks for itself, on the triggers the provider reads again on.
 */
function useActiveGame(): GameId {
  const [game, setGame] = useState<GameId>('ygo')
  useEffect(() => {
    let live = true
    let reads = 0
    const read = (): void => {
      const n = ++reads
      api.games.active().then(
        (g) => {
          if (live && n === reads) setGame(isGameId(g) ? g : 'ygo')
        },
        () => {
          // Unreadable: the game stays as it was.
        }
      )
    }
    read()
    const offData = api.app.onDataChanged(read)
    const offAccount = api.account.onChange(read)
    return () => {
      live = false
      offData()
      offAccount()
    }
  }, [])
  return game
}

const HubContext = createContext<ScanHub | null>(null)

/**
 * Desktop only. Lives above the pages, so pulls the scan window reports land on the list even
 * while the Scan page isn't showing, and the window is told the settings however it came up.
 */
export function ScanHubProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const game = useActiveGame()
  // A trace tester's scans are always traced, so a trace is there to send when something goes wrong.
  const traceTester = !!useAccountStatus()?.user?.traceTester
  useEffect(() => {
    if (traceTester) setScanTraceOn(true)
  }, [traceTester])
  // Remembered per game; a stored folder the list shows gone reads as Unfiled.
  const folders = useQuery({ queryKey: queryKeys.folders(game), queryFn: () => api.folders.list() })
  const [folderRead, setFolderRead] = useState<{ game: GameId; uid: string | null }>(() => ({
    game,
    uid: read(folderKeyOf(game), (v) => v || null)
  }))
  const storedFolder =
    folderRead.game === game ? folderRead.uid : read(folderKeyOf(game), (v) => v || null)
  const folder =
    storedFolder !== null &&
    folders.data !== undefined &&
    !folders.data.some((f) => f.uid === storedFolder)
      ? null
      : storedFolder
  const setFolder = useCallback(
    (uid: string | null): void => {
      write(folderKeyOf(game), uid)
      setFolderRead({ game, uid })
    },
    [game]
  )
  const listSession = useScanSession(game, folder)
  // A version changed on the list shows on stream at once, so viewers never keep the wrong one's
  // name and price. Main drops it while no scan window is open.
  const { setPrinting: setListPrinting, copiesOf: listCopiesOf } = listSession
  const setPrinting = useCallback(
    (key: string, printingId: number) => {
      const row = setListPrinting(key, printingId)
      if (row) {
        // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the list's own fields stay home
        const { key: _key, quantity, addedAt, error, ...draft } = row
        window.api.scanWindow.send({
          kind: 'corrected',
          key,
          draft,
          scanned: listCopiesOf(draft)
        })
      }
      return row
    },
    [setListPrinting, listCopiesOf]
  )
  const { battle, pulled, banked, clearing } = useBattle(game, listSession.latestRows)
  // The battle keeps the cards that leave the list for the collection.
  const { takeOne: takeListOne, clear: clearList, onSaved } = listSession
  useEffect(() => onSaved(banked), [onSaved, banked])
  const takeOne = useCallback(
    (key: string): void => {
      banked(key, 1)
      takeListOne(key)
    },
    [banked, takeListOne]
  )
  const clear = useCallback((): void => {
    clearing()
    clearList()
  }, [clearing, clearList])
  const session = useMemo(
    () => ({ ...listSession, setPrinting, takeOne, clear }),
    [listSession, setPrinting, takeOne, clear]
  )
  const gameRef = useRef<GameId>('ygo')
  const [settings, setSettingsState] = useState<ScanWindowSettings>(initialSettings)
  const settingsRef = useRef(settings)
  const [open, setOpen] = useState(false)
  const [openKnown, setOpenKnown] = useState(false)
  const [state, setState] = useState<ScanWindowState | null>(null)
  const [fresh, setFresh] = useState<string | null>(null)
  const [flashed, setFlashed] = useState<string | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [summaryOn, setSummaryOn] = useState(false)
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [seen] = useState(createSeen)
  // The row each draft became, in memory: after a reload a read has no row to find, and is dropped.
  const [rowKeys] = useState(() => new Map<string, string>())
  const { add, applyRead, refreshPrices, setSlabRead } = session
  // The slab rows each scan-window draft became, for its label's read (kept apart from rowKeys,
  // which a rarity read empties).
  const [slabKeys] = useState(() => new Map<string, string>())

  // Unpriced non-English pulls on the list: ask for their prices, and fill them in as syncs bring them.
  useRequestPrices(
    unpricedIntl(
      session.rows.flatMap((r) => r.options.filter((o) => o.printingId === r.printingId))
    )
  )
  useEffect(
    () =>
      window.api.app.onDataChanged(() => {
        refreshPrices().catch(() => {
          // A failed read leaves the prices as they were; the next sync tries again.
        })
      }),
    [refreshPrices]
  )

  const count = useCallback(
    (scanned: ScanDraft): string => {
      // A slab only while "All slabs" is on: the scanner's own slab sightings were too often
      // raw cards (One Piece most of all), so a card is never one by itself.
      const { slab: _seen, ...raw } = scanned
      const draft = settingsRef.current.assumeSlab ? { ...raw, slab: true as const } : raw
      const key = add(draft)
      pulled(key, draft)
      setFresh(key)
      clearTimeout(highlightTimer.current)
      highlightTimer.current = setTimeout(() => setFresh(null), HIGHLIGHT_MS)
      return key
    },
    [add, pulled]
  )

  const addByHand = useCallback(
    (draft: ScanDraft): string => {
      const key = count(draft)
      // Main drops it while no scan window is open.
      window.api.scanWindow.send({ kind: 'byHand', key, draft, scanned: listCopiesOf(draft) })
      return key
    },
    [count, listCopiesOf]
  )

  const reread = useCallback(
    (key: string, next: ScanDraft): void => {
      if (!applyRead(key, next)) return
      setFlashed(key)
      clearTimeout(flashTimer.current)
      flashTimer.current = setTimeout(() => setFlashed(null), READ_FLASH_MS)
    },
    [applyRead]
  )
  useEffect(() => () => clearTimeout(flashTimer.current), [])

  const summaryRef = useRef<ScanSummary | null>(null)
  const battleRef = useRef<BattleBoard | null>(null)
  const sendSettings = useCallback((): void => {
    window.api.scanWindow.send({ kind: 'settings', settings: settingsRef.current })
    if (summaryRef.current)
      window.api.scanWindow.send({ kind: 'summary', summary: summaryRef.current })
    if (battleRef.current) window.api.scanWindow.send({ kind: 'battle', battle: battleRef.current })
  }, [])

  // Worked out here, from the list, so a corrected or removed row corrects the screen too.
  const summary = JSON.stringify(summaryOn ? sessionSummary(session.rows, settings.hitPrice) : null)
  useEffect(() => {
    const next = JSON.parse(summary) as ScanSummary | null
    if (next === null && summaryRef.current === null) return
    summaryRef.current = next
    window.api.scanWindow.send({ kind: 'summary', summary: next })
  }, [summary])

  // The rip battle, which follows the list, so the scoreboard follows every correction.
  const board = JSON.stringify(battle.board)
  useEffect(() => {
    const next = JSON.parse(board) as BattleBoard | null
    if (next === null && battleRef.current === null) return
    battleRef.current = next
    window.api.scanWindow.send({ kind: 'battle', battle: next })
  }, [board])

  const setSettings = useCallback(
    (patch: Partial<ScanWindowSettings>): void => {
      const next = { ...settingsRef.current, ...patch }
      settingsRef.current = next
      if ('sets' in patch)
        write(setKeyOf(gameRef.current), next.sets.length ? JSON.stringify(next.sets) : null)
      if ('defaultRarity' in patch) write(RARITY_KEY, next.defaultRarity)
      if ('scanLanguage' in patch) write(LANGUAGE_KEY, next.scanLanguage)
      if ('hitPrice' in patch) write(HIT_PRICE_KEY, String(next.hitPrice))
      if ('fit' in patch) write(FIT_KEY, next.fit)
      if ('zoom' in patch) write(ZOOM_KEY, String(next.zoom))
      if ('frameRate' in patch) write(FRAME_RATE_KEY, String(next.frameRate))
      setSettingsState(next)
      // Sent now, not from an effect, so a retry sent right after reaches the window after it.
      // Main drops it while no window is open.
      sendSettings()
    },
    [sendSettings]
  )

  // Each game has its own picked sets: a set of the other game would find nothing here.
  useEffect(() => {
    if (gameRef.current === game) return
    gameRef.current = game
    // The finish lock is the session's and the game's: another game starts at Auto.
    setSettings({ sets: readSets(game), finishLock: 'auto' })
  }, [game, setSettings])

  // An emptied list (added or cleared) ends the session, and its finish lock with it: a foil lock
  // left on from the last rip would price the next one as foil.
  const hadRows = useRef(false)
  const rowCount = session.rows.length
  useEffect(() => {
    const had = hadRows.current
    hadRows.current = rowCount > 0
    if (had && rowCount === 0 && (settingsRef.current.finishLock ?? 'auto') !== 'auto')
      setSettings({ finishLock: 'auto' })
  }, [rowCount, setSettings])

  const { copiesOf } = session
  const { swap: swapSide, state: battleState } = battle
  const sidesRef = useRef(battleState?.setup.sides)
  useEffect(() => {
    sidesRef.current = battleState?.setup.sides
  }, [battleState])
  useEffect(() => {
    let live = true
    const scanWindow = window.api.scanWindow
    // If main can't say, treat the window as closed so the page still gets its scanner; a
    // message from the window (below) still proves it open, so the two never both count.
    void askIsOpen().then(
      (isOpen) => {
        if (!live) return
        setOpenKnown(true)
        if (!isOpen) return
        setOpen(true)
        sendSettings()
      },
      () => {
        if (live) setOpenKnown(true)
      }
    )
    const offOpen = scanWindow.onOpenChange((isOpen) => {
      setOpenKnown(true)
      setOpen(isOpen)
      if (isOpen) sendSettings()
      else {
        setState(null)
        setSummaryOn(false)
        setSettings({ paused: false })
      }
    })
    const offMessage = scanWindow.onMessage((m) => {
      if (!isFromScanWindow(m)) return
      // Only an open scan window sends anything.
      setOpenKnown(true)
      setOpen(true)
      if (m.kind === 'ready') {
        // A window that (re)loaded, after a crash say, hasn't reported yet: what it said last is stale.
        setState(null)
        sendSettings()
      } else if (m.kind === 'state') setState(m.state)
      else if (m.kind === 'slab') {
        const key = slabKeys.get(m.id)
        if (key !== undefined) setSlabRead(key, m.read)
        slabKeys.delete(m.id)
      } else if (m.kind === 'side') {
        const side = sidesRef.current?.[m.index]
        if (side) swapSide(side.id)
      } else if (m.kind === 'rarity') {
        const key = rowKeys.get(m.id)
        if (key !== undefined) {
          reread(key, m.draft)
          // A row is read once, applied or not: a second reading for the id is ignored.
          rowKeys.delete(m.id)
        }
        // Acknowledged either way, so the window stops resending it.
        scanWindow.send({ kind: 'rarityAck', id: m.id })
      } else {
        // A pull of the other game waits, unacknowledged (so the window sends it again), until
        // that game is the one shown.
        if ((m.draft.game ?? 'ygo') !== gameRef.current) return
        if (!seen.has(m.id)) {
          seen.add(m.id)
          const key = count(m.draft)
          rowKeys.set(m.id, key)
          if (m.draft.slab) slabKeys.set(m.id, key)
        }
        // Acknowledged once it's on the list (saved there), and again for every resend.
        scanWindow.send({ kind: 'ack', id: m.id, scanned: copiesOf(m.draft) })
      }
    })
    return () => {
      live = false
      offOpen()
      offMessage()
      clearTimeout(highlightTimer.current)
    }
  }, [
    copiesOf,
    count,
    reread,
    rowKeys,
    slabKeys,
    setSlabRead,
    sendSettings,
    setSettings,
    seen,
    swapSide
  ])

  const hub = useMemo<ScanHub>(
    () => ({
      session,
      fresh,
      flashed,
      open,
      openKnown,
      state,
      folder,
      setFolder,
      settings,
      setSettings,
      count,
      addByHand,
      reread,
      slabRead: setSlabRead,
      onSaved: session.onSaved,
      openWindow: () => window.api.scanWindow.open(),
      retryCamera: () => window.api.scanWindow.send({ kind: 'retryCamera' }),
      retryScan: () => window.api.scanWindow.send({ kind: 'retryScan' }),
      takePhoto: () => window.api.scanWindow.send({ kind: 'takePhoto' }),
      summaryOn,
      toggleSummary: () => setSummaryOn((on) => !on),
      battle
    }),
    [
      session,
      fresh,
      flashed,
      open,
      openKnown,
      state,
      folder,
      setFolder,
      settings,
      setSettings,
      count,
      addByHand,
      reread,
      setSlabRead,
      summaryOn,
      battle
    ]
  )
  return <HubContext.Provider value={hub}>{children}</HubContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components -- the hook belongs with its provider
export function useScanHub(): ScanHub {
  const hub = useContext(HubContext)
  if (!hub) throw new Error('useScanHub needs a ScanHubProvider')
  return hub
}

/**
 * The camera the Scan tab picked (null: the system default), or the one remembered from the last
 * scan outside a ScanHubProvider. For other camera users (the slab QR scanner) to open the same one.
 */
// eslint-disable-next-line react-refresh/only-export-components -- the hook belongs with its provider
export function useScanCamera(): string | null {
  const hub = useContext(HubContext)
  return hub ? hub.settings.deviceId : rememberedCamera()
}
