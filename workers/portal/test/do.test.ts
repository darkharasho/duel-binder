import { env } from 'cloudflare:workers'
import { runInDurableObject } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { doSql } from '../src/doSql'
import type { SqlDb } from '../../../src/main/db/sql'
import { searchCards } from '../../../src/main/repo/cards'
import { countCandidates, priceCandidates } from '../../../src/main/prices/candidates'
import { requestPrices } from '../src/priceRequests'
import { assignSweep, refreshSweepQueue } from '../src/sweep'
import { assignPokemonSweep, refreshPokemonQueue } from '../src/pokemonSweep'
import { readRollup, storeRollup } from '../../../src/main/repo/rollup'
import { listSetNames, listSetsFast } from '../../../src/main/repo/sets'
import { browseCards, browseFacetsFast } from '../../../src/main/repo/browse'
import { addEntry, listEntries } from '../../../src/main/repo/collection'
import { userScope } from '../src/scope'
import { GAME_SET_INDEX } from '../src/catalogLoad'
import { settleAllRollups } from '../src/rollups'

/** Run `fn` against a fresh, migrated Store's SQLite through the doSql adapter. */
function inStore<R>(name: string, fn: (db: SqlDb) => R): Promise<R> {
  const stub = env.STORE.get(env.STORE.idFromName(name))
  return runInDurableObject(stub, (_instance, state) => fn(doSql(state.storage)))
}

const insertCard = (db: SqlDb, id: number, name: string): void => {
  db.prepare(
    `INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at)
     VALUES (?, ?, 'Normal Monster', 'normal', 'Dragon', '', '2026-10-24')`
  ).run(id, name)
}

