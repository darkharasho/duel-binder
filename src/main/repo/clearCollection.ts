import type { SqlDb } from '../db/sql'
import type { CollectionSize } from '../../shared/types'
import { CollectionError } from './collection'
import { removeGraded } from './graded'
import { LOCAL, scopeGame, type Scope } from './scope'

/** The caller names the game it showed, so a game switched meanwhile is refused, never cleared. */
function checkGame(db: SqlDb, game: unknown, scope: Scope): void {
  if (game !== scopeGame(db, scope))
    throw new CollectionError('That game is no longer the one shown. Nothing was removed.')
}

/** What clearCollection would remove: the scope's copies and slabs of its game. */
export function collectionSize(db: SqlDb, game: unknown, scope: Scope = LOCAL): CollectionSize {
  checkGame(db, game, scope)
  const { cards } = db
    .prepare(
      `SELECT COALESCE(SUM(e.quantity), 0) AS cards FROM collection_entries e WHERE ${scope.where('e')}`
    )
    .get() as { cards: number }
  const { slabs } = db
    .prepare(`SELECT COUNT(*) AS slabs FROM graded_copies g WHERE ${scope.where('g')}`)
    .get() as { slabs: number }
  return { cards: Number(cards), slabs: Number(slabs) }
}

/**
 * Removes every card and slab the scope holds of its game, and what its folders held of them; all
 * or nothing. Folders themselves, binders, decks, wishes, favourites and scan sessions stay. Rows
 * go as single removals do (tombstoned), so the other devices drop them on their next sync.
 */
export function clearCollection(
  db: SqlDb,
  game: unknown,
  now = new Date(),
  scope: Scope = LOCAL
): CollectionSize {
  const ts = now.toISOString()
  return db.transaction(() => {
    const removed = collectionSize(db, game, scope)
    // One statement per row throughout: the server's touch reads the next seq once per statement.
    const entries = db
      .prepare(`SELECT e.id FROM collection_entries e WHERE ${scope.where('e')}`)
      .all() as { id: number }[]
    for (const e of entries) scope.deleteEntry(db, e.id, ts)
    const slabs = db
      .prepare(`SELECT g.uid FROM graded_copies g WHERE ${scope.where('g')}`)
      .all() as { uid: string }[]
    for (const g of slabs) removeGraded(db, g.uid, now, scope)
    const items = db
      .prepare(
        `SELECT i.folder_uid, i.pkey, i.image_id FROM folder_items i WHERE ${scope.where('i')}`
      )
      .all() as { folder_uid: string; pkey: string; image_id: number }[]
    const dropItem = db.prepare(
      `UPDATE folder_items AS i SET deleted_at = ?, updated_at = ?, quantity = 0, ${scope.folderItems.touch}
       WHERE i.folder_uid = ? AND i.pkey = ? AND i.image_id = ? AND ${scope.where('i')}`
    )
    for (const i of items) dropItem.run(ts, ts, i.folder_uid, i.pkey, i.image_id)
    return removed
  })()
}
