import type { SqlDb } from '../db/sql'
import type { GameId } from '../../shared/games'
import {
  FolderNameError,
  MAX_FOLDERS,
  UNFILED,
  checkFolderName,
  type Folder,
  type FolderDraft,
  type FolderShare,
  type FolderSummary,
  type MoveCopiesInput
} from '../../shared/folders'
import { gradedTotals } from '../../shared/graded'
import { CollectionError, listEntries } from './collection'
import { gradedForCard, listGraded } from './graded'
import { LOCAL, scopeGame, type Scope } from './scope'

const MAX_UID = 64
/** Durable Object SQLite allows about 100 bound parameters a statement. */
const CHUNK = 90

interface FolderRow {
  uid: string
  game: GameId
  name: string
  sort_order: number
  created_at: string
  updated_at: string
}

const toFolder = (r: FolderRow): Folder => ({
  uid: r.uid,
  game: r.game,
  name: r.name,
  sortOrder: r.sort_order,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

const keyOf = (pkey: string, imageId: number): string => `${pkey}|${imageId}`

function checkUid(uid: unknown): string {
  if (typeof uid !== 'string' || !uid || uid.length > MAX_UID)
    throw new CollectionError('uid must be text')
  return uid
}

/** The scope's live folders of its game, in display order. */
export function listFolders(db: SqlDb, scope: Scope = LOCAL): Folder[] {
  return (
    db
      .prepare(
        `SELECT f.uid, f.game, f.name, f.sort_order, f.created_at, f.updated_at FROM folders f
         WHERE ${scope.where('f')} ORDER BY f.sort_order, f.created_at, f.uid`
      )
      .all() as FolderRow[]
  ).map(toFolder)
}

/**
 * Adds a folder (a draft with no uid, or a uid the scope has never held) or renames/reorders a live
 * one. A uid that was deleted is an error, so a stale form doesn't bring it back.
 */
export function saveFolder(
  db: SqlDb,
  draft: FolderDraft,
  now = new Date(),
  scope: Scope = LOCAL
): Folder {
  let name: string
  try {
    name = checkFolderName(draft.name)
  } catch (e) {
    if (e instanceof FolderNameError) throw new CollectionError(e.message)
    throw e
  }
  if (
    draft.sortOrder !== undefined &&
    (typeof draft.sortOrder !== 'number' || !Number.isSafeInteger(draft.sortOrder))
  )
    throw new CollectionError('sortOrder must be a whole number')
  if (draft.game !== scopeGame(db, scope)) throw new CollectionError('Folder is for another game')
  const uid = draft.uid === undefined ? crypto.randomUUID() : checkUid(draft.uid)
  const ts = now.toISOString()
  const { ownerCol, owner, markerCol, marker, touch } = scope.folders
  return db.transaction(() => {
    const known = db
      .prepare(`SELECT deleted_at FROM folders WHERE ${ownerCol} = ${owner} AND uid = ?`)
      .get(uid) as { deleted_at: string | null } | undefined
    if (known !== undefined) {
      if (known.deleted_at !== null) throw new CollectionError('That folder is gone')
      db.prepare(
        `UPDATE folders AS f SET name = ?, sort_order = COALESCE(?, sort_order), updated_at = ?, ${touch}
         WHERE f.uid = ? AND ${scope.where('f')}`
      ).run(name, draft.sortOrder ?? null, ts, uid)
    } else {
      const live = listFolders(db, scope)
      if (live.length >= MAX_FOLDERS)
        throw new CollectionError(`You can have at most ${MAX_FOLDERS} folders.`)
      const order = draft.sortOrder ?? Math.max(-1, ...live.map((f) => f.sortOrder)) + 1
      db.prepare(
        `INSERT INTO folders (${ownerCol}, uid, game, name, sort_order, created_at, updated_at, ${markerCol})
         VALUES (${owner}, ?, ${scope.game}, ?, ?, ?, ?, ${marker})`
      ).run(uid, name, order, ts, ts)
    }
    return toFolder(
      db
        .prepare(
          `SELECT f.uid, f.game, f.name, f.sort_order, f.created_at, f.updated_at FROM folders f
           WHERE f.uid = ? AND ${scope.where('f')}`
        )
        .get(uid) as FolderRow
    )
  })()
}

/** Removes a folder: its copies become Unfiled and its slabs are freed. Tombstones, so other devices hear of it. */
export function removeFolder(db: SqlDb, uid: string, now = new Date(), scope: Scope = LOCAL): void {
  checkUid(uid)
  const ts = now.toISOString()
  db.transaction(() => {
    db.prepare(
      `UPDATE folders AS f SET deleted_at = ?, updated_at = ?, ${scope.folders.touch}
       WHERE f.uid = ? AND ${scope.where('f')}`
    ).run(ts, ts, uid)
    // One statement per row: the server's touch reads the next seq once per statement.
    const items = db
      .prepare(
        `SELECT i.pkey, i.image_id FROM folder_items i WHERE i.folder_uid = ? AND ${scope.where('i')}`
      )
      .all(uid) as { pkey: string; image_id: number }[]
    for (const i of items)
      db.prepare(
        `UPDATE folder_items AS i SET deleted_at = ?, updated_at = ?, ${scope.folderItems.touch}
         WHERE i.folder_uid = ? AND i.pkey = ? AND i.image_id = ? AND ${scope.where('i')}`
      ).run(ts, ts, uid, i.pkey, i.image_id)
    const slabs = db
      .prepare(`SELECT g.uid FROM graded_copies g WHERE g.folder_uid = ? AND ${scope.where('g')}`)
      .all(uid) as { uid: string }[]
    for (const g of slabs)
      db.prepare(
        `UPDATE graded_copies AS g SET folder_uid = NULL, updated_at = ?, ${scope.graded.touch}
         WHERE g.uid = ? AND ${scope.where('g')}`
      ).run(ts, g.uid)
  })()
}

/** Owned copies per live (pkey, image) of the scope; `keys` narrows it. */
function ownedCounts(
  db: SqlDb,
  scope: Scope,
  keys?: { pkey: string; imageId: number }[]
): Map<string, number> {
  const owned = new Map<string, number>()
  const read = (pkeys?: string[]): void => {
    const rows = db
      .prepare(
        `SELECT p.pkey AS pkey, e.image_id AS image_id, SUM(e.quantity) AS q FROM collection_entries e
         JOIN card_printings p ON p.id = e.printing_id AND +p.game = ${scope.game}
         WHERE ${scope.where('e')} AND p.pkey IS NOT NULL
           ${pkeys ? `AND p.pkey IN (${pkeys.map(() => '?').join(',')})` : ''}
         GROUP BY p.pkey, e.image_id`
      )
      .all(...(pkeys ?? [])) as { pkey: string; image_id: number; q: number }[]
    for (const r of rows) owned.set(keyOf(r.pkey, r.image_id), r.q)
  }
  if (!keys) read()
  else {
    const pkeys = [...new Set(keys.map((k) => k.pkey))]
    for (let i = 0; i < pkeys.length; i += CHUNK) read(pkeys.slice(i, i + CHUNK))
  }
  return owned
}

interface StoredShare {
  folderUid: string
  pkey: string
  imageId: number
  quantity: number
}

/** The scope's live stored counts whose folder is live; `keys` narrows them. */
function storedShares(
  db: SqlDb,
  scope: Scope,
  folders: Folder[],
  keys?: { pkey: string; imageId: number }[]
): StoredShare[] {
  if (folders.length === 0) return []
  const live = new Set(folders.map((f) => f.uid))
  const out: StoredShare[] = []
  const read = (pkeys?: string[]): void => {
    const rows = db
      .prepare(
        `SELECT i.folder_uid, i.pkey, i.image_id, i.quantity FROM folder_items i
         WHERE ${scope.where('i')} ${pkeys ? `AND i.pkey IN (${pkeys.map(() => '?').join(',')})` : ''}`
      )
      .all(...(pkeys ?? [])) as {
      folder_uid: string
      pkey: string
      image_id: number
      quantity: number
    }[]
    for (const r of rows)
      if (live.has(r.folder_uid))
        out.push({
          folderUid: r.folder_uid,
          pkey: r.pkey,
          imageId: r.image_id,
          quantity: r.quantity
        })
  }
  if (!keys) read()
  else {
    const pkeys = [...new Set(keys.map((k) => k.pkey))]
    for (let i = 0; i < pkeys.length; i += CHUNK) read(pkeys.slice(i, i + CHUNK))
  }
  if (keys) {
    const want = new Set(keys.map((k) => keyOf(k.pkey, k.imageId)))
    return out.filter((s) => want.has(keyOf(s.pkey, s.imageId)))
  }
  return out
}

interface Allocation {
  owned: number
  shares: FolderShare[]
}

/** Clamps stored counts to owned copies, folder by folder in display order. */
function allocate(
  db: SqlDb,
  scope: Scope,
  keys?: { pkey: string; imageId: number }[]
): Map<string, Allocation> {
  const folders = listFolders(db, scope)
  const rank = new Map(folders.map((f, i) => [f.uid, i]))
  const owned = ownedCounts(db, scope, keys)
  const byKey = new Map<string, StoredShare[]>()
  for (const s of storedShares(db, scope, folders, keys)) {
    const k = keyOf(s.pkey, s.imageId)
    if (!owned.has(k)) continue
    const list = byKey.get(k) ?? []
    list.push(s)
    byKey.set(k, list)
  }
  const out = new Map<string, Allocation>()
  for (const [k, q] of owned) {
    let remaining = q
    const shares: FolderShare[] = []
    const stored = (byKey.get(k) ?? []).sort(
      (a, b) => (rank.get(a.folderUid) ?? 0) - (rank.get(b.folderUid) ?? 0)
    )
    for (const s of stored) {
      const quantity = Math.min(s.quantity, remaining)
      remaining -= quantity
      if (quantity > 0) shares.push({ folderUid: s.folderUid, quantity })
    }
    out.set(k, { owned: q, shares })
  }
  return out
}

/**
 * How many copies of each printing every folder holds, never more than the printing's owned
 * copies in all (earlier folders fill first). What isn't in a folder is Unfiled. Keyed by
 * `${pkey}|${imageId}`; only printings with a folder share appear.
 */
export function effectiveShares(
  db: SqlDb,
  scope: Scope = LOCAL,
  keys?: { pkey: string; imageId: number }[]
): Map<string, FolderShare[]> {
  const out = new Map<string, FolderShare[]>()
  if (keys && keys.length === 0) return out
  for (const [k, a] of allocate(db, scope, keys)) if (a.shares.length > 0) out.set(k, a.shares)
  return out
}

/** Writes one folder's stored count of a printing: zero tombstones it, else upserts (reviving a tombstone). */
function setStored(
  db: SqlDb,
  scope: Scope,
  folderUid: string,
  pkey: string,
  imageId: number,
  quantity: number,
  ts: string
): void {
  const { ownerCol, owner, markerCol, marker, touch } = scope.folderItems
  if (quantity <= 0) {
    db.prepare(
      `UPDATE folder_items AS i SET deleted_at = ?, updated_at = ?, quantity = 0, ${touch}
       WHERE i.folder_uid = ? AND i.pkey = ? AND i.image_id = ? AND ${scope.where('i')}`
    ).run(ts, ts, folderUid, pkey, imageId)
    return
  }
  db.prepare(
    `INSERT INTO folder_items (${ownerCol}, folder_uid, pkey, image_id, game, quantity, updated_at, ${markerCol})
     VALUES (${owner}, ?, ?, ?, ${scope.game}, ?, ?, ${marker})
     ON CONFLICT(${ownerCol}, folder_uid, pkey, image_id)
     DO UPDATE SET quantity = excluded.quantity, deleted_at = NULL, updated_at = excluded.updated_at, ${touch}`
  ).run(folderUid, pkey, imageId, quantity, ts)
}

function requireFolder(db: SqlDb, uid: string, scope: Scope): void {
  checkUid(uid)
  const row = db
    .prepare(`SELECT 1 AS x FROM folders f WHERE f.uid = ? AND ${scope.where('f')}`)
    .get(uid)
  if (!row) throw new CollectionError('That folder is gone')
}

function checkQuantity(q: number): void {
  if (!Number.isSafeInteger(q) || q < 1) throw new CollectionError('Quantity must be at least 1')
}

/** Raises a folder's stored count of a printing by `quantity` (the scan files a copy this way). */
export function addToFolder(
  db: SqlDb,
  pkey: string,
  imageId: number,
  game: string,
  folderUid: string,
  quantity: number,
  now = new Date(),
  scope: Scope = LOCAL
): void {
  checkQuantity(quantity)
  if (game !== scopeGame(db, scope)) throw new CollectionError('Folder is for another game')
  const ts = now.toISOString()
  db.transaction(() => {
    requireFolder(db, folderUid, scope)
    const cur = db
      .prepare(
        `SELECT i.quantity FROM folder_items i
         WHERE i.folder_uid = ? AND i.pkey = ? AND i.image_id = ? AND ${scope.where('i')}`
      )
      .get(folderUid, pkey, imageId) as { quantity: number } | undefined
    setStored(db, scope, folderUid, pkey, imageId, (cur?.quantity ?? 0) + quantity, ts)
  })()
}

/** A printing's folder key (`pkey`), or null when it has none. */
export function pkeyOf(db: SqlDb, printingId: number, scope: Scope = LOCAL): string | null {
  const r = db
    .prepare(
      `SELECT p.pkey AS pkey FROM card_printings p WHERE p.id = ? AND +p.game = ${scope.game}`
    )
    .get(printingId) as { pkey: string | null } | undefined
  return r?.pkey ?? null
}

/**
 * Cuts stored counts of a printing down to `newQty` copies: from `prefer` first, then from folders
 * in reverse display order. A count that reaches 0 is tombstoned. Does nothing when they already fit.
 */
export function trimShares(
  db: SqlDb,
  pkey: string,
  imageId: number,
  newQty: number,
  prefer: string | null,
  now = new Date(),
  scope: Scope = LOCAL
): void {
  const ts = now.toISOString()
  db.transaction(() => {
    const folders = listFolders(db, scope)
    const stored = storedShares(db, scope, folders, [{ pkey, imageId }])
    let excess = stored.reduce((n, s) => n + s.quantity, 0) - Math.max(0, newQty)
    if (excess <= 0) return
    const rank = new Map(folders.map((f, i) => [f.uid, i]))
    const order = [...stored].sort((a, b) => {
      if (prefer !== null && (a.folderUid === prefer) !== (b.folderUid === prefer))
        return a.folderUid === prefer ? -1 : 1
      return (rank.get(b.folderUid) ?? 0) - (rank.get(a.folderUid) ?? 0)
    })
    for (const s of order) {
      if (excess <= 0) break
      const cut = Math.min(s.quantity, excess)
      excess -= cut
      setStored(db, scope, s.folderUid, pkey, imageId, s.quantity - cut, ts)
    }
  })()
}

/** Trims a printing's stored counts to the copies the scope still owns of it (all of them gone: none). */
export function trimToOwned(
  db: SqlDb,
  printingId: number,
  imageId: number,
  prefer: string | null,
  now = new Date(),
  scope: Scope = LOCAL
): void {
  const pkey = pkeyOf(db, printingId, scope)
  if (pkey === null) return
  const owned = ownedCounts(db, scope, [{ pkey, imageId }]).get(keyOf(pkey, imageId)) ?? 0
  trimShares(db, pkey, imageId, owned, prefer, now, scope)
}

/** Takes up to `quantity` copies out of one folder's effective count (they become Unfiled). */
export function takeFromFolder(
  db: SqlDb,
  pkey: string,
  imageId: number,
  folderUid: string,
  quantity: number,
  now = new Date(),
  scope: Scope = LOCAL
): void {
  const ts = now.toISOString()
  db.transaction(() => {
    const held =
      effectiveShares(db, scope, [{ pkey, imageId }])
        .get(keyOf(pkey, imageId))
        ?.find((s) => s.folderUid === folderUid)?.quantity ?? 0
    if (held > 0)
      setStored(db, scope, folderUid, pkey, imageId, held - Math.min(held, quantity), ts)
  })()
}

/** Adds one printing's stored counts onto another's (a printing change or merge), tombstoning the source's. */
export function rekeyShares(
  db: SqlDb,
  from: { pkey: string; imageId: number },
  to: { pkey: string; imageId: number },
  now = new Date(),
  scope: Scope = LOCAL
): void {
  if (from.pkey === to.pkey && from.imageId === to.imageId) return
  const ts = now.toISOString()
  db.transaction(() => {
    const folders = listFolders(db, scope)
    const src = storedShares(db, scope, folders, [from])
    if (src.length === 0) return
    const dst = new Map(
      storedShares(db, scope, folders, [to]).map((s) => [s.folderUid, s.quantity])
    )
    for (const s of src) {
      setStored(
        db,
        scope,
        s.folderUid,
        to.pkey,
        to.imageId,
        (dst.get(s.folderUid) ?? 0) + s.quantity,
        ts
      )
      setStored(db, scope, s.folderUid, from.pkey, from.imageId, 0, ts)
    }
  })()
}

/** Moves copies of a printing between folders and Unfiled (null), never more than the source holds. */
export function moveCopies(
  db: SqlDb,
  input: MoveCopiesInput,
  now = new Date(),
  scope: Scope = LOCAL
): void {
  checkQuantity(input.quantity)
  const ts = now.toISOString()
  db.transaction(() => {
    const p = db
      .prepare(
        `SELECT p.pkey AS pkey FROM card_printings p WHERE p.id = ? AND +p.game = ${scope.game}`
      )
      .get(input.printingId) as { pkey: string | null } | undefined
    if (!p || !p.pkey) throw new CollectionError(`Printing ${input.printingId} not found`)
    if (input.from !== null) requireFolder(db, input.from, scope)
    if (input.to !== null) requireFolder(db, input.to, scope)
    if (input.from === input.to) return
    const k = keyOf(p.pkey, input.imageId)
    const a = allocate(db, scope, [{ pkey: p.pkey, imageId: input.imageId }]).get(k)
    if (!a) throw new CollectionError('You have none of that card')
    const heldBy = (uid: string): number => a.shares.find((s) => s.folderUid === uid)?.quantity ?? 0
    const filed = a.shares.reduce((n, s) => n + s.quantity, 0)
    const held = input.from === null ? a.owned - filed : heldBy(input.from)
    if (input.quantity > held) throw new CollectionError('Not enough copies there to move')
    // Write the effective counts back first, so a clamped stored count can't resurface later.
    const stored = storedShares(db, scope, listFolders(db, scope), [
      { pkey: p.pkey, imageId: input.imageId }
    ])
    for (const s of stored)
      if (s.quantity !== heldBy(s.folderUid))
        setStored(db, scope, s.folderUid, p.pkey, input.imageId, heldBy(s.folderUid), ts)
    if (input.from !== null)
      setStored(
        db,
        scope,
        input.from,
        p.pkey,
        input.imageId,
        heldBy(input.from) - input.quantity,
        ts
      )
    if (input.to !== null)
      setStored(db, scope, input.to, p.pkey, input.imageId, heldBy(input.to) + input.quantity, ts)
  })()
}

/**
 * Tombstones stored counts on evidence of removal only, so a later add of the same printing starts
 * Unfiled: a count whose printing has no live entry here but does have a removed one, removed at or
 * after the count was written (another device or an old client removed the copies), or a count whose
 * folder is here as a tombstone. A printing or folder this device hasn't seen yet (an entry still on
 * its way, a folder the server skipped or another device hasn't pushed) is never evidence. Returns
 * how many. Owner 0 drops removed entries without a tombstone; its removeEntry tidies counts itself.
 */
export function tidyShares(db: SqlDb, now = new Date(), scope: Scope = LOCAL): number {
  const ts = now.toISOString()
  return db.transaction(() => {
    const items = db
      .prepare(
        `SELECT i.folder_uid, i.pkey, i.image_id, i.updated_at FROM folder_items i WHERE ${scope.where('i')}`
      )
      .all() as { folder_uid: string; pkey: string; image_id: number; updated_at: string }[]
    if (items.length === 0) return 0
    const f = scope.folders
    const deadFolders = new Set(
      (
        db
          .prepare(
            `SELECT f.uid FROM folders f WHERE f.${f.ownerCol} = ${f.owner} AND f.game = ${scope.game}
               AND f.deleted_at IS NOT NULL`
          )
          .all() as { uid: string }[]
      ).map((r) => r.uid)
    )
    const owned = ownedCounts(db, scope)
    // When each printing's copies were last removed here (a tombstoned entry), by key.
    const removed = new Map<string, number>()
    if (items.some((i) => !owned.has(keyOf(i.pkey, i.image_id)))) {
      const rows = db
        .prepare(
          `SELECT p.pkey AS pkey, e.image_id AS image_id, e.deleted_at AS deleted_at
           FROM collection_entries e
           JOIN card_printings p ON p.id = e.printing_id AND +p.game = ${scope.game}
           WHERE e.${scope.folderItems.ownerCol} = ${scope.folderItems.owner}
             AND e.game = ${scope.game} AND e.deleted_at IS NOT NULL AND p.pkey IS NOT NULL`
        )
        .all() as { pkey: string; image_id: number; deleted_at: string }[]
      for (const r of rows) {
        const k = keyOf(r.pkey, r.image_id)
        const at = Date.parse(r.deleted_at)
        if (at > (removed.get(k) ?? -Infinity)) removed.set(k, at)
      }
    }
    let n = 0
    for (const i of items) {
      const k = keyOf(i.pkey, i.image_id)
      const gone =
        deadFolders.has(i.folder_uid) ||
        (!owned.has(k) && (removed.get(k) ?? -Infinity) >= Date.parse(i.updated_at))
      if (!gone) continue
      setStored(db, scope, i.folder_uid, i.pkey, i.image_id, 0, ts)
      n++
    }
    return n
  })()
}

/** Totals for one folder, or for Unfiled: what getStats gives, over effective copies, plus its slabs. */
export function folderSummary(
  db: SqlDb,
  folderUid: string | typeof UNFILED,
  scope: Scope = LOCAL
): FolderSummary {
  const alloc = allocate(db, scope)
  const live = new Set(listFolders(db, scope).map((f) => f.uid))
  const keyRows = db
    .prepare(
      `SELECT e.id AS id, p.pkey AS pkey FROM collection_entries e
       JOIN card_printings p ON p.id = e.printing_id AND +p.game = ${scope.game}
       WHERE ${scope.where('e')}`
    )
    .all() as { id: number; pkey: string | null }[]
  const keyById = new Map(keyRows.map((r) => [r.id, r.pkey]))
  // Each printing's pool of copies for this view, handed out to its entries in order.
  const pool = new Map<string, number>()
  const unfiledView = folderUid === UNFILED
  for (const [k, a] of alloc) {
    const filed = a.shares.reduce((n, s) => n + s.quantity, 0)
    pool.set(
      k,
      unfiledView
        ? a.owned - filed
        : (a.shares.find((s) => s.folderUid === folderUid)?.quantity ?? 0)
    )
  }
  let totalCards = 0
  let totalValue = 0
  const cardIds = new Set<number>()
  const entries = listEntries(db, { sort: 'value', dir: 'desc' }, scope).sort((a, b) => a.id - b.id)
  for (const e of entries) {
    const pkey = keyById.get(e.id) ?? null
    let q: number
    if (pkey === null) q = unfiledView ? e.quantity : 0
    else {
      const k = keyOf(pkey, e.imageId)
      const left = pool.get(k) ?? 0
      q = Math.min(left, e.quantity)
      pool.set(k, left - q)
    }
    if (q <= 0) continue
    totalCards += q
    totalValue += (e.unitPrice ?? 0) * q
    cardIds.add(e.card.id)
  }
  const slabFolder = new Map(
    (
      db
        .prepare(`SELECT g.uid, g.folder_uid FROM graded_copies g WHERE ${scope.where('g')}`)
        .all() as { uid: string; folder_uid: string | null }[]
    ).map((r) => [r.uid, r.folder_uid])
  )
  const slabs = listGraded(db, scope).filter((s) => {
    const f = slabFolder.get(s.uid) ?? null
    return unfiledView ? f === null || !live.has(f) : f === folderUid
  })
  const g = gradedTotals(slabs)
  return {
    totalCards,
    uniqueCards: cardIds.size,
    totalValue,
    slabs: g.count,
    slabValue: g.value
  }
}

/** Whether the scope has any live folder in its game: with none, an add or edit skips the folder work. */
export function hasFolders(db: SqlDb, scope: Scope = LOCAL): boolean {
  return !!db.prepare(`SELECT 1 AS x FROM folders f WHERE ${scope.where('f')} LIMIT 1`).get()
}

/** Whether the scope holds a live folder with this uid. */
export function folderIsLive(db: SqlDb, uid: unknown, scope: Scope = LOCAL): boolean {
  if (typeof uid !== 'string' || !uid || uid.length > MAX_UID) return false
  return !!db
    .prepare(`SELECT 1 AS x FROM folders f WHERE f.uid = ? AND ${scope.where('f')}`)
    .get(uid)
}

interface EntryFolders {
  shares: FolderShare[]
  unfiled: number
}

/**
 * Each live entry's copies by folder: a printing's effective shares handed out to its entries in id
 * order, folder by folder; what no folder holds is Unfiled.
 */
function entryFolders(db: SqlDb, scope: Scope): Map<number, EntryFolders> {
  const rows = db
    .prepare(
      `SELECT e.id AS id, e.quantity AS quantity, e.image_id AS image_id, p.pkey AS pkey
       FROM collection_entries e
       JOIN card_printings p ON p.id = e.printing_id AND +p.game = ${scope.game}
       WHERE ${scope.where('e')} ORDER BY e.id`
    )
    .all() as { id: number; quantity: number; image_id: number; pkey: string | null }[]
  const shares = effectiveShares(db, scope)
  // What each (printing, folder) still has to hand out.
  const left = new Map<string, number>()
  for (const [k, list] of shares) for (const s of list) left.set(`${k}|${s.folderUid}`, s.quantity)
  const out = new Map<number, EntryFolders>()
  for (const r of rows) {
    const k = r.pkey === null ? null : keyOf(r.pkey, r.image_id)
    const mine: FolderShare[] = []
    let rest = r.quantity
    for (const s of (k && shares.get(k)) || []) {
      const pool = left.get(`${k}|${s.folderUid}`) ?? 0
      const q = Math.min(pool, rest)
      if (q <= 0) continue
      left.set(`${k}|${s.folderUid}`, pool - q)
      rest -= q
      mine.push({ folderUid: s.folderUid, quantity: q })
    }
    out.set(r.id, { shares: mine, unfiled: rest })
  }
  return out
}

/** Copies of each entry in one folder (or Unfiled); entries with none are left out. */
export function folderQuantities(
  db: SqlDb,
  folder: string,
  scope: Scope = LOCAL
): Map<number, number> {
  const out = new Map<number, number>()
  for (const [id, f] of entryFolders(db, scope)) {
    const q =
      folder === UNFILED ? f.unfiled : (f.shares.find((s) => s.folderUid === folder)?.quantity ?? 0)
    if (q > 0) out.set(id, q)
  }
  return out
}

export interface CardFolders {
  entries: { entryId: number; shares: FolderShare[]; unfiled: number }[]
  slabs: { uid: string; folderUid: string | null }[]
}

/** Where each of a card's entries' copies and slabs are filed. */
export function foldersForCard(db: SqlDb, cardId: number, scope: Scope = LOCAL): CardFolders {
  const all = entryFolders(db, scope)
  const ids = (
    db
      .prepare(
        `SELECT e.id AS id FROM collection_entries e
         JOIN card_printings p ON p.id = e.printing_id AND +p.game = ${scope.game}
         WHERE p.card_id = ? AND ${scope.where('e')} ORDER BY e.id`
      )
      .all(cardId) as { id: number }[]
  ).map((r) => r.id)
  return {
    entries: ids.map((entryId) => ({
      entryId,
      shares: all.get(entryId)?.shares ?? [],
      unfiled: all.get(entryId)?.unfiled ?? 0
    })),
    slabs: gradedForCard(db, cardId, scope).map((s) => ({ uid: s.uid, folderUid: s.folderUid }))
  }
}
