import type { SqlDb } from '../db/sql'
import { setMeta } from '../db/meta'
import { localDate, recordSnapshot } from '../repo/stats'
import { MAX_CONTRIBUTE, type ContributeResult } from '../../shared/catalogFeed'
import { settleWishlist } from '../repo/wishlist'
import { localScope } from '../repo/scope'
import { tidyShares } from '../repo/folders'
import {
  MAX_HISTORY,
  MAX_GRADED_PRICE_KEYS,
  MAX_PULL,
  MAX_PUSH,
  binderEditKey,
  editTime,
  folderItemKey,
  gamesOf,
  type WireEntry,
  type WireValuePoint
} from '../../shared/cloud'
import type { GameId } from '../../shared/games'
import { CloudAuthError, CloudNotFoundError, CloudOfflineError, type CloudClient } from './client'
import {
  activeOwner,
  applyPending,
  applyPrices,
  applyRemote,
  applyRemoteBinder,
  applyRemoteBinderEdit,
  applyRemoteFavourite,
  applyRemoteFolderItems,
  applyRemoteFolders,
  applyGradedPrices,
  applyRemoteDeck,
  applyRemoteGraded,
  applyRemoteSession,
  applyRemoteWish,
  contributionGroups,
  dirtyBinderEdits,
  dirtyBinders,
  dirtyEntries,
  dirtyFavourites,
  dirtyFolderItems,
  dirtyFolders,
  dirtyDecks,
  dirtyGraded,
  gradedPriceKeys,
  dirtySessions,
  dirtyWishes,
  gameCursor,
  pullPriceChanges,
  pullSearchTerms,
  dropEntry,
  markBinderEditPushed,
  markBinderPushed,
  markFavouritePushed,
  markFolderItemsPushed,
  markFoldersPushed,
  markDecksPushed,
  markGradedPushed,
  markSessionsPushed,
  markPushed,
  markWishPushed,
  mergeHolds,
  pendingCount,
  pruneSyncIssues,
  resolveMergeHolds,
  purgeCleanBinderEdits,
  purgeCleanBinders,
  purgeCleanFavourites,
  purgeCleanFolderItems,
  purgeCleanFolders,
  purgeCleanDecks,
  purgeCleanGraded,
  purgeCleanSessions,
  purgeCleanTombstones,
  purgeCleanWishes,
  recordSyncIssue,
  rekey,
  saveAccountState,
  saveGameCursor,
  stalePricePkeys,
  syncIssueCount,
  tombstoneClean
} from './localSync'

export interface SyncOutcome {
  /** Entries sent to the server. */
  pushed: number
  /** Live entries the server stored (it queues a price run for them). */
  pushedLive: number
  /** Entries received from the server. */
  pulled: number
  /** The owner's entries waiting for this computer's catalog to gain their printing. */
  pending: number
  /** The owner's entries that can't sync (the server lacks their printing and wouldn't take it). */
  unsynced: number
  /** Whether anything the user can see may have changed. */
  changed: boolean
}

const sameAs = (e: WireEntry): string => JSON.stringify(e)

/**
 * The games the account may sync, from `me()`. An old server leaves `games` out, which means
 * Yu-Gi-Oh! only; so does a failing `me()` (other than signed-out), so the rest of the run goes on.
 */
export async function syncedGames(client: CloudClient): Promise<GameId[]> {
  return (await meGames(client)) ?? ['ygo']
}

/** `syncedGames`, but null when `me()` failed, so the caller knows not every game may be pulled. */
async function meGames(client: CloudClient): Promise<GameId[] | null> {
  try {
    return gamesOf(await client.me())
  } catch (e) {
    if (e instanceof CloudAuthError) throw e
    return null
  }
}

/**
 * Syncs `owner`'s wishlist on its own routes: pull (each game from its own cursor), drop the rows
 * whose target the collection has reached, push. Best effort: rows stay dirty for the next run, so
 * a portal without wishlists (404) or a failure here never fails the collection's sync. Only a
 * signed-out answer goes on, as it ends the session. Resolves whether the list changed.
 */
