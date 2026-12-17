import Database from 'better-sqlite3'
import { MIGRATIONS } from '../../src/main/db/schema'
import { migrateServer, runSteps, SERVER_STEPS } from '../../workers/portal/src/migrate'
import { catalogChanges } from '../../workers/portal/src/catalogFeed'
import { userScope } from '../../workers/portal/src/scope'
import { getChecklist } from '../../src/main/repo/sets'
import { SHARED_SET_NAME, seedPokemon } from '../fixtures/pokemon'
import { seedOnePiece } from '../fixtures/onePiece'
import { seedMagic } from '../fixtures/magic'
import { seedRush } from '../fixtures/rush'

function freshDb(): Database.Database {
  const db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  return db
}

const tableNames = (db: Database.Database): string[] =>
  (
    db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view')").all() as {
      name: string
    }[]
  ).map((r) => r.name)

describe('migrateServer', () => {
  it('creates the server schema and records every step', () => {
    const db = freshDb()
    const ran = migrateServer(db)
    const names = tableNames(db)
    for (const t of ['users', 'sessions', 'collection_entries', 'cards_fts'])
      expect(names).toContain(t)
    const cols = (
      db.prepare('PRAGMA table_info(collection_entries)').all() as { name: string }[]
    ).map((c) => c.name)
    expect(cols).toEqual(expect.arrayContaining(['user_id', 'uid', 'deleted_at']))
    const done = (db.prepare('SELECT name FROM server_migrations').all() as { name: string }[]).map(
      (r) => r.name
    )
    for (let v = 1; v <= 10; v++) expect(done).toContain(`desktop-${v}`)
    expect(done).toContain('server-1')
    expect(ran).toBe(done.length)
    db.close()
  })

  it('is a no-op when run again', () => {
    const db = freshDb()
    migrateServer(db)
    const count = (): number =>
      (db.prepare('SELECT count(*) AS n FROM server_migrations').get() as { n: number }).n
    const before = count()
    expect(migrateServer(db)).toBe(0)
    expect(count()).toBe(before)
    db.close()
  })

  it('a desktop step marked server: false is skipped', () => {
    const db = freshDb()
    db.exec('CREATE TABLE server_migrations (name TEXT PRIMARY KEY)')
    runSteps(db, [{ version: 99, sql: 'CREATE TABLE nope(x)', server: false }])
    expect(tableNames(db)).not.toContain('nope')
    expect(
      db.prepare("SELECT name FROM server_migrations WHERE name = 'desktop-99'").get()
    ).toBeTruthy()
    db.close()
  })

  it('a desktop step with foreignKeysOff and no server override is refused', () => {
    const db = freshDb()
    expect(() =>
      runSteps(db, [{ version: 99, sql: 'CREATE TABLE nope(x)', foreignKeysOff: true }])
    ).toThrow(/desktop-99.*foreignKeysOff/)
    expect(tableNames(db)).not.toContain('nope')
    runSteps(db, [
      {
        version: 99,
        sql: 'CREATE TABLE nope(x)',
        foreignKeysOff: true,
        server: 'CREATE TABLE yes(x)'
      }
    ])
    expect(tableNames(db)).toContain('yes')
    db.close()
  })

  it('desktop-12 is skipped and server-2 numbers entries', () => {
    const db = freshDb()
    runSteps(db, [...MIGRATIONS.slice(0, 11), SERVER_STEPS[0]])
    db.exec(`
      INSERT INTO users (id, discord_id, username, created_at, updated_at) VALUES (1, 'd1', 'one', 'x', 'x');
      INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at)
        VALUES (1, 'Dark Magician', 'Normal Monster', 'normal', 'Spellcaster', 'desc', 'x');
      INSERT INTO card_printings (id, card_id, set_name, set_code, set_rarity) VALUES
        (7, 1, 'LOB', 'LOB-EN005', 'Ultra Rare'), (8, 1, 'SDY', 'SDY-006', 'Ultra Rare');
      INSERT INTO card_images (image_id, card_id, sort_order) VALUES (1, 1, 0);
      INSERT INTO collection_entries (id, user_id, uid, printing_id, image_id, quantity, created_at, updated_at) VALUES
        (4, 1, 'a', 7, 1, 1, 'x', 'x'), (6, 1, 'b', 8, 1, 2, 'x', 'x');
    `)
    migrateServer(db)
    const done = (db.prepare('SELECT name FROM server_migrations').all() as { name: string }[]).map(
      (r) => r.name
    )
    expect(done).toEqual(expect.arrayContaining(['desktop-12', 'server-2']))
    expect(db.prepare('SELECT id, server_seq FROM collection_entries ORDER BY id').all()).toEqual([
      { id: 4, server_seq: 4 },
      { id: 6, server_seq: 6 }
    ])
    const cols = (
      db.prepare('PRAGMA table_info(collection_entries)').all() as { name: string }[]
    ).map((c) => c.name)
    expect(cols).not.toContain('owner_id')
    expect(cols).not.toContain('dirty')
    expect(tableNames(db)).toContain('desktop_codes')
    expect(tableNames(db)).not.toContain('sync_pending')
    expect(tableNames(db)).not.toContain('cloud_accounts')
    db.close()
  })

  it('upgraded and fresh servers end with the same schema', () => {
    const schema = (db: Database.Database): unknown[] =>
      db
        .prepare(
          "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name"
        )
        .all()
    const upgraded = freshDb()
    runSteps(upgraded, [...MIGRATIONS.slice(0, 11), SERVER_STEPS[0]])
    migrateServer(upgraded)
    const fresh = freshDb()
    migrateServer(fresh)
    expect(schema(upgraded)).toEqual(schema(fresh))
    upgraded.close()
    fresh.close()
  })

  it('late desktop steps touching collection data have a server override', () => {
    const late = MIGRATIONS.filter(
      (m) => m.version >= 12 && /collection_entries|value_snapshots/.test(m.sql)
    )
    expect(late.length).toBeGreaterThan(0)
    for (const m of late) expect(m.server, `desktop-${m.version}`).not.toBeUndefined()
  })

  it('server-11 backfills price_seq', () => {
    const db = freshDb()
    runSteps(
      db,
      [...MIGRATIONS, ...SERVER_STEPS].filter((s) => !('name' in s && s.name === 'server-11'))
    )
    db.exec(
      `INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at) VALUES (1, 'C', 'M', 'n', 'W', '', '')`
    )
    for (let i = 1; i <= 3; i++) {
      db.exec(
        `INSERT INTO card_printings (id, card_id, set_name, set_code, set_rarity, language) VALUES (${i}, 1, 'S', 'X-JP00${i}', 'Common', 'ja')`
      )
      db.exec(
        `INSERT INTO intl_prices (printing_id, price, listing_count, checked_at) VALUES (${i}, ${i}, 2, 't')`
      )
    }
    migrateServer(db)
    const seqs = (
      db.prepare('SELECT price_seq AS s FROM intl_prices ORDER BY printing_id').all() as {
        s: number
      }[]
    ).map((r) => r.s)
    expect(new Set(seqs).size).toBe(3)
    expect(seqs.every((s) => s > 0)).toBe(true)
    const clock = (db.prepare('SELECT seq FROM catalog_clock').get() as { seq: number }).seq
    expect(clock).toBeGreaterThanOrEqual(Math.max(...seqs))
    db.close()
  })

  it('server-58 marks non-English Grand Master Rare prices out of date, and only those', () => {
    const db = freshDb()
    runSteps(
      db,
      [...MIGRATIONS, ...SERVER_STEPS].filter((s) => !('name' in s && s.name === 'server-58'))
    )
    db.exec(
      `INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at) VALUES (1, 'C', 'M', 'n', 'W', '', '')`
    )
    const rows: [string, string][] = [
      ['Grand Master Rare', 'ja'],
      ['Grand Master Rare', 'en'],
      ['Ultra Rare', 'ja']
    ]
    rows.forEach(([rarity, lang], i) => {
      db.exec(
        `INSERT INTO card_printings (id, card_id, set_name, set_code, set_rarity, language, variant)
         VALUES (${i + 1}, 1, 'S', 'X-${lang.toUpperCase()}00${i}', '${rarity}', '${lang}', 'Overframe')`
      )
      db.exec(
        `INSERT INTO intl_prices (printing_id, price, listing_count, checked_at)
         VALUES (${i + 1}, 35.88, 9, '2026-12-06T04:51:34.088Z')`
      )
    })
    migrateServer(db)
    expect(
      db.prepare('SELECT checked_at AS c, price AS p FROM intl_prices ORDER BY printing_id').all()
    ).toEqual([
      { c: '1970-01-01T00:00:00.000Z', p: 35.88 },
      { c: '2026-12-06T04:51:34.088Z', p: 35.88 },
      { c: '2026-12-06T04:51:34.088Z', p: 35.88 }
    ])
    db.close()
  })
})

