import type { Scope } from '../../../src/main/repo/scope'
import { isGameId, type GameId } from '../../../src/shared/games'

/** SQL for the next server_seq: one past the highest in use (the column is unique). */
export const NEXT_SEQ = '(SELECT COALESCE(MAX(server_seq), 0) + 1 FROM collection_entries)'

/** SQL for the next wishlist seq: one past the highest in use (the column is unique). */
export const NEXT_WISH_SEQ = '(SELECT COALESCE(MAX(seq), 0) + 1 FROM wishlist_entries)'

/** SQL for the next binders seq: one past the highest in use (the column is unique). */
export const NEXT_BINDER_SEQ = '(SELECT COALESCE(MAX(seq), 0) + 1 FROM binders)'

/** SQL for the next binder_edits seq: one past the highest in use (the column is unique). */
export const NEXT_BINDER_EDIT_SEQ = '(SELECT COALESCE(MAX(seq), 0) + 1 FROM binder_edits)'

/** SQL for the next scan_sessions seq: one past the highest in use (the column is unique). */
export const NEXT_SESSION_SEQ = '(SELECT COALESCE(MAX(seq), 0) + 1 FROM scan_sessions)'

/** SQL for the next favourites seq: one past the highest in use (the column is unique). */
export const NEXT_FAVOURITE_SEQ = '(SELECT COALESCE(MAX(seq), 0) + 1 FROM favourites)'

/** SQL for the next graded_copies seq: one past the highest in use (the column is unique). */
export const NEXT_GRADED_SEQ = '(SELECT COALESCE(MAX(seq), 0) + 1 FROM graded_copies)'

/** SQL for the next decks seq: one past the highest in use (the column is unique). */
export const NEXT_DECK_SEQ = '(SELECT COALESCE(MAX(seq), 0) + 1 FROM decks)'

/** SQL for the next folders seq: one past the highest in use (the column is unique). */
export const NEXT_FOLDERS_SEQ = '(SELECT COALESCE(MAX(seq), 0) + 1 FROM folders)'

/** SQL for the next folder_items seq: one past the highest in use (the column is unique). */
export const NEXT_FOLDER_ITEMS_SEQ = '(SELECT COALESCE(MAX(seq), 0) + 1 FROM folder_items)'

/** One user's live (non-deleted) rows of one game on the server. */
export function userScope(userId: number, game: GameId): Scope {
  if (!Number.isSafeInteger(userId)) throw new Error(`Invalid user id: ${userId}`)
  if (!isGameId(game)) throw new Error(`Invalid game: ${String(game)}`)
  const g = `'${game}'`
  return {
    game: g,
    ebayPrices: '1',
    where: (alias) =>
      `${alias}.user_id = ${userId} AND ${alias}.game = ${g} AND ${alias}.deleted_at IS NULL`,
    insertEntry(db, row) {
      const info = db
        .prepare(
          `INSERT INTO collection_entries (user_id, game, uid, printing_id, image_id, quantity, notes, created_at, updated_at, server_seq)
           VALUES (?, ${g}, ?, ?, ?, ?, ?, ?, ?, ${NEXT_SEQ})`
        )
        .run(
          userId,
          crypto.randomUUID(),
          row.printingId,
          row.imageId,
          row.quantity,
          row.notes,
          row.ts,
          row.ts
        )
      return Number(info.lastInsertRowid)
    },
    deleteEntry(db, id, ts) {
      db.prepare(
        `UPDATE collection_entries SET deleted_at = ?, updated_at = ?, server_seq = ${NEXT_SEQ}
         WHERE id = ? AND user_id = ? AND game = ${g} AND deleted_at IS NULL`
      ).run(ts, ts, id, userId)
    },
    touch: `server_seq = ${NEXT_SEQ}`,
    wishlist: {
      ownerCol: 'user_id',
      owner: String(userId),
      markerCol: 'seq',
      marker: NEXT_WISH_SEQ,
      touch: `seq = ${NEXT_WISH_SEQ}`
    },
    binderSync(table) {
      const next = table === 'binders' ? NEXT_BINDER_SEQ : NEXT_BINDER_EDIT_SEQ
      return {
        ownerCol: 'user_id',
        owner: String(userId),
        markerCol: 'seq',
        marker: next,
        touch: `seq = ${next}`
      }
    },
    sessions: {
      ownerCol: 'user_id',
      owner: String(userId),
      markerCol: 'seq',
      marker: NEXT_SESSION_SEQ,
      touch: `seq = ${NEXT_SESSION_SEQ}`
    },
    favourites: {
      ownerCol: 'user_id',
      owner: String(userId),
      markerCol: 'seq',
      marker: NEXT_FAVOURITE_SEQ,
      touch: `seq = ${NEXT_FAVOURITE_SEQ}`
    },
    graded: {
      ownerCol: 'user_id',
      owner: String(userId),
      markerCol: 'seq',
      marker: NEXT_GRADED_SEQ,
      touch: `seq = ${NEXT_GRADED_SEQ}`
    },
    decks: {
      ownerCol: 'user_id',
      owner: String(userId),
      markerCol: 'seq',
      marker: NEXT_DECK_SEQ,
      touch: `seq = ${NEXT_DECK_SEQ}`
    },
    folders: {
      ownerCol: 'user_id',
      owner: String(userId),
      markerCol: 'seq',
      marker: NEXT_FOLDERS_SEQ,
      touch: `seq = ${NEXT_FOLDERS_SEQ}`
    },
    folderItems: {
      ownerCol: 'user_id',
      owner: String(userId),
      markerCol: 'seq',
      marker: NEXT_FOLDER_ITEMS_SEQ,
      touch: `seq = ${NEXT_FOLDER_ITEMS_SEQ}`
    },
    snapshotTable: {
      insertCols: 'user_id, game, ',
      insertVals: `${userId}, ${g}, `,
      where: `user_id = ${userId} AND game = ${g}`
    }
  }
}
