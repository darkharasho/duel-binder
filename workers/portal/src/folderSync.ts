import type { SqlDb } from '../../../src/main/db/sql'
import { checkObject } from '../../../src/main/repo/args'
import { CollectionError } from '../../../src/main/repo/collection'
import {
  MAX_PULL,
  folderItemKey,
  replaces,
  type FolderItemPullResponse,
  type FolderItemPushResult,
  type FolderPullResponse,
  type FolderPushResult,
  type WireFolder,
  type WireFolderItem
} from '../../../src/shared/cloud'
import { MAX_FOLDER_NAME, MAX_FOLDERS } from '../../../src/shared/folders'
import { isGameId, type GameId } from '../../../src/shared/games'
import { NEXT_FOLDER_ITEMS_SEQ, NEXT_FOLDERS_SEQ } from './scope'
import { MAX_PKEY, checkTime, pageCursor } from './sync'

const MAX_UID = 64

function text(v: unknown, what: string, min: number, max: number): string {
  if (typeof v !== 'string' || v.length < min || v.length > max)
    throw new CollectionError(`${what} must be a string of ${min} to ${max} characters`)
  return v
}

function entriesOf(body: unknown): unknown[] {
  const entries = (body as { entries?: unknown } | null)?.entries
  if (!Array.isArray(entries)) throw new CollectionError('entries must be an array')
  return entries
}

/** Validates a folders push body; throws CollectionError (a 400) on anything malformed. */
export function checkFoldersPush(body: unknown, now: Date): WireFolder[] {
  return entriesOf(body).map((v): WireFolder => {
    const o = checkObject(v, 'Entry')
    if (!isGameId(o.game)) throw new CollectionError('game must be a game')
    if (typeof o.sortOrder !== 'number' || !Number.isSafeInteger(o.sortOrder))
      throw new CollectionError('sortOrder must be a whole number')
    return {
      uid: text(o.uid, 'uid', 1, MAX_UID),
      game: o.game,
      name: text(o.name, 'name', 1, MAX_FOLDER_NAME),
      sortOrder: o.sortOrder,
      createdAt: checkTime(o.createdAt, 'createdAt', now),
      updatedAt: checkTime(o.updatedAt, 'updatedAt', now),
      deletedAt: o.deletedAt === null ? null : checkTime(o.deletedAt, 'deletedAt', now)
    }
  })
}

/** Validates a folder counts push body; throws CollectionError (a 400) on anything malformed. */
export function checkFolderItemsPush(body: unknown, now: Date): WireFolderItem[] {
  return entriesOf(body).map((v): WireFolderItem => {
    const o = checkObject(v, 'Entry')
    if (!isGameId(o.game)) throw new CollectionError('game must be a game')
    if (typeof o.imageId !== 'number' || !Number.isSafeInteger(o.imageId))
      throw new CollectionError('imageId must be a whole number')
    if (typeof o.quantity !== 'number' || !Number.isSafeInteger(o.quantity) || o.quantity < 0)
      throw new CollectionError('quantity must be a whole number of at least 0')
    return {
      folderUid: text(o.folderUid, 'folderUid', 1, MAX_UID),
      pkey: text(o.pkey, 'pkey', 1, MAX_PKEY),
      imageId: o.imageId,
      game: o.game,
      quantity: o.quantity,
      updatedAt: checkTime(o.updatedAt, 'updatedAt', now),
      deletedAt: o.deletedAt === null ? null : checkTime(o.deletedAt, 'deletedAt', now)
    }
  })
}

interface FolderRow {
  uid: string
  game: GameId
  name: string
  sort_order: number
  created_at: string
  updated_at: string
  deleted_at: string | null
  seq: number
}

interface ItemRow {
  folder_uid: string
  pkey: string
  image_id: number
  game: GameId
  quantity: number
  updated_at: string
  deleted_at: string | null
  seq: number
}

const folderWire = (r: FolderRow): WireFolder => ({
  uid: r.uid,
  game: r.game,
  name: r.name,
  sortOrder: r.sort_order,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  deletedAt: r.deleted_at
})

const itemWire = (r: ItemRow): WireFolderItem => ({
  folderUid: r.folder_uid,
  pkey: r.pkey,
  imageId: r.image_id,
  game: r.game,
  quantity: r.quantity,
  updatedAt: r.updated_at,
  deletedAt: r.deleted_at
})

/**
 * Applies pushed folders for `userId`, latest edit wins per uid. A folder of a game outside `games`
 * is skipped, so the client keeps it and retries; so is a new live one past MAX_FOLDERS for its game.
 * Tombstones and changes to rows the server has always apply. One row per statement: the seq is
 * read once per statement.
 */