/** A server as deployed before server-12, holding a few Yu-Gi-Oh! rows of every kind. */
function serverBefore12(): Database.Database {
  const db = freshDb()
  runSteps(db, [
    ...MIGRATIONS.filter((m) => m.version <= 18),
    ...SERVER_STEPS.filter(
      (s) =>
        ![
          'server-12',
          'server-13',
          'server-14',
          'server-16',
          'server-18',
          'server-21',
          'server-23',
          'server-26',
          'server-27',
          'server-28',
          'server-35',
          'server-40',
          'server-41',
          'server-42',
          'server-43',
          'server-44',
          'server-57'
        ].includes(s.name)
    )
  ])
  db.exec(`
    INSERT INTO users (id, discord_id, username, created_at, updated_at) VALUES (1, 'd1', 'one', 'x', 'x');
    INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at) VALUES
      (46986414, 'Dark Magician', 'Normal Monster', 'normal', 'Spellcaster', 'desc', 'x');
    INSERT INTO card_images (image_id, card_id, sort_order) VALUES (46986414, 46986414, 0);
    INSERT INTO card_printings (id, card_id, set_name, set_code, set_rarity, language) VALUES
      (7, 46986414, '${SHARED_SET_NAME}', 'LOB-EN005', 'Ultra Rare', 'en'),
      (8, 46986414, 'Vol.1', '', 'Ultra Rare', 'ja');
    INSERT INTO sets (language, set_name, set_code, list_rows) VALUES
      ('en', '${SHARED_SET_NAME}', 'LOB', NULL), ('ja', 'Vol.1', '', 40);
    INSERT INTO collection_entries (id, user_id, uid, printing_id, image_id, quantity, created_at, updated_at, server_seq)
      VALUES (4, 1, 'a', 7, 46986414, 1, 'x', 'x', 4);
    INSERT INTO value_snapshots (user_id, date, total_value, total_cards) VALUES (1, '2026-10-22', 5, 1), (1, '2026-10-23', 6, 1);
  `)
  return db
}