async function syncWishlist(
  db: SqlDb,
  owner: number,
  client: CloudClient,
  games: GameId[],
  now: () => Date
): Promise<boolean> {
  let changed = false
  try {
    for (const game of games) {
      let cursor = gameCursor(db, owner, game, 'wishlist')
      for (;;) {
        const page = await client.wishlistPull(cursor, game)
        db.transaction(() => {
          for (const w of page.entries) if (applyRemoteWish(db, owner, w)) changed = true
          saveGameCursor(db, owner, game, 'wishlist', page.cursor)
        })()
        cursor = page.cursor
        if (!page.more || page.entries.length === 0) break
      }
    }
    if (activeOwner(db) === owner)
      for (const game of games)
        if (settleWishlist(db, localScope(`'${game}'`), now()) > 0) changed = true

    const sent = new Set<string>()
    for (;;) {
      const batch = dirtyWishes(db, owner, MAX_PUSH, sent)
      if (batch.length === 0) break
      for (const w of batch) sent.add(w.pkey)
      const results = await client.wishlistPush(batch)
      const byKey = new Map(batch.map((w) => [w.pkey, w]))
      db.transaction(() => {
        for (const r of results) {
          const w = byKey.get(r.pkey)
          if (!w || r.status === 'skipped') continue
          markWishPushed(db, owner, w)
          if (r.status === 'stale' && applyRemoteWish(db, owner, r.current)) changed = true
        }
      })()
    }
  } catch (e) {
    if (e instanceof CloudAuthError) throw e
    if (!(e instanceof CloudNotFoundError) && !(e instanceof CloudOfflineError))
      console.warn('Wishlist sync failed; it stays queued', e)
  }
  return changed
}

/**
 * Shares `owner`'s value history with the account's on the portal, so every device charts the
 * same past. The first run of a local day sends every local day and takes the account's past days
 * back (a day the portal has keeps the portal's value; this device's today replaces the portal's,
 * and today is never taken back: it is each device's live reading of its own collection);
 * later runs that day send only today, and only after a change. Best effort: a portal without the
 * route (404) or a failure leaves the history for the next run. Resolves whether a local day changed.
 */
async function syncValueHistory(
  db: SqlDb,
  owner: number,
  client: CloudClient,
  games: GameId[],
  now: () => Date,
  changed: boolean
): Promise<boolean> {
  const today = localDate(now())
  const day = Number(today.replaceAll('-', ''))
  const rows = db.prepare(
    `SELECT date, total_value AS totalValue, total_cards AS totalCards FROM value_snapshots
     WHERE owner_id = ? AND game = ? ORDER BY date`
  )
  // Only real differences count, so an unchanged history doesn't refresh the page.
  const upsert = db.prepare(
    `INSERT INTO value_snapshots (owner_id, game, date, total_value, total_cards) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, game, date) DO UPDATE SET total_value = excluded.total_value,
       total_cards = excluded.total_cards
     WHERE total_value <> excluded.total_value OR total_cards <> excluded.total_cards`
  )
  let updated = false
  try {
    for (const game of games) {
      const full = gameCursor(db, owner, game, 'history') !== day
      if (!full && !changed) continue
      const local = rows.all(owner, game) as WireValuePoint[]
      const points = full ? local.slice(-MAX_HISTORY) : local.filter((p) => p.date === today)
      if (points.length === 0 && !full) continue
      const history = await client.historyExchange({ points, today }, game)
      db.transaction(() => {
        // Today (and a portal's UTC day ahead of it) stays this device's own live reading.
        for (const p of history.filter((h) => h.date < today))
          if (upsert.run(owner, game, p.date, p.totalValue, p.totalCards).changes > 0)
            updated = true
        saveGameCursor(db, owner, game, 'history', day)
      })()
    }
  } catch (e) {
    if (e instanceof CloudAuthError) throw e
    if (!(e instanceof CloudNotFoundError) && !(e instanceof CloudOfflineError))
      console.warn('Value history sync failed; it tries again next run', e)
  }
  return updated
}

/**
 * Syncs `owner`'s favourites on their own routes: pull each game from its own cursor, then push.
 * Best effort as syncWishlist is: a portal without favourites (404) or a failure leaves them dirty
 * for the next run. Resolves whether anything changed.
 */
