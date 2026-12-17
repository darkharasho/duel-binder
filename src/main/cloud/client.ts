import type {
  CatalogChangesResponse,
  CatalogTableName,
  ContributedPrinting,
  ContributeResult
} from '../../shared/catalogFeed'
import type { ErrorReport } from '../../shared/errorReports'
import type { UsageReport } from '../../shared/usage'
import type { TermFeed } from '../../shared/search/terms'
import type {
  BinderEditPullResponse,
  BinderEditPushResult,
  BinderPullResponse,
  BinderPushResult,
  DeckPullResponse,
  DeckPushResult,
  FolderItemPullResponse,
  FolderItemPushResult,
  FolderPullResponse,
  FolderPushResult,
  FavouritePullResponse,
  FavouritePushResult,
  GradedPriceKey,
  GradedPricesResponse,
  GradedPullResponse,
  GradedPushResult,
  Me,
  PriceChangesResponse,
  PriceRequestResponse,
  PricesResponse,
  PullResponse,
  PushResponse,
  PushResult,
  WireBinder,
  WireBinderEdit,
  WireDeck,
  WireFolder,
  WireFolderItem,
  WireEntry,
  WireFavourite,
  WireGraded,
  WireWish,
  WishPullResponse,
  WishPushResult,
  HistoryExchange,
  HistoryExchangeResponse,
  WireValuePoint
} from '../../shared/cloud'
import { GAME_HEADER } from '../../shared/cloud'
import type {
  ScanSessionPullResponse,
  ScanSessionPushResult,
  WireScanSession
} from '../../shared/scanSessions'
import type { GameId } from '../../shared/games'
import type { SnapshotOffer } from '../../shared/catalogSnapshot'
import type { PortalChannel } from '../../shared/portal'
import {
  labelParams,
  trainingAnswer,
  type TrainingLabel,
  type TrainingSend
} from '../../shared/training'
import type { TraceRow, TraceStart, TraceStarted } from '../../shared/traces'

/** The portal answered 401: the desktop token is unknown, expired or revoked. */
export class CloudAuthError extends Error {
  constructor(message = 'Signed out by the server') {
    super(message)
    this.name = 'CloudAuthError'
  }
}

/** The portal couldn't be reached: fetch threw, timed out, or the server answered 5xx. */
export class CloudOfflineError extends Error {
  constructor(message = 'The portal is unreachable') {
    super(message)
    this.name = 'CloudOfflineError'
  }
}

/** The portal answered 404: it has no such call, as an older portal hasn't for anything newer. */
export class CloudNotFoundError extends Error {
  constructor(message = 'Not found') {
    super(message)
    this.name = 'CloudNotFoundError'
  }
}