const rows = (db: Database.Database, sql: string): unknown[] => db.prepare(sql).all()
const clockOf = (db: Database.Database): number =>
  (db.prepare('SELECT seq FROM catalog_clock').get() as { seq: number }).seq
const pkOf = (db: Database.Database, table: string): string[] =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; pk: number }[])
    .filter((c) => c.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((c) => c.name)

describe('server-12 (game columns)', () => {
  it('marks every existing row Yu-Gi-Oh! without stamping or tombstoning anything', () => {
    const db = serverBefore12()
    const pkeys = rows(db, 'SELECT pkey FROM card_printings ORDER BY id')
    const sets = rows(db, 'SELECT language, set_name, catalog_seq FROM sets ORDER BY rowid')
    const snapshots = rows(
      db,
      'SELECT user_id, date, total_value FROM value_snapshots ORDER BY date'
    )
    const clock = clockOf(db)

    migrateServer(db)

    for (const t of [
      'cards',
      'card_images',
      'card_printings',
      'sets',
      'collection_entries',
      'value_snapshots'
    ]) {
      expect(rows(db, `SELECT DISTINCT game FROM ${t}`), t).toEqual([{ game: 'ygo' }])
    }
    expect(rows(db, 'SELECT pkey FROM card_printings ORDER BY id')).toEqual(pkeys)
    expect(rows(db, 'SELECT language, set_name, catalog_seq FROM sets ORDER BY rowid')).toEqual(
      sets
    )
    expect(
      rows(db, 'SELECT user_id, date, total_value FROM value_snapshots ORDER BY date')
    ).toEqual(snapshots)
    expect(pkOf(db, 'sets')).toEqual(['game', 'language', 'set_name'])
    expect(pkOf(db, 'value_snapshots')).toEqual(['user_id', 'game', 'date'])
    expect(clockOf(db)).toBe(clock)
    expect(rows(db, 'SELECT * FROM catalog_tombstones')).toEqual([])
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    const indexes = (
      rows(db, "SELECT name FROM sqlite_master WHERE type = 'index'") as { name: string }[]
    ).map((r) => r.name)
    for (const t of ['cards', 'card_images', 'card_printings', 'sets'])
      expect(indexes).toContain(`ix_${t}_game_seq`)
    expect(indexes).toEqual(
      expect.arrayContaining(['ix_sets_catalog_seq', 'ix_pokemon_cards_catalog_seq'])
    )
    expect(
      rows(
        db,
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'cloud_game_cursors'"
      )
    ).toEqual([])
    db.close()
  })

  it('takes Pokémon rows next to a same-named Yu-Gi-Oh! set, each stamped with a new seq', () => {
    const db = serverBefore12()
    migrateServer(db)
    const clock = clockOf(db)
    const { cardIds } = seedPokemon(db)
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    expect(
      db
        .prepare("SELECT game FROM sets WHERE language = 'en' AND set_name = ? ORDER BY game")
        .all(SHARED_SET_NAME)
    ).toEqual([{ game: 'pkm' }, { game: 'ygo' }])
    // 2 cards, 2 images, 2 pokemon_cards rows, 2 sets and 4 printings
    expect(clockOf(db)).toBe(clock + 12)
    const seq = db
      .prepare('SELECT catalog_seq AS s FROM pokemon_cards WHERE card_id = ?')
      .get(cardIds[0]) as { s: number }
    expect(seq.s).toBeGreaterThan(clock)
    db.close()
  })

  it("serves a Pokémon checklist with each card's hp from the migrated schema", () => {
    const db = freshDb()
    migrateServer(db)
    seedPokemon(db)
    const cols = (db.prepare('PRAGMA table_info(pokemon_cards)').all() as { name: string }[]).map(
      (c) => c.name
    )
    expect(cols).toContain('hp')
    const list = getChecklist(db, SHARED_SET_NAME, 'en', userScope(1, 'pkm'))
    expect(list?.cards.length).toBeGreaterThan(0)
    const stored = db.prepare('SELECT hp FROM pokemon_cards WHERE card_id = ?')
    for (const c of list!.cards)
      expect(c.hp).toBe((stored.get(c.cardId) as { hp: number | null }).hp)
    db.close()
  })

  it('tombstones record the game, and a set by its three-part key', () => {
    const db = serverBefore12()
    migrateServer(db)
    const { cardIds } = seedPokemon(db)
    db.prepare("DELETE FROM sets WHERE game = 'pkm' AND language = 'en' AND set_name = ?").run(
      SHARED_SET_NAME
    )
    db.prepare('DELETE FROM pokemon_cards WHERE card_id = ?').run(cardIds[0])
    db.prepare("DELETE FROM sets WHERE game = 'ygo' AND language = 'ja'").run()
    expect(rows(db, 'SELECT tbl, game, key FROM catalog_tombstones ORDER BY seq')).toEqual([
      { tbl: 'sets', game: 'pkm', key: JSON.stringify(['pkm', 'en', SHARED_SET_NAME]) },
      { tbl: 'pokemon_cards', game: 'pkm', key: JSON.stringify([cardIds[0]]) },
      { tbl: 'sets', game: 'ygo', key: JSON.stringify(['ygo', 'ja', 'Vol.1']) }
    ])
    expect(rows(db, "SELECT set_name FROM sets WHERE language = 'en'")).toEqual([
      { set_name: SHARED_SET_NAME }
    ])
    db.close()
  })

  it('a changed key tombstones the old key with its game', () => {
    const db = serverBefore12()
    migrateServer(db)
    const { printingIds } = seedPokemon(db)
    const { pkey } = db
      .prepare('SELECT pkey FROM card_printings WHERE id = ?')
      .get(printingIds[0]) as { pkey: string }
    db.prepare("UPDATE card_printings SET set_code = 'PAL 046/193' WHERE id = ?").run(
      printingIds[0]
    )
    db.prepare("UPDATE sets SET set_name = 'Renamed' WHERE game = 'pkm' AND language = 'ja'").run()
    expect(rows(db, 'SELECT tbl, game, key FROM catalog_tombstones ORDER BY seq')).toEqual([
      { tbl: 'card_printings', game: 'pkm', key: JSON.stringify([pkey]) },
      { tbl: 'sets', game: 'pkm', key: JSON.stringify(['pkm', 'ja', 'クレイバースト']) }
    ])
    db.close()
  })
})

describe('server-13 (pokemon_cards image_url and local_name)', () => {
  const cols = (db: Database.Database): string[] =>
    (db.prepare('PRAGMA table_info(pokemon_cards)').all() as { name: string }[]).map((c) => c.name)

  it('a fresh server and one upgraded from server-12 both end with both columns', () => {
    const fresh = freshDb()
    migrateServer(fresh)
    const old = freshDb()
    runSteps(old, [
      ...MIGRATIONS,
      ...SERVER_STEPS.filter(
        (s) =>
          ![
            'server-13',
            'server-16',
            'server-18',
            'server-21',
            'server-23',
            'server-28',
            'server-40',
            'server-44',
            'server-57'
          ].includes(s.name)
      )
    ])
    expect(cols(old)).not.toContain('image_url')
    seedPokemon(old)
    migrateServer(old)
    for (const db of [fresh, old])
      expect(cols(db)).toEqual(expect.arrayContaining(['image_url', 'local_name']))
    expect(rows(old, 'SELECT image_url, local_name FROM pokemon_cards')).toEqual([
      { image_url: null, local_name: null },
      { image_url: null, local_name: null }
    ])
    fresh.close()
    old.close()
  })

  it('a change to image_url alone raises the row catalog_seq', () => {
    const db = freshDb()
    migrateServer(db)
    const { cardIds } = seedPokemon(db)
    const seqOf = (): number =>
      (
        db
          .prepare('SELECT catalog_seq AS s FROM pokemon_cards WHERE card_id = ?')
          .get(cardIds[0]) as { s: number }
      ).s
    const before = seqOf()
    db.prepare("UPDATE pokemon_cards SET image_url = 'x' WHERE card_id = ?").run(cardIds[0])
    const mid = seqOf()
    expect(mid).toBeGreaterThan(before)
    db.prepare("UPDATE pokemon_cards SET local_name = 'y' WHERE card_id = ?").run(cardIds[0])
    expect(seqOf()).toBeGreaterThan(mid)
    db.close()
  })

  it('deleting a row writes a tombstone for game pkm', () => {
    const db = freshDb()
    migrateServer(db)
    const { cardIds } = seedPokemon(db)
    db.prepare('DELETE FROM pokemon_cards WHERE card_id = ?').run(cardIds[0])
    expect(rows(db, 'SELECT tbl, game, key FROM catalog_tombstones')).toEqual([
      { tbl: 'pokemon_cards', game: 'pkm', key: JSON.stringify([cardIds[0]]) }
    ])
    db.close()
  })
})

describe('server-16 (pokemon_cards art_twin_id)', () => {
  const cols = (db: Database.Database): string[] =>
    (db.prepare('PRAGMA table_info(pokemon_cards)').all() as { name: string }[]).map((c) => c.name)

  it('a fresh server and an upgraded one both have the column, and old rows keep null', () => {
    const fresh = freshDb()
    migrateServer(fresh)
    const old = freshDb()
    runSteps(old, [
      ...MIGRATIONS,
      ...SERVER_STEPS.filter(
        (s) =>
          ![
            'server-16',
            'server-18',
            'server-21',
            'server-23',
            'server-28',
            'server-40',
            'server-44',
            'server-57'
          ].includes(s.name)
      )
    ])
    expect(cols(old)).not.toContain('art_twin_id')
    seedPokemon(old)
    migrateServer(old)
    for (const db of [fresh, old]) expect(cols(db)).toContain('art_twin_id')
    expect(rows(old, 'SELECT DISTINCT art_twin_id FROM pokemon_cards')).toEqual([
      { art_twin_id: null }
    ])
    fresh.close()
    old.close()
  })

  it('a change to art_twin_id alone raises the row catalog_seq', () => {
    const db = freshDb()
    migrateServer(db)
    const { cardIds } = seedPokemon(db)
    const seqOf = (): number =>
      (
        db
          .prepare('SELECT catalog_seq AS s FROM pokemon_cards WHERE card_id = ?')
          .get(cardIds[0]) as { s: number }
      ).s
    const before = seqOf()
    db.prepare('UPDATE pokemon_cards SET art_twin_id = ? WHERE card_id = ?').run(
      cardIds[1],
      cardIds[0]
    )
    expect(seqOf()).toBeGreaterThan(before)
    db.close()
  })
})

describe('server-18 (pokemon_cards traditional_twin_id)', () => {
  const cols = (db: Database.Database): string[] =>
    (db.prepare('PRAGMA table_info(pokemon_cards)').all() as { name: string }[]).map((c) => c.name)

  it('a fresh server and an upgraded one both have the column, and old rows keep null', () => {
    const fresh = freshDb()
    migrateServer(fresh)
    const old = freshDb()
    runSteps(old, [
      ...MIGRATIONS,
      ...SERVER_STEPS.filter(
        (s) =>
          s.name !== 'server-18' &&
          s.name !== 'server-40' &&
          s.name !== 'server-44' &&
          s.name !== 'server-57'
      )
    ])
    expect(cols(old)).not.toContain('traditional_twin_id')
    seedPokemon(old)
    migrateServer(old)
    for (const db of [fresh, old]) expect(cols(db)).toContain('traditional_twin_id')
    expect(rows(old, 'SELECT DISTINCT traditional_twin_id FROM pokemon_cards')).toEqual([
      { traditional_twin_id: null }
    ])
    fresh.close()
    old.close()
  })

  it('a change to either link alone raises the row catalog_seq', () => {
    const db = freshDb()
    migrateServer(db)
    const { cardIds } = seedPokemon(db)
    const seqOf = (): number =>
      (
        db
          .prepare('SELECT catalog_seq AS s FROM pokemon_cards WHERE card_id = ?')
          .get(cardIds[0]) as { s: number }
      ).s
    const first = seqOf()
    db.prepare('UPDATE pokemon_cards SET traditional_twin_id = ? WHERE card_id = ?').run(
      cardIds[1],
      cardIds[0]
    )
    const second = seqOf()
    expect(second).toBeGreaterThan(first)
    db.prepare('UPDATE pokemon_cards SET art_twin_id = ? WHERE card_id = ?').run(
      cardIds[1],
      cardIds[0]
    )
    expect(seqOf()).toBeGreaterThan(second)
    db.close()
  })
})

describe('server-40 (pokemon_cards dex_no / dex_extra)', () => {
  const cols = (db: Database.Database): string[] =>
    (db.prepare('PRAGMA table_info(pokemon_cards)').all() as { name: string }[]).map((c) => c.name)

  it('a fresh server and an upgraded one both have the columns, and old rows keep null', () => {
    const fresh = freshDb()
    migrateServer(fresh)
    const old = freshDb()
    runSteps(old, [
      ...MIGRATIONS.filter((m) => m.version <= 41),
      ...SERVER_STEPS.filter(
        (s) =>
          s.name !== 'server-40' &&
          s.name !== 'server-42' &&
          s.name !== 'server-43' &&
          s.name !== 'server-44' &&
          s.name !== 'server-57'
      )
    ])
    expect(cols(old)).not.toContain('dex_no')
    seedPokemon(old)
    migrateServer(old)
    for (const db of [fresh, old]) {
      expect(cols(db)).toContain('dex_no')
      expect(cols(db)).toContain('dex_extra')
    }
    expect(rows(old, 'SELECT DISTINCT dex_no, dex_extra FROM pokemon_cards')).toEqual([
      { dex_no: null, dex_extra: null }
    ])
    fresh.close()
    old.close()
  })

  it('a change to either column alone raises the row catalog_seq', () => {
    const db = freshDb()
    migrateServer(db)
    const { cardIds } = seedPokemon(db)
    const seqOf = (): number =>
      (
        db
          .prepare('SELECT catalog_seq AS s FROM pokemon_cards WHERE card_id = ?')
          .get(cardIds[0]) as { s: number }
      ).s
    const first = seqOf()
    db.prepare('UPDATE pokemon_cards SET dex_no = ? WHERE card_id = ?').run(643, cardIds[0])
    const second = seqOf()
    expect(second).toBeGreaterThan(first)
    db.prepare('UPDATE pokemon_cards SET dex_extra = ? WHERE card_id = ?').run('644', cardIds[0])
    expect(seqOf()).toBeGreaterThan(second)
    db.close()
  })
})

describe('server-14 (pokemon_set_art in the change feed)', () => {
  const art = (db: Database.Database, order: number, key: string): void => {
    db.prepare(
      "INSERT INTO pokemon_set_art (language, set_name, kind, sort_order, image_url, image_key) VALUES ('en', 'Paldea Evolved', 'pack', ?, ?, ?)"
    ).run(order, `https://archives.bulbagarden.net/media/upload/${key}.png`, key)
  }

  it('a fresh server and one upgraded from server-13 both feed new rows to Pokémon only', () => {
    const fresh = freshDb()
    migrateServer(fresh)
    const old = freshDb()
    runSteps(old, [
      ...MIGRATIONS.filter((m) => m.version <= 22),
      ...SERVER_STEPS.filter(
        (s) =>
          s.name !== 'server-14' &&
          s.name !== 'server-35' &&
          s.name !== 'server-40' &&
          s.name !== 'server-42' &&
          s.name !== 'server-43' &&
          s.name !== 'server-44' &&
          s.name !== 'server-57'
      )
    ])
    migrateServer(old)
    for (const db of [fresh, old]) {
      art(db, 0, 'bp-a')
      art(db, 1, 'bp-b')
      const pkm = catalogChanges(db, 0, 100, undefined, 'pkm').changes.filter(
        (c) => c.table === 'pokemon_set_art'
      )
      expect(pkm.map((c) => 'row' in c && c.row.image_key)).toEqual(['bp-a', 'bp-b'])
      const ygo = catalogChanges(db, 0, 100, undefined, 'ygo').changes
      expect(ygo.some((c) => c.table === 'pokemon_set_art')).toBe(false)
      const legacy = catalogChanges(db, 0, 100).changes
      expect(legacy.some((c) => c.table === 'pokemon_set_art')).toBe(false)
    }
    fresh.close()
    old.close()
  })

  it('a change bumps catalog_seq and a delete tombstones the full key for game pkm', () => {
    const db = freshDb()
    migrateServer(db)
    art(db, 0, 'bp-a')
    const seq = (): number =>
      (db.prepare('SELECT catalog_seq AS s FROM pokemon_set_art').get() as { s: number }).s
    const before = seq()
    db.prepare("UPDATE pokemon_set_art SET image_key = 'bp-c'").run()
    expect(seq()).toBeGreaterThan(before)
    const since = seq()
    db.prepare('DELETE FROM pokemon_set_art').run()
    const key = ['en', 'Paldea Evolved', 'pack', 0]
    expect(rows(db, 'SELECT tbl, game, key FROM catalog_tombstones')).toEqual([
      { tbl: 'pokemon_set_art', game: 'pkm', key: JSON.stringify(key) }
    ])
    expect(catalogChanges(db, since, 100, ['pokemon_set_art'], 'pkm').changes).toEqual([
      expect.objectContaining({ table: 'pokemon_set_art', deleted: key })
    ])
    db.close()
  })
})

describe('server-28 (sets series)', () => {
  const cols = (db: Database.Database): string[] =>
    (db.prepare('PRAGMA table_info(sets)').all() as { name: string }[]).map((c) => c.name)

  it('a fresh server and an upgraded one both have the column, and old rows keep null', () => {
    const fresh = freshDb()
    migrateServer(fresh)
    const old = freshDb()
    runSteps(old, [...MIGRATIONS, ...SERVER_STEPS.filter((s) => s.name !== 'server-28')])
    expect(cols(old)).not.toContain('series')
    seedPokemon(old)
    migrateServer(old)
    for (const db of [fresh, old]) expect(cols(db)).toContain('series')
    expect(rows(old, "SELECT DISTINCT series FROM sets WHERE game = 'pkm'")).toEqual([
      { series: null }
    ])
    fresh.close()
    old.close()
  })

  it('a change to series alone raises the row catalog_seq, and the Pokémon feed carries it', () => {
    const db = freshDb()
    migrateServer(db)
    seedPokemon(db)
    const seqOf = (): number =>
      (
        db.prepare("SELECT max(catalog_seq) AS s FROM sets WHERE game = 'pkm'").get() as {
          s: number
        }
      ).s
    const before = seqOf()
    db.prepare("UPDATE sets SET series = 'Scarlet & Violet' WHERE game = 'pkm'").run()
    expect(seqOf()).toBeGreaterThan(before)
    const sets = catalogChanges(db, before, 100, ['sets'], 'pkm').changes
    expect(sets.length).toBeGreaterThan(0)
    for (const c of sets)
      expect(c).toMatchObject({ table: 'sets', row: { series: 'Scarlet & Violet' } })
    // The legacy feed's frozen columns leave it out.
    for (const c of catalogChanges(db, 0, 100, ['sets']).changes) {
      expect('row' in c && 'series' in c.row).toBe(false)
    }
    db.close()
  })
})

describe('server-30 (sign-ins)', () => {
  it('server-30 backfills sign-ins from discord_id', () => {
    const db = freshDb()
    runSteps(db, [
      ...MIGRATIONS,
      ...SERVER_STEPS.filter((s) => s.name !== 'server-30' && s.name !== 'server-34')
    ])
    const add = db.prepare(
      "INSERT INTO users (discord_id, username, created_at, updated_at) VALUES (?, ?, '2026-10-01T00:00:00.000Z', 'x')"
    )
    const annId = Number(add.run('123', 'ann').lastInsertRowid)
    const appleId = Number(add.run('apple:abc', 'duelist-k3m8qpza').lastInsertRowid)
    migrateServer(db)
    expect(
      db
        .prepare('SELECT provider, subject, user_id, created_at FROM sign_ins ORDER BY user_id')
        .all()
    ).toEqual([
      {
        provider: 'discord',
        subject: '123',
        user_id: annId,
        created_at: '2026-10-01T00:00:00.000Z'
      },
      {
        provider: 'apple',
        subject: 'abc',
        user_id: appleId,
        created_at: '2026-10-01T00:00:00.000Z'
      }
    ])
    expect(
      db.prepare('SELECT id, username_chosen, link_hint, closed_at FROM users ORDER BY id').all()
    ).toEqual([
      { id: annId, username_chosen: 1, link_hint: 0, closed_at: null },
      { id: appleId, username_chosen: 0, link_hint: 0, closed_at: null }
    ])
    db.close()
  })
})

describe('server-34 (email sign-in)', () => {
  it('server-34 adds email columns and tables', () => {
    const db = freshDb()
    runSteps(db, [...MIGRATIONS, ...SERVER_STEPS.filter((s) => s.name !== 'server-34')])
    const now = '2026-11-02T12:00:00.000Z'
    const uid = Number(
      db
        .prepare(
          'INSERT INTO users (discord_id, username, created_at, updated_at) VALUES (?, ?, ?, ?)'
        )
        .run('d1', 'ann', now, now).lastInsertRowid
    )
    db.prepare(
      'INSERT INTO sign_ins (provider, subject, user_id, created_at) VALUES (?, ?, ?, ?)'
    ).run('discord', 'd2', uid, now)
    migrateServer(db)
    const cols = (db.prepare('PRAGMA table_info(sign_ins)').all() as { name: string }[]).map(
      (c) => c.name
    )
    expect(cols).toEqual(expect.arrayContaining(['email', 'password_hash']))
    expect(tableNames(db)).toEqual(
      expect.arrayContaining(['email_flows', 'provider_claims', 'auth_limits'])
    )
    const rows = db.prepare('SELECT email, password_hash FROM sign_ins').all() as {
      email: unknown
      password_hash: unknown
    }[]
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) expect(r).toEqual({ email: null, password_hash: null })
  })
})

