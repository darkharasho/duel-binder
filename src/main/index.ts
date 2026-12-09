import { app, shell, BrowserWindow, dialog, ipcMain, net, screen, session } from 'electron'
import { readFileSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import { autoUpdater } from 'electron-updater'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import type { AccountStatus, SyncStatus, UpdateStatus } from '@shared/types'
import {
  ACCOUNT_CHANGED,
  DATA_CHANGED,
  IMAGE_DOWNLOADS,
  RIP_WINDOW_MESSAGE,
  RIP_WINDOW_OPEN,
  RIP_WINDOW_SEND,
  SCAN_WINDOW_SEND,
  SYNC_PROGRESS,
  UPDATE_STATUS,
  WINDOW_MAXIMIZED
} from '@shared/ipc'
import icon from '../../resources/icon.png?asset'
import { openDatabase } from './db/database'
import { createCatalogService } from './catalog/service'
import { createRipCapture } from './ripCapture'
import { createScanTrace } from './scan/scanTrace'
import { recordSnapshot } from './repo/stats'
import {
  directCatalog,
  directImageSources,
  directPrintingArt,
  startDirectCatalog
} from './dev/directSources'
import { createImageCache, defaultLimiter, portalLimiter, throttleDownloads } from './images/cache'
import { portalImageSources } from './images/portalSources'
import { createEvictionScheduler, ownedImageKeys, runEviction } from './images/evict'
import { prepareLogo } from './images/prepareLogo'
import { handleImageProtocol, registerImageScheme } from './images/protocol'
import { createUpdater, updateMode, RELEASES_URL } from './updater'
import { restrictPermissions } from './permissions'
import { isFromRipWindow, isToRipWindow } from '@shared/ripWindow'
import { createScanWindowManager, type Rect, type ScanWindowManager } from './scanWindow'
import { createHandlers, registerIpc, type AppDeps } from './ipc/handlers'
import { seedFakeCollection, seedFakePokemon, seedFakeSessions } from './dev/fakeData'
import { createFakeFriends, FAKE_ME, seedFakeFriends } from './dev/fakeFriends'
import { resolveUserData } from './userData'
import { captureShots, SHOTS } from './dev/capture'
import { createAccountService } from './cloud/account'
import { createMainErrorReports, goneMessage } from './errorReports'
import { withChromiumFallback } from './netFallback'
import { describeError, type ErrorDetails } from '@shared/errorReports'
import { createCloudClient } from './cloud/client'
import { GAMES, GAME_IDS, isGameId, type GameId } from '@shared/games'
import { getMeta, setMeta } from './db/meta'
import { loadRulesPack, type CachedPack } from '@shared/decks/rulesCache'
import type { FingerprintStore } from './scan/fingerprints'
import { createFingerprintStore } from './scan/fingerprints'
import { createOcr } from './scan/ocr'
import { portalUrl } from './cloud/config'
import { printingPhotoSuffix } from './yugipedia/printingArt'
import { emailAuthRequest, emailSignInEnabled } from './cloud/emailAuth'
import { signInWithBrowser } from './cloud/signIn'
import { TokenStore, electronCipher } from './cloud/tokenStore'
import { createRollupRunner } from './rollupRunner'
import { createRollupWarmer } from './rollupWarmer'
import createRollupWorker from './rollupWorker?nodeWorker'
import createCatalogApplyWorker from './catalogApplyWorker?nodeWorker'
import { workerApplier } from './catalogApplier'
import { LOCAL, scopeGame } from './repo/scope'

// Launched from a desktop menu, stdout/stderr can be closed pipes; a console.log then emits EPIPE,
// which would surface as an uncaught exception dialog. Logging is best-effort, so drop those errors.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code !== 'EPIPE') throw err
  })
}

// The app was "yugioh-collection-tracker" before it became Duel Binder: move that data folder over once.
// If the move fails (e.g. Windows holds a lock on it), keep using the old folder rather than start empty.
// Unpackaged, DUEL_BINDER_USER_DATA points the app at another data folder instead (e.g. a copy to try
// a migration on).
const userDataOverride = !app.isPackaged ? process.env['DUEL_BINDER_USER_DATA'] : undefined
app.setPath(
  'userData',
  userDataOverride ? resolve(userDataOverride) : resolveUserData(app.getPath('appData'))
)