async function syncFavourites(
  db: SqlDb,
  owner: number,
  client: CloudClient,
  games: GameId[]
): Promise<boolean> {
  let changed = false
  try {
    for (const game of games) {
      let cursor = gameCursor(db, owner, game, 'favourites')
      for (;;) {
        const page = await client.favouritesPull(cursor, game)
        db.transaction(() => {
          for (const f of page.entries) if (applyRemoteFavourite(db, owner, f)) changed = true
          saveGameCursor(db, owner, game, 'favourites', page.cursor)
        })()
        cursor = page.cursor
        if (!page.more || page.entries.length === 0) break
      }
    }

    const sent = new Set<number>()
    for (;;) {
      const batch = dirtyFavourites(db, owner, MAX_PUSH, sent)
      if (batch.length === 0) break
      for (const f of batch) sent.add(f.cardId)
      const results = await client.favouritesPush(batch)
      const byCard = new Map(batch.map((f) => [f.cardId, f]))
      db.transaction(() => {
        for (const r of results) {
          const f = byCard.get(r.cardId)
          if (!f || r.status === 'skipped') continue
          markFavouritePushed(db, owner, f)
          if (r.status === 'stale' && applyRemoteFavourite(db, owner, r.current)) changed = true
        }
      })()
    }
  } catch (e) {
    if (e instanceof CloudAuthError) throw e
    if (!(e instanceof CloudNotFoundError) && !(e instanceof CloudOfflineError))
      console.warn('Favourites sync failed; they stay queued', e)
  }
  return changed
}

/**
 * Syncs `owner`'s graded copies on their own routes, as syncFavourites does favourites: pull each
 * game from its own cursor, then push. Best effort: a portal without them (404) or a failure
 * leaves them dirty for the next run. Resolves whether anything changed.
 */
async function syncGraded(
  db: SqlDb,
  owner: number,
  client: CloudClient,
  games: GameId[]
): Promise<boolean> {
  let changed = false
  try {
    for (const game of games) {
      let cursor = gameCursor(db, owner, game, 'graded')
      for (;;) {
        const page = await client.gradedPull(cursor, game)
        db.transaction(() => {
          for (const g of page.entries) if (applyRemoteGraded(db, owner, g)) changed = true
          saveGameCursor(db, owner, game, 'graded', page.cursor)
        })()
        cursor = page.cursor
        if (!page.more || page.entries.length === 0) break
      }
    }

    const sent = new Set<string>()
    for (;;) {
      const batch = dirtyGraded(db, owner, MAX_PUSH, sent)
      if (batch.length === 0) break
      for (const g of batch) sent.add(g.uid)
      const results = await client.gradedPush(batch)
      const byUid = new Map(batch.map((g) => [g.uid, g]))
      db.transaction(() => {
        for (const r of results) {
          const g = byUid.get(r.uid)
          if (!g || r.status === 'skipped') continue
          markGradedPushed(db, owner, g)
          if (r.status === 'stale' && applyRemoteGraded(db, owner, r.current)) changed = true
        }
      })()
    }
  } catch (e) {
    if (e instanceof CloudAuthError) throw e
    if (!(e instanceof CloudNotFoundError) && !(e instanceof CloudOfflineError))
      console.warn('Graded copies sync failed; they stay queued', e)
  }
  return changed
}

/**
 * Syncs `owner`'s folders, then their counts, on their own routes: pull both for each game from
 * their own cursors, then push both. Then counts whose card is gone (another device or an old
 * client removed it) or whose folder is gone are tombstoned, so a card bought again starts Unfiled,
 * and pushed in this run. Best effort as syncBinders is: a portal without folders (404) or a
 * failure leaves them dirty for the next run. Resolves whether anything changed.
 */