export interface CloudClient {
  me(): Promise<Me>
  push(entries: WireEntry[]): Promise<PushResult[]>
  /** One page of the account's entries of `game` (default Yu-Gi-Oh!) written after `cursor`. */
  pull(cursor: number, game?: GameId): Promise<PullResponse>
  /** Pushes wishlist rows; a portal without wishlists rejects with CloudNotFoundError. */
  wishlistPush(entries: WireWish[]): Promise<WishPushResult[]>
  /** One page of the account's wishlist rows of `game` after `cursor`; as `wishlistPush` on an old portal. */
  wishlistPull(cursor: number, game: GameId): Promise<WishPullResponse>
  /** Pushes binders; a portal without binders rejects with CloudNotFoundError. */
  bindersPush(entries: WireBinder[]): Promise<BinderPushResult[]>
  /** One page of the account's binders of `game` after `cursor`; as `bindersPush` on an old portal. */
  bindersPull(cursor: number, game: GameId): Promise<BinderPullResponse>
  /** Pushes binder edits; as `bindersPush` on an old portal. */
  binderEditsPush(entries: WireBinderEdit[]): Promise<BinderEditPushResult[]>
  /** One page of the account's binder edits of `game` after `cursor`; as `bindersPush` on an old portal. */
  binderEditsPull(cursor: number, game: GameId): Promise<BinderEditPullResponse>
  /**
   * Merges this device's value history of `game` into the account's and answers the account's
   * whole history; an old portal rejects with CloudNotFoundError.
   */
  historyExchange(exchange: HistoryExchange, game: GameId): Promise<WireValuePoint[]>
  /** Pushes favourites; a portal without favourites rejects with CloudNotFoundError. */
  favouritesPush(entries: WireFavourite[]): Promise<FavouritePushResult[]>
  /** One page of the account's favourites of `game` after `cursor`; as `favouritesPush` on an old portal. */
  favouritesPull(cursor: number, game: GameId): Promise<FavouritePullResponse>
  /** Pushes graded copies; a portal without them rejects with CloudNotFoundError. */
  gradedPush(entries: WireGraded[]): Promise<GradedPushResult[]>
  /** One page of the account's graded copies of `game` after `cursor`; as `gradedPush` on an old portal. */
  gradedPull(cursor: number, game: GameId): Promise<GradedPullResponse>
  /** eBay's graded prices the server has for `keys`; as `gradedPush` on an old portal. */
  gradedPrices(keys: GradedPriceKey[]): Promise<GradedPricesResponse>
  /** Pushes decks; a portal without them rejects with CloudNotFoundError. */
  decksPush(entries: WireDeck[]): Promise<DeckPushResult[]>
  /** One page of the account's decks of `game` after `cursor`; as `decksPush` on an old portal. */
  decksPull(cursor: number, game: GameId): Promise<DeckPullResponse>
  /** Pushes folders; a portal without them rejects with CloudNotFoundError. */
  foldersPush(entries: WireFolder[]): Promise<FolderPushResult[]>
  /** One page of the account's folders of `game` after `cursor`; as `foldersPush` on an old portal. */
  foldersPull(cursor: number, game: GameId): Promise<FolderPullResponse>
  /** Pushes folder counts; as `foldersPush` on an old portal. */
  folderItemsPush(entries: WireFolderItem[]): Promise<FolderItemPushResult[]>
  /** One page of the account's folder counts of `game` after `cursor`; as `foldersPush` on an old portal. */
  folderItemsPull(cursor: number, game: GameId): Promise<FolderItemPullResponse>
  /** Pushes scan sessions; a portal without sessions rejects with CloudNotFoundError. */
  sessionsPush(entries: WireScanSession[]): Promise<ScanSessionPushResult[]>
  /** One page of the account's scan sessions of `game` after `cursor`; as `sessionsPush` on an old portal. */
  sessionsPull(cursor: number, game: GameId): Promise<ScanSessionPullResponse>
  prices(pkeys: string[]): Promise<PricesResponse>
  /** One page of server price changes of `game` (default Yu-Gi-Oh!) after `since` (the price change feed). */
  priceChanges(since: number, game?: GameId): Promise<PriceChangesResponse>
  searchTerms(since: number, game: GameId): Promise<TermFeed>
  /** Asks the server to price these printings (at most MAX_PRICE_REQUEST); see requestPrices. */
  requestPrices(pkeys: string[]): Promise<PriceRequestResponse>
  /**
   * One page of the catalog change feed after `since`; `limit` defaults to the server's page size,
   * `tables` (default all) limits the feed to those tables. With a `game`, the feed of that game;
   * without one, the legacy (Yu-Gi-Oh! only, pre-games) feed.
   */
  catalogChanges(
    since: number,
    limit?: number,
    tables?: readonly CatalogTableName[],
    game?: GameId
  ): Promise<CatalogChangesResponse>
  /**
   * The newest snapshot of `game` built for this app's catalog `shape`, with a signed download URL;
   * null when there is none. Optional: stand-ins without it never use snapshots.
   */
  catalogSnapshot?(game: GameId, shape: string): Promise<SnapshotOffer | null>
  /** A plain GET of a signed URL (no bearer token), through the client's fetch. */
  download?(url: string, init?: { headers?: Record<string, string> }): Promise<Response>
  /** Offers printings the catalog lacks; one result per printing. */
  contribute(printings: ContributedPrinting[]): Promise<ContributeResult[]>
  revoke(): Promise<void>
  /** Adds anonymous event totals to the portal's daily counters. */
  usage(report: UsageReport): Promise<void>
  /** Stores an anonymous error report. */
  errorReport(report: ErrorReport): Promise<void>
  /**
   * A one-time link that opens the /admin dashboard signed in, for the owner's account only
   * (anyone else: CloudNotFoundError). It works once, within a minute.
   */
  adminLink(): Promise<string>
  /**
   * An /admin/* JSON route as the signed-in admin: a GET, or with `body` a POST. Anyone else gets
   * CloudNotFoundError. An answer with no body (204) resolves to undefined.
   */
  admin<T>(path: `/admin/${string}`, body?: unknown): Promise<T>
  /** Calls a portal RPC channel for `game` (default: none sent, which the server takes as Yu-Gi-Oh!). */
  rpc<T>(channel: PortalChannel, args: unknown[], game?: GameId): Promise<T>
  /** Sends one labelled training photo (idempotent per client id). Never throws. */
  trainingUpload(clientId: string, label: TrainingLabel, jpeg: ArrayBuffer): Promise<TrainingSend>
  /** Deletes this account's training photo with that client id, if the server has it. Never throws. */
  trainingDelete(clientId: string): Promise<TrainingSend>
  /** This account's training photo counts for `game`. Never throws. */
  trainingSummary(game: GameId): Promise<TrainingSend>
  /** An /admin/* GET's raw body as the signed-in admin (a donated trace's file, say). */
  adminBytes(path: `/admin/${string}`): Promise<ArrayBuffer>
  /** This trace tester's sent scan traces, newest first. */
  traces(): Promise<TraceRow[]>
  /** Starts sending a scan trace; its id and the token its files go up with. 429 rejects 'daily-cap'. */
  traceStart(start: TraceStart): Promise<TraceStarted>
  /** Puts one of a started trace's files. */
  traceFile(id: number, name: string, token: string, bytes: ArrayBuffer): Promise<void>
  /** Every file of the trace is in. */
  traceDone(id: number): Promise<{ id: number; files: number; bytes: number }>
  /** Deletes one of this account's sent traces, files and all. */
  traceDelete(id: number): Promise<void>
}