/** `npm run dev:fake-data`: a separate profile with a seeded collection; never in packaged builds.
 *  `npm run site:shots`: screenshots of that profile for the marketing site, then quit. */
const captureDir = !app.isPackaged ? process.env['YGO_CAPTURE_DIR'] : undefined
const fakeData = !app.isPackaged && (process.env['YGO_FAKE_DATA'] === '1' || !!captureDir)
/** The game to capture, in a profile scripts/site/shots.sh filled with both games' catalogs. */
const captureEnv = process.env['YGO_CAPTURE_GAME']
const captureGame: GameId = isGameId(captureEnv) ? captureEnv : 'ygo'
if (captureDir) app.commandLine.appendSwitch('force-device-scale-factor', '2')
// Capture uses its own profile so it never collides with a running dev session's instance lock.
if (fakeData)
  app.setPath('userData', `${app.getPath('userData')}-fake-data${captureDir ? '-capture' : ''}`)

registerImageScheme()

/** Set once the account exists; the usage setting can't arrive before that, so nothing is lost. */
let sendErrorReport: (details: ErrorDetails) => void = () => {}
const errorReports = createMainErrorReports({
  version: () => app.getVersion(),
  send: (details) => sendErrorReport(details)
})

// The monitor only watches: an 'uncaughtException' listener would replace Electron's crash handling.
process.on('uncaughtExceptionMonitor', (error) => {
  const { message, stack } = describeError(error)
  errorReports.capture(`Main process: ${message}`, stack)
})
// Electron only warns about these, and a listener doesn't change that the app carries on; it does
// silence the warning, so this logs in its place.
process.on('unhandledRejection', (reason) => {
  console.warn('Unhandled rejection', reason)
  const { message, stack } = describeError(reason)
  errorReports.capture(`Main process rejection: ${message}`, stack)
})
app.on('render-process-gone', (_, __, details) => {
  const message = goneMessage('Renderer process', details)
  if (message) errorReports.capture(message)
})
app.on('child-process-gone', (_, details) => {
  const message = goneMessage(`${details.type} process`, details)
  if (message) errorReports.capture(message)
})

let mainWindow: BrowserWindow | null = null
let scanWindows: ScanWindowManager | null = null
let ripWindows: ScanWindowManager | null = null
let windowShown: Promise<void> = Promise.resolve()
let markSeeded: () => void = () => {}
const seeded = new Promise<void>((r) => (markSeeded = r))

/** Never let a window navigate away from the app (e.g. a dropped file or link). */
function guardNavigation(win: BrowserWindow): void {
  const devUrl = is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
  win.webContents.on('will-navigate', (event, url) => {
    if (devUrl && url.startsWith(devUrl)) return
    event.preventDefault()
  })

  win.webContents.setWindowOpenHandler((details) => {
    try {
      if (new URL(details.url).protocol === 'https:') void shell.openExternal(details.url)
    } catch {
      // invalid URL: deny
    }
    return { action: 'deny' }
  })
}

let adminWindow: BrowserWindow | null = null

/**
 * The owner's /admin dashboard, opened by a one-time link (`url`) that signs this window in. Its
 * cookies live in an in-memory partition, so the session ends with the app; it never leaves the
 * portal, and its other links open in the browser.
 */
function openAdminWindow(url: string, portal: string): void {
  const origin = new URL(portal).origin
  if (new URL(url).origin !== origin) throw new Error('Not a portal link')
  if (adminWindow && !adminWindow.isDestroyed()) {
    void adminWindow.loadURL(url)
    adminWindow.focus()
    return
  }
  const win = new BrowserWindow({
    width: 1120,
    height: 820,
    title: 'Duel Binder admin',
    autoHideMenuBar: true,
    backgroundColor: '#111113',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: { partition: 'admin', sandbox: true, contextIsolation: true }
  })
  adminWindow = win
  win.on('closed', () => {
    if (adminWindow === win) adminWindow = null
  })
  win.webContents.on('will-navigate', (event, to) => {
    if (new URL(to).origin !== origin) event.preventDefault()
  })
  win.webContents.setWindowOpenHandler((details) => {
    try {
      if (new URL(details.url).protocol === 'https:') void shell.openExternal(details.url)
    } catch {
      // invalid URL: deny
    }
    return { action: 'deny' }
  })
  void win.loadURL(url)
}

