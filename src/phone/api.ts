import { DATA_CHANNELS, type DataChannel } from '../main/ipc/dataHandlers'
import { APP_PLATFORM, isNativeApp, type AppPlatform } from '../renderer/src/lib/portal'
import type { Api } from '../shared/ipc'
import type { Me } from '../shared/cloud'
import type { MergeChoice } from '../shared/account'
import type { PortalChannel } from '../shared/portal'
import type { UsagePlatform } from '../shared/usage'
import { cardLanguage } from '../shared/scan/cardLanguage'
import { checkOcrBands, isOcrKind, isTextModel, readTexts, type Ocr } from '../shared/scan/ocr'
import type {
  AccountStatus,
  BinderDetail,
  BinderSummary,
  CollectionFilters,
  EntryView,
  FriendStats,
  SetChecklist,
  SyncStatus,
  UpdateStatus,
  WishlistItem
} from '../shared/types'
import type { GradedCopy } from '../shared/graded'
import type { ScanSession } from '../shared/scanSessions'
import type { Language } from '../shared/languages'
import {
  friendBinder,
  friendBinders,
  friendChecklist,
  friendItem,
  friendSession,
  friendStats,
  serverIdsOf,
  type LocalPrintings
} from '../shared/friendPrintings'
import type { PhoneStore } from './data/store'
import { openAdminSheet } from './nativeSignIn'
// Declares __APP_VERSION__.
import type {} from './globals'

export interface PhoneEventMap {
  /** A sync or catalog update changed something the pages show. */
  dataChanged: void
  syncStatus: SyncStatus
  account: AccountStatus
}
type PhoneEvent = keyof PhoneEventMap

/** The phone's own events, standing in for the desktop's main-to-renderer pushes. */
export interface PhoneEvents {
  on<E extends PhoneEvent>(event: E, cb: (value: PhoneEventMap[E]) => void): () => void
  emit<E extends PhoneEvent>(
    event: E,
    ...value: PhoneEventMap[E] extends void ? [] : [PhoneEventMap[E]]
  ): void
}

export function createPhoneEvents(): PhoneEvents {
  const listeners = new Map<PhoneEvent, Set<(value: unknown) => void>>()
  return {
    on(event, cb) {
      const set = listeners.get(event) ?? new Set()
      listeners.set(event, set)
      const listener = cb as (value: unknown) => void
      set.add(listener)
      return () => {
        set.delete(listener)
      }
    },
    emit(event, ...value) {
      for (const cb of [...(listeners.get(event) ?? [])]) cb(value[0])
    }
  }
}

const NOT_HERE = 'Not in the phone app'
const notHere = (): Promise<never> => Promise.reject(new Error(NOT_HERE))
const noUnsubscribe = (): (() => void) => () => {}
// The phone has no updater; report the quiet state the UI expects, as the web does.
const UPDATE_IDLE: UpdateStatus = { state: 'idle', mode: 'auto', version: null, error: null }

/** The local edits: each one schedules a sync once it lands. */
const EDITS: readonly DataChannel[] = [
  'collection:add',
  'collection:update',
  'collection:remove',
  'collection:clear',
  'sets:adjust',
  'wishlist:set',
  'wishlist:remove',
  'sessions:record',
  'sessions:setHidden',
  'sessions:delete',
  'sessions:removeCard',
  'favourites:set',
  'decks:save',
  'decks:remove',
  'folders:save',
  'folders:remove',
  'folders:move',
  'graded:save',
  'graded:remove',
  'binders:save',
  'binders:remove',
  'binders:edit'
]

/** The channels after which every page reloads: switching the game shown. */
const RELOADS: readonly DataChannel[] = ['games:setActive']

type Fn = (...args: unknown[]) => Promise<unknown>
type NamespaceOf<C> = C extends `${infer N}:${string}` ? N : never
type MethodOf<C, N extends string> = C extends `${N}:${infer M}` ? M : never
type DataNamespace = NamespaceOf<DataChannel>
/** The methods of Api[N] that are data channels. */
type DataPart<N extends DataNamespace> = Pick<Api[N], MethodOf<DataChannel, N> & keyof Api[N]>

/** The platform usage and error reports name: the web scanner is 'phone', the apps their own. */
export const reportPlatform = (app: AppPlatform): UsagePlatform => (app === 'web' ? 'phone' : app)

/**
 * The phone's `window.api`. Every data channel goes to the store (in the data worker), so a
 * channel added to DATA_CHANNELS is wired here without a change; friends go to the portal through
 * the store; OCR runs on the page; desktop-only parts answer quietly or reject.
 */