describe('server-35 feeds onepiece_cards', () => {
  it('stamps the rows and tombstones deletes for game op', () => {
    const db = freshDb()
    migrateServer(db)
    seedOnePiece(db)
    for (const t of ['onepiece_cards', 'onepiece_images']) {
      const stamps = db.prepare(`SELECT catalog_seq AS s FROM ${t}`).all() as { s: number }[]
      expect(stamps.length, t).toBeGreaterThan(0)
      for (const r of stamps) expect(r.s, t).toBeGreaterThan(0)
    }
    db.prepare('DELETE FROM onepiece_images').run()
    db.prepare('DELETE FROM onepiece_cards').run()
    expect(
      (
        db.prepare('SELECT tbl, game FROM catalog_tombstones ORDER BY seq').all() as {
          tbl: string
          game: string
        }[]
      ).filter((r) => r.tbl.startsWith('onepiece_'))
    ).toEqual([
      { tbl: 'onepiece_images', game: 'op' },
      { tbl: 'onepiece_images', game: 'op' },
      { tbl: 'onepiece_cards', game: 'op' }
    ])
    db.close()
  })
})

describe('server-42 feeds mtg_cards', () => {
  it('stamps the rows and tombstones deletes for game mtg', () => {
    const db = freshDb()
    migrateServer(db)
    seedMagic(db)
    for (const t of ['mtg_cards', 'mtg_images']) {
      const stamps = db.prepare(`SELECT catalog_seq AS s FROM ${t}`).all() as { s: number }[]
      expect(stamps.length, t).toBeGreaterThan(0)
      for (const r of stamps) expect(r.s, t).toBeGreaterThan(0)
    }
    db.prepare('DELETE FROM mtg_images').run()
    db.prepare('DELETE FROM mtg_cards').run()
    expect(
      (
        db.prepare('SELECT tbl, game FROM catalog_tombstones ORDER BY seq').all() as {
          tbl: string
          game: string
        }[]
      ).filter((r) => r.tbl.startsWith('mtg_'))
    ).toEqual([
      { tbl: 'mtg_images', game: 'mtg' },
      { tbl: 'mtg_images', game: 'mtg' },
      { tbl: 'mtg_cards', game: 'mtg' }
    ])
    expect(
      (
        db.prepare('SELECT name FROM server_migrations ORDER BY rowid DESC LIMIT 1').get() as {
          name: string
        }
      ).name
    ).toBe('server-59')
    db.close()
  })
})