async function syncFolders(
  db: SqlDb,
  owner: number,
  client: CloudClient,
  games: GameId[],
  now: () => Date
): Promise<boolean> {
  let changed = false
  const pushFolders = async (): Promise<void> => {
    const sent = new Set<string>()
    for (;;) {
      const batch = dirtyFolders(db, owner, MAX_PUSH, sent)
      if (batch.length === 0) break
      for (const f of batch) sent.add(f.uid)
      const results = await client.foldersPush(batch)
      const byUid = new Map(batch.map((f) => [f.uid, f]))
      db.transaction(() => {
        for (const r of results) {
          const f = byUid.get(r.uid)
          if (!f || r.status === 'skipped') continue
          markFoldersPushed(db, owner, f)
          if (r.status === 'stale' && applyRemoteFolders(db, owner, r.current)) changed = true
        }
      })()
    }
  }
  const pushItems = async (): Promise<void> => {
    const sent = new Set<string>()
    for (;;) {
      const batch = dirtyFolderItems(db, owner, MAX_PUSH, sent)
      if (batch.length === 0) break
      for (const i of batch) sent.add(folderItemKey(i))
      const results = await client.folderItemsPush(batch)
      const byKey = new Map(batch.map((i) => [folderItemKey(i), i]))
      db.transaction(() => {
        for (const r of results) {
          const i = byKey.get(r.key)
          if (!i || r.status === 'skipped') continue
          markFolderItemsPushed(db, owner, i)
          if (r.status === 'stale' && applyRemoteFolderItems(db, owner, r.current)) changed = true
        }
      })()
    }
  }
  try {
    for (const game of games) {
      let cursor = gameCursor(db, owner, game, 'folders')
      for (;;) {
        const page = await client.foldersPull(cursor, game)
        db.transaction(() => {
          for (const f of page.entries) if (applyRemoteFolders(db, owner, f)) changed = true
          saveGameCursor(db, owner, game, 'folders', page.cursor)
        })()
        cursor = page.cursor
        if (!page.more || page.entries.length === 0) break
      }
      cursor = gameCursor(db, owner, game, 'folderItems')
      for (;;) {
        const page = await client.folderItemsPull(cursor, game)
        db.transaction(() => {
          for (const i of page.entries) if (applyRemoteFolderItems(db, owner, i)) changed = true
          saveGameCursor(db, owner, game, 'folderItems', page.cursor)
        })()
        cursor = page.cursor
        if (!page.more || page.entries.length === 0) break
      }
    }
    await pushFolders()
    await pushItems()

    // Entries still waiting for their printing aren't counted as owned yet, so tidying would drop
    // their counts: wait for a run with none waiting.
    if (pendingCount(db, owner) === 0) {
      let tidied = 0
      for (const game of games)
        tidied += tidyShares(db, now(), localScope(`'${game}'`, String(owner)))
      if (tidied > 0) {
        changed = true
        await pushItems()
      }
    }
  } catch (e) {
    if (e instanceof CloudAuthError) throw e
    if (!(e instanceof CloudNotFoundError) && !(e instanceof CloudOfflineError))
      console.warn('Folders sync failed; they stay queued', e)
  }
  return changed
}

/**
 * Syncs `owner`'s decks on their own routes, as syncGraded does slabs: pull each game from its own
 * cursor, then push. Best effort: a portal without them (404) or a failure leaves them dirty for
 * the next run. Resolves whether anything changed.
 */
async function syncDecks(
  db: SqlDb,
  owner: number,
  client: CloudClient,
  games: GameId[]
): Promise<boolean> {
  let changed = false
  try {
    for (const game of games) {
      let cursor = gameCursor(db, owner, game, 'decks')
      for (;;) {
        const page = await client.decksPull(cursor, game)
        db.transaction(() => {
          for (const d of page.entries) if (applyRemoteDeck(db, owner, d)) changed = true
          saveGameCursor(db, owner, game, 'decks', page.cursor)
        })()
        cursor = page.cursor
        if (!page.more || page.entries.length === 0) break
      }
    }

    const sent = new Set<string>()
    for (;;) {
      const batch = dirtyDecks(db, owner, MAX_PUSH, sent)
      if (batch.length === 0) break
      for (const d of batch) sent.add(d.uid)
      const results = await client.decksPush(batch)
      const byUid = new Map(batch.map((d) => [d.uid, d]))
      db.transaction(() => {
        for (const r of results) {
          const d = byUid.get(r.uid)
          if (!d || r.status === 'skipped') continue
          markDecksPushed(db, owner, d)
          if (r.status === 'stale' && applyRemoteDeck(db, owner, r.current)) changed = true
        }
      })()
    }
  } catch (e) {
    if (e instanceof CloudAuthError) throw e
    if (!(e instanceof CloudNotFoundError) && !(e instanceof CloudOfflineError))
      console.warn('Decks sync failed; they stay queued', e)
  }
  return changed
}