const DEFAULT_TIMEOUT_MS = 30_000
/** Catalog pages are large, so they get longer than an ordinary call. */
const CATALOG_TIMEOUT_MS = 120_000
/** A training photo is up to 8 MB, so its upload gets longer than the other training calls. */
const TRAINING_UPLOAD_TIMEOUT_MS = 60_000
/** A whole snapshot download (Magic's is tens of MB); a cut-off one resumes next time. */
const SNAPSHOT_TIMEOUT_MS = 30 * 60_000
const TRAINING_TIMEOUT_MS = 15_000
/** A trace's frame is up to 4 MB and its log up to 32 MB. */
const TRACE_FILE_TIMEOUT_MS = 120_000

/** The portal API as the desktop calls it, with its desktop token as a Bearer token. */
export function createCloudClient(opts: {
  baseUrl: string
  token: string
  fetch?: typeof fetch
  timeoutMs?: number
  /** Cuts off every request of this client; a request cut off fails as offline. */
  signal?: AbortSignal
}): CloudClient {
  const doFetch = opts.fetch ?? fetch
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const base = opts.baseUrl.replace(/\/+$/, '')

  /** Sends one request; resolves to the parsed JSON body, or undefined when `parse` is false. */
  async function call<T>(
    path: string,
    method: string,
    body?: unknown,
    parse = true,
    callTimeoutMs = timeoutMs,
    extraHeaders: Record<string, string> = {}
  ): Promise<T> {
    const headers: Record<string, string> = {
      ...extraHeaders,
      authorization: `Bearer ${opts.token}`
    }
    if (body !== undefined) headers['content-type'] = 'application/json'
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), callTimeoutMs)
    const cutOff = (): void => controller.abort()
    if (opts.signal?.aborted) controller.abort()
    else opts.signal?.addEventListener('abort', cutOff, { once: true })
    const offline = (e: unknown): CloudOfflineError =>
      new CloudOfflineError(
        controller.signal.aborted
          ? 'The portal took too long to answer'
          : (e as Error | undefined)?.message || undefined
      )
    try {
      let res: Response
      try {
        if (controller.signal.aborted) throw new Error('Cut off')
        res = await doFetch(base + path, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
          // The bearer token never follows a redirect; a redirect (a captive portal, say) counts as offline.
          redirect: 'error'
        })
      } catch (e) {
        throw offline(e)
      }
      if (res.status === 401) throw new CloudAuthError()
      if (res.status >= 500) throw new CloudOfflineError(`The portal failed (${res.status})`)
      if (res.status >= 400) {
        let error: unknown
        try {
          error = ((await res.json()) as { error?: unknown } | null)?.error
        } catch {
          error = undefined
        }
        const message = typeof error === 'string' ? error : `Request failed (${res.status})`
        throw res.status === 404 ? new CloudNotFoundError(message) : new Error(message)
      }
      if (!parse || res.status === 204) return undefined as T
      try {
        return (await res.json()) as T
      } catch (e) {
        // A cut-off or non-JSON answer (a captive portal page, say) means the portal wasn't really reached.
        throw offline(e)
      }
    } finally {
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', cutOff)
    }
  }

  /** A /api/training/ call as a TrainingSend; offline when the portal can't be reached. */
  async function training(
    path: string,
    init: { method: string; headers?: Record<string, string>; body?: ArrayBuffer },
    callTimeoutMs: number
  ): Promise<TrainingSend> {
    const signals = [AbortSignal.timeout(callTimeoutMs), ...(opts.signal ? [opts.signal] : [])]
    try {
      const res = await doFetch(`${base}/api/training/${path}`, {
        method: init.method,
        headers: { ...init.headers, authorization: `Bearer ${opts.token}` },
        body: init.body,
        redirect: 'error',
        signal: AbortSignal.any(signals)
      })
      return await trainingAnswer(res)
    } catch {
      return { ok: false, retry: true, reason: 'offline' }
    }
  }

  async function traceFile(
    id: number,
    name: string,
    token: string,
    bytes: ArrayBuffer
  ): Promise<void> {
    const signals = [
      AbortSignal.timeout(TRACE_FILE_TIMEOUT_MS),
      ...(opts.signal ? [opts.signal] : [])
    ]
    let res: Response
    try {
      res = await doFetch(`${base}/api/traces/${id}/files/${encodeURIComponent(name)}`, {
        method: 'PUT',
        // The trace's own token, never the account's: the Worker checks it without the database.
        headers: {
          'x-trace-token': token,
          'content-type': name.endsWith('.jpg') ? 'image/jpeg' : 'application/x-ndjson'
        },
        body: bytes,
        redirect: 'error',
        signal: AbortSignal.any(signals)
      })
    } catch (e) {
      throw new CloudOfflineError((e as Error | undefined)?.message || undefined)
    }
    if (res.status >= 500) throw new CloudOfflineError(`The portal failed (${res.status})`)
    if (res.status >= 400) throw new Error(`Trace file refused (${res.status})`)
  }

  async function adminBytes(path: string): Promise<ArrayBuffer> {
    const signals = [
      AbortSignal.timeout(TRACE_FILE_TIMEOUT_MS),
      ...(opts.signal ? [opts.signal] : [])
    ]
    let res: Response
    try {
      res = await doFetch(base + path, {
        headers: { authorization: `Bearer ${opts.token}` },
        redirect: 'error',
        signal: AbortSignal.any(signals)
      })
    } catch (e) {
      throw new CloudOfflineError((e as Error | undefined)?.message || undefined)
    }
    if (res.status === 401) throw new CloudAuthError()
    if (res.status === 404) throw new CloudNotFoundError('Not found')
    if (res.status >= 500) throw new CloudOfflineError(`The portal failed (${res.status})`)
    if (res.status >= 400) throw new Error(`Request failed (${res.status})`)
    return res.arrayBuffer()
  }

  return {
    adminBytes,
    traces: async () => (await call<{ traces: TraceRow[] }>('/api/traces', 'GET')).traces,
    traceStart: (start) => call<TraceStarted>('/api/traces', 'POST', start),
    traceFile,
    traceDone: (id) =>
      call<{ id: number; files: number; bytes: number }>(`/api/traces/${id}/done`, 'POST'),
    traceDelete: (id) => call<void>(`/api/traces/${id}`, 'DELETE', undefined, false),
    trainingUpload: (clientId, label, jpeg) =>
      training(
        `photos/${encodeURIComponent(clientId)}?${labelParams(label)}`,
        { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: jpeg },
        TRAINING_UPLOAD_TIMEOUT_MS
      ),
    trainingDelete: (clientId) =>
      training(`photos/${encodeURIComponent(clientId)}`, { method: 'DELETE' }, TRAINING_TIMEOUT_MS),
    trainingSummary: (game) =>
      training(`summary?game=${encodeURIComponent(game)}`, { method: 'GET' }, TRAINING_TIMEOUT_MS),
    me: () => call<Me>('/api/me', 'GET'),
    push: async (entries) =>
      (await call<PushResponse>('/api/sync/push', 'POST', { entries })).results,
    pull: (cursor, game = 'ygo') =>
      call<PullResponse>(`/api/sync/pull?cursor=${cursor}&game=${game}`, 'GET'),
    wishlistPush: async (entries) =>
      (await call<{ results: WishPushResult[] }>('/api/sync/wishlist-push', 'POST', { entries }))
        .results,
    wishlistPull: (cursor, game) =>
      call<WishPullResponse>(`/api/sync/wishlist-pull?cursor=${cursor}&game=${game}`, 'GET'),
    bindersPush: async (entries) =>
      (await call<{ results: BinderPushResult[] }>('/api/sync/binders-push', 'POST', { entries }))
        .results,
    bindersPull: (cursor, game) =>
      call<BinderPullResponse>(`/api/sync/binders-pull?cursor=${cursor}&game=${game}`, 'GET'),
    binderEditsPush: async (entries) =>
      (
        await call<{ results: BinderEditPushResult[] }>('/api/sync/binder-edits-push', 'POST', {
          entries
        })
      ).results,
    binderEditsPull: (cursor, game) =>
      call<BinderEditPullResponse>(
        `/api/sync/binder-edits-pull?cursor=${cursor}&game=${game}`,
        'GET'
      ),
    historyExchange: async (exchange, game) =>
      (await call<HistoryExchangeResponse>(`/api/sync/history?game=${game}`, 'POST', exchange))
        .history,
    favouritesPush: async (entries) =>
      (
        await call<{ results: FavouritePushResult[] }>('/api/sync/favourites-push', 'POST', {
          entries
        })
      ).results,
    favouritesPull: (cursor, game) =>
      call<FavouritePullResponse>(`/api/sync/favourites-pull?cursor=${cursor}&game=${game}`, 'GET'),
    gradedPush: async (entries) =>
      (await call<{ results: GradedPushResult[] }>('/api/sync/graded-push', 'POST', { entries }))
        .results,
    gradedPull: (cursor, game) =>
      call<GradedPullResponse>(`/api/sync/graded-pull?cursor=${cursor}&game=${game}`, 'GET'),
    gradedPrices: (keys) => call<GradedPricesResponse>('/api/sync/graded-prices', 'POST', { keys }),
    decksPush: async (entries) =>
      (await call<{ results: DeckPushResult[] }>('/api/sync/decks-push', 'POST', { entries }))
        .results,
    decksPull: (cursor, game) =>
      call<DeckPullResponse>(`/api/sync/decks-pull?cursor=${cursor}&game=${game}`, 'GET'),
    foldersPush: async (entries) =>
      (await call<{ results: FolderPushResult[] }>('/api/sync/folders-push', 'POST', { entries }))
        .results,
    foldersPull: (cursor, game) =>
      call<FolderPullResponse>(`/api/sync/folders-pull?cursor=${cursor}&game=${game}`, 'GET'),
    folderItemsPush: async (entries) =>
      (
        await call<{ results: FolderItemPushResult[] }>('/api/sync/folder-items-push', 'POST', {
          entries
        })
      ).results,
    folderItemsPull: (cursor, game) =>
      call<FolderItemPullResponse>(
        `/api/sync/folder-items-pull?cursor=${cursor}&game=${game}`,
        'GET'
      ),
    sessionsPush: async (entries) =>
      (
        await call<{ results: ScanSessionPushResult[] }>('/api/sync/sessions-push', 'POST', {
          entries
        })
      ).results,
    sessionsPull: (cursor, game) =>
      call<ScanSessionPullResponse>(`/api/sync/sessions-pull?cursor=${cursor}&game=${game}`, 'GET'),
    prices: (pkeys) => call<PricesResponse>('/api/sync/prices', 'POST', { pkeys }),
    searchTerms: (since, game) =>
      call<TermFeed>(`/api/sync/search-terms?game=${game}&since=${since}`, 'GET'),
    priceChanges: (since, game = 'ygo') =>
      call<PriceChangesResponse>(`/api/sync/price-changes?since=${since}&game=${game}`, 'GET'),
    requestPrices: (pkeys) =>
      call<PriceRequestResponse>('/api/sync/price-requests', 'POST', { pkeys }),
    catalogChanges: (since, limit, tables, game) =>
      call<CatalogChangesResponse>(
        `/api/catalog/changes?since=${since}${limit === undefined ? '' : `&limit=${limit}`}${
          tables ? `&tables=${tables.join(',')}` : ''
        }${game ? `&game=${game}` : ''}`,
        'GET',
        undefined,
        true,
        Math.max(timeoutMs, CATALOG_TIMEOUT_MS)
      ),
    catalogSnapshot: async (game, shape) => {
      try {
        return await call<SnapshotOffer>(
          `/api/catalog/snapshot/${game}?shape=${encodeURIComponent(shape)}`,
          'GET'
        )
      } catch (e) {
        if (e instanceof CloudNotFoundError) return null
        throw e
      }
    },
    download: async (url, init = {}) => {
      const signals = [
        AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS),
        ...(opts.signal ? [opts.signal] : [])
      ]
      try {
        return await doFetch(url, {
          headers: init.headers,
          redirect: 'error',
          signal: AbortSignal.any(signals)
        })
      } catch (e) {
        throw new CloudOfflineError((e as Error | undefined)?.message || undefined)
      }
    },
    contribute: async (printings) =>
      (
        await call<{ results: ContributeResult[] }>('/api/catalog/contribute', 'POST', {
          printings
        })
      ).results,
    revoke: () => call<void>('/auth/desktop/revoke', 'POST', undefined, false),
    usage: (report) => call<void>('/api/usage', 'POST', report, false),
    errorReport: (report) => call<void>('/api/errors', 'POST', report, false),
    adminLink: async () => (await call<{ url: string }>('/api/admin/handoff', 'POST')).url,
    admin: <T>(path: `/admin/${string}`, body?: unknown) =>
      call<T>(path, body === undefined ? 'GET' : 'POST', body),
    rpc: async <T>(channel: PortalChannel, args: unknown[], game?: GameId) =>
      (
        await call<{ result: T }>(
          `/api/rpc/${channel}`,
          'POST',
          { args },
          true,
          timeoutMs,
          game ? { [GAME_HEADER]: game } : {}
        )
      ).result
  }
}