describe('server-57 feeds rush_cards', () => {
  it('a rush_cards write marks the Rush rollup changed, not another game', () => {
    const db = freshDb()
    migrateServer(db)
    const { cardIds } = seedRush(db)
    const changed = (): string[] =>
      (
        db.prepare('SELECT game FROM catalog_rollup_changes ORDER BY game').all() as {
          game: string
        }[]
      ).map((r) => r.game)
    expect(changed()).toContain('rush')
    db.prepare('DELETE FROM catalog_rollup_changes').run()
    db.prepare('UPDATE rush_cards SET effect = ? WHERE card_id = ?').run('x', cardIds[0])
    expect(changed()).toEqual([]) // game text no rollup reads
    db.prepare('UPDATE rush_cards SET level = 8 WHERE card_id = ?').run(cardIds[0])
    expect(changed()).toEqual(['rush'])
    // The LEGEND and MAXIMUM filter values read these two columns, so each alone marks it.
    db.prepare('DELETE FROM catalog_rollup_changes').run()
    db.prepare('UPDATE rush_cards SET legend = 1 WHERE card_id = ?').run(cardIds[0])
    expect(changed()).toEqual(['rush'])
    db.prepare('DELETE FROM catalog_rollup_changes').run()
    db.prepare('UPDATE rush_cards SET maximum_atk = 4000 WHERE card_id = ?').run(cardIds[0])
    expect(changed()).toEqual(['rush'])
    db.close()
  })

  it('stamps the rows and tombstones deletes for game rush', () => {
    const db = freshDb()
    migrateServer(db)
    seedRush(db)
    for (const t of ['rush_cards', 'rush_images']) {
      const stamps = db.prepare(`SELECT catalog_seq AS s FROM ${t}`).all() as { s: number }[]
      expect(stamps.length, t).toBeGreaterThan(0)
      for (const r of stamps) expect(r.s, t).toBeGreaterThan(0)
    }
    db.prepare('DELETE FROM rush_images').run()
    db.prepare('DELETE FROM rush_cards').run()
    expect(
      (
        db.prepare('SELECT tbl, game FROM catalog_tombstones ORDER BY seq').all() as {
          tbl: string
          game: string
        }[]
      ).filter((r) => r.tbl.startsWith('rush_'))
    ).toEqual([
      { tbl: 'rush_images', game: 'rush' },
      { tbl: 'rush_images', game: 'rush' },
      { tbl: 'rush_cards', game: 'rush' }
    ])
    expect(
      (
        db.prepare('SELECT name FROM server_migrations ORDER BY rowid DESC LIMIT 1').get() as {
          name: string
        }
      ).name
    ).toBe('server-59')
    db.close()
  })
})