/** A slab's graded price is asked for again once the one here is this old. */
const GRADED_PRICE_STALE_MS = 24 * 3600 * 1000
/** Asking about the same keys again (ones the server hasn't priced yet) waits this long. */
const GRADED_PRICE_ASK_MS = 30 * 60 * 1000
/** When each database's owners' slab prices were last asked about, and which keys. */
const gradedAsked = new WeakMap<SqlDb, Map<number, { at: number; keys: string }>>()

/**
 * Fetches eBay's graded prices for `owner`'s slabs whose price is missing or a day old. The
 * server prices them a few at a time, so keys it hasn't priced yet are asked about again only
 * after GRADED_PRICE_ASK_MS (or when the slabs change). Best effort, as syncGraded. Resolves
 * whether anything changed.
 */
async function syncGradedPrices(
  db: SqlDb,
  owner: number,
  client: CloudClient,
  nowMs: number
): Promise<boolean> {
  try {
    const stale = new Date(nowMs - GRADED_PRICE_STALE_MS).toISOString()
    const keys = gradedPriceKeys(db, owner, stale, MAX_GRADED_PRICE_KEYS)
    if (keys.length === 0) return false
    const sig = keys.map((k) => `${k.pkey}\u0000${k.company}\u0000${k.grade}`).join('\u0001')
    let asked = gradedAsked.get(db)
    if (!asked) gradedAsked.set(db, (asked = new Map()))
    const last = asked.get(owner)
    if (last && last.keys === sig && nowMs - last.at < GRADED_PRICE_ASK_MS) return false
    asked.set(owner, { at: nowMs, keys: sig })
    const { prices } = await client.gradedPrices(keys)
    return applyGradedPrices(db, prices) > 0
  } catch (e) {
    if (e instanceof CloudAuthError) throw e
    if (!(e instanceof CloudNotFoundError) && !(e instanceof CloudOfflineError))
      console.warn('Graded prices fetch failed', e)
    return false
  }
}

/**
 * Syncs `owner`'s binders, then their edits, on their own routes: pull each game from its own cursor,
 * then push. Each of the two is best effort as syncWishlist is, on its own, so a binder the server
 * refuses can't hold up the edits; a row the server skips (a cap, or a game outside `games`) stays
 * dirty for a later run. Resolves whether anything changed.
 */
