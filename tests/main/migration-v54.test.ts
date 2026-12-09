import Database from 'better-sqlite3'
import { applyChanges } from '../../src/main/catalog/apply'
import { migrate } from '../../src/main/db/database'
import { getMeta, setMeta } from '../../src/main/db/meta'
import { PHONE_TABLES } from '../../src/shared/catalogFeed'
import { CATALOG_TABLES } from '../../src/shared/catalogTables'
import { rushId } from '../../src/shared/games'
import { catalogChanges } from '../../workers/portal/src/catalogFeed'
import { migrateServer } from '../../workers/portal/src/migrate'
import { seedMagic } from '../fixtures/magic'
import { seedRush } from '../fixtures/rush'
import { databaseAt } from './helpers'

const names = (db: Database.Database, type: string): string[] =>
  (db.prepare('SELECT name FROM sqlite_master WHERE type = ?').all(type) as { name: string }[]).map(
    (r) => r.name
  )

describe('migration V54 (rush_cards and rush_images)', () => {
  it('creates both tables, keeps every pkey, and takes the Rush fixture', () => {
    const old = databaseAt(53)
    seedMagic(old)
    const before = old.prepare('SELECT pkey FROM card_printings ORDER BY id').all()
    expect(before.length).toBeGreaterThan(0)
    expect(names(old, 'table')).not.toContain('rush_cards')
    migrate(old)

    expect(old.pragma('user_version', { simple: true })).toBe(54)
    expect(names(old, 'table')).toEqual(expect.arrayContaining(['rush_cards', 'rush_images']))
    expect(old.prepare('SELECT pkey FROM card_printings ORDER BY id').all()).toEqual(before)

    const { printingIds, cardIds, imageIds } = seedRush(old)
    expect(cardIds).toEqual([rushId(1001)])
    expect(imageIds).toEqual([rushId(2001), rushId(2002)])
    expect(printingIds).toHaveLength(3)
    expect(
      old
        .prepare(
          `SELECT set_code, set_rarity, language FROM card_printings WHERE game = 'rush'
           ORDER BY id`
        )
        .all()
    ).toEqual([
      { set_code: 'RD/KP01-JP023', set_rarity: 'Rush Rare', language: 'ja' },
      { set_code: 'RD/KP01-JP023', set_rarity: 'Over Rush Rare', language: 'ja' },
      { set_code: 'RD/MRP1-JP009', set_rarity: 'Secret Rare', language: 'ja' }
    ])
    expect(old.prepare("SELECT COUNT(*) AS n FROM sets WHERE game = 'rush'").get()).toEqual({
      n: 2
    })
    expect(old.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    old.close()
  })

  it('writing rush_cards drops the Rush rollups it feeds, not other games or unread ones', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    migrate(db)
    const { cardIds } = seedRush(db)
    expect(names(db, 'trigger')).toContain('rollup_rush_cards_update')
    const rollups = (): number =>
      (db.prepare('SELECT count(*) AS n FROM catalog_rollups').get() as { n: number }).n
    const put = db.prepare('INSERT INTO catalog_rollups (key, value, game) VALUES (?, ?, ?)')
    const reset = (): void => {
      db.prepare('DELETE FROM catalog_rollups').run()
      put.run('rush', 'v', 'rush')
      put.run('mtg', 'v', 'mtg')
    }
    reset()
    db.prepare('UPDATE rush_cards SET effect = ? WHERE card_id = ?').run('x', cardIds[0])
    expect(rollups()).toBe(2) // game text no rollup reads
    db.prepare('UPDATE rush_cards SET level = 8 WHERE card_id = ?').run(cardIds[0])
    expect(db.prepare('SELECT key FROM catalog_rollups').all()).toEqual([{ key: 'mtg' }])
    // The LEGEND and MAXIMUM filter values read these two columns, so each alone drops the rollup.
    reset()
    db.prepare('UPDATE rush_cards SET legend = 1 WHERE card_id = ?').run(cardIds[0])
    expect(db.prepare('SELECT key FROM catalog_rollups').all()).toEqual([{ key: 'mtg' }])
    reset()
    db.prepare('UPDATE rush_cards SET maximum_atk = 4000 WHERE card_id = ?').run(cardIds[0])
    expect(db.prepare('SELECT key FROM catalog_rollups').all()).toEqual([{ key: 'mtg' }])
    db.close()
  })

  it('the phone downloads the Rush tables and the feed serves them to Rush only', () => {
    expect(PHONE_TABLES).toEqual(expect.arrayContaining(['rush_cards', 'rush_images']))
    for (const t of CATALOG_TABLES.filter((x) => x.name.startsWith('rush_')))
      expect(t.games).toEqual(['rush'])
  })

  it('stores the Rush cursor keys', () => {
    const db = new Database(':memory:')
    migrate(db)
    setMeta(db, 'catalog_cursor:rush', '12')
    setMeta(db, 'catalog_staging_cursor:rush', '13')
    expect(getMeta(db, 'catalog_cursor:rush')).toBe('12')
    expect(getMeta(db, 'catalog_staging_cursor:rush')).toBe('13')
    db.close()
  })

  it('Rush rows flow from the server feed into a client', () => {
    const server = new Database(':memory:')
    migrateServer(server)
    const { cardIds, imageIds, printingIds } = seedRush(server)
    const feed = catalogChanges(server, 0, 100, undefined, 'rush').changes
    expect(feed.filter((c) => c.table === 'rush_cards')).toHaveLength(1)
    expect(feed.filter((c) => c.table === 'rush_images')).toHaveLength(2)
    expect(feed.filter((c) => c.table === 'card_printings')).toHaveLength(printingIds.length)
    server.close()

    const client = new Database(':memory:')
    client.pragma('foreign_keys = ON')
    migrate(client)
    client.transaction(() => {
      applyChanges(client, feed)
    })()
    expect(client.prepare('SELECT card_id, level, atk, types FROM rush_cards').all()).toEqual([
      { card_id: cardIds[0], level: 7, atk: 2400, types: '["Spellcaster","Effect"]' }
    ])
    expect(
      (
        client.prepare('SELECT image_id FROM rush_images ORDER BY image_id').all() as {
          image_id: number
        }[]
      ).map((r) => r.image_id)
    ).toEqual(imageIds)
    expect(client.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    client.close()
  })
})