describe('server-43 (mtg language and face columns)', () => {
  const cols = (db: Database.Database, t: string): string[] =>
    (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name)

  it('an upgraded server keeps its rows and gains the columns', () => {
    const old = freshDb()
    runSteps(old, [
      ...MIGRATIONS.filter((m) => m.version <= 44),
      ...SERVER_STEPS.filter((s) => s.name !== 'server-43' && s.name !== 'server-57')
    ])
    expect(cols(old, 'mtg_cards')).not.toContain('lang')
    seedMagic(old)
    migrateServer(old)
    expect(cols(old, 'mtg_cards')).toEqual(
      expect.arrayContaining(['lang', 'local_name', 'local_name_search'])
    )
    expect(cols(old, 'mtg_images')).toEqual(expect.arrayContaining(['back_image_id', 'art_from']))
    expect(rows(old, 'SELECT DISTINCT lang, local_name FROM mtg_cards')).toEqual([
      { lang: 'en', local_name: null }
    ])
    old.close()
  })

  it('a change to a new column alone raises the row catalog_seq', () => {
    const db = freshDb()
    migrateServer(db)
    const { cardIds, imageIds } = seedMagic(db)
    const seqOf = (t: string, k: string, id: number): number =>
      (db.prepare(`SELECT catalog_seq AS s FROM ${t} WHERE ${k} = ?`).get(id) as { s: number }).s
    let last = seqOf('mtg_cards', 'card_id', cardIds[0])
    db.prepare('UPDATE mtg_cards SET local_name = ? WHERE card_id = ?').run('Ange', cardIds[0])
    expect(seqOf('mtg_cards', 'card_id', cardIds[0])).toBeGreaterThan(last)
    last = seqOf('mtg_cards', 'card_id', cardIds[0])
    db.prepare('UPDATE mtg_cards SET local_name_search = ? WHERE card_id = ?').run(
      'ange',
      cardIds[0]
    )
    expect(seqOf('mtg_cards', 'card_id', cardIds[0])).toBeGreaterThan(last)
    last = seqOf('mtg_images', 'image_id', imageIds[0])
    db.prepare('UPDATE mtg_images SET back_image_id = ? WHERE image_id = ?').run(
      imageIds[1],
      imageIds[0]
    )
    expect(seqOf('mtg_images', 'image_id', imageIds[0])).toBeGreaterThan(last)
    last = seqOf('mtg_images', 'image_id', imageIds[0])
    db.prepare('UPDATE mtg_images SET art_from = ? WHERE image_id = ?').run('en', imageIds[0])
    expect(seqOf('mtg_images', 'image_id', imageIds[0])).toBeGreaterThan(last)
    db.close()
  })
})

