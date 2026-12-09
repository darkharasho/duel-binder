import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { rushRows, type RushRows } from '../../scripts/catalog/rush/rows'
import { writeRush } from '../../scripts/catalog/rush/write'
import { openDatabase } from '../../src/main/db/database'
import { parseRushPage } from '../../src/main/yugipedia/rush'
import { rushId } from '../../src/shared/games'
import { seedRush } from '../fixtures/rush'
import { readFileSync } from 'node:fs'

const fx = (name: string): string =>
  readFileSync(join(__dirname, '../fixtures/yugipedia/rush', `${name}.wikitext`), 'utf8')
const FILES = [
  'SevensRoadMagician-RDKP01-JP-RR.png',
  'SevensRoadMagician-RDMRP1-JP-OP.png',
  'SevensRoadMagician-RDSD0E-JP-C.png'
]
const sources = () => [
  {
    pageId: 707848,
    title: 'Sevens Road Magician',
    page: parseRushPage(fx('Sevens Road Magician'))!,
    galleryFiles: FILES,
    filePageIds: new Map(FILES.map((f, i) => [f, 900001 + i]))
  },
  {
    pageId: 714460,
    title: 'Dark Hole (Rush Duel)',
    page: parseRushPage(fx('Dark Hole (Rush Duel)'))!,
    galleryFiles: [],
    filePageIds: new Map<string, number>()
  }
]
const NOW = '2026-12-09T00:00:00Z'
const SEVENS = rushId(707848)
const HOLE = rushId(714460)

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rush-write-'))
  db = openDatabase(join(dir, 'work.sqlite'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const count = (sql: string, ...p: unknown[]): number =>
  db
    .prepare(sql)
    .pluck()
    .get(...p) as number
const both = new Set([SEVENS, HOLE])

describe('writeRush', () => {
  test('writes cards, rush_cards, images, printings and sets, and reports them', () => {
    const rows = rushRows(sources())
    const r = writeRush(db, rows, both, { nowIso: NOW })
    expect(count("SELECT COUNT(*) FROM cards WHERE game = 'rush'")).toBe(2)
    expect(count('SELECT COUNT(*) FROM rush_cards')).toBe(2)
    expect(count("SELECT COUNT(*) FROM card_images WHERE game = 'rush'")).toBe(rows.images.length)
    expect(count('SELECT COUNT(*) FROM rush_images WHERE proof = 1')).toBe(1)
    expect(
      count("SELECT COUNT(*) FROM card_printings WHERE game = 'rush' AND language = 'ja'")
    ).toBe(rows.printings.length)
    expect(
      count(
        "SELECT COUNT(*) FROM sets WHERE game = 'rush' AND language = 'ja' AND tcg_date IS NULL"
      )
    ).toBe(rows.sets.length)
    expect(r.cards).toBe(2)
    expect(r.printings).toBe(rows.printings.length)
    expect(r.ownArt + r.proofArt + r.noArt).toBe(r.printings)
    expect(r.ownArt).toBeGreaterThan(0)
    expect(r.proofArt).toBe(2) // Rare and Secret Rare of RD/MRP1-JP009 share one proof
    expect(r.perSet.reduce((n, s) => n + s.printings, 0)).toBe(r.printings)
    expect(r.skipped).toEqual([])
  })

  test('a second identical write changes nothing', () => {
    const rows = rushRows(sources())
    writeRush(db, rows, both, { nowIso: NOW })
    const before = db.prepare('SELECT * FROM card_printings ORDER BY id').all()
    writeRush(db, rows, both, { nowIso: '2027-01-01T00:00:00Z' })
    expect(db.prepare('SELECT * FROM card_printings ORDER BY id').all()).toEqual(before)
    expect(count('SELECT updated_at FROM cards WHERE id = ?', SEVENS)).toBe(
      NOW as unknown as number
    )
  })

  test('a printing the card lost is deleted', () => {
    const rows = rushRows(sources())
    writeRush(db, rows, both, { nowIso: NOW })
    const fewer: RushRows = {
      ...rows,
      printings: rows.printings.filter((p) => !(p.setCode === 'RD/KP01-JP023'))
    }
    writeRush(db, fewer, both, { nowIso: NOW })
    expect(count("SELECT COUNT(*) FROM card_printings WHERE set_code = 'RD/KP01-JP023'")).toBe(0)
    expect(count('SELECT COUNT(*) FROM card_printings WHERE card_id = ?', SEVENS)).toBe(
      rows.printings.filter((p) => p.cardId === SEVENS && p.setCode !== 'RD/KP01-JP023').length
    )
  })

  test('a printing a collection entry holds is flagged, not deleted; an image too', () => {
    const rows = rushRows(sources())
    writeRush(db, rows, both, { nowIso: NOW })
    const printing = db
      .prepare("SELECT id FROM card_printings WHERE set_code = 'RD/KP01-JP023'")
      .pluck()
      .get() as number
    const image = rows.images.find((i) => i.file.includes('KP01'))!.imageId
    db.prepare(
      `INSERT INTO collection_entries (uid, game, printing_id, image_id, quantity, created_at, updated_at)
       VALUES ('e1', 'rush', ?, ?, 1, 'x', 'x')`
    ).run(printing, image)
    const fewer: RushRows = {
      ...rows,
      printings: rows.printings.filter((p) => p.setCode !== 'RD/KP01-JP023'),
      images: rows.images.filter((i) => i.imageId !== image)
    }
    writeRush(db, fewer, both, { nowIso: NOW })
    expect(count('SELECT missing_from_api FROM card_printings WHERE id = ?', printing)).toBe(1)
    expect(count('SELECT missing_from_api FROM card_images WHERE image_id = ?', image)).toBe(1)
    // Back on the page: unflagged.
    writeRush(db, rows, both, { nowIso: NOW })
    expect(count('SELECT missing_from_api FROM card_printings WHERE id = ?', printing)).toBe(0)
    expect(count('SELECT missing_from_api FROM card_images WHERE image_id = ?', image)).toBe(0)
  })

  test('an image the card lost, held by nobody, is deleted with its rush_images row', () => {
    const rows = rushRows(sources())
    writeRush(db, rows, both, { nowIso: NOW })
    const gone = rows.images[0].imageId
    writeRush(db, { ...rows, images: rows.images.slice(1) }, both, { nowIso: NOW })
    expect(count('SELECT COUNT(*) FROM card_images WHERE image_id = ?', gone)).toBe(0)
    expect(count('SELECT COUNT(*) FROM rush_images WHERE image_id = ?', gone)).toBe(0)
  })

  test('a changed card with no rows is removed, and kept while a collection entry holds it', () => {
    const rows = rushRows(sources())
    writeRush(db, rows, both, { nowIso: NOW })
    const gone: RushRows = { ...rows, cards: rows.cards.filter((c) => c.id !== HOLE) }
    writeRush(db, gone, new Set([HOLE]), { nowIso: NOW })
    for (const t of ['cards WHERE id', 'rush_cards WHERE card_id', 'card_printings WHERE card_id'])
      expect(count(`SELECT COUNT(*) FROM ${t} = ?`, HOLE)).toBe(0)
    expect(count('SELECT COUNT(*) FROM cards WHERE id = ?', SEVENS)).toBe(1)

    // Held by a collection entry: the printing is flagged and the card row stays.
    const printing = db
      .prepare('SELECT id FROM card_printings WHERE card_id = ? LIMIT 1')
      .pluck()
      .get(SEVENS) as number
    const image = db
      .prepare('SELECT image_id FROM card_images WHERE card_id = ?')
      .pluck()
      .get(SEVENS)
    db.prepare(
      `INSERT INTO collection_entries (uid, game, printing_id, image_id, quantity, created_at, updated_at)
       VALUES ('e2', 'rush', ?, ?, 1, 'x', 'x')`
    ).run(printing, image)
    writeRush(db, { ...gone, cards: [] }, new Set([SEVENS]), { nowIso: NOW })
    expect(count('SELECT missing_from_api FROM card_printings WHERE id = ?', printing)).toBe(1)
    expect(count('SELECT COUNT(*) FROM cards WHERE id = ?', SEVENS)).toBe(1)
    expect(count('SELECT COUNT(*) FROM rush_cards WHERE card_id = ?', SEVENS)).toBe(1)
  })

  test('only changed cards are written; an unchanged card keeps its rows and updated_at', () => {
    const rows = rushRows(sources())
    writeRush(db, rows, both, { nowIso: NOW })
    const edited: RushRows = {
      ...rows,
      cards: rows.cards.map((c) => ({ ...c, name: `${c.name} X` })),
      printings: rows.printings.filter((p) => p.cardId !== HOLE)
    }
    writeRush(db, edited, new Set([SEVENS]), { nowIso: '2027-01-01T00:00:00Z' })
    expect(db.prepare('SELECT name, updated_at FROM cards WHERE id = ?').get(HOLE)).toEqual({
      name: 'Dark Hole (Rush Duel)',
      updated_at: NOW
    })
    expect(count('SELECT COUNT(*) FROM card_printings WHERE card_id = ?', HOLE)).toBe(
      rows.printings.filter((p) => p.cardId === HOLE).length
    )
    expect(db.prepare('SELECT name FROM cards WHERE id = ?').pluck().get(SEVENS)).toBe(
      'Sevens Road Magician X'
    )
  })

  test('Yu-Gi-Oh! rows and other Rush rows are untouched', () => {
    db.prepare(
      `INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at, game)
       VALUES (89631139, 'Blue-Eyes White Dragon', 'Normal Monster', 'normal', 'Dragon', '', 'old', 'ygo')`
    ).run()
    db.prepare(
      `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, language, game)
       VALUES (89631139, 'LOB', 'LOB-001', 'Ultra Rare', 'en', 'ygo')`
    ).run()
    const seeded = seedRush(db)
    const before = db.prepare('SELECT * FROM card_printings ORDER BY id').all()
    writeRush(db, rushRows(sources()), both, { nowIso: NOW })
    const after = db.prepare('SELECT * FROM card_printings ORDER BY id').all()
    expect(after.slice(0, before.length)).toEqual(before)
    expect(count("SELECT updated_at FROM cards WHERE game = 'ygo'")).toBe(
      'old' as unknown as number
    )
    expect(count('SELECT COUNT(*) FROM card_images WHERE card_id = ?', seeded.cardIds[0])).toBe(2)
  })

  test('an out-of-range page id is skipped and counted, the rest is written', () => {
    const src = sources()
    src[1].pageId = 2 ** 37
    const rows = rushRows(src)
    const r = writeRush(db, rows, new Set(rows.cards.map((c) => c.id)), { nowIso: NOW })
    expect(r.cards).toBe(1)
    expect(r.skipped).toHaveLength(1)
    expect(count("SELECT COUNT(*) FROM cards WHERE game = 'rush'")).toBe(1)
  })
})