/**
 * A camera window the owner can share: the scan window (#scan, the camera and the pull
 * overlays) or the admin Rip capture window (#rip, the camera alone).
 */
function createCameraBrowserWindow(
  bounds: Rect | null,
  hash: 'scan' | 'rip',
  title: string
): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    ...(bounds ?? {}),
    minWidth: 480,
    minHeight: 270,
    title,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // A covered or minimized window keeps scanning.
      backgroundThrottling: false
    }
  })

  // No menu bar at all, so Alt can't bring Electron's default one up over the stream.
  win.removeMenu()
  win.on('page-title-updated', (event) => event.preventDefault())
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen())
      event.preventDefault()
    } else if (input.key === 'Escape' && win.isFullScreen()) {
      win.setFullScreen(false)
      event.preventDefault()
    }
  })
  guardNavigation(win)

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'] + '#' + hash)
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), { hash })
  }
  return win
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1100,
    minHeight: 700,
    title: 'Duel Binder',
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#111113',
    // The renderer draws the title bar (TitleBar.tsx): macOS keeps its traffic lights, Windows keeps
    // native caption buttons as an overlay, Linux gets drawn buttons. The overlay is transparent so
    // the page's wash shows behind the buttons instead of a near-black block; on a dark base Windows
    // still gives min/max a faint white hover and close its red one.
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 14, y: 12 } } : {}),
    ...(process.platform === 'win32'
      ? { titleBarOverlay: { color: '#00000000', symbolColor: '#ffffff', height: 36 } }
      : {}),
    ...(process.platform === 'linux' ? { icon, frame: false } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Captures stay off screen.
      offscreen: !!captureDir
    }
  })

  mainWindow = win
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
    scanWindows?.close()
    ripWindows?.close()
  })
  const sendMaximized = (): void => {
    if (!win.isDestroyed()) win.webContents.send(WINDOW_MAXIMIZED, win.isMaximized())
  }
  win.on('maximize', sendMaximized)
  win.on('unmaximize', sendMaximized)
  windowShown = new Promise((r) => {
    if (captureDir) win.once('ready-to-show', () => r())
    else win.once('show', () => r())
  })
  win.on('ready-to-show', () => {
    if (!captureDir) win.show()
  })

  guardNavigation(win)

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

/** `YYYY-MM-DD` in local time. */
function localDate(d: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send(channel, payload)
}

