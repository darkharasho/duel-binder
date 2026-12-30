import { loadRulesPack, type CachedPack, type PackStore } from '../../../shared/decks/rulesCache'
import { GAME_HEADER, gamesOf, type Me } from '../../../shared/cloud'
import { isGameId, type GameId } from '../../../shared/games'
import { adminTabUrl, type Api } from '../../../shared/ipc'
import type { PortalChannel } from '../../../shared/portal'
import { OFFLINE_MESSAGE } from '../../../shared/friends'
import type { SyncStatus, UpdateStatus } from '../../../shared/types'

export interface HttpApiOptions {
  fetch?: typeof fetch
  /** Called on a 401; the default sends the visitor to the sign-in page. */
  onSignedOut?: () => void
  /** Where the game shown is remembered; defaults to `localStorage`. */
  storage?: Pick<Storage, 'getItem' | 'setItem'>
}

/** The `localStorage` key of the game this browser shows. */
export const GAME_KEY = 'duel-binder.game'

const notHere = (): Promise<never> => Promise.reject(new Error('Not available here'))
const unavailable = (): Promise<never> => Promise.reject(new Error('Not available on the web'))
const scanUnavailable = (): Promise<never> =>
  Promise.reject(new Error('Scan is only in the desktop app'))
const noUnsubscribe = (): (() => void) => () => {}

// The web has no sync or updater; report the quiet state the UI expects.
const SYNC_IDLE: SyncStatus = {
  state: 'idle',
  lastSyncAt: null,
  dbVersion: null,
  cardCount: 1,
  error: null,
  blocked: null,
  blockedRetry: null
}
const UPDATE_IDLE: UpdateStatus = { state: 'idle', mode: 'auto', version: null, error: null }

/** The rules packs in the browser's Cache API, keyed by their route; no Cache API means no cache. */
const RULES_CACHE = 'duel-binder-rules'
const rulesKey = (game: GameId): string => `${location.origin}/api/rules/${game}`
const rulesStore: PackStore = {
  async read(game) {
    if (typeof caches === 'undefined') return null
    const hit = await (await caches.open(RULES_CACHE)).match(rulesKey(game))
    return hit ? ((await hit.json()) as CachedPack) : null
  },
  async write(game, c) {
    if (typeof caches === 'undefined') return
    await (await caches.open(RULES_CACHE)).put(rulesKey(game), Response.json(c))
  }
}

/**
 * An `Api` for the browser: the portal's channels go to the Worker's
 * `POST /api/rpc/:channel`, everything desktop-only is answered locally.
 * Typed as `Api`, so a method added to it fails the build until it is handled here.
 */
