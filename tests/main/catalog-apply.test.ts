import { describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { applyChanges, finishApply } from '../../src/main/catalog/apply'
import { addEntry } from '../../src/main/repo/collection'
import { searchCards } from '../../src/main/repo/cards'
import type { CatalogChange } from '../../src/shared/catalogFeed'
import { seededDb } from './helpers'
import { seedPokemon } from '../fixtures/pokemon'
import { seedOnePiece } from '../fixtures/onePiece'
import { seedMagic } from '../fixtures/magic'
import { seedRush } from '../fixtures/rush'

interface P {
  id: number
  card_id: number
  set_name: string
  set_code: string
  set_rarity: string
  pkey: string
}

function pickPrinting(db: Database.Database): P {
  return db
    .prepare("SELECT * FROM card_printings WHERE language = 'en' AND contributed = 0 ORDER BY id LIMIT 1")
    .get() as P
}

const imageOf = (db: Database.Database, cardId: number): number =>
  (db.prepare('SELECT image_id AS id FROM card_images WHERE card_id = ? ORDER BY sort_order LIMIT 1').get(cardId) as {
    id: number
  }).id

const printingChange = (p: P, extra: Record<string, string | number | null> = {}): CatalogChange => ({
  seq: 1,
  table: 'card_printings',
  row: {
    id: 9001,
    pkey: p.pkey,
    card_id: p.card_id,
    set_name: p.set_name,
    set_code: p.set_code,
    set_rarity: p.set_rarity,
    language: 'en',
    contributed: 0,
    set_price: '1.23',
    missing_from_api: 0,
    ...extra
  }
})

describe('applyChanges', () => {
  it('upserts printings by pkey and keeps local ids', async () => {
    const db = await seededDb()
    const p = pickPrinting(db)
    const entry = addEntry(db, { printingId: p.id, imageId: imageOf(db, p.card_id), quantity: 1 })
    db.prepare('UPDATE card_printings SET missing_from_api = 1 WHERE id = ?').run(p.id)

    const r = applyChanges(db, [printingChange(p, { contributed: 1 })])

    expect(r).toEqual({ applied: 1, cardsChanged: false, imagesChanged: false })
    const row = db.prepare('SELECT * FROM card_printings WHERE set_code = ? AND set_rarity = ? AND card_id = ?')
      .all(p.set_code, p.set_rarity, p.card_id) as { id: number; remote_id: number; contributed: number; missing_from_api: number }[]
    expect(row).toHaveLength(1)
    expect(row[0].id).toBe(p.id)
    expect(row[0].remote_id).toBe(9001)
    expect(row[0].contributed).toBe(1)
    expect(row[0].missing_from_api).toBe(0)
    const e = db.prepare('SELECT printing_id FROM collection_entries WHERE id = ?').get(entry.id) as {
      printing_id: number
    }
    expect(e.printing_id).toBe(p.id)
  })

  it("writes the server's missing_from_api on a pkey match", async () => {
    const db = await seededDb()
    const p = pickPrinting(db)
    const missing = (): unknown =>
      db.prepare('SELECT missing_from_api AS m FROM card_printings WHERE id = ?').get(p.id)

    applyChanges(db, [printingChange(p, { missing_from_api: 1 })])
    expect(missing()).toEqual({ m: 1 })
    applyChanges(db, [printingChange(p, { missing_from_api: 0 })])
    expect(missing()).toEqual({ m: 0 })
  })

  it('keeps a deleted printing that an entry still uses', async () => {
    const db = await seededDb()
    const [a, b] = db
      .prepare("SELECT * FROM card_printings WHERE language = 'en' AND contributed = 0 ORDER BY id LIMIT 2")
      .all() as P[]
    addEntry(db, { printingId: a.id, imageId: imageOf(db, a.card_id), quantity: 1 })
    const other = addEntry(db, { printingId: b.id, imageId: imageOf(db, b.card_id), quantity: 1 })
    db.prepare('UPDATE collection_entries SET deleted_at = ?, dirty = 1 WHERE id = ?').run(
      '2026-10-24T00:00:00.000Z',
      (other as { id: number }).id
    )

    const r = applyChanges(db, [
      { seq: 1, table: 'card_printings', deleted: [a.pkey] },
      { seq: 2, table: 'card_printings', deleted: [b.pkey] }
    ])

    expect(r.applied).toBe(2)
    for (const p of [a, b]) {
      const row = db.prepare('SELECT missing_from_api AS m FROM card_printings WHERE id = ?').get(p.id) as { m: number }
      expect(row.m).toBe(1)
    }
    expect(db.prepare('SELECT COUNT(*) AS n FROM collection_entries').get()).toEqual({ n: 2 })
  })

  it('deletes an unused printing on tombstone', async () => {
    const db = await seededDb()
    const p = pickPrinting(db)
    const r = applyChanges(db, [
      { seq: 1, table: 'card_printings', deleted: [p.pkey] },
      { seq: 2, table: 'card_printings', deleted: ['en|0|NOPE|None'] }
    ])
    expect(r.applied).toBe(1)
    expect(db.prepare('SELECT 1 FROM card_printings WHERE id = ?').get(p.id)).toBeUndefined()
  })

  it('skips a card tombstone while an entry uses the card, and an image tombstone the entry uses', async () => {
    const db = await seededDb()
    const p = pickPrinting(db)
    const imageId = imageOf(db, p.card_id)
    addEntry(db, { printingId: p.id, imageId, quantity: 1 })

    const r = applyChanges(db, [
      { seq: 1, table: 'card_images', deleted: [imageId] },
      { seq: 2, table: 'cards', deleted: [p.card_id] }
    ])

    expect(r).toEqual({ applied: 0, cardsChanged: false, imagesChanged: false })
    expect(db.prepare('SELECT 1 FROM cards WHERE id = ?').get(p.card_id)).toBeDefined()
    expect(db.prepare('SELECT 1 FROM card_images WHERE image_id = ?').get(imageId)).toBeDefined()
    expect(db.prepare('SELECT 1 FROM card_printings WHERE id = ?').get(p.id)).toBeDefined()
  })

  it('skips a card tombstone when an entry reaches the card only through its image', async () => {
    const db = await seededDb()
    const first = pickPrinting(db)
    const b = db
      .prepare('SELECT card_id, image_id FROM card_images WHERE card_id <> ? ORDER BY image_id LIMIT 1')
      .get(first.card_id) as { card_id: number; image_id: number }
    // Reachable only through the image: the card has no printing an entry uses.
    db.prepare('DELETE FROM card_printings WHERE card_id = ?').run(b.card_id)
    db.prepare(
      `INSERT INTO collection_entries (uid, owner_id, printing_id, image_id, quantity, created_at, updated_at)
       VALUES ('img-only', 0, ?, ?, 1, 't', 't')`
    ).run(first.id, b.image_id)
    const r = applyChanges(db, [{ seq: 1, table: 'cards', deleted: [b.card_id] }])
    expect(r.cardsChanged).toBe(false)
    expect(db.prepare('SELECT 1 FROM cards WHERE id = ?').get(b.card_id)).toBeDefined()
  })

  it('deletes unused images and other-table rows by key', async () => {
    const db = await seededDb()
    const p = pickPrinting(db)
    const imageId = imageOf(db, p.card_id)
    db.prepare("INSERT INTO pack_art (set_name, image_url, image_key) VALUES ('X', 'u', 'k')").run()
    const r = applyChanges(db, [
      { seq: 1, table: 'card_images', deleted: [imageId] },
      { seq: 2, table: 'pack_art', deleted: ['X'] },
      { seq: 3, table: 'nope' as never, deleted: [1] }
    ])
    expect(r).toEqual({ applied: 2, cardsChanged: false, imagesChanged: true })
    expect(db.prepare("SELECT 1 FROM pack_art WHERE set_name = 'X'").get()).toBeUndefined()
  })

  it('rebuilds search after card changes', async () => {
    const db = await seededDb()
    const p = pickPrinting(db)
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(p.card_id) as Record<string, string | number | null>
    const r = applyChanges(db, [{ seq: 1, table: 'cards', row: { ...card, name: 'Zorblax Prime' } }])
    expect(r.cardsChanged).toBe(true)
    finishApply(db, r)
    expect(searchCards(db, 'Zorblax').map((c) => c.id)).toContain(p.card_id)
  })

  describe('foreign keys inside a snapshot transaction', () => {
    const NEW_ID = 987654321
    const batch = (db: Database.Database, withCard: boolean): CatalogChange[] => {
      const card = db.prepare('SELECT * FROM cards ORDER BY id LIMIT 1').get() as Record<string, string | number | null>
      return [
        {
          seq: 1,
          table: 'card_printings',
          row: { id: 7001, card_id: NEW_ID, set_name: 'Snap Set', set_code: 'SNP-EN001', set_rarity: 'Common', language: 'en', contributed: 0 }
        },
        { seq: 2, table: 'card_images', row: { image_id: NEW_ID, card_id: NEW_ID, sort_order: 0, missing_from_api: 0 } },
        ...(withCard ? [{ seq: 3, table: 'cards' as const, row: { ...card, id: NEW_ID, name: 'Snapshot Card' } }] : [])
      ]
    }
    const count = (db: Database.Database): number[] =>
      [
        'SELECT COUNT(*) AS n FROM cards WHERE id = ?',
        'SELECT COUNT(*) AS n FROM card_printings WHERE card_id = ?',
        'SELECT COUNT(*) AS n FROM card_images WHERE card_id = ?'
      ].map((q) => (db.prepare(q).get(NEW_ID) as { n: number }).n)

    it('accepts children that arrive before their card', async () => {
      const db = await seededDb()
      db.transaction(() => applyChanges(db, batch(db, true)))()
      expect(count(db)).toEqual([1, 1, 1])
    })

    it('still fails at commit when the card never arrives, persisting nothing', async () => {
      const db = await seededDb()
      expect(() => db.transaction(() => applyChanges(db, batch(db, false)))()).toThrow(/FOREIGN KEY/)
      expect(count(db)).toEqual([0, 0, 0])
    })
  })
  describe('per game', () => {
    const setGames = (db: Database.Database, name: string): unknown =>
      db.prepare('SELECT game FROM sets WHERE set_name = ? ORDER BY game').all(name)
    const twoSets = async (): Promise<Database.Database> => {
      const db = await seededDb()
      db.prepare(
        `INSERT INTO sets (game, language, set_name, set_code)
         VALUES ('ygo', 'en', 'Twin Set', 'TW'), ('pkm', 'en', 'Twin Set', 'TW')`
      ).run()
      return db
    }

    it('a Pokémon sets tombstone deletes only the Pokémon set', async () => {
      const db = await twoSets()
      applyChanges(db, [{ seq: 1, table: 'sets', deleted: ['pkm', 'en', 'Twin Set'] }])
      expect(setGames(db, 'Twin Set')).toEqual([{ game: 'ygo' }])
    })

    it('a legacy two-part sets tombstone deletes only the Yu-Gi-Oh! set', async () => {
      const db = await twoSets()
      applyChanges(db, [{ seq: 1, table: 'sets', deleted: ['en', 'Twin Set'] }])
      expect(setGames(db, 'Twin Set')).toEqual([{ game: 'pkm' }])
    })

    it('a legacy sets row (no game) lands as Yu-Gi-Oh! beside a same-named Pokémon one', async () => {
      const db = await twoSets()
      applyChanges(db, [
        { seq: 1, table: 'sets', row: { language: 'en', set_name: 'Twin Set', set_code: 'NEW' } }
      ])
      expect(
        db
          .prepare("SELECT game, set_code FROM sets WHERE set_name = 'Twin Set' ORDER BY game")
          .all()
      ).toEqual([
        { game: 'pkm', set_code: 'TW' },
        { game: 'ygo', set_code: 'NEW' }
      ])
    })

    it("keeps a Pokémon card's details while an entry is of the card", async () => {
      const db = await seededDb()
      const { cardIds, printingIds } = seedPokemon(db)
      db.prepare(
        `INSERT INTO collection_entries (uid, printing_id, image_id, quantity, created_at, updated_at)
         VALUES ('pkm-entry', ?, ?, 1, 'x', 'x')`
      ).run(printingIds[0], cardIds[0])
      applyChanges(
        db,
        cardIds.map((id, i) => ({ seq: i + 1, table: 'pokemon_cards' as const, deleted: [id] }))
      )
      expect(db.prepare('SELECT card_id FROM pokemon_cards').all()).toEqual([
        { card_id: cardIds[0] }
      ])
    })
  })

  describe('One Piece image tombstones', () => {
    const rows = (db: Database.Database, id: number): number[] =>
      [
        'SELECT COUNT(*) AS n FROM card_images WHERE image_id = ?',
        'SELECT COUNT(*) AS n FROM onepiece_images WHERE image_id = ?'
      ].map((q) => (db.prepare(q).get(id) as { n: number }).n)
    const apply = (db: Database.Database, changes: CatalogChange[]): void =>
      db.transaction(() => {
        applyChanges(db, changes)
      })()
    const fkClean = (db: Database.Database): void =>
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])

    it('an op image tombstone alone commits', async () => {
      const db = await seededDb()
      const { imageIds } = seedOnePiece(db)
      apply(db, [{ seq: 1, table: 'card_images', deleted: [imageIds[1]] }])
      expect(rows(db, imageIds[1])).toEqual([0, 0])
      fkClean(db)
    })

    it('child then parent commits', async () => {
      const db = await seededDb()
      const { imageIds } = seedOnePiece(db)
      apply(db, [
        { seq: 1, table: 'onepiece_images', deleted: [imageIds[1]] },
        { seq: 2, table: 'card_images', deleted: [imageIds[1]] }
      ])
      expect(rows(db, imageIds[1])).toEqual([0, 0])
      fkClean(db)
    })

    it('parent then child commits', async () => {
      const db = await seededDb()
      const { imageIds } = seedOnePiece(db)
      apply(db, [
        { seq: 1, table: 'card_images', deleted: [imageIds[1]] },
        { seq: 2, table: 'onepiece_images', deleted: [imageIds[1]] }
      ])
      expect(rows(db, imageIds[1])).toEqual([0, 0])
      fkClean(db)
    })

    it('an image an entry uses keeps both rows', async () => {
      const db = await seededDb()
      const { imageIds, printingIds } = seedOnePiece(db)
      db.prepare(
        `INSERT INTO collection_entries (uid, game, printing_id, image_id, quantity, created_at, updated_at)
         VALUES ('op-entry', 'op', ?, ?, 1, 'x', 'x')`
      ).run(printingIds[0], imageIds[1])
      apply(db, [
        { seq: 1, table: 'card_images', deleted: [imageIds[1]] },
        { seq: 2, table: 'onepiece_images', deleted: [imageIds[1]] }
      ])
      expect(rows(db, imageIds[1])).toEqual([1, 1])
      fkClean(db)
    })
  })

  describe('Magic image tombstones', () => {
    const rows = (db: Database.Database, id: number): number[] =>
      [
        'SELECT COUNT(*) AS n FROM card_images WHERE image_id = ?',
        'SELECT COUNT(*) AS n FROM mtg_images WHERE image_id = ?'
      ].map((q) => (db.prepare(q).get(id) as { n: number }).n)
    const apply = (db: Database.Database, changes: CatalogChange[]): void =>
      db.transaction(() => {
        applyChanges(db, changes)
      })()

    it('a card_images tombstone alone commits', async () => {
      const db = await seededDb()
      const { imageIds } = seedMagic(db)
      apply(db, [{ seq: 1, table: 'card_images', deleted: [imageIds[1]] }])
      expect(rows(db, imageIds[1])).toEqual([0, 0])
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    })

    it('parent then child commits', async () => {
      const db = await seededDb()
      const { imageIds } = seedMagic(db)
      apply(db, [
        { seq: 1, table: 'card_images', deleted: [imageIds[1]] },
        { seq: 2, table: 'mtg_images', deleted: [imageIds[1]] }
      ])
      expect(rows(db, imageIds[1])).toEqual([0, 0])
    })

    it('an image or card an entry uses keeps its Magic rows', async () => {
      const db = await seededDb()
      const { imageIds, printingIds, cardIds } = seedMagic(db)
      db.prepare(
        `INSERT INTO collection_entries (uid, game, printing_id, image_id, quantity, created_at, updated_at)
         VALUES ('mtg-entry', 'mtg', ?, ?, 1, 'x', 'x')`
      ).run(printingIds[0], imageIds[1])
      apply(db, [
        { seq: 1, table: 'mtg_images', deleted: [imageIds[1]] },
        { seq: 2, table: 'mtg_cards', deleted: [cardIds[0]] }
      ])
      expect(rows(db, imageIds[1])).toEqual([1, 1])
      expect(db.prepare('SELECT COUNT(*) AS n FROM mtg_cards').get()).toEqual({ n: 1 })
    })
  })

  describe('Rush Duel image tombstones', () => {
    const rows = (db: Database.Database, id: number): number[] =>
      [
        'SELECT COUNT(*) AS n FROM card_images WHERE image_id = ?',
        'SELECT COUNT(*) AS n FROM rush_images WHERE image_id = ?'
      ].map((q) => (db.prepare(q).get(id) as { n: number }).n)
    const apply = (db: Database.Database, changes: CatalogChange[]): void =>
      db.transaction(() => {
        applyChanges(db, changes)
      })()

    it('a card_images tombstone alone commits', async () => {
      const db = await seededDb()
      const { imageIds } = seedRush(db)
      apply(db, [{ seq: 1, table: 'card_images', deleted: [imageIds[1]] }])
      expect(rows(db, imageIds[1])).toEqual([0, 0])
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    })

    it('an image or card an entry uses keeps its Rush rows', async () => {
      const db = await seededDb()
      const { imageIds, printingIds, cardIds } = seedRush(db)
      db.prepare(
        `INSERT INTO collection_entries (uid, game, printing_id, image_id, quantity, created_at,
           updated_at)
         VALUES ('rush-entry', 'rush', ?, ?, 1, 'x', 'x')`
      ).run(printingIds[0], imageIds[1])
      apply(db, [
        { seq: 1, table: 'rush_images', deleted: [imageIds[1]] },
        { seq: 2, table: 'rush_cards', deleted: [cardIds[0]] }
      ])
      expect(rows(db, imageIds[1])).toEqual([1, 1])
      expect(db.prepare('SELECT COUNT(*) AS n FROM rush_cards').get()).toEqual({ n: 1 })
    })
  })
})