async function bootstrap(): Promise<void> {
  const launchedAt = new Date()
  electronApp.setAppUserModelId('com.darkharasho.yugiohcollectiontracker')

  // The webcam (Scan) is the only permission the app's pages get, and nothing else gets any.
  restrictPermissions(
    session.defaultSession,
    is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined
  )

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  const userData = app.getPath('userData')
  const db = openDatabase(join(userData, 'collection.db'))
  // Sets and Browse filters take seconds to build over Magic's catalog: a worker builds them.
  const rollups = createRollupRunner(() =>
    createRollupWorker({ workerData: { file: join(userData, 'collection.db') } })
  )
  app.on('will-quit', () => rollups.dispose())
  const catalogApplier = workerApplier(() =>
    createCatalogApplyWorker({ workerData: { file: join(userData, 'collection.db') } })
  )
  app.on('will-quit', () => catalogApplier.dispose())
  const portal = portalUrl(process.env, app.isPackaged)
  const tokens = new TokenStore(join(userData, 'account.json'), await electronCipher())
  const remoteIdOf = db.prepare('SELECT remote_id FROM card_printings WHERE id = ?').pluck()
  const rarityOf = db.prepare(
    'SELECT set_rarity AS rarity, variant FROM card_printings WHERE id = ?'
  )
  const imageSources = fakeData
    ? directImageSources({
        db,
        version: app.getVersion(),
        resolvePrintingArt: directPrintingArt(db, app.getVersion())
      })
    : portalImageSources({
        portal,
        token: () => tokens.get(),
        remoteId: (id) => (remoteIdOf.get(id) as number | null | undefined) ?? null,
        photoSuffix: (id) => {
          const p = rarityOf.get(id) as { rarity: string; variant: string | null } | undefined
          return p ? printingPhotoSuffix(p) : ''
        }
      })
  const images = createImageCache({
    dir: join(userData, 'images'),
    sources: imageSources,
    // Dev fake data fetches upstream directly, so it keeps the slow, polite pace.
    limit: fakeData ? defaultLimiter() : portalLimiter(),
    prepareLogo,
    onDownloads: throttleDownloads((d) => broadcast(IMAGE_DOWNLOADS, d), 250),
    onDownloaded: (bytes) => imageTrim.downloaded(bytes)
  })
  handleImageProtocol(images)
  // Owned cards' art stays; everything else shares a 1 GB budget, least recently used out first.
  const imageTrim = createEvictionScheduler({
    run: () =>
      runEviction({
        dir: join(userData, 'images'),
        owned: () =>
          ownedImageKeys(db, async (id) => (await imageSources.printing(id))?.key ?? null),
        busy: () => images.busy()
      })
  })
  app.on('will-quit', () => imageTrim.dispose())

  const emitSync = (s: SyncStatus): void => {
    // Seed before the renderer hears "idle" and refetches.
    if (fakeData && s.state === 'idle') {
      seedFakeCollection(db)
      seedFakeSessions(db)
      seedFakeFriends(db)
      markSeeded()
    }
    broadcast(SYNC_PROGRESS, s)
  }
  if (fakeData) {
    seedFakeCollection(db)
    seedFakePokemon(db)
    seedFakeSessions(db)
    seedFakeFriends(db)
    // Already seeded by an earlier run, or just now: nothing to wait for.
    if (db.prepare('SELECT 1 FROM collection_entries WHERE deleted_at IS NULL LIMIT 1').get())
      markSeeded()
  }

  const updater = createUpdater({
    autoUpdater,
    mode: updateMode(process.platform, __MAC_SIGNED__),
    emit: (s: UpdateStatus) => broadcast(UPDATE_STATUS, s),
    // Only ever opens the releases page of this project.
    openExternal: async (url) => {
      if (url === RELEASES_URL || url.startsWith(`${RELEASES_URL}/`)) await shell.openExternal(url)
    },
    enabled: app.isPackaged
  })
  app.on('before-quit', () => updater.stop())
  app.on('will-quit', () => db.close())

  const appDeps: AppDeps = {
    version: () => app.getVersion(),
    openDataFolder: async () => {
      const error = await shell.openPath(userData)
      if (error) throw new Error(`Couldn't open the data folder: ${error}`)
    },
    backupDatabase: async () => {
      const { canceled, filePath } = await dialog.showSaveDialog({
        defaultPath: `duel-binder-${localDate(new Date())}.db`
      })
      if (canceled || !filePath) return null
      await db.backup(filePath)
      return filePath
    },
    saveReplay: async (name, data) => {
      const ext = name.slice(name.lastIndexOf('.') + 1)
      const { canceled, filePath } = await dialog.showSaveDialog({
        defaultPath: name,
        filters: [
          {
            name:
              ext === 'gif'
                ? 'GIF'
                : ext === 'png'
                  ? 'PNG image'
                  : ext === 'ydk'
                    ? 'Yu-Gi-Oh! deck'
                    : 'Video',
            extensions: [ext]
          }
        ]
      })
      if (canceled || !filePath) return null
      writeFileSync(filePath, data)
      return filePath
    },
    checkForUpdates: () => updater.check(),
    applyUpdate: () => updater.apply(),
    updateStatus: async () => updater.status(),
    openAdmin: async (url) => openAdminWindow(url, portal)
  }

  const emitDataChanged = (): void => broadcast(DATA_CHANGED, undefined)
  // One store per game; they are tiny until something downloads into them.
  const fingerprints: Record<GameId, FingerprintStore> = {
    ygo: createFingerprintStore({ dir: join(userData, 'scan'), portal, game: 'ygo' }),
    pkm: createFingerprintStore({ dir: join(userData, 'scan'), portal, game: 'pkm' }),
    op: createFingerprintStore({
      dir: join(userData, 'scan'),
      portal,
      game: 'op',
      token: () => tokens.get()
    }),
    mtg: createFingerprintStore({
      dir: join(userData, 'scan'),
      portal,
      game: 'mtg',
      token: () => tokens.get()
    }),
    rush: createFingerprintStore({
      dir: join(userData, 'scan'),
      portal,
      game: 'rush',
      token: () => tokens.get()
    })
  }
  /** Re-downloads the files of the games this account can see (a game it can't has no file for it). */
  const refreshFingerprints = (): void => {
    for (const game of account.games()) {
      if (!GAMES[game].features.scan) continue
      void fingerprints[game].refresh({ force: true }).catch(() => {})
    }
  }
  // The dev fake-data profile keeps the self-built catalog and can be used signed out.
  const catalog = fakeData
    ? directCatalog(db)
    : createCatalogService({
        db,
        backupPath: (now) =>
          join(userData, 'backups', `${localDate(now)}-pre-server-catalog.sqlite`),
        emit: emitSync,
        launchedAt,
        // A first Magic pull is about two million rows: applied here, it froze the app.
        applier: catalogApplier,
        snapshotDir: join(userData, 'catalog-snapshot')
      })

  // Signed out, the fake profile still has a user and fake friends, so the Friends pages show.
  const fakeFriends = fakeData ? createFakeFriends(db) : null
  const withFakeUser = (s: AccountStatus): AccountStatus =>
    fakeFriends && !s.user ? { ...s, user: FAKE_ME } : s
  const account = createAccountService({
    db,
    tokens,
    client: (token, opts = {}) =>
      createCloudClient({ baseUrl: portal, token, timeoutMs: opts.timeoutMs, signal: opts.signal }),
    signIn: (signal) =>
      signInWithBrowser({
        portalUrl: portal,
        openExternal: (url) => shell.openExternal(url),
        offer: true,
        signal
      }),
    linkDiscord: (signal) =>
      signInWithBrowser({
        portalUrl: portal,
        openExternal: (url) => shell.openExternal(url),
        intent: 'link',
        signal
      }),
    emailAuth: (step, body) => emailAuthRequest(portal, step, body),
    emailEnabled: () => emailSignInEnabled(portal),
    emit: (s: AccountStatus) => broadcast(ACCOUNT_CHANGED, withFakeUser(s)),
    emitDataChanged,
    isOnline: () => net.isOnline(),
    catalog,
    onCatalogChanged: ({ imagesChanged }) => {
      recordSnapshot(db)
      if (imagesChanged) refreshFingerprints()
      warmRollups()
    },
    signInRequired: !fakeData
  })
  // Every game's Sets list and Browse filters, built before they're first opened (after a start or
  // a catalog change), off the main process.
  const rollupWarmer = createRollupWarmer({
    build: (job) => rollups.build(job),
    games: () => account.games(),
    shownGame: () => scopeGame(db, LOCAL),
    readLanguage: () => getMeta(db, 'browse_language'),
    saveLanguage: (value) => setMeta(db, 'browse_language', value)
  })
  function warmRollups(): void {
    void rollupWarmer.warm()
  }
  app.on('before-quit', () => account.stop())
  sendErrorReport = (details) => void account.reportError(details)
  const ocr = createOcr({ packaged: app.isPackaged })
  app.on('will-quit', () => void ocr.dispose().catch(() => {}))

  const windowDeps = {
    minimize: () => mainWindow?.minimize(),
    toggleMaximize: () => {
      if (!mainWindow) return
      if (mainWindow.isMaximized()) mainWindow.unmaximize()
      else mainWindow.maximize()
    },
    close: () => mainWindow?.close(),
    isMaximized: () => mainWindow?.isMaximized() ?? false
  }

  // Each camera window opens where it was last closed.
  const windowManager = (
    file: string,
    create: (bounds: Rect | null) => BrowserWindow,
    messages?: Parameters<typeof createScanWindowManager>[0]['messages']
  ): ScanWindowManager => {
    const boundsFile = join(userData, file)
    return createScanWindowManager({
      create,
      mainWindow: () => mainWindow,
      readBounds: () => {
        try {
          return JSON.parse(readFileSync(boundsFile, 'utf8'))
        } catch {
          return null
        }
      },
      writeBounds: (r) => {
        try {
          writeFileSync(boundsFile, JSON.stringify(r))
        } catch {
          // the window just opens at the default size next time
        }
      },
      workAreas: () => screen.getAllDisplays().map((d) => d.workArea),
      scaleOf: (win) => screen.getDisplayMatching((win as BrowserWindow).getBounds()).scaleFactor,
      messages
    })
  }
  const scanWindow = windowManager('scan-window.json', (b) =>
    createCameraBrowserWindow(b, 'scan', 'Duel Binder — Scan')
  )
  scanWindows = scanWindow
  const ripWindow = windowManager(
    'rip-window.json',
    (b) => createCameraBrowserWindow(b, 'rip', 'Duel Binder — Rip capture'),
    {
      channel: RIP_WINDOW_MESSAGE,
      openChannel: RIP_WINDOW_OPEN,
      isFrom: isFromRipWindow,
      isTo: isToRipWindow
    }
  )
  ripWindows = ripWindow
  ipcMain.on(RIP_WINDOW_SEND, (e, m) => ripWindow.relay(e.sender.id, m))
  ipcMain.on(SCAN_WINDOW_SEND, (e, m) => scanWindow.relay(e.sender.id, m))

  registerIpc(
    createHandlers({
      db,
      images,
      catalog,
      app: appDeps,
      window: windowDeps,
      scanWindow,
      ripWindow,
      account: fakeFriends
        ? {
            ...account,
            games: () => [...GAME_IDS],
            status: () => withFakeUser(account.status()),
            portal: (channel, args) => fakeFriends.portal(account.portal, channel, args)
          }
        : account,
      errorReports,
      emitDataChanged,
      fingerprints,
      ocr,
      ripCapture: createRipCapture(join(userData, 'rip-capture'), (p) => shell.openPath(p)),
      scanTrace: createScanTrace({
        root: join(userData, 'scan-trace'),
        open: (p) => shell.openPath(p)
      }),
      rollups,
      rollupWarmer,
      rulesPack: (game) =>
        loadRulesPack(game, {
          store: {
            read: async (g) => {
              const raw = getMeta(db, `rules_pack_${g}`)
              return raw ? (JSON.parse(raw) as CachedPack) : null
            },
            write: async (g, c) => setMeta(db, `rules_pack_${g}`, JSON.stringify(c))
          },
          // The global fetch, looked up now: it has the Chromium fallback.
          fetch: (input, init) => globalThis.fetch(input, init),
          origin: portal,
          now: () => new Date()
        })
    })
  )

  if (captureDir) setMeta(db, 'active_game', captureGame)
  createWindow()
  warmRollups()
  updater.start()
  account.start()

  if (captureDir) {
    const win = mainWindow
    void Promise.all([windowShown, seeded])
      .then(async () => {
        if (!win) throw new Error('No window to capture')
        await new Promise((r) => setTimeout(r, 2000))
        console.log((await captureShots(win, resolve(captureDir), SHOTS[captureGame])).join('\n'))
        app.quit()
      })
      .catch((e) => {
        console.error('Capture failed', e)
        app.exit(1)
      })
  }

  recordSnapshot(db)
  // A capture's profile comes with its catalog.
  if (fakeData && !captureDir) {
    void startDirectCatalog(db, {
      version: app.getVersion(),
      onSyncProgress: emitSync,
      onSynced: () => {
        recordSnapshot(db)
        refreshFingerprints()
      },
      onChanged: emitDataChanged
    })
      .then(({ changed }) => {
        account.catalogRefreshed()
        // TCGplayer prices may have moved the collection's value.
        recordSnapshot(db)
        if (changed) emitDataChanged()
      })
      .catch((e) => console.error('Startup sync failed', e))
  }

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {
    // net.fetch only works once the app is ready; everything that reaches the network is built
    // in bootstrap, after this.
    globalThis.fetch = withChromiumFallback(
      globalThis.fetch.bind(globalThis),
      (input, init) => net.fetch(input instanceof URL ? input.href : input, init),
      (e) => {
        const cause = e instanceof Error && e.cause instanceof Error ? e.cause : e
        const code = (cause as { code?: unknown } | null)?.code
        const why =
          typeof code === 'string' ? code : cause instanceof Error ? cause.message : String(cause)
        errorReports.capture(`Node fetch failed, using Chromium's network: ${why}`)
      }
    )
    try {
      await bootstrap()
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      dialog.showErrorBox(
        "Couldn't open your collection",
        `${message}\n\nData folder: ${app.getPath('userData')}`
      )
      app.quit()
    }
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