export function applyFoldersPush(
  db: SqlDb,
  userId: number,
  entries: WireFolder[],
  games: readonly GameId[]
): FolderPushResult[] {
  const find = db.prepare('SELECT * FROM folders WHERE user_id = ? AND uid = ?')
  const live = db.prepare(
    'SELECT COUNT(*) AS n FROM folders WHERE user_id = ? AND game = ? AND deleted_at IS NULL'
  )
  const write = db.prepare(
    `INSERT INTO folders (user_id, uid, game, name, sort_order, created_at, updated_at, deleted_at, seq)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${NEXT_FOLDERS_SEQ})
     ON CONFLICT(user_id, uid) DO UPDATE SET game = excluded.game, name = excluded.name,
       sort_order = excluded.sort_order, created_at = excluded.created_at,
       updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, seq = excluded.seq`
  )
  const applyOne = (f: WireFolder): FolderPushResult => {
    if (!games.includes(f.game)) return { uid: f.uid, status: 'skipped' }
    const existing = find.get(userId, f.uid) as FolderRow | undefined
    if (existing) {
      const current = folderWire(existing)
      if (JSON.stringify(current) === JSON.stringify(f)) return { uid: f.uid, status: 'applied' }
      if (!replaces(f, current)) return { uid: f.uid, status: 'stale', current }
    } else if (f.deletedAt !== null) {
      // Nothing to delete; storing it would only grow the table.
      return { uid: f.uid, status: 'applied' }
    } else if ((live.get(userId, f.game) as { n: number }).n >= MAX_FOLDERS) {
      return { uid: f.uid, status: 'skipped' }
    }
    write.run(userId, f.uid, f.game, f.name, f.sortOrder, f.createdAt, f.updatedAt, f.deletedAt)
    return { uid: f.uid, status: 'applied' }
  }
  return db.transaction(() => entries.map(applyOne))()
}

/**
 * Applies pushed folder counts for `userId`, latest edit wins per folder, printing and art. A count
 * for a folder the server lacks is stored as any other (reads ignore counts of folders that aren't
 * live, and refusing it would make sync order matter).
 */
export function applyFolderItemsPush(
  db: SqlDb,
  userId: number,
  entries: WireFolderItem[],
  games: readonly GameId[]
): FolderItemPushResult[] {
  const find = db.prepare(
    'SELECT * FROM folder_items WHERE user_id = ? AND folder_uid = ? AND pkey = ? AND image_id = ?'
  )
  const write = db.prepare(
    `INSERT INTO folder_items (user_id, folder_uid, pkey, image_id, game, quantity, updated_at,
                               deleted_at, seq)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${NEXT_FOLDER_ITEMS_SEQ})
     ON CONFLICT(user_id, folder_uid, pkey, image_id) DO UPDATE SET game = excluded.game,
       quantity = excluded.quantity, updated_at = excluded.updated_at,
       deleted_at = excluded.deleted_at, seq = excluded.seq`
  )
  const applyOne = (i: WireFolderItem): FolderItemPushResult => {
    const key = folderItemKey(i)
    if (!games.includes(i.game)) return { key, status: 'skipped' }
    const existing = find.get(userId, i.folderUid, i.pkey, i.imageId) as ItemRow | undefined
    if (existing) {
      const current = itemWire(existing)
      if (JSON.stringify(current) === JSON.stringify(i)) return { key, status: 'applied' }
      if (!replaces(i, current)) return { key, status: 'stale', current }
    } else if (i.deletedAt !== null) {
      return { key, status: 'applied' }
    }
    write.run(userId, i.folderUid, i.pkey, i.imageId, i.game, i.quantity, i.updatedAt, i.deletedAt)
    return { key, status: 'applied' }
  }
  return db.transaction(() => entries.map(applyOne))()
}

/** The caller's folders of `game` written after `cursor`, tombstones included, in seq order. */
export function foldersPullSince(
  db: SqlDb,
  userId: number,
  cursor: number,
  limit = MAX_PULL,
  game: GameId = 'ygo'
): FolderPullResponse {
  const rows = db
    .prepare(
      'SELECT * FROM folders WHERE user_id = ? AND game = ? AND seq > ? ORDER BY seq LIMIT ?'
    )
    .all(userId, game, cursor, limit + 1) as FolderRow[]
  const page = rows.slice(0, limit)
  const more = rows.length > limit
  return {
    entries: page.map(folderWire),
    cursor: pageCursor(
      db,
      page.at(-1)?.seq,
      more,
      cursor,
      'SELECT MAX(seq) AS top FROM folders WHERE user_id = ?',
      userId
    ),
    more
  }
}

/** The caller's folder counts of `game` written after `cursor`, tombstones included, in seq order. */
export function folderItemsPullSince(
  db: SqlDb,
  userId: number,
  cursor: number,
  limit = MAX_PULL,
  game: GameId = 'ygo'
): FolderItemPullResponse {
  const rows = db
    .prepare(
      'SELECT * FROM folder_items WHERE user_id = ? AND game = ? AND seq > ? ORDER BY seq LIMIT ?'
    )
    .all(userId, game, cursor, limit + 1) as ItemRow[]
  const page = rows.slice(0, limit)
  const more = rows.length > limit
  return {
    entries: page.map(itemWire),
    cursor: pageCursor(
      db,
      page.at(-1)?.seq,
      more,
      cursor,
      'SELECT MAX(seq) AS top FROM folder_items WHERE user_id = ?',
      userId
    ),
    more
  }
}