describe('Store Durable Object SQLite', () => {
  it('all desktop + server migrations apply on DO SQLite', async () => {
    const names = await inStore('migrations', (db) =>
      (db.prepare('SELECT name FROM server_migrations').all() as { name: string }[]).map(
        (r) => r.name
      )
    )
    expect(names).toContain('desktop-10')
    expect(names).toContain('desktop-12')
    expect(names).toContain('server-1')
    expect(names).toContain('server-2')
    expect(names).toContain('server-55')
    expect(names).toContain('server-56')
    expect(names).toContain('server-58')
  })

  it('scan trace ids count up (AUTOINCREMENT) on DO SQLite', async () => {
    const ids = await inStore('trace-ids', (db) => {
      const add = db.prepare(
        "INSERT INTO scan_traces (game, session, created_at) VALUES ('ygo', 's', 'now')"
      )
      const first = Number(add.run().lastInsertRowid)
      db.prepare('DELETE FROM scan_traces WHERE id = ?').run(first)
      return [first, Number(add.run().lastInsertRowid)]
    })
    expect(ids[1]).toBeGreaterThan(ids[0]!)
  })

  it('FTS5 works', async () => {
    const hits = await inStore('fts', (db) => {
      insertCard(db, 89631139, 'Blue-Eyes White Dragon')
      db.exec("INSERT INTO cards_fts(cards_fts) VALUES('rebuild')")
      return searchCards(db, 'blue')
    })
    expect(hits.map((h) => h.id)).toContain(89631139)
  })

  it('a misspelt name returns nearMiss rows through DO SQLite vocab', async () => {
    const rows = await inStore('near-miss', (db) => {
      insertCard(db, 89631139, 'Blue-Eyes White Dragon')
      db.exec("INSERT INTO cards_fts(cards_fts) VALUES('rebuild')")
      return searchCards(db, 'blue-eyse white dragon', 20, userScope(1, 'ygo'))
    })
    expect(rows.map((r) => [r.id, r.nearMiss])).toEqual([[89631139, 'blue eyes white dragon']])
  })

  it('version rows for terms and field words', async () => {
    const rows = await inStore('versions', (db) => {
      insertCard(db, 89631139, 'Blue-Eyes White Dragon')
      db.exec("INSERT INTO cards_fts(cards_fts) VALUES('rebuild')")
      const printing = db.prepare(
        `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, language) VALUES (89631139, ?, ?, ?, 'en')`
      )
      printing.run('Legend of Blue Eyes White Dragon', 'LOB-001', 'Ultra Rare')
      printing.run('Starter Deck: Kaiba', 'SDK-001', 'Rare')
      const set = db.prepare(
        "INSERT INTO sets (game, language, set_name, set_code) VALUES ('ygo', 'en', ?, ?)"
      )
      set.run('Legend of Blue Eyes White Dragon', 'LOB')
      set.run('Starter Deck: Kaiba', 'SDK')
      db.prepare(
        `INSERT INTO search_terms (game, phrase, phrase_key, kind, target_kind, target, status, source, created_at)
         VALUES ('ygo', 'bewd', 'bewd', 'nickname', 'card', '{"cardIds":[89631139]}', 'approved', 'owner', '2026-11-21')`
      ).run()
      const brief = (q: string): string[] =>
        searchCards(db, q, 20, userScope(1, 'ygo')).map((r) =>
          r.printingId ? `${r.term ?? ''}:${r.setCode}` : r.name
        )
      return { term: brief('bewd ultra rare'), field: brief('kaiba blue') }
    })
    expect(rows.term).toEqual(['bewd:LOB-001'])
    expect(rows.field).toEqual([':SDK-001'])
  })

  it('Browse version tiles and Collection field words run on DO SQLite', async () => {
    const out = await inStore('focus', (db) => {
      const scope = userScope(1, 'ygo')
      db.exec(
        "INSERT INTO users (id, discord_id, username, created_at, updated_at) VALUES (1, 'd1', 'one', 'x', 'x')"
      )
      insertCard(db, 89631139, 'Blue-Eyes White Dragon')
      db.exec("INSERT INTO cards_fts(cards_fts) VALUES('rebuild')")
      db.prepare(
        "INSERT INTO card_images (image_id, game, card_id, sort_order) VALUES (89631139, 'ygo', 89631139, 0)"
      ).run()
      const printing = db.prepare(
        `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, language) VALUES (89631139, ?, ?, ?, 'en')`
      )
      const lob = Number(
        printing.run('Legend of Blue Eyes White Dragon', 'LOB-001', 'Ultra Rare').lastInsertRowid
      )
      const sdk = Number(printing.run('Starter Deck: Kaiba', 'SDK-001', 'Rare').lastInsertRowid)
      const set = db.prepare(
        "INSERT INTO sets (game, language, set_name, set_code) VALUES ('ygo', 'en', ?, ?)"
      )
      set.run('Legend of Blue Eyes White Dragon', 'LOB')
      set.run('Starter Deck: Kaiba', 'SDK')
      addEntry(db, { printingId: lob, imageId: 89631139, quantity: 1 }, new Date(), scope)
      addEntry(db, { printingId: sdk, imageId: 89631139, quantity: 1 }, new Date(), scope)
      const page = browseCards(db, { q: 'kaiba blue', sort: 'name', dir: 'asc' }, scope)
      return {
        tiles: page.cards.map((c) => c.focusLabel ?? c.name),
        total: page.total,
        copies: listEntries(db, { q: 'kaiba blue', sort: 'name', dir: 'asc' }, scope).map(
          (e) => e.printing.setCode
        )
      }
    })
    expect(out).toEqual({ tiles: ['SDK-001'], total: 1, copies: ['SDK-001'] })
  })

  it('a multi-word query matching 60+ sets and a 60-set term stay under the 100-parameter limit', async () => {
    const out = await inStore('many-sets', (db) => {
      insertCard(db, 89631139, 'Blue-Eyes White Dragon')
      db.exec("INSERT INTO cards_fts(cards_fts) VALUES('rebuild')")
      const set = db.prepare(
        "INSERT INTO sets (game, language, set_name, set_code) VALUES ('ygo', 'en', ?, ?)"
      )
      for (let i = 0; i < 65; i++) set.run(`Promo Deck ${i}`, `PD${i}`)
      db.prepare(
        `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, language) VALUES (89631139, 'Promo Deck 3', 'PD3-001', 'Ultra Rare', 'en')`
      ).run()
      const sets = Array.from({ length: 60 }, (_, i) => ({
        language: 'en',
        setName: `Promo Deck ${i}`
      }))
      db.prepare(
        `INSERT INTO search_terms (game, phrase, phrase_key, kind, target_kind, target, status, source, created_at)
         VALUES ('ygo', 'pdx', 'pdx', 'subset', 'set', ?, 'approved', 'owner', '2026-11-21')`
      ).run(JSON.stringify({ sets }))
      const scope = userScope(1, 'ygo')
      const brief = (q: string): string[] =>
        searchCards(db, q, 20, scope).map((r) =>
          r.printingId ? `${r.term ?? ''}:${r.setCode}` : r.name
        )
      return { field: brief('blue eyes promo'), term: brief('pdx blue') }
    })
    expect(out.field).toEqual([':PD3-001'])
    expect(out.term).toEqual(['pdx:PD3-001'])
  })

  it('Pokémon rarity words read pokemon_cards on DO SQLite (loose rarity scan)', async () => {
    const out = await inStore('pkm-rarity', (db) => {
      const card = db.prepare(
        `INSERT INTO cards (id, game, name, type, frame_type, race, "desc", updated_at)
         VALUES (?, 'pkm', 'Mew ex', 'Pokemon', 'pokemon', '', '', '2026-11-21')`
      )
      const pc = db.prepare(
        "INSERT INTO pokemon_cards (card_id, category, rarity, source_id) VALUES (?, 'Pokemon', ?, ?)"
      )
      const printing = db.prepare(
        `INSERT INTO card_printings (game, card_id, set_name, set_code, set_rarity, language)
         VALUES ('pkm', ?, '151', ?, 'Holofoil', 'en')`
      )
      card.run(1)
      pc.run(1, 'Special Illustration Rare', 'sv3pt5-205')
      printing.run(1, 'MEW 205/165')
      card.run(2)
      pc.run(2, 'Double Rare', 'sv3pt5-151')
      printing.run(2, 'MEW 151/165')
      db.exec("INSERT INTO cards_fts(cards_fts) VALUES('rebuild')")
      db.prepare(
        "INSERT INTO sets (game, language, set_name, set_code) VALUES ('pkm', 'en', '151', 'MEW')"
      ).run()
      return searchCards(db, '151 sir mew', 20, userScope(1, 'pkm'))
        .filter((r) => r.printingId)
        .map((r) => r.setCode)
    })
    expect(out).toEqual(['MEW 205/165'])
  })

  it('nested transaction rolls back as one unit', async () => {
    const ids = await inStore('nested', (db) => {
      const outer = db.transaction(() => {
        insertCard(db, 1, 'A')
        db.transaction(() => insertCard(db, 2, 'B'))()
        throw new Error('x')
      })
      expect(() => outer()).toThrow('x')
      return (db.prepare('SELECT id FROM cards WHERE id IN (1, 2)').all() as { id: number }[]).map(
        (r) => r.id
      )
    })
    expect(ids).toEqual([])
  })

  it('lastInsertRowid is the inserted id', async () => {
    const result = await inStore('rowid', (db) => {
      const info = db
        .prepare(
          "INSERT INTO users (discord_id, username, created_at, updated_at) VALUES (?, ?, 'now', 'now')"
        )
        .run('d-1', 'kaiba')
      const row = db.prepare('SELECT id FROM users WHERE discord_id = ?').get('d-1') as {
        id: number
      }
      return { lastInsertRowid: Number(info.lastInsertRowid), id: row.id, changes: info.changes }
    })
    expect(result.lastInsertRowid).toBe(result.id)
    expect(result.changes).toBe(1)
  })

  it('next-seq update runs on DO', async () => {
    const seqs = await inStore('next-seq', (db) => {
      insertCard(db, 1, 'A')
      db.exec(`
        INSERT INTO users (id, discord_id, username, created_at, updated_at) VALUES (1, 'd1', 'one', 'x', 'x');
        INSERT INTO card_printings (id, card_id, set_name, set_code, set_rarity) VALUES (7, 1, 'S', 'S-001', 'Rare');
        INSERT INTO card_images (image_id, card_id, sort_order) VALUES (1, 1, 0);
        INSERT INTO collection_entries (id, user_id, uid, printing_id, image_id, quantity, created_at, updated_at, server_seq)
          VALUES (1, 1, 'a', 7, 1, 1, 'x', 'x', 5);
      `)
      const seq = (): number =>
        (
          db.prepare('SELECT server_seq FROM collection_entries WHERE id = 1').get() as {
            server_seq: number
          }
        ).server_seq
      const before = seq()
      db.prepare(
        'UPDATE collection_entries SET server_seq = (SELECT COALESCE(MAX(server_seq), 0) + 1 FROM collection_entries) WHERE id = ?'
      ).run(1)
      return { before, after: seq() }
    })
    expect(seqs).toEqual({ before: 5, after: 6 })
  })

  it('price requests and the candidate query run on DO', async () => {
    const out = await inStore('price-requests', (db) => {
      insertCard(db, 1, 'A')
      db.exec(`
        INSERT INTO users (id, discord_id, username, created_at, updated_at) VALUES (1, 'd1', 'one', 'x', 'x');
        INSERT INTO card_printings (id, card_id, language, set_name, set_code, set_rarity)
          VALUES (7, 1, 'ja', 'S', 'S-JP001', 'Rare'), (8, 1, 'ja', 'S', 'S-JP002', 'Rare');
        INSERT INTO card_images (image_id, card_id, sort_order) VALUES (1, 1, 0);
        INSERT INTO collection_entries (id, user_id, uid, printing_id, image_id, quantity, created_at, updated_at, server_seq)
          VALUES (1, 1, 'a', 8, 1, 1, 'x', 'x', 1);
      `)
      const pkey = (
        db.prepare('SELECT pkey FROM card_printings WHERE id = 7').get() as { pkey: string }
      ).pkey
      const now = new Date('2026-10-24T12:00:00.000Z')
      const first = requestPrices(db, 1, [pkey], now)
      const again = requestPrices(db, 1, [pkey], now)
      return {
        first,
        again,
        candidates: priceCandidates(db, now).map((c) => c.id),
        count: countCandidates(db, now)
      }
    })
    expect(out).toEqual({
      first: { queued: 1, capped: false },
      again: { queued: 0, capped: false },
      candidates: [8, 7],
      count: 2
    })
  })

  it('the set sweep queue and assignment run on DO SQLite', async () => {
    const out = await inStore('sweep', (db) => {
      insertCard(db, 1, 'A')
      const add = (code: string, rarity: string, lang: string): void => {
        db.prepare(
          `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, language) VALUES (1, 'Set', ?, ?, ?)`
        ).run(code, rarity, lang)
      }
      add('CORI-JP001', 'Ultra Rare', 'ja')
      add('CORI-JP001', 'Secret Rare', 'ja')
      add('CORI-JP002', 'Common', 'ja')
      add('CORI-DE001', 'Common', 'de')
      const now = new Date('2026-10-28T12:00:00.000Z')
      const listed = refreshSweepQueue(db, now)
      const again = refreshSweepQueue(db, now)
      const res = assignSweep(
        db,
        'CORI-JP',
        'ja',
        {
          codes: {
            'CORI-JP001': {
              all: { price: 9, listingCount: 4 },
              byRarity: { 'Ultra Rare': { price: 7, listingCount: 3 } }
            },
            'CORI-JP002': { all: { price: 1, listingCount: 2 }, byRarity: {} }
          },
          calls: 2,
          checkedAt: now.toISOString()
        },
        now
      )
      const prices = db
        .prepare('SELECT price, price_seq FROM intl_prices ORDER BY price')
        .all() as { price: number; price_seq: number }[]
      const sweep = db.prepare('SELECT key, language, swept_at, calls FROM price_sweeps').all()
      return { listed, again, res, prices, sweep }
    })
    expect(out.listed).toBe(1)
    expect(out.again).toBe(0)
    expect(out.res).toEqual({ priced: 2, skipped: 1 })
    expect(out.prices.map((p) => p.price)).toEqual([1, 7])
    expect(out.prices.every((p) => p.price_seq > 0)).toBe(true)
    expect(out.sweep).toEqual([
      { key: 'CORI-JP', language: 'ja', swept_at: '2026-10-28T12:00:00.000Z', calls: 2 }
    ])
  })

  it('the Pokémon sweep queue and assignment run on DO SQLite', async () => {
    const out = await inStore('pokemon-sweep', (db) => {
      const card = 2 ** 40 + 1
      db.prepare(
        `INSERT INTO cards (id, game, name, type, frame_type, race, "desc", updated_at) VALUES (?, 'pkm', 'Blipbug', 'Pokémon', 'pokemon', '', '', '')`
      ).run(card)
      db.prepare(
        `INSERT INTO card_printings (game, card_id, set_name, set_code, set_rarity, language) VALUES ('pkm', ?, 'Set', 'CS3aC 017', 'Normal', 'zh-hans')`
      ).run(card)
      const now = new Date('2026-10-28T12:00:00.000Z')
      const listed = refreshPokemonQueue(db, now)
      const res = assignPokemonSweep(
        db,
        'CS3aC',
        'zh-hans',
        {
          items: [2, 3, 4].map((price, i) => ({
            title: 'Chinese Blipbug 017/122 CS3a',
            price,
            seller: `s${i}`
          })),
          calls: 1,
          checkedAt: now.toISOString()
        },
        now
      )
      const prices = db.prepare('SELECT price FROM intl_prices').all()
      return { listed, res, prices }
    })
    expect(out).toEqual({ listed: 1, res: { priced: 1 }, prices: [{ price: 3 }] })
  })

  it('a rollup over the 2 MB row cap is stored in pieces and read back on DO SQLite', async () => {
    // Yu-Gi-Oh!'s Sets list is about 2.2 MB of JSON; production DO SQLite refuses a row that size
    // (local workerd doesn't enforce the cap, so this checks the pieces, not the refusal).
    const big = Array.from({ length: 12_000 }, (_, i) => ({
      setName: `Set ${i} 日本語`,
      pad: 'x'.repeat(160)
    }))
    const result = await inStore('rollup-pieces', (db) => {
      storeRollup(db, 'big', 'ygo', big)
      const back = readRollup<typeof big>(db, 'big')
      const rows = (db.prepare('SELECT COUNT(*) AS n FROM catalog_rollups').get() as { n: number })
        .n
      // A Yu-Gi-Oh! catalog change, settled (its upload finished), drops every piece.
      db.prepare(
        "INSERT INTO sets (game, language, set_name, set_code) VALUES ('ygo', 'en', 'S', 'S')"
      ).run()
      settleAllRollups(db, new Date())
      const left = (db.prepare('SELECT COUNT(*) AS n FROM catalog_rollups').get() as { n: number })
        .n
      return { same: JSON.stringify(back) === JSON.stringify(big), rows, left }
    })
    expect(result.same).toBe(true)
    expect(result.rows).toBeGreaterThan(2)
    expect(result.left).toBe(0)
  })

  it('the Sets list, set names and Browse filters run from rollups on DO SQLite, with the game index', async () => {
    const out = await inStore('rollup-fast', (db) => {
      insertCard(db, 89631139, 'Blue-Eyes White Dragon')
      db.prepare(
        `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, language, game)
         VALUES (89631139, 'Legend of Blue Eyes White Dragon', 'LOB-EN001', 'Ultra Rare', 'en', 'ygo')`
      ).run()
      db.exec(GAME_SET_INDEX)
      const scope = userScope(0, 'ygo')
      const sets = listSetsFast(db, scope)
      const names = listSetNames(db, scope)
      const facets = browseFacetsFast(db, scope)
      const stored = (
        db.prepare('SELECT key FROM catalog_rollups ORDER BY key').all() as { key: string }[]
      ).map((r) => r.key)
      return { sets: sets.map((s) => s.setCode), names, facetSets: facets.setNames, stored }
    })
    expect(out.sets).toEqual(['LOB'])
    expect(out.names).toEqual([
      { language: 'en', setName: 'Legend of Blue Eyes White Dragon', setCode: 'LOB' }
    ])
    expect(out.facetSets).toEqual(['Legend of Blue Eyes White Dragon'])
    expect(out.stored.length).toBe(3)
  })
})
