import { beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { seededDb } from './helpers'
import { seedPokemon } from '../fixtures/pokemon'
import { seedOnePiece } from '../fixtures/onePiece'
import { seedMagic } from '../fixtures/magic'
import { seedRush } from '../fixtures/rush'
import {
  gameOfId,
  mtgCardId,
  mtgImageId,
  onePieceCardId,
  onePieceImageId,
  rushId
} from '../../src/shared/games'
import { addEntry, getFacets, listEntries } from '../../src/main/repo/collection'
import { browseCards, browseFacets } from '../../src/main/repo/browse'
import { getStats } from '../../src/main/repo/stats'
import { listSets } from '../../src/main/repo/sets'
import { priceCandidates } from '../../src/main/prices/candidates'

const now = new Date('2026-11-04T12:00:00.000Z')

const setGame = (db: Database.Database, game: string): void => {
  db.prepare("DELETE FROM meta WHERE key = 'active_game'").run()
  db.prepare("INSERT INTO meta (key, value) VALUES ('active_game', ?)").run(game)
}

describe('string branches on game, One Piece decided explicitly', () => {
  let db: Database.Database
  let op: { cardIds: number[]; printingIds: number[]; imageIds: number[] }
  let pkm: { cardIds: number[]; printingIds: number[] }

  beforeEach(async () => {
    db = await seededDb()
    pkm = seedPokemon(db)
    op = seedOnePiece(db)
    const ygo = db
      .prepare(
        `SELECT p.id, (SELECT image_id FROM card_images WHERE card_id = p.card_id LIMIT 1) AS imageId
         FROM card_printings p WHERE p.game = 'ygo' AND p.language = 'en' ORDER BY p.id LIMIT 1`
      )
      .get() as { id: number; imageId: number }
    addEntry(db, { printingId: ygo.id, imageId: ygo.imageId, quantity: 2 }, now)
    setGame(db, 'pkm')
    addEntry(db, { printingId: pkm.printingIds[0], imageId: pkm.cardIds[0], quantity: 1 }, now)
    setGame(db, 'op')
    addEntry(db, { printingId: op.printingIds[0], imageId: op.imageIds[0], quantity: 4 }, now)
    // A second card that sorts first by name but last by ATK (a Yu-Gi-Oh column), so a wrong
    // fallback shows.
    const id = onePieceCardId('en', 'OP01-002')
    db.prepare(`UPDATE cards SET atk = 5000 WHERE id = ?`).run(op.cardIds[0])
    db.prepare(
      `INSERT INTO cards (id, game, name, type, frame_type, race, "desc", atk, updated_at)
       VALUES (?, 'op', 'Aaa', 'Character', 'op', '', '', 9000, '2026-11-04')`
    ).run(id)
    db.prepare(
      "INSERT INTO card_images (image_id, game, card_id, sort_order) VALUES (?, 'op', ?, 0)"
    ).run(onePieceImageId('en', 'OP01-002'), id)
    db.prepare(
      `INSERT INTO card_printings (game, card_id, language, set_name, set_code, set_rarity)
       VALUES ('op', ?, 'en', 'ROMANCE DAWN [OP-01]', 'OP01-002', 'C')`
    ).run(id)
  })

  it("stats: byFrameType counts card types on 'op' and is unchanged on the other games", () => {
    expect(getStats(db).byFrameType).toEqual([{ frameType: 'Leader', count: 4 }])
    setGame(db, 'ygo')
    expect(getStats(db).byFrameType.length).toBeGreaterThan(0)
    setGame(db, 'pkm')
    expect(getStats(db).byFrameType.map((f) => f.frameType)).toEqual(['Pokémon'])
  })

  it("facets: 'op' reads no Yu-Gi-Oh columns, Yu-Gi-Oh keeps its lists", () => {
    const f = getFacets(db)
    expect([f.cardTypes, f.attributes, f.archetypes]).toEqual([[], [], []])
    const b = browseFacets(db)
    expect([b.cardTypes, b.attributes, b.races, b.archetypes]).toEqual([[], [], [], []])
    setGame(db, 'ygo')
    expect(getFacets(db).cardTypes.length).toBeGreaterThan(0)
    expect(browseFacets(db).cardTypes.length).toBeGreaterThan(0)
    expect(browseFacets(db).races.length).toBeGreaterThan(0)
  })

  it("browse: atk, def, level and hp fall back to name on 'op'", () => {
    const byName = browseCards(db, { sort: 'name', dir: 'asc' }).cards.map((c) => c.name)
    expect(byName).toEqual(['Aaa', 'Monkey.D.Luffy'])
    for (const sort of ['atk', 'def', 'level', 'hp'] as const) {
      expect(browseCards(db, { sort, dir: 'asc' }).cards.map((c) => c.name)).toEqual(byName)
    }
  })

  it('browse: Yu-Gi-Oh sorts by atk and Pokémon sorts by hp, as before', () => {
    setGame(db, 'ygo')
    const ygoName = browseCards(db, { sort: 'name', dir: 'asc' }).cards.map((c) => c.id)
    const top = db
      .prepare("SELECT atk FROM cards WHERE game = 'ygo' ORDER BY atk DESC LIMIT 1")
      .get() as { atk: number }
    const first = browseCards(db, { sort: 'atk', dir: 'desc' }).cards[0]
    expect(db.prepare('SELECT atk FROM cards WHERE id = ?').get(first.id)).toEqual({ atk: top.atk })
    // hp has no column on Yu-Gi-Oh: it is the name order.
    expect(browseCards(db, { sort: 'hp', dir: 'asc' }).cards.map((c) => c.id)).toEqual(ygoName)
    setGame(db, 'pkm')
    const pkmName = browseCards(db, { sort: 'name', dir: 'asc' }).cards.map((c) => c.id)
    expect(browseCards(db, { sort: 'atk', dir: 'asc' }).cards.map((c) => c.id)).toEqual(pkmName)
  })

  it("nothing from another game shows while 'op' is active", () => {
    expect(listEntries(db, { sort: 'name', dir: 'asc' }).map((e) => e.card.id)).toEqual(op.cardIds)
    const cards = browseCards(db, { sort: 'name', dir: 'asc' }).cards
    expect(cards.length).toBe(2)
    expect(cards.every((c) => c.id >= 2 ** 39 && c.id < 2 ** 40)).toBe(true)
    expect(getStats(db).totalCards).toBe(4)
  })
})

describe('string branches on game, Magic decided explicitly', () => {
  let db: Database.Database
  let mtg: { cardIds: number[]; printingIds: number[]; imageIds: number[] }
  // A second Magic card that sorts first by name but carries a Yu-Gi-Oh ATK, level and attribute,
  // and the set's only Mythic, on a code that sorts after the Rares.
  const aaaId = mtgCardId('en', '11111111-2222-3333-4444-555555555555')
  const aaaImage = mtgImageId('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee')

  beforeEach(async () => {
    db = await seededDb()
    const pkm = seedPokemon(db)
    const op = seedOnePiece(db)
    mtg = seedMagic(db)
    setGame(db, 'pkm')
    addEntry(db, { printingId: pkm.printingIds[0], imageId: pkm.cardIds[0], quantity: 1 }, now)
    setGame(db, 'op')
    addEntry(db, { printingId: op.printingIds[0], imageId: op.imageIds[0], quantity: 4 }, now)
    db.prepare(
      `INSERT INTO cards (id, game, name, type, frame_type, race, "desc", atk, level, attribute, updated_at)
       VALUES (?, 'mtg', 'Aaa', 'Creature', 'mtg', '', '', 9000, 4, 'DARK', '2026-11-09')`
    ).run(aaaId)
    db.prepare(
      "INSERT INTO card_images (image_id, game, card_id, sort_order) VALUES (?, 'mtg', ?, 0)"
    ).run(aaaImage, aaaId)
    db.prepare(
      `INSERT INTO card_printings (game, card_id, language, set_name, set_code, set_rarity)
       VALUES ('mtg', ?, 'en', 'Magic 2015', 'M15-99', 'Mythic')`
    ).run(aaaId)
    db.prepare('UPDATE cards SET atk = 100 WHERE id = ?').run(mtg.cardIds[0])
    setGame(db, 'mtg')
    addEntry(db, { printingId: mtg.printingIds[0], imageId: mtg.imageIds[0], quantity: 3 }, now)
  })

  it("stats: byFrameType counts copies by card type on 'mtg'", () => {
    expect(getStats(db).byFrameType).toEqual([{ frameType: 'Creature', count: 3 }])
  })

  it("facets: 'mtg' has no Yu-Gi-Oh, Pokémon or One Piece facets", () => {
    const f = getFacets(db)
    expect([f.cardTypes, f.attributes, f.archetypes]).toEqual([[], [], []])
    expect(f.rarities).toEqual(['Rare'])
    const b = browseFacets(db)
    expect([b.cardTypes, b.attributes, b.races, b.archetypes]).toEqual([[], [], [], []])
    expect(b.setNames).toEqual(['Magic 2015'])
  })

  it("filters: a Yu-Gi-Oh filter on 'mtg' doesn't throw and doesn't filter", () => {
    const all = listEntries(db, { sort: 'name', dir: 'asc' }).map((e) => e.id)
    expect(all.length).toBe(1)
    for (const f of [
      { attributes: ['LIGHT'] },
      { cardTypes: ['Effect Monster'] },
      { archetypes: ['Blue-Eyes'] },
      { levelMin: 7 },
      { levelMax: 1 }
    ]) {
      expect(listEntries(db, { sort: 'name', dir: 'asc', ...f }).map((e) => e.id)).toEqual(all)
      expect(
        browseCards(db, { sort: 'name', dir: 'asc', ...f, races: ['Dragon'] }).cards.map(
          (c) => c.name
        )
      ).toEqual(['Aaa', 'Serra Angel'])
    }
  })

  it("browse: atk, def, level and hp fall back to name on 'mtg'", () => {
    const byName = browseCards(db, { sort: 'name', dir: 'asc' }).cards.map((c) => c.name)
    expect(byName).toEqual(['Aaa', 'Serra Angel'])
    for (const sort of ['atk', 'def', 'level', 'hp'] as const) {
      expect(browseCards(db, { sort, dir: 'desc' }).cards.map((c) => c.name)).toEqual(
        byName.slice().reverse()
      )
    }
  })

  it('sets: a Mythic ranks above a Rare for the cover, and Magic picks up no pack art', () => {
    const sets = listSets(db)
    expect(sets.map((s) => s.setName)).toEqual(['Magic 2015'])
    expect(sets[0].coverImageId).toBe(aaaImage)
    expect(sets[0].packImageKey).toBeNull()
    expect(sets[0].logoImageKey).toBeNull()
  })

  it("nothing from another game shows while 'mtg' is active", () => {
    expect(listEntries(db, { sort: 'name', dir: 'asc' }).map((e) => e.card.id)).toEqual(mtg.cardIds)
    const cards = browseCards(db, { sort: 'name', dir: 'asc' }).cards
    expect(cards.every((c) => gameOfId(c.id) === 'mtg')).toBe(true)
    expect(getStats(db).totalCards).toBe(3)
    expect(listSets(db).every((s) => s.setName === 'Magic 2015')).toBe(true)
  })
})

describe('string branches on game, Rush decided explicitly', () => {
  let db: Database.Database
  let rush: { cardIds: number[]; printingIds: number[]; imageIds: number[] }
  let ygoPrintingId: number
  // Two more Rush cards in a set with no prices: 'Aaa' (a Rare that sorts first by name and code,
  // with a big ATK and a level) and 'Bbb' (a Rush Rare). Sevens Road Magician's Over Rush Rare
  // printing joins them, so the cover must rank Over Rush Rare > Rush Rare > Rare.
  const aaaId = rushId(3001)
  const bbbId = rushId(3002)
  const aaaImage = rushId(4001)
  const bbbImage = rushId(4002)

  beforeEach(async () => {
    db = await seededDb()
    const pkm = seedPokemon(db)
    const mtg = seedMagic(db)
    rush = seedRush(db)
    const ygo = db
      .prepare(
        `SELECT p.id, i.image_id FROM card_printings p JOIN card_images i ON i.card_id = p.card_id
         WHERE p.game = 'ygo' AND p.language = 'en' ORDER BY p.id LIMIT 1`
      )
      .get() as { id: number; image_id: number }
    ygoPrintingId = ygo.id
    setGame(db, 'ygo')
    addEntry(db, { printingId: ygo.id, imageId: ygo.image_id, quantity: 1 }, now)
    setGame(db, 'pkm')
    addEntry(db, { printingId: pkm.printingIds[0], imageId: pkm.cardIds[0], quantity: 1 }, now)
    setGame(db, 'mtg')
    addEntry(db, { printingId: mtg.printingIds[0], imageId: mtg.imageIds[0], quantity: 2 }, now)
    const card = db.prepare(
      `INSERT INTO cards (id, game, name, type, frame_type, race, "desc", atk, level, attribute,
         updated_at)
       VALUES (?, 'rush', ?, 'Monster', 'rush', 'Dragon', '', ?, ?, 'LIGHT', '2026-12-08')`
    )
    card.run(aaaId, 'Aaa', 9000, 10)
    card.run(bbbId, 'Bbb', 0, 1)
    const image = db.prepare(
      "INSERT INTO card_images (image_id, game, card_id, sort_order) VALUES (?, 'rush', ?, 0)"
    )
    image.run(aaaImage, aaaId)
    image.run(bbbImage, bbbId)
    const printing = db.prepare(
      `INSERT INTO card_printings (game, card_id, language, set_name, set_code, set_rarity)
       VALUES ('rush', ?, 'ja', 'Rush Duel Test Pack', ?, ?)`
    )
    printing.run(aaaId, 'RD/TST1-JP001', 'Rare')
    printing.run(bbbId, 'RD/TST1-JP002', 'Rush Rare')
    printing.run(rush.cardIds[0], 'RD/TST1-JP003', 'Over Rush Rare')
    setGame(db, 'rush')
    addEntry(db, { printingId: rush.printingIds[0], imageId: rush.imageIds[0], quantity: 3 }, now)
  })

  it("stats: byFrameType counts copies by card type on 'rush'", () => {
    expect(getStats(db).byFrameType).toEqual([{ frameType: 'Monster', count: 3 }])
  })

  it("facets: 'rush' has no Yu-Gi-Oh, Pokémon, One Piece or Magic facets", () => {
    const f = getFacets(db)
    expect([f.cardTypes, f.attributes, f.archetypes]).toEqual([[], [], []])
    expect(f.rarities).toEqual(['Rush Rare'])
    const b = browseFacets(db)
    expect([b.cardTypes, b.attributes, b.races, b.archetypes]).toEqual([[], [], [], []])
    expect(b.setNames).toEqual([
      'Rush Duel Kaiser Pack 01',
      'Rush Duel Memorial Rare Pack 1',
      'Rush Duel Test Pack'
    ])
  })

  it("filters: a Yu-Gi-Oh filter on 'rush' doesn't throw and doesn't filter", () => {
    const all = listEntries(db, { sort: 'name', dir: 'asc' }).map((e) => e.id)
    expect(all.length).toBe(1)
    for (const f of [
      { attributes: ['DARK'] },
      { cardTypes: ['Effect Monster'] },
      // Level is Rush's own range filter now (see rush-filters.test.ts), not a Yu-Gi-Oh one.
      { archetypes: ['Blue-Eyes'] }
    ]) {
      expect(listEntries(db, { sort: 'name', dir: 'asc', ...f }).map((e) => e.id)).toEqual(all)
      expect(
        browseCards(db, { sort: 'name', dir: 'asc', ...f, races: ['Fiend'] }).cards.map(
          (c) => c.name
        )
      ).toEqual(['Aaa', 'Bbb', 'Sevens Road Magician'])
    }
  })

  it("browse: atk, def, level and hp fall back to name on 'rush'", () => {
    const byName = browseCards(db, { sort: 'name', dir: 'asc' }).cards.map((c) => c.name)
    expect(byName).toEqual(['Aaa', 'Bbb', 'Sevens Road Magician'])
    for (const sort of ['atk', 'def', 'level', 'hp'] as const) {
      expect(browseCards(db, { sort, dir: 'desc' }).cards.map((c) => c.name)).toEqual(
        byName.slice().reverse()
      )
    }
  })

  it('sets: Over Rush Rare ranks above Rush Rare above Rare for the cover, and no pack art', () => {
    const cover = (): number | null | undefined =>
      listSets(db).find((s) => s.setName === 'Rush Duel Test Pack')?.coverImageId
    expect(cover()).toBe(rush.imageIds[0])
    db.prepare("DELETE FROM card_printings WHERE set_code = 'RD/TST1-JP003'").run()
    expect(cover()).toBe(bbbImage)
    for (const s of listSets(db)) {
      expect(s.packImageKey).toBeNull()
      expect(s.logoImageKey).toBeNull()
    }
  })

  it("nothing from another game shows while 'rush' is active", () => {
    expect(listEntries(db, { sort: 'name', dir: 'asc' }).map((e) => e.card.id)).toEqual(
      rush.cardIds
    )
    const cards = browseCards(db, { sort: 'name', dir: 'asc' }).cards
    expect(cards.every((c) => gameOfId(c.id) === 'rush')).toBe(true)
    expect(getStats(db).totalCards).toBe(3)
    expect(listSets(db).every((s) => s.setName.startsWith('Rush Duel'))).toBe(true)
  })

  it('prices: the eBay candidate query takes no Rush printing (Kind A, Yu-Gi-Oh! only)', () => {
    const ids = priceCandidates(db, now).map((c) => c.id)
    expect(ids).toContain(ygoPrintingId)
    for (const id of rush.printingIds) expect(ids).not.toContain(id)
  })
})
