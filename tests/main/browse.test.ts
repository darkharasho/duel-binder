import { describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { browseCards, browseFacets, browseFacetsFast } from '../../src/main/repo/browse'
import { addEntry } from '../../src/main/repo/collection'
import { pokemonId } from '../../src/shared/games'
import { seedPokemon } from '../fixtures/pokemon'
import { seededDb } from './helpers'
import { forgetSearchTerms } from '../../src/main/repo/searchTerms'

const names = (p: { cards: { name: string }[] }): string[] => p.cards.map((c) => c.name)

const cardId = (db: Database.Database, name: string): number =>
  (db.prepare('SELECT id FROM cards WHERE name = ?').get(name) as { id: number }).id

/**
 * The seeded cards plus foreign printings: Pot of Greed in German (a set dated only in English),
 * Harpie's Feather Duster (no English printing) in Japanese (a dated set) and in German (undated).
 */
async function multilingualDb(): Promise<Database.Database> {
  const db = await seededDb()
  const set = db.prepare(
    "INSERT OR REPLACE INTO sets (game, language, set_name, set_code, tcg_date) VALUES ('ygo', ?, ?, ?, ?)"
  )
  set.run('en', 'Legendary Collection', 'LCYW', '2010-10-05')
  set.run('de', 'Legendary Collection', 'LCYW', null)
  set.run('ja', 'Dark Beginning', 'DB1', '2004-12-01')
  set.run('de', 'Undated Set', 'UND', null)
  const printing = db.prepare(
    "INSERT INTO card_printings (game, card_id, language, set_name, set_code, set_rarity) VALUES ('ygo', ?, ?, ?, ?, ?)"
  )
  printing.run(
    cardId(db, 'Pot of Greed'),
    'de',
    'Legendary Collection',
    'LCYW-DE001',
    'Secret Rare'
  )
  printing.run(cardId(db, "Harpie's Feather Duster"), 'ja', 'Dark Beginning', 'DB1-JP001', 'Rare')
  printing.run(cardId(db, "Harpie's Feather Duster"), 'de', 'Undated Set', 'UND-DE001', 'Common')
  return db
}

describe('browseCards', () => {
  it('lists every card, owned or not, sorted by name', async () => {
    const db = await seededDb()
    const page = browseCards(db, { sort: 'name', dir: 'asc' })
    expect(page.total).toBe(3)
    expect(names(page)).toEqual(['Dark Magician', "Harpie's Feather Duster", 'Pot of Greed'])
    expect(page.cards[0]).toMatchObject({ owned: 0, price: 7.5, atk: 2500, level: 7 })
    expect(page.cards[0].defaultPrintingId).not.toBeNull()
    expect(page.cards[1].defaultPrintingId).toBeNull()
  })

  it('a set-code search makes the tile that printing, owned or not', async () => {
    const db = await seededDb()
    const dm = cardId(db, 'Dark Magician')
    const printingOf = (code: string): number =>
      (db.prepare('SELECT id FROM card_printings WHERE set_code = ?').get(code) as { id: number })
        .id
    const image = (
      db.prepare('SELECT image_id FROM card_images WHERE card_id = ?').get(dm) as {
        image_id: number
      }
    ).image_id
    // Owning LOB-EN005 must not make an SDY-006 search open that copy.
    addEntry(db, { printingId: printingOf('LOB-EN005'), imageId: image, quantity: 1 })
    const [tile] = browseCards(db, { q: 'sdy-006', sort: 'name', dir: 'asc' }).cards
    expect(tile).toMatchObject({
      name: 'Dark Magician',
      focusPrintingId: printingOf('SDY-006'),
      defaultPrintingId: printingOf('SDY-006'),
      focusLabel: 'SDY-006'
    })
    // A name search keeps the plain tile.
    expect(
      browseCards(db, { q: 'dark magician', sort: 'name', dir: 'asc' }).cards[0]
    ).not.toHaveProperty('focusPrintingId')
  })

  it('searches names and set codes, and filters by type and set', async () => {
    const db = await seededDb()
    expect(names(browseCards(db, { q: 'pot', sort: 'name', dir: 'asc' }))).toEqual(['Pot of Greed'])
    expect(names(browseCards(db, { q: 'SDY', sort: 'name', dir: 'asc' }))).toEqual([
      'Dark Magician'
    ])
    expect(names(browseCards(db, { cardTypes: ['Spell Card'], sort: 'name', dir: 'asc' }))).toEqual(
      ["Harpie's Feather Duster", 'Pot of Greed']
    )
    expect(
      names(browseCards(db, { setNames: ['Starter Deck: Yugi'], sort: 'name', dir: 'asc' }))
    ).toEqual(['Dark Magician'])
  })

  it('falls back to name for a sort value that is a prototype key', async () => {
    const db = await seededDb()
    for (const sort of ['__proto__', 'constructor', 'toString']) {
      const page = browseCards(db, { sort: sort as 'name', dir: 'asc' })
      expect(names(page)).toEqual(['Dark Magician', "Harpie's Feather Duster", 'Pot of Greed'])
    }
  })

  it('sorts by price with unpriced cards last either way', async () => {
    const db = await seededDb()
    expect(names(browseCards(db, { sort: 'price', dir: 'desc' }))).toEqual([
      'Dark Magician',
      'Pot of Greed',
      "Harpie's Feather Duster"
    ])
    expect(names(browseCards(db, { sort: 'price', dir: 'asc' }))[2]).toBe("Harpie's Feather Duster")
  })

  it('splits owned from not owned and counts copies', async () => {
    const db = await seededDb()
    const dm = browseCards(db, { q: 'dark magician', sort: 'name', dir: 'asc' }).cards[0]
    addEntry(db, { printingId: dm.defaultPrintingId as number, imageId: dm.imageId, quantity: 2 })
    const owned = browseCards(db, { owned: 'owned', sort: 'name', dir: 'asc' })
    expect(owned.total).toBe(1)
    expect(owned.cards[0]).toMatchObject({ name: 'Dark Magician', owned: 2 })
    expect(browseCards(db, { owned: 'missing', sort: 'name', dir: 'asc' }).total).toBe(2)
  })

  it('pages with offset and limit', async () => {
    const db = await seededDb()
    const page = browseCards(db, { sort: 'name', dir: 'asc', offset: 1, limit: 1 })
    expect(page.total).toBe(3)
    expect(names(page)).toEqual(["Harpie's Feather Duster"])
  })
})

describe('browseCards by language', () => {
  const BY_NAME = { sort: 'name', dir: 'asc' } as const

  it('lists the cards with a printing in the language; none is every language', async () => {
    const db = await multilingualDb()
    expect(names(browseCards(db, { ...BY_NAME, language: 'en' }))).toEqual([
      'Dark Magician',
      'Pot of Greed'
    ])
    expect(names(browseCards(db, { ...BY_NAME, language: 'de' }))).toEqual([
      "Harpie's Feather Duster",
      'Pot of Greed'
    ])
    expect(names(browseCards(db, { ...BY_NAME, language: 'ja' }))).toEqual([
      "Harpie's Feather Duster"
    ])
    expect(browseCards(db, { ...BY_NAME, language: 'ko' }).total).toBe(0)
    expect(browseCards(db, BY_NAME).total).toBe(3)
    // A code that isn't a language counts as every language rather than reaching the SQL.
    expect(browseCards(db, { ...BY_NAME, language: "en' OR 1=1 --" as 'en' }).total).toBe(3)
  })

  it("set, rarity and set-code search match the language's printings", async () => {
    const db = await multilingualDb()
    const secret = { ...BY_NAME, rarities: ['Secret Rare'] }
    expect(names(browseCards(db, { ...secret, language: 'de' }))).toEqual(['Pot of Greed'])
    expect(browseCards(db, { ...secret, language: 'en' }).total).toBe(0)
    expect(names(browseCards(db, secret))).toEqual(['Pot of Greed'])
    const set = { ...BY_NAME, setNames: ['Legendary Collection'] }
    expect(browseCards(db, { ...set, language: 'en' }).total).toBe(0)
    expect(names(browseCards(db, { ...set, language: 'de' }))).toEqual(['Pot of Greed'])
    expect(browseCards(db, { ...BY_NAME, q: 'LCYW', language: 'en' }).total).toBe(0)
    expect(names(browseCards(db, { ...BY_NAME, q: 'LCYW', language: 'de' }))).toEqual([
      'Pot of Greed'
    ])
  })

  it('an art variant is its own rarity, kept in its rarity or apart, and its printing is preselected', async () => {
    const db = await seededDb()
    const dm = cardId(db, 'Dark Magician')
    const printing = db.prepare(
      `INSERT INTO card_printings (game, card_id, language, set_name, set_code, set_rarity, variant)
       VALUES ('ygo', ?, 'en', ?, ?, ?, ?) RETURNING id`
    )
    // RA05 keeps the overframe apart from its rarity; MAMS names it in the rarity.
    const ra05 = (
      printing.get(dm, 'Rarity Collection 5', 'RA05-EN141', 'Ultra Rare', 'Overframe') as {
        id: number
      }
    ).id
    printing.get(dm, 'Rarity Collection 5', 'RA05-EN001', 'Ultra Rare', null)
    const pot = cardId(db, 'Pot of Greed')
    const mams = (
      printing.get(pot, 'Magnificent Maestros', 'MAMS-EN001', 'Ultra Rare (Overframe)', null) as {
        id: number
      }
    ).id
    expect(browseFacets(db).rarities).toContain('Ultra Rare (Overframe)')
    const overframe = browseCards(db, { ...BY_NAME, rarities: ['Ultra Rare (Overframe)'] })
    expect(overframe.cards.map((c) => [c.name, c.defaultPrintingId])).toEqual([
      ['Dark Magician', ra05],
      ['Pot of Greed', mams]
    ])
    // The plain rarity leaves the overframe-only card out.
    expect(names(browseCards(db, { ...BY_NAME, rarities: ['Ultra Rare'] }))).toEqual([
      'Dark Magician'
    ])
  })

  it("dates and preselects the language's printings, an undated set taking its English date", async () => {
    const db = await multilingualDb()
    const de = browseCards(db, { sort: 'released', dir: 'desc', language: 'de' }).cards
    // Pot of Greed's German set has no date of its own; Harpie's is dated nowhere, so it goes last.
    expect(de.map((c) => [c.name, c.releasedAt])).toEqual([
      ['Pot of Greed', '2010-10-05'],
      ["Harpie's Feather Duster", null]
    ])
    const lang = (id: number | null): string =>
      (
        db.prepare('SELECT language FROM card_printings WHERE id = ?').get(id) as {
          language: string
        }
      ).language
    expect(de.map((c) => lang(c.defaultPrintingId))).toEqual(['de', 'de'])
    const ja = browseCards(db, { ...BY_NAME, language: 'ja' }).cards[0]
    expect(ja.releasedAt).toBe('2004-12-01')
    // With every language, an English printing is preselected when there is one.
    const all = browseCards(db, BY_NAME).cards
    expect(all.map((c) => lang(c.defaultPrintingId))).toEqual(['en', 'ja', 'en'])
  })

  it('works for Pokémon languages', async () => {
    const db = await seededDb()
    seedPokemon(db)
    const zh = pokemonId('zh-hans/test-001')
    db.prepare(
      `INSERT INTO cards (id, game, name, type, frame_type, race, "desc", updated_at)
       VALUES (?, 'pkm', '皮卡丘', 'Pokémon', 'pokemon', '', '', '2026-10-29')`
    ).run(zh)
    db.prepare(
      `INSERT INTO pokemon_cards (card_id, category, hp, types, stage, rarity, illustrator, source_id)
       VALUES (?, 'Pokémon', 60, '[]', 'Basic', 'Common', 'x', 'zh-hans/test-001')`
    ).run(zh)
    db.prepare(
      `INSERT INTO card_printings (game, card_id, language, set_name, set_code, set_rarity)
       VALUES ('pkm', ?, 'zh-hans', '测试', 'CS1 001/100', 'Normal')`
    ).run(zh)
    db.prepare("INSERT INTO meta (key, value) VALUES ('active_game', 'pkm')").run()
    expect(names(browseCards(db, { ...BY_NAME, language: 'en' }))).toEqual(['Pikachu'])
    expect(names(browseCards(db, { ...BY_NAME, language: 'ja' }))).toEqual(['ピカチュウ'])
    expect(names(browseCards(db, { ...BY_NAME, language: 'zh-hans' }))).toEqual(['皮卡丘'])
    expect(browseCards(db, BY_NAME).total).toBe(3)
    expect(browseFacets(db, undefined, 'zh-hans').setNames).toEqual(['测试'])
    expect(browseFacets(db).languages).toEqual(['en', 'ja', 'zh-hans'])
  })

  it("prices a market-only game's card from its cheapest priced printing, and sorts by it", async () => {
    const db = await seededDb()
    seedPokemon(db)
    db.prepare("INSERT INTO meta (key, value) VALUES ('active_game', 'pkm')").run()
    const pika = cardId(db, 'Pikachu')
    const pikaJa = cardId(db, 'ピカチュウ')
    const add = db.prepare(
      `INSERT INTO card_printings (game, card_id, language, set_name, set_code, set_rarity, market_price)
       VALUES ('pkm', ?, ?, 'Price Test', ?, 'Rare', ?)`
    )
    add.run(pika, 'en', 'PT 001', 4.25)
    add.run(pika, 'en', 'PT 002', 12)
    add.run(pikaJa, 'ja', 'PT 003', 0.5)
    const byPrice = browseCards(db, { sort: 'price', dir: 'desc' })
    expect(byPrice.cards.map((c) => [c.name, c.price])).toEqual([
      ['Pikachu', 4.25],
      ['ピカチュウ', 0.5]
    ])
    expect(browseCards(db, { sort: 'price', dir: 'asc' }).cards[0].name).toBe('ピカチュウ')
    // A language filter prices from that language's printings only.
    expect(browseCards(db, { ...BY_NAME, language: 'ja' }).cards[0].price).toBe(0.5)
  })
})

describe('browseFacets', () => {
  it("lists the language's sets and rarities, and the languages with printings", async () => {
    const db = await multilingualDb()
    const de = browseFacets(db, undefined, 'de')
    expect(de.setNames).toEqual(['Legendary Collection', 'Undated Set'])
    expect(de.rarities).toEqual(['Common', 'Secret Rare'])
    const en = browseFacets(db, undefined, 'en')
    expect(en.setNames).not.toContain('Legendary Collection')
    expect(en.rarities).toEqual(['Rare', 'Ultra Rare'])
    expect(browseFacets(db).rarities).toEqual(['Common', 'Rare', 'Secret Rare', 'Ultra Rare'])
    expect(browseFacets(db).languages).toEqual(['en', 'ja', 'de'])
    // Each language keeps its own rollup.
    expect(browseFacetsFast(db, undefined, 'de')).toEqual(de)
    expect(browseFacetsFast(db, undefined, 'en')).toEqual(en)
  })

  it('lists options from the whole database', async () => {
    const db = await seededDb()
    const f = browseFacets(db)
    expect(f.cardTypes).toEqual(['Normal Monster', 'Spell Card'])
    expect(f.races).toContain('Spellcaster')
    expect(f.setNames).toContain('Starter Deck: Yugi')
    expect(f.rarities).toEqual(['Rare', 'Ultra Rare'])
  })
})

describe('browseCards with set, rarity and code words', () => {
  const BY_NAME = { sort: 'name', dir: 'asc' } as const
  const charizard = pokemonId('test/charizard')

  /** Charizard in Lost Origin (LOR 020) and its Trainer Gallery (TG03), plus Pikachu. */
  async function lostOriginDb(): Promise<{ db: Database.Database; lor: number; tg: number }> {
    const db = await seededDb()
    seedPokemon(db)
    db.prepare("INSERT INTO meta (key, value) VALUES ('active_game', 'pkm')").run()
    db.prepare(
      `INSERT INTO cards (id, game, name, type, frame_type, race, "desc", updated_at)
       VALUES (?, 'pkm', 'Charizard', 'Pokémon', 'pokemon', 'Stage 2', '', '2026-11-21')`
    ).run(charizard)
    db.prepare(
      "INSERT INTO card_images (image_id, game, card_id, sort_order) VALUES (?, 'pkm', ?, 0)"
    ).run(charizard, charizard)
    const set = db.prepare(
      "INSERT INTO sets (game, language, set_name, set_code, tcg_date) VALUES ('pkm', 'en', ?, ?, '2022-09-09')"
    )
    set.run('Lost Origin', 'LOR')
    set.run('Lost Origin Trainer Gallery', 'LOR:TG')
    const printing = db.prepare(
      `INSERT INTO card_printings (game, card_id, language, set_name, set_code, set_rarity)
       VALUES ('pkm', ?, 'en', ?, ?, ?)`
    )
    const lor = Number(
      printing.run(charizard, 'Lost Origin', 'LOR 020/196', 'Rare').lastInsertRowid
    )
    const tg = Number(
      printing.run(charizard, 'Lost Origin Trainer Gallery', 'LOR:TG TG03/30', 'Rare Holo')
        .lastInsertRowid
    )
    db.exec("INSERT INTO cards_fts(cards_fts) VALUES('rebuild')")
    return { db, lor, tg }
  }

  it('lists the version set words name first, as its own tile', async () => {
    const { db, tg } = await lostOriginDb()
    const page = browseCards(db, { ...BY_NAME, q: 'trainer gallery charizard' })
    expect(page.cards[0]).toMatchObject({
      id: charizard,
      name: 'Charizard',
      imageId: charizard,
      defaultPrintingId: tg,
      focusPrintingId: tg,
      focusLabel: 'LOR TG03/30'
    })
    expect(page.total).toBe(page.cards.length)
  })

  it('leaves a plain name search as it was', async () => {
    const { db } = await lostOriginDb()
    const page = browseCards(db, { ...BY_NAME, q: 'charizard' })
    expect(page.total).toBe(1)
    expect(page.cards).toHaveLength(1)
    expect(page.cards[0].name).toBe('Charizard')
    expect(page.cards[0]).not.toHaveProperty('focusPrintingId')
    expect(page.cards[0]).not.toHaveProperty('focusLabel')
  })

  it('adds no field-word tiles when the card search finds cards', async () => {
    const { db } = await lostOriginDb()
    // "lor 020" names LOR 020 by code and number, but its set code already finds the card.
    const page = browseCards(db, { ...BY_NAME, q: 'lor 020' })
    expect(page.total).toBe(1)
    expect(page.cards.map((c) => c.focusPrintingId ?? c.name)).toEqual(['Charizard'])
  })

  it('skips the field-word lookups when the card search finds cards', async () => {
    const { db } = await lostOriginDb()
    const prepare = vi.spyOn(db, 'prepare')
    const fieldSql = (): string[] =>
      prepare.mock.calls
        .map(([sql]) => String(sql))
        .filter((sql) =>
          /COUNT\(\*\) AS n FROM sets|bm25\(cards_fts\) LIMIT|s\.tcg_date DESC, p\.id/.test(sql)
        )
    browseCards(db, { ...BY_NAME, q: 'lor 020' })
    expect(fieldSql()).toEqual([])
    // With nothing found, the same lookups do run.
    browseCards(db, { ...BY_NAME, q: 'trainer gallery charizard' })
    expect(fieldSql()).not.toEqual([])
  })

  it('counts term tiles in the total and pages through them before the card tiles', async () => {
    const { db, lor, tg } = await lostOriginDb()
    db.prepare(
      `INSERT INTO search_terms (game, phrase, phrase_key, kind, target_kind, target, status, source, created_at)
       VALUES ('pkm', 'charizard', 'charizard', 'nickname', 'card', ?, 'approved', 'owner', '2026-11-21')`
    ).run(JSON.stringify({ cardIds: [charizard] }))
    forgetSearchTerms(db)
    const tiles = (offset: number, limit: number) =>
      browseCards(db, { ...BY_NAME, q: 'charizard', offset, limit }).cards.map(
        (c) => c.focusPrintingId ?? c.name
      )
    expect(browseCards(db, { ...BY_NAME, q: 'charizard' }).total).toBe(3)
    expect(tiles(0, 10)).toEqual([lor, tg, 'Charizard'])
    expect(tiles(0, 2)).toEqual([lor, tg])
    expect(tiles(1, 2)).toEqual([tg, 'Charizard'])
    expect(tiles(2, 1)).toEqual(['Charizard'])
    expect(tiles(3, 1)).toEqual([])
  })

  it('keeps other filters on version tiles', async () => {
    const { db } = await lostOriginDb()
    const page = browseCards(db, { ...BY_NAME, q: 'trainer gallery charizard', owned: 'owned' })
    expect(page).toEqual({ total: 0, cards: [] })
  })
})