async function syncBinders(
  db: SqlDb,
  owner: number,
  client: CloudClient,
  games: GameId[]
): Promise<boolean> {
  let changed = false
  const stayQueued = (e: unknown): void => {
    if (e instanceof CloudAuthError) throw e
    if (!(e instanceof CloudNotFoundError) && !(e instanceof CloudOfflineError))
      console.warn('Binder sync failed; it stays queued', e)
  }
  try {
    for (const game of games) {
      let cursor = gameCursor(db, owner, game, 'binders')
      for (;;) {
        const page = await client.bindersPull(cursor, game)
        db.transaction(() => {
          for (const b of page.entries) if (applyRemoteBinder(db, owner, b)) changed = true
          saveGameCursor(db, owner, game, 'binders', page.cursor)
        })()
        cursor = page.cursor
        if (!page.more || page.entries.length === 0) break
      }
    }

    const sentBinders = new Set<string>()
    for (;;) {
      const batch = dirtyBinders(db, owner, MAX_PUSH, sentBinders)
      if (batch.length === 0) break
      for (const b of batch) sentBinders.add(b.uid)
      const results = await client.bindersPush(batch)
      const byUid = new Map(batch.map((b) => [b.uid, b]))
      db.transaction(() => {
        for (const r of results) {
          const b = byUid.get(r.uid)
          if (!b || r.status === 'skipped') continue
          markBinderPushed(db, owner, b)
          if (r.status === 'stale' && applyRemoteBinder(db, owner, r.current)) changed = true
        }
      })()
    }
  } catch (e) {
    stayQueued(e)
  }

  try {
    for (const game of games) {
      let cursor = gameCursor(db, owner, game, 'binderEdits')
      for (;;) {
        const page = await client.binderEditsPull(cursor, game)
        db.transaction(() => {
          for (const e of page.entries) if (applyRemoteBinderEdit(db, owner, e)) changed = true
          saveGameCursor(db, owner, game, 'binderEdits', page.cursor)
        })()
        cursor = page.cursor
        if (!page.more || page.entries.length === 0) break
      }
    }

    const sentEdits = new Set<string>()
    for (;;) {
      const batch = dirtyBinderEdits(db, owner, MAX_PUSH, sentEdits)
      if (batch.length === 0) break
      for (const e of batch) sentEdits.add(binderEditKey(e))
      const results = await client.binderEditsPush(batch)
      const byKey = new Map(batch.map((e) => [binderEditKey(e), e]))
      db.transaction(() => {
        for (const r of results) {
          const e = byKey.get(r.key)
          if (!e || r.status === 'skipped') continue
          markBinderEditPushed(db, owner, e)
          if (r.status === 'stale' && applyRemoteBinderEdit(db, owner, r.current)) changed = true
        }
      })()
    }
  } catch (e) {
    stayQueued(e)
  }
  return changed
}

/**
 * Syncs `owner`'s scan sessions on their own routes: pull each game from its own cursor, then push.
 * Best effort as syncBinders is. A portal that doesn't have the routes yet (404) leaves every session
 * dirty without a word, and the rest of the sync carries on. Resolves whether anything changed.
 */
async function syncSessions(
  db: SqlDb,
  owner: number,
  client: CloudClient,
  games: GameId[]
): Promise<boolean> {
  let changed = false
  try {
    for (const game of games) {
      let cursor = gameCursor(db, owner, game, 'sessions')
      for (;;) {
        const page = await client.sessionsPull(cursor, game)
        db.transaction(() => {
          for (const s of page.sessions) if (applyRemoteSession(db, owner, s)) changed = true
          saveGameCursor(db, owner, game, 'sessions', page.cursor)
        })()
        cursor = page.cursor
        if (!page.more || page.sessions.length === 0) break
      }
    }

    const sent = new Set<string>()
    for (;;) {
      const batch = dirtySessions(db, owner, MAX_PUSH, sent)
      if (batch.length === 0) break
      for (const s of batch) sent.add(s.uid)
      const results = await client.sessionsPush(batch)
      const byUid = new Map(batch.map((s) => [s.uid, s]))
      db.transaction(() => {
        for (const r of results) {
          const s = byUid.get(r.uid)
          if (!s || r.status === 'skipped') continue
          markSessionsPushed(db, owner, s)
          if (r.status === 'stale' && applyRemoteSession(db, owner, r.current)) changed = true
        }
      })()
    }
  } catch (e) {
    if (e instanceof CloudAuthError) throw e
    if (!(e instanceof CloudNotFoundError) && !(e instanceof CloudOfflineError))
      console.warn('Session sync failed; it stays queued', e)
  }
  return changed
}

/**
 * One sync of `owner`'s collection: push its unpushed rows, pull what the server has written since the
 * cursor, then fetch server prices. Each step commits as it goes, so a run cut off part way (offline,
 * app quit) loses nothing: unacknowledged pushes stay dirty and the cursor only moves with its page.
 * Throws CloudAuthError / CloudOfflineError from the client.
 */