export function createPhoneApi(deps: {
  store: PhoneStore
  ocr: Ocr
  triggers: { afterAdd(): void; afterPriceRequest(): void }
  events: PhoneEvents
}): Api {
  const { store, ocr, triggers, events } = deps
  const local = async (serverIds: number[]): Promise<LocalPrintings> =>
    new Map(serverIds.length ? await store.localPrintingIds(serverIds) : [])

  const data = new Map<string, Record<string, Fn>>()
  for (const channel of DATA_CHANNELS) {
    const [ns, method] = channel.split(':')
    const part = data.get(ns) ?? {}
    data.set(ns, part)
    part[method] = EDITS.includes(channel)
      ? async (...args) => {
          const value = await store.invoke(channel, args)
          triggers.afterAdd()
          return value
        }
      : RELOADS.includes(channel)
        ? async (...args) => {
            const value = await store.invoke(channel, args)
            events.emit('dataChanged')
            return value
          }
        : (...args) => store.invoke(channel, args)
  }
  const dataPart = <N extends DataNamespace>(ns: N): DataPart<N> =>
    data.get(ns) as unknown as DataPart<N>

  const portal =
    (channel: PortalChannel) =>
    (...args: unknown[]): Promise<never> =>
      store.portal<never>(channel, args)

  // ---- Catalog status (sync.*) ----
  let catalogRun: { state: SyncStatus['state']; error: string | null } = {
    state: 'idle',
    error: null
  }
  const syncStatus = async (): Promise<SyncStatus> => {
    const c = await store.catalog()
    return {
      ...catalogRun,
      lastSyncAt: c.lastSyncAt,
      dbVersion: c.dbVersion,
      // The phone doesn't count its cards; 0 means the first download hasn't finished.
      cardCount: c.filled ? 1 : 0,
      blocked: null,
      blockedRetry: null
    }
  }
  const emitSyncStatus = async (): Promise<SyncStatus> => {
    const s = await syncStatus()
    events.emit('syncStatus', s)
    return s
  }
  const runCatalogUpdate = async (): Promise<SyncStatus> => {
    catalogRun = { state: 'checking', error: null }
    await emitSyncStatus().catch(() => {})
    try {
      const changed = await store.updateCatalog({ force: true })
      catalogRun = { state: 'idle', error: null }
      if (changed) events.emit('dataChanged')
    } catch (e) {
      catalogRun = { state: 'error', error: e instanceof Error ? e.message : String(e) }
    }
    return emitSyncStatus()
  }

  // ---- Account status (account.*) ----
  let accountRun: { state: 'idle' | 'syncing' | 'error'; error: string | null } = {
    state: 'idle',
    error: null
  }
  const accountStatus = async (): Promise<AccountStatus> => {
    const [account, sync] = await Promise.all([store.account(), store.syncState()])
    const user = account.state === 'signed-in' ? account.user : null
    return {
      state: user === null ? 'signed-out' : accountRun.state,
      user,
      localOwner: user === null ? null : user.displayName || user.username,
      lastSyncedAt: sync.lastSyncedAt,
      error: accountRun.error,
      // The phone has every printing it can show, so nothing waits on its catalog.
      pendingCount: 0,
      unsyncedCount: sync.problems,
      signInRequired: true
    }
  }
  const emitAccount = async (): Promise<AccountStatus> => {
    const s = await accountStatus()
    events.emit('account', s)
    return s
  }
  const syncNow = async (): Promise<AccountStatus> => {
    accountRun = { state: 'syncing', error: null }
    await emitAccount().catch(() => {})
    try {
      const { changed, awaitingPrices } = await store.sync()
      accountRun = { state: 'idle', error: null }
      if (changed) events.emit('dataChanged')
      if (awaitingPrices) triggers.afterPriceRequest()
    } catch (e) {
      accountRun = { state: 'error', error: e instanceof Error ? e.message : String(e) }
    }
    return emitAccount()
  }

  return {
    cards: dataPart('cards'),
    collection: dataPart('collection'),
    dex: {
      preview: () => Promise.reject(new Error('Dex import is only in the desktop app')),
      apply: () => Promise.reject(new Error('Dex import is only in the desktop app')),
      copy: () => Promise.reject(new Error('Dex import is only in the desktop app'))
    },
    placeholders: {
      save: () => Promise.reject(new Error('Placeholders are only in the desktop app'))
    },
    decks: {
      rules: (game) => store.rulesPack(game),
      ...dataPart('decks')
    },
    friends: {
      overview: portal('friends:overview'),
      request: portal('friends:request'),
      accept: portal('friends:accept'),
      ignore: portal('friends:ignore'),
      cancel: portal('friends:cancel'),
      remove: portal('friends:remove'),
      block: portal('friends:block'),
      unblock: portal('friends:unblock'),
      report: portal('friends:report'),
      // A friend's printing ids are the server's: each is looked up in this catalog (friendPrintings.ts).
      collection: async (userId: number, f: CollectionFilters) => {
        const entries = await store.portal<EntryView[]>('friends:collection', [userId, f])
        const ids = await local(serverIdsOf.items(entries))
        return entries.map((e) => friendItem(e, ids))
      },
      facets: portal('friends:facets'),
      stats: async (userId: number) => {
        const s = await store.portal<FriendStats>('friends:stats', [userId])
        return friendStats(s, await local(serverIdsOf.stats(s)))
      },
      sets: portal('friends:sets'),
      checklist: async (userId: number, setName: string, language: Language) => {
        const s = await store.portal<SetChecklist | null>('friends:checklist', [
          userId,
          setName,
          language
        ])
        return s && friendChecklist(s, await local(serverIdsOf.checklist(s)))
      },
      // Off the serial queue: a card opening must not hold up the edits behind it.
      forCard: (cardId: number) => store.portalRead('friends:forCard', [cardId]),
      wishlist: async (userId: number) => {
        const items = await store.portal<WishlistItem[]>('friends:wishlist', [userId])
        const ids = await local(serverIdsOf.items(items))
        return items.map((w) => friendItem(w, ids))
      },
      binders: async (userId: number) => {
        const bs = await store.portal<BinderSummary[]>('friends:binders', [userId])
        return friendBinders(bs, await local(serverIdsOf.binders(bs)))
      },
      sessions: async (friendId: number) => {
        const sessions = await store.portal<ScanSession[]>('friends:sessions', [friendId])
        const ids = await local(serverIdsOf.sessions(sessions))
        return sessions.map((s) => friendSession(s, ids))
      },
      graded: async (friendId: number) => {
        const slabs = await store.portal<GradedCopy[]>('friends:graded', [friendId])
        const ids = await local(serverIdsOf.graded(slabs))
        return slabs.map((s) => friendItem(s, ids))
      },
      decks: portal('friends:decks'),
      deck: portal('friends:deck'),
      binder: async (userId: number, uid: string) => {
        const b = await store.portal<BinderDetail | null>('friends:binder', [userId, uid])
        return b && friendBinder(b, await local(serverIdsOf.binder(b)))
      },
      wanting: (cardId: number) => store.portalRead('friends:wanting', [cardId]),
      owning: (pkeys: string[]) => store.portalRead('friends:owning', [pkeys]),
      wishlistVisible: portal('friends:wishlistVisible'),
      setWishlistVisible: portal('friends:setWishlistVisible')
    },
    prefs: { get: portal('prefs:get'), set: portal('prefs:set') },
    supporter: {
      status: portal('supporter:status'),
      checkout: portal('supporter:checkout'),
      manage: portal('supporter:manage'),
      setShowOnSite: portal('supporter:setShowOnSite')
    },
    wishlist: dataPart('wishlist'),
    sessions: dataPart('sessions'),
    favourites: dataPart('favourites'),
    folders: dataPart('folders'),
    graded: dataPart('graded'),
    binders: dataPart('binders'),
    scan: {
      debugFrame: async () => undefined,
      trace: async () => undefined,
      traceDir: async () => '',
      openTraceDir: async () => undefined,
      sendTrace: async () => ({ kind: 'failed', reason: 'not-allowed' }) as const,
      traceSendState: async () => ({ kind: 'idle' }) as const,
      sentTraces: async () => [],
      deleteTrace: async () => undefined,
      ...dataPart('scan'),
      fingerprints: (game) => store.fingerprints(game),
      fingerprintRefs: () => store.fingerprintRefs(),
      fingerprintStatus: (game) => store.fingerprintStatus(game),
      refreshFingerprints: (game, opts) => store.refreshFingerprints({ game, ...opts }),
      ocr: async (bands, kind) => {
        if (!isOcrKind(kind)) throw new Error(`Unknown OCR kind: ${String(kind)}`)
        checkOcrBands(bands)
        return ocr.read(bands, kind)
      },
      language: async (bands) => {
        checkOcrBands(bands)
        return cardLanguage(ocr, bands)
      },
      readText: async (bands, model) => {
        if (!isTextModel(model)) throw new Error(`Unknown OCR model: ${String(model)}`)
        checkOcrBands(bands)
        return readTexts(ocr, bands, model)
      }
    },
    scanWindow: {
      open: async () => {},
      isOpen: async () => false,
      toggleFullScreen: async () => {},
      setSize: async () => {},
      send: () => {},
      onMessage: noUnsubscribe,
      onOpenChange: noUnsubscribe
    },
    ripWindow: {
      open: async () => {},
      isOpen: async () => false,
      toggleFullScreen: async () => {},
      send: () => {},
      onMessage: noUnsubscribe,
      onOpenChange: noUnsubscribe
    },
    stats: dataPart('stats'),
    pokedex: dataPart('pokedex'),
    prices: {
      ...dataPart('prices'),
      request: async (printingIds) => {
        if ((await store.requestPrices(printingIds)) > 0) triggers.afterPriceRequest()
      }
    },
    sets: dataPart('sets'),
    games: dataPart('games'),
    sync: {
      status: syncStatus,
      run: runCatalogUpdate,
      onProgress: (cb) => events.on('syncStatus', cb)
    },
    images: {
      cacheSize: async () => 0,
      clearCache: async () => {},
      onDownloads: () => () => {},
      photoIds: (printingIds) => store.printingPhotoIds(printingIds)
    },
    usage: {
      report: (events) => store.reportUsage({ platform: reportPlatform(APP_PLATFORM), events })
    },
    errors: {
      report: (details) =>
        store.reportError({ ...details, platform: reportPlatform(APP_PLATFORM) }),
      setEnabled: async () => {}
    },
    window: {
      platform: 'phone',
      minimize: async () => {},
      toggleMaximize: async () => {},
      close: async () => {},
      isMaximized: async () => false,
      onMaximizedChange: noUnsubscribe
    },
    app: {
      version: async () => (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'),
      openDataFolder: notHere,
      backupDatabase: notHere,
      saveReplay: notHere,
      checkForUpdates: notHere,
      applyUpdate: notHere,
      updateStatus: async () => UPDATE_IDLE,
      onUpdateStatus: noUnsubscribe,
      onDataChanged: (cb) => events.on('dataChanged', cb)
    },
    account: {
      ...dataPart('account'),
      status: accountStatus,
      // The phone signs in from its own sign-in screen (store.signIn).
      signIn: notHere,
      emailAuth: notHere,
      emailLinkDiscord: notHere,
      claim: notHere,
      emailEnabled: notHere,
      signOut: async () => {
        await store.signOut()
        accountRun = { state: 'idle', error: null }
        return emitAccount()
      },
      syncNow,
      deleteAccount: async () => {
        await store.deleteAccount()
        accountRun = { state: 'idle', error: null }
        await emitAccount().catch(() => {})
      },
      signIns: portal('account:signIns'),
      setUsername: async (name: string) => {
        const me = await store.portal<Me>('account:setUsername', [name])
        await store.updateUser(me)
        await emitAccount().catch(() => {})
        return me
      },
      removeSignIn: portal('account:removeSignIn'),
      addEmail: portal('account:addEmail'),
      confirmEmail: portal('account:confirmEmail'),
      resendEmailCode: portal('account:resendEmailCode'),
      changePassword: portal('account:changePassword'),
      changeEmail: portal('account:changeEmail'),
      dismissLinkHint: async () => {
        const me = await store.portal<Me>('account:dismissLinkHint', [])
        await store.updateUser(me)
        await emitAccount().catch(() => {})
        return me
      },
      merge: async (ticket: string, choice: MergeChoice) => {
        const me = await store.portal<Me>('account:merge', [ticket, choice])
        await store.updateUser(me)
        await emitAccount().catch(() => {})
        return me
      },
      openAdmin: async () => {
        if (isNativeApp()) {
          await openAdminSheet(await store.adminLink())
          return
        }
        // The tab opens before any await, while the tap still allows one, and goes to the link once
        // it's made (the web app's own session cookie may have run out).
        const tab = window.open('', '_blank')
        try {
          const url = await store.adminLink()
          if (tab) tab.location.href = url
          else window.location.assign(url)
        } catch (e) {
          tab?.close()
          throw e
        }
      },
      onChange: (cb) => events.on('account', cb)
    }
  }
}