describe('server-52 (seat cap)', () => {
  it('makes the seat tables, the waitlist with its own queue time, and a cap of 100', () => {
    const db = freshDb()
    migrateServer(db)
    const cols = (t: string): string[] =>
      (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name)
    expect(cols('waitlist')).toEqual(['id', 'email', 'created_at', 'queued_at', 'invited_at'])
    expect(cols('seat_invites')).toEqual(
      expect.arrayContaining(['token_hash', 'waitlist_id', 'email', 'used_at', 'used_by'])
    )
    expect(db.prepare('SELECT cap FROM seat_settings').get()).toEqual({ cap: 100 })
    db.close()
  })
})

describe('server-54 (user reports)', () => {
  it('keeps a report when the reporter goes and drops it with the reported account', () => {
    const db = freshDb()
    migrateServer(db)
    db.pragma('foreign_keys = ON')
    const add = (d: string, u: string): number =>
      Number(
        db
          .prepare(
            "INSERT INTO users (discord_id, username, created_at, updated_at) VALUES (?, ?, 'x', 'x')"
          )
          .run(d, u).lastInsertRowid
      )
    const a = add('1', 'a')
    const b = add('2', 'b')
    const c = add('3', 'c')
    const report = db.prepare(
      `INSERT INTO user_reports (reporter_id, reporter_name, reported_id, reported_name, reason, created_at)
        VALUES (?, '', ?, '', 'other', 'x')`
    )
    report.run(a, b)
    report.run(a, c)
    db.prepare('DELETE FROM users WHERE id = ?').run(a)
    db.prepare('DELETE FROM users WHERE id = ?').run(c)
    expect(db.prepare('SELECT reporter_id, reported_id FROM user_reports').all()).toEqual([
      { reporter_id: null, reported_id: b }
    ])
    db.close()
  })
})

describe('server-59 (folders)', () => {
  it('makes folders and folder_items and adds folder_uid to graded_copies', () => {
    const db = freshDb()
    migrateServer(db)
    const cols = (t: string): string[] =>
      (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name)
    expect(cols('folders')).toEqual(
      expect.arrayContaining(['user_id', 'uid', 'game', 'name', 'sort_order', 'deleted_at', 'seq'])
    )
    expect(cols('folder_items')).toEqual(
      expect.arrayContaining(['user_id', 'folder_uid', 'pkey', 'image_id', 'quantity', 'seq'])
    )
    expect(cols('graded_copies')).toContain('folder_uid')
    expect(
      (db.prepare('SELECT name FROM server_migrations').all() as { name: string }[]).map(
        (r) => r.name
      )
    ).toContain('server-59')
    db.close()
  })
})