export function createHttpApi(opts: HttpApiOptions = {}): Api {
  const doFetch = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a))
  const onSignedOut = opts.onSignedOut ?? ((): void => location.assign('/'))
  const storage = (): Pick<Storage, 'getItem' | 'setItem'> => opts.storage ?? localStorage
  const dataListeners = new Set<() => void>()

  /**
   * The game this tab shows, kept in memory so another tab's switch never changes what this one
   * sends. Storage only gives the starting value and remembers the last game for the next load.
   */
  const startGame = ((): GameId => {
    try {
      const value = storage().getItem(GAME_KEY)
      return isGameId(value) ? value : 'ygo'
    } catch {
      // Storage blocked: start on Yu-Gi-Oh!.
      return 'ygo'
    }
  })()
  let current: GameId = 'ygo'
  /** Whether the starting game is settled; Yu-Gi-Oh! is every account's, so it needs no check. */
  let settled = startGame === 'ygo'
  const storeGame = (game: GameId): void => {
    try {
      storage().setItem(GAME_KEY, game)
    } catch {
      // Storage blocked or full: the choice lasts until the page reloads.
    }
  }

  /** The signed-in account's games from `GET /api/me`, asked once; a failed ask is asked again next time. */
  let gamesAsked: Promise<GameId[]> | null = null
  const availableGames = (): Promise<GameId[]> => {
    gamesAsked ??= (async () => {
      let res: Response
      try {
        res = await doFetch('/api/me', { credentials: 'same-origin' })
      } catch {
        throw new Error(OFFLINE_MESSAGE)
      }
      if (res.status === 401) {
        onSignedOut()
        throw new Error('Signed out')
      }
      if (!res.ok) throw new Error(`Request failed (${res.status})`)
      const me = (await res.json().catch(() => null)) as Me | null
      return gamesOf(me)
    })()
    gamesAsked.catch(() => {
      gamesAsked = null
    })
    return gamesAsked
  }
  /**
   * The game shown. A remembered game other than Yu-Gi-Oh! (an owner's, left in a shared browser)
   * is checked against this account once. Until then the tab shows and sends Yu-Gi-Oh!, and if the
   * check can't be made (offline, a server error) it stays on Yu-Gi-Oh!, so the requests never
   * carry a game the page isn't showing. Storage keeps the remembered game for the next load.
   */
  let settling: Promise<GameId> | null = null
  const activeGame = (): Promise<GameId> => {
    if (settled) return Promise.resolve(current)
    settling ??= (async () => {
      try {
        if ((await availableGames()).includes(startGame)) current = startGame
        else storeGame('ygo')
      } catch {
        // Unchecked: Yu-Gi-Oh!, as the page shows.
      }
      settled = true
      return current
    })()
    return settling
  }
  const setActiveGame = async (game: GameId): Promise<void> => {
    const available = await availableGames()
    if (!isGameId(game) || !available.includes(game))
      throw new Error(`${String(game)} isn't available on this account`)
    await activeGame()
    const before = current
    current = game
    storeGame(game)
    if (game !== before) for (const cb of [...dataListeners]) cb()
  }

  /** POST /api/account/delete with the session cookie; on success the visitor is signed out and leaves. */
  const deleteAccount = async (): Promise<void> => {
    let res: Response
    try {
      res = await doFetch('/api/account/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: 'delete' }),
        credentials: 'same-origin'
      })
    } catch {
      throw new Error(OFFLINE_MESSAGE)
    }
    if (res.status === 401) {
      onSignedOut()
      throw new Error('Signed out')
    }
    if (!res.ok) throw new Error("Couldn't delete your account")
    onSignedOut()
  }

  const call =
    (channel: PortalChannel) =>
    async (...args: unknown[]): Promise<never> => {
      // The tab's own game, once a remembered one is checked (see activeGame).
      const game = await activeGame()
      let res: Response
      try {
        res = await doFetch(`/api/rpc/${encodeURIComponent(channel).replace('%3A', ':')}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', [GAME_HEADER]: game },
          body: JSON.stringify({ args }),
          credentials: 'same-origin'
        })
      } catch {
        throw new Error(OFFLINE_MESSAGE)
      }
      if (res.status === 401) {
        onSignedOut()
        throw new Error('Signed out')
      }
      const body = (await res.json().catch(() => null)) as {
        result?: unknown
        error?: unknown
      } | null
      if (res.ok && body && 'result' in body) return body.result as never
      throw new Error(
        typeof body?.error === 'string' ? body.error : `Request failed (${res.status})`
      )
    }

  return {
    cards: {
      search: call('cards:search'),
      explain: call('cards:explain'),
      get: call('cards:get'),
      browse: call('cards:browse'),
      browseFacets: call('cards:browseFacets'),
      borrowedArt: call('cards:borrowedArt'),
      traditionalArt: call('cards:traditionalArt'),
      japaneseArt: call('cards:japaneseArt')
    },
    collection: {
      list: call('collection:list'),
      forCard: call('collection:forCard'),
      add: call('collection:add'),
      update: call('collection:update'),
      remove: call('collection:remove'),
      size: call('collection:size'),
      clear: call('collection:clear'),
      facets: call('collection:facets')
    },
    dex: { preview: unavailable, apply: unavailable, copy: unavailable },
    placeholders: { save: unavailable },
    friends: {
      overview: call('friends:overview'),
      request: call('friends:request'),
      accept: call('friends:accept'),
      ignore: call('friends:ignore'),
      cancel: call('friends:cancel'),
      remove: call('friends:remove'),
      block: call('friends:block'),
      unblock: call('friends:unblock'),
      report: call('friends:report'),
      collection: call('friends:collection'),
      facets: call('friends:facets'),
      stats: call('friends:stats'),
      sets: call('friends:sets'),
      checklist: call('friends:checklist'),
      forCard: call('friends:forCard'),
      wishlist: call('friends:wishlist'),
      binders: call('friends:binders'),
      binder: call('friends:binder'),
      sessions: (friendId: number) => call('friends:sessions')(friendId),
      graded: call('friends:graded'),
      decks: call('friends:decks'),
      deck: call('friends:deck'),
      wanting: call('friends:wanting'),
      owning: call('friends:owning'),
      wishlistVisible: call('friends:wishlistVisible'),
      setWishlistVisible: call('friends:setWishlistVisible')
    },
    prefs: { get: call('prefs:get'), set: call('prefs:set') },
    supporter: {
      status: call('supporter:status'),
      checkout: call('supporter:checkout'),
      manage: call('supporter:manage'),
      setShowOnSite: call('supporter:setShowOnSite')
    },
    wishlist: {
      list: call('wishlist:list'),
      forCard: call('wishlist:forCard'),
      set: call('wishlist:set'),
      remove: call('wishlist:remove')
    },
    sessions: {
      record: unavailable,
      list: unavailable,
      setHidden: unavailable,
      delete: unavailable,
      removeCard: unavailable
    },
    favourites: {
      list: call('favourites:list'),
      set: call('favourites:set')
    },
    decks: {
      rules: (game) =>
        loadRulesPack(game, {
          store: rulesStore,
          fetch: doFetch,
          origin: location.origin,
          now: () => new Date()
        }),
      list: call('decks:list'),
      get: call('decks:get'),
      save: call('decks:save'),
      remove: call('decks:remove'),
      markSeen: call('decks:markSeen'),
      resolve: call('decks:resolve')
    },
    folders: {
      list: call('folders:list'),
      save: call('folders:save'),
      remove: call('folders:remove'),
      move: call('folders:move'),
      summary: call('folders:summary'),
      forCard: call('folders:forCard')
    },
    graded: {
      list: call('graded:list'),
      forCard: call('graded:forCard'),
      save: call('graded:save'),
      remove: call('graded:remove')
    },
    binders: {
      list: call('binders:list'),
      get: call('binders:get'),
      preview: call('binders:preview'),
      save: call('binders:save'),
      remove: call('binders:remove'),
      edit: call('binders:edit'),
      forCard: call('binders:forCard'),
      fieldValues: call('binders:fieldValues')
    },
    scan: {
      debugFrame: async () => undefined,
      trace: async () => undefined,
      traceDir: async () => '',
      openTraceDir: async () => undefined,
      sendTrace: async () => ({ kind: 'failed', reason: 'not-allowed' }) as const,
      traceSendState: async () => ({ kind: 'idle' }) as const,
      sentTraces: async () => [],
      deleteTrace: async () => undefined,
      printingsByCode: scanUnavailable,
      printingsByNumber: scanUnavailable,
      printingsForSet: scanUnavailable,
      printingsForCards: scanUnavailable,
      printingsOfArt: scanUnavailable,
      matchName: scanUnavailable,
      cardsForImages: scanUnavailable,
      imagesForLanguage: scanUnavailable,
      chineseOfArt: scanUnavailable,
      numberPrefixes: scanUnavailable,
      fingerprints: scanUnavailable,
      fingerprintRefs: scanUnavailable,
      fingerprintStatus: scanUnavailable,
      refreshFingerprints: scanUnavailable,
      ocr: scanUnavailable,
      language: scanUnavailable,
      readText: scanUnavailable
    },
    scanWindow: {
      open: unavailable,
      isOpen: async () => false,
      toggleFullScreen: unavailable,
      setSize: unavailable,
      send: () => {},
      onMessage: noUnsubscribe,
      onOpenChange: noUnsubscribe
    },
    ripWindow: {
      open: unavailable,
      isOpen: async () => false,
      toggleFullScreen: unavailable,
      send: () => {},
      onMessage: noUnsubscribe,
      onOpenChange: noUnsubscribe
    },
    stats: { get: call('stats:get') },
    pokedex: { summary: call('pokedex:summary'), species: call('pokedex:species') },
    // Not on the web (yet): the desktop and phone ask, by printing key, for what their screens show.
    prices: {
      request: async () => {},
      ebayHidden: async () => false,
      setEbayHidden: async () => {}
    },
    usage: {
      report: async (events) => {
        try {
          // keepalive: the last batch is often sent as the tab closes.
          await doFetch('/api/usage', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ platform: 'web', events }),
            credentials: 'same-origin',
            keepalive: true
          })
        } catch {
          // Best effort: a lost batch only undercounts.
        }
      }
    },
    errors: {
      report: async (details) => {
        try {
          await doFetch('/api/errors', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...details, platform: 'web' }),
            credentials: 'same-origin',
            keepalive: true
          })
        } catch {
          // Best effort, and an older portal has no such route.
        }
      },
      setEnabled: async () => {}
    },
    sets: {
      list: call('sets:list'),
      names: call('sets:names'),
      checklist: call('sets:checklist'),
      adjust: call('sets:adjust')
    },
    games: { available: availableGames, active: activeGame, setActive: setActiveGame },
    sync: {
      status: async () => SYNC_IDLE,
      run: async () => SYNC_IDLE,
      onProgress: noUnsubscribe
    },
    images: { cacheSize: unavailable, clearCache: unavailable, onDownloads: noUnsubscribe },
    window: {
      platform: 'web',
      minimize: async () => {},
      toggleMaximize: async () => {},
      close: async () => {},
      isMaximized: async () => false,
      onMaximizedChange: noUnsubscribe
    },
    app: {
      version: async () => 'web',
      openDataFolder: unavailable,
      backupDatabase: unavailable,
      saveReplay: unavailable,
      checkForUpdates: async () => UPDATE_IDLE,
      applyUpdate: unavailable,
      updateStatus: async () => UPDATE_IDLE,
      onUpdateStatus: noUnsubscribe,
      onDataChanged: (cb) => {
        dataListeners.add(cb)
        return () => {
          dataListeners.delete(cb)
        }
      }
    },
    // The web is always signed in through its own session; desktop sign-in and sync don't apply.
    // It has no account status to emit, so a page that changes the account updates its own `me`
    // query from the `Me` these return.
    account: {
      status: unavailable,
      signIn: unavailable,
      signOut: unavailable,
      emailAuth: notHere,
      emailLinkDiscord: notHere,
      claim: notHere,
      emailEnabled: notHere,
      syncNow: unavailable,
      unsynced: unavailable,
      deleteAccount,
      signIns: call('account:signIns'),
      setUsername: call('account:setUsername'),
      removeSignIn: call('account:removeSignIn'),
      dismissLinkHint: call('account:dismissLinkHint'),
      addEmail: call('account:addEmail'),
      confirmEmail: call('account:confirmEmail'),
      resendEmailCode: call('account:resendEmailCode'),
      changePassword: call('account:changePassword'),
      changeEmail: call('account:changeEmail'),
      merge: () => Promise.reject(new Error('Not available here')),
      // The page itself reads the session cookie, so the web just goes there.
      openAdmin: async (tab) => window.location.assign(adminTabUrl('/admin', tab)),
      onChange: noUnsubscribe
    }
  }
}