export async function syncOnce(
  db: SqlDb,
  owner: number,
  client: CloudClient,
  now: () => Date
): Promise<SyncOutcome> {
  let changed = applyPending(db).applied > 0

  // 1. Push. `skip` holds uids the server can't take yet (unknown printing) and rows this run already
  // sent unchanged, so a row the results leave dirty can't loop; a row edited since it was sent goes again.
  const skip = new Set<string>()
  const sent = new Map<string, string>()
  let pushed = 0
  let pushedLive = 0
  /** Uids the server answered `unknown-printing` for, in this pass of the push loop. */
  const unknown = new Set<string>()
  const pushDirty = async (): Promise<void> => {
    for (;;) {
      const batch = dirtyEntries(db, owner, MAX_PUSH, skip)
      if (batch.length === 0) break
      const fresh = batch.filter((e) => {
        if (sent.get(e.uid) !== sameAs(e)) return true
        skip.add(e.uid)
        return false
      })
      if (fresh.length === 0) continue

      const results = await client.push(fresh)
      pushed += fresh.length
      // Recorded before the results are read, so a uid the server leaves out isn't pushed again this run.
      for (const e of fresh) sent.set(e.uid, sameAs(e))
      const byUid = new Map(fresh.map((e) => [e.uid, e]))
      db.transaction(() => {
        for (const r of results) {
          const e = byUid.get(r.uid)
          if (!e) continue
          switch (r.status) {
            case 'applied':
              markPushed(db, e)
              if (e.deletedAt === null) pushedLive++
              break
            case 'stale': {
              const result = applyRemote(db, owner, r.current)
              if (result === 'applied') changed = true
              else if (result === 'kept-local') {
                // An exact edit-time tie: the server keeps its row, so this computer takes it too.
                markPushed(db, e)
                if (applyRemote(db, owner, r.current) === 'applied') changed = true
              }
              break
            }
            case 'merged':
              // The server stored the pushed entry as a tombstone at its edit time; do the same here
              // first (unless edited since), so the winner then lands without a key collision.
              tombstoneClean(db, e, editTime(e))
              applyRemote(db, owner, r.winner)
              changed = true
              break
            case 'unknown-printing':
              skip.add(e.uid)
              unknown.add(e.uid)
              break
            case 'rejected':
              // The uid belongs to another account: a tombstone has nothing to keep; a live entry gets a
              // fresh uid and goes again this run.
              if (e.deletedAt !== null) dropEntry(db, e.uid)
              else rekey(db, e.uid)
              break
          }
        }
      })()
    }
  }
  await pushDirty()

  // 1b. Offer the server the printings it lacks, push those entries again, and note what still can't sync.
  const reasons = new Map<string, string>()
  const pkeys = new Map<string, string>()
  if (unknown.size > 0) {
    const retry = new Set<string>()
    const { groups, missing } = contributionGroups(db, owner, [...unknown])
    for (const g of groups) for (const uid of g.uids) pkeys.set(uid, g.pkey)
    for (const uid of missing) reasons.set(uid, 'unknown-printing')
    for (let i = 0; i < groups.length; i += MAX_CONTRIBUTE) {
      const chunk = groups.slice(i, i + MAX_CONTRIBUTE)
      let results: ContributeResult[]
      try {
        results = await client.contribute(chunk.map((g) => g.printing))
      } catch (err) {
        if (err instanceof CloudAuthError || err instanceof CloudOfflineError) throw err
        console.warn('Contributing printings failed; entries stay unsynced', err)
        break // the rest stay recorded as unknown-printing
      }
      // Results answer the request rows in order; the pkey can be '' so it is never used to match.
      chunk.forEach((g, j) => {
        const r = results[j]
        for (const uid of g.uids) {
          if (r && r.status !== 'rejected') retry.add(uid)
          else if (r) reasons.set(uid, r.reason ?? 'unknown-printing')
        }
      })
    }
    for (const uid of retry) {
      unknown.delete(uid)
      skip.delete(uid)
      sent.delete(uid)
    }
    if (retry.size > 0) await pushDirty()
  }
  // Whatever is still unknown after the retry can't sync for now.
  db.transaction(() => {
    const keep = new Set<string>()
    for (const uid of unknown) {
      recordSyncIssue(
        db,
        owner,
        uid,
        pkeys.get(uid) ?? '',
        reasons.get(uid) ?? 'unknown-printing',
        now()
      )
      keep.add(uid)
    }
    pruneSyncIssues(db, owner, keep)
  })()

  // 2. Pull, once per game the account may use, each from its own cursor (a game newly allowed
  // starts from 0). Each page and its cursor commit together.
  const answered = await meGames(client)
  const games = answered ?? ['ygo']
  // After me() (which may report a merge), before the pull: these holds see the merge once pulled.
  // Without an answer from me() some games go unpulled, so the holds wait for a full run: a
  // carried row resolved against an unpulled game would beat the merged row.
  const holds = answered ? mergeHolds(db, owner) : []
  let pulled = 0
  for (const game of games) {
    let cursor = gameCursor(db, owner, game, 'entries')
    for (;;) {
      const page = await client.pull(cursor, game)
      db.transaction(() => {
        for (const e of page.entries) {
          if (applyRemote(db, owner, e) === 'applied') changed = true
        }
        saveGameCursor(db, owner, game, 'entries', page.cursor)
      })()
      pulled += page.entries.length
      cursor = page.cursor
      if (!page.more || page.entries.length === 0) break
    }
  }
  // 2b. Rows carried from an account merged into this one, now compared with the merged rows, and
  // pushed in this run.
  if (holds.length > 0 && resolveMergeHolds(db, owner, holds, now().toISOString()) > 0) {
    changed = true
    await pushDirty()
  }

  // 3. Every price change the server has made in each game, then prices for printings whose local
  // price is missing or stale (a printing the server hasn't priced yet).
  for (const game of games)
    if ((await pullPriceChanges(db, client, owner, game)) > 0) changed = true
  // The community's approved search terms, per game.
  // A portal without the route (older, or a test double) just has no terms: the sync carries on.
  try {
    for (const game of games)
      if ((await pullSearchTerms(db, client, owner, game)) > 0) changed = true
  } catch (e) {
    if (!(e instanceof CloudNotFoundError)) throw e
  }
  // Asked even with no keys, to keep price_service_status current.
  const { prices, status } = await client.prices(stalePricePkeys(db, now(), MAX_PULL))
  db.transaction(() => {
    if (applyPrices(db, prices) > 0) changed = true
    if (status !== null) setMeta(db, 'price_service_status', status)
  })()

  // 4. The wishlist, which has its own routes.
  if (await syncWishlist(db, owner, client, games, now)) changed = true

  // 5. Binders, then their edits, which have their own routes too.
  if (await syncBinders(db, owner, client, games)) changed = true

  // 6. Favourites, on their own routes as well.
  if (await syncFavourites(db, owner, client, games)) changed = true

  // 6a. Graded copies, on their own routes.
  if (await syncGraded(db, owner, client, games)) changed = true
  if (await syncGradedPrices(db, owner, client, now().getTime())) changed = true

  // 6a'. Folders and their counts, after the slabs that name them.
  if (await syncFolders(db, owner, client, games, now)) changed = true

  // 6b. Decks, on their own routes.
  if (await syncDecks(db, owner, client, games)) changed = true

  // 6c. Scan sessions, on their own routes.
  if (await syncSessions(db, owner, client, games)) changed = true

  // 7. Tidy up and record the run.
  db.transaction(() => {
    purgeCleanTombstones(db, owner)
    purgeCleanWishes(db, owner)
    purgeCleanBinders(db, owner)
    purgeCleanBinderEdits(db, owner)
    purgeCleanFavourites(db, owner)
    purgeCleanGraded(db, owner)
    purgeCleanFolders(db, owner)
    purgeCleanFolderItems(db, owner)
    purgeCleanDecks(db, owner)
    purgeCleanSessions(db, owner)
    saveAccountState(db, owner, { syncedAt: now().toISOString() })
    // recordSnapshot writes the active owner's (LOCAL) snapshot.
    if (changed && activeOwner(db) === owner) recordSnapshot(db, now())
  })()

  // 8. Value history, after today's snapshot so the portal gets this run's value.
  if (await syncValueHistory(db, owner, client, games, now, changed)) changed = true

  return {
    pushed,
    pushedLive,
    pulled,
    pending: pendingCount(db, owner),
    unsynced: syncIssueCount(db, owner),
    changed
  }
}
