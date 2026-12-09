import type { SqlDb } from '../db/sql'
import { CATALOG_TABLES } from '../../shared/catalogTables'
import type { CatalogChange } from '../../shared/catalogFeed'
import type { GameId } from '../../shared/games'
import type { MetaKey } from '../db/meta'
import { prepared, upsertCatalogRow, type Scalar } from './upsert'

const columnCache = new WeakMap<SqlDb, Map<string, Set<string>>>()

/** The local table's column names, read once per database handle. */
function localColumns(db: SqlDb, table: string): Set<string> {
  let tables = columnCache.get(db)
  if (!tables) columnCache.set(db, (tables = new Map()))
  let cols = tables.get(table)
  if (!cols) {
    const info = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
    cols = new Set(info.map((c) => c.name))
    tables.set(table, cols)
  }
  return cols
}

/** Where the catalog feed of `game` has got to (the Yu-Gi-Oh! key predates games). */
export const catalogCursorKey = (game: GameId): MetaKey =>
  game === 'ygo' ? 'catalog_cursor' : `catalog_cursor:${game}`

/** Where a staged, not yet applied pull of `game` has got to. */
export const catalogStagingKey = (game: GameId): MetaKey =>
  game === 'ygo' ? 'catalog_staging_cursor' : `catalog_staging_cursor:${game}`

export interface ApplyResult {
  applied: number
  cardsChanged: boolean
  imagesChanged: boolean
}

/**
 * Applies feed changes in the order given: a per-game feed's, or the legacy feed's (no `game`
 * column, `sets` tombstones keyed [language, set_name]), whose rows are all Yu-Gi-Oh!. The caller
 * owns the transaction. Nothing here may lose or re-point a collection entry: a tombstone for a
 * row an entry (any owner, live or tombstoned) still depends on is skipped, or for printings the
 * row is kept and flagged `missing_from_api`.
 *
 * Must run inside a transaction: it defers foreign-key checks to commit, because a snapshot
 * lists each row at its latest seq, so a printing or image can arrive before its (later
 * updated) card. A real violation still fails the commit.
 */
export function applyChanges(db: SqlDb, changes: CatalogChange[]): ApplyResult {
  db.exec('PRAGMA defer_foreign_keys = ON')
  const result: ApplyResult = { applied: 0, cardsChanged: false, imagesChanged: false }
  const exists = (sql: string, ...params: Scalar[]): boolean =>
    prepared(db, sql).get(...params) !== undefined
  /** Whether any collection entry (any owner, live or tombstoned) is of card `id`. */
  const owned = (id: Scalar): boolean =>
    exists(
      'SELECT 1 FROM collection_entries e JOIN card_printings p ON p.id = e.printing_id WHERE p.card_id = ? LIMIT 1',
      id
    ) ||
    exists(
      'SELECT 1 FROM collection_entries e JOIN card_images i ON i.image_id = e.image_id WHERE i.card_id = ? LIMIT 1',
      id
    )

  for (const change of changes) {
    const table = CATALOG_TABLES.find((t) => t.name === change.table)
    if (!table) continue

    if ('row' in change) {
      const cols = localColumns(db, table.name)
      const row: Record<string, Scalar> = {}
      for (const [k, v] of Object.entries(change.row)) {
        if (!cols.has(k)) continue
        if (table.name === 'card_printings' && (k === 'id' || k === 'pkey')) continue
        row[k] = v
      }
      if (table.columns.includes('game')) row.game ??= 'ygo'
      const extra: Record<string, Scalar> =
        table.name === 'card_printings'
          ? { remote_id: change.row.id ?? null, contributed: change.row.contributed ?? 0 }
          : {}
      upsertCatalogRow(db, table, row, extra)
      result.applied++
      if (table.name === 'cards') result.cardsChanged = true
      if (table.name === 'card_images') result.imagesChanged = true
      continue
    }

    const key =
      table.name === 'sets' && change.deleted.length === 2
        ? ['ygo', ...change.deleted]
        : change.deleted
    if (key.length !== table.key.length) continue
    if (table.name === 'card_printings') {
      const local = prepared(db, 'SELECT id FROM card_printings WHERE pkey = ?').get(key[0]) as
        | { id: number }
        | undefined
      if (!local) continue
      if (exists('SELECT 1 FROM collection_entries WHERE printing_id = ? LIMIT 1', local.id)) {
        prepared(db, 'UPDATE card_printings SET missing_from_api = 1 WHERE id = ?').run(local.id)
      } else {
        // What ON DELETE CASCADE would drop, dropped by hand: a worker applies with foreign keys off.
        for (const t of ['intl_prices', 'printing_art', 'price_requests'])
          prepared(db, `DELETE FROM ${t} WHERE printing_id = ?`).run(local.id)
        prepared(db, 'DELETE FROM card_printings WHERE id = ?').run(local.id)
      }
      result.applied++
      continue
    }
    if (table.name === 'card_images') {
      if (exists('SELECT 1 FROM collection_entries WHERE image_id = ? LIMIT 1', key[0])) continue
      // A One Piece, Magic or Rush Duel image's game row points at it, so it goes first: a page
      // that holds this tombstone without the child's would otherwise fail the deferred FK check
      // at commit. The server never tombstones card_images (deleteKeys skips it); this guards
      // future jobs. A later onepiece_images tombstone for the same image then finds nothing and
      // is a no-op.
      prepared(db, 'DELETE FROM onepiece_images WHERE image_id = ?').run(key[0])
      prepared(db, 'DELETE FROM mtg_images WHERE image_id = ?').run(key[0])
      prepared(db, 'DELETE FROM rush_images WHERE image_id = ?').run(key[0])
      if (prepared(db, 'DELETE FROM card_images WHERE image_id = ?').run(key[0]).changes > 0) {
        result.applied++
        result.imagesChanged = true
      }
      continue
    }
    // An entry of a card keeps the card's Pokémon details too.
    if (
      (table.name === 'pokemon_cards' ||
        table.name === 'onepiece_cards' ||
        table.name === 'mtg_cards' ||
        table.name === 'rush_cards') &&
      owned(key[0])
    )
      continue
    // An image an entry uses keeps its Bandai id.
    if (
      (table.name === 'onepiece_images' ||
        table.name === 'mtg_images' ||
        table.name === 'rush_images') &&
      exists('SELECT 1 FROM collection_entries WHERE image_id = ? LIMIT 1', key[0])
    )
      continue
    if (table.name === 'cards') {
      const id = key[0]
      const used =
        owned(id) ||
        // a kept (flagged) printing or image still points at the card
        exists('SELECT 1 FROM card_printings WHERE card_id = ? LIMIT 1', id) ||
        exists('SELECT 1 FROM card_images WHERE card_id = ? LIMIT 1', id)
      if (used) continue
      if (prepared(db, 'DELETE FROM cards WHERE id = ?').run(id).changes > 0) {
        result.applied++
        result.cardsChanged = true
      }
      continue
    }
    const where = table.key.map((k) => `"${k}" IS ?`).join(' AND ')
    const n = prepared(db, `DELETE FROM ${table.name} WHERE ${where}`).run(...key).changes
    if (n > 0) result.applied++
  }
  return result
}

/** Rebuilds the external-content search index once cards changed. */
export function finishApply(db: SqlDb, r: ApplyResult): void {
  if (r.cardsChanged) db.exec(`INSERT INTO cards_fts(cards_fts) VALUES('rebuild')`)
}
