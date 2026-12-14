import { beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { seededDb } from './helpers'
import { seedRush } from '../fixtures/rush'
import { rushId } from '../../src/shared/games'
import { addEntry, getFacets, listEntries } from '../../src/main/repo/collection'
import { browseCards, browseFacets } from '../../src/main/repo/browse'
import { getStats } from '../../src/main/repo/stats'
import { getCardDetail, searchCards } from '../../src/main/repo/cards'
import { rushFacets } from '../../src/main/repo/rushFilters'
import { LOCAL } from '../../src/main/repo/scope'

const now = new Date('2026-12-09T12:00:00.000Z')
const JA_NAME = 'セブンスロード・マジシャン'

describe('Rush Duel filters, facets, details and Japanese-name search', () => {
  let db: Database.Database
  let rush: { cardIds: number[]; printingIds: number[]; imageIds: number[] }
  const spell = rushId(1002)
  const maximum = rushId(1003)
  const addCard = (
    id: number,
    page: number,
    name: string,
    rc: (string | number | null)[],
    rarity: string,
    set: [string, string]
  ): number => {
    db.prepare(
      `INSERT INTO cards (id, game, name, type, frame_type, race, "desc", updated_at)
       VALUES (?, 'rush', ?, ?, 'rush', '', '', '2026-12-09')`
    ).run(id, name, rc[0])
    db.prepare(
      `INSERT INTO rush_cards (card_id, page_id, ja_name, card_type, attribute, types, level, atk, def,
         maximum_atk, legend, requirement, effect, archseries)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', '[]')`
    ).run(id, page, `ja-${name}`, ...rc)
    db.prepare(
      "INSERT INTO card_images (image_id, game, card_id, sort_order) VALUES (?, 'rush', ?, 0)"
    ).run(rushId(page + 5000), id)
    return Number(
      db
        .prepare(
          `INSERT INTO card_printings (game, card_id, language, set_name, set_code, set_rarity)
           VALUES ('rush', ?, 'ja', ?, ?, ?)`
        )
        .run(id, set[0], set[1], rarity).lastInsertRowid
    )
  }
  const browse = (f: object): string[] =>
    browseCards(db, { sort: 'name', dir: 'asc', ...f }).cards.map((c) => c.name)
  const imageOf = (id: number): number =>
    (db.prepare('SELECT image_id AS i FROM card_images WHERE card_id = ?').get(id) as { i: number })
      .i
  const owned = (f: object): string[] =>
    listEntries(db, { sort: 'name', dir: 'asc', ...f }).map((e) => e.card.name)
  const both = (f: object): string[] => {
    const a = browse(f)
    expect(owned(f)).toEqual(a)
    return a
  }
  const setGame = (game: string): void => {
    db.prepare("DELETE FROM meta WHERE key = 'active_game'").run()
    db.prepare("INSERT INTO meta (key, value) VALUES ('active_game', ?)").run(game)
  }

  beforeEach(async () => {
    db = await seededDb()
    rush = seedRush(db)
    db.prepare('UPDATE rush_cards SET ja_name = ? WHERE card_id = ?').run(JA_NAME, rush.cardIds[0])
    setGame('rush')
    // Cols: card_type, attribute, types, level, atk, def, maximum_atk, legend.
    const p1 = addCard(
      spell,
      1002,
      'Rush Draw',
      ['Spell', null, '[]', null, null, null, null, 0],
      'Common',
      ['Rush Duel Kaiser Pack 01', 'RD/KP01-JP030']
    )
    const p2 = addCard(
      maximum,
      1003,
      'Twin Giant',
      ['Monster', 'EARTH', '["Beast-Warrior"]', 10, 4000, 3000, 6000, 1],
      'Rush Rare (Special Red Version)',
      ['Rush Duel Memorial Rare Pack 1', 'RD/MRP1-JP010']
    )
    addEntry(db, { printingId: rush.printingIds[0], imageId: rush.imageIds[0], quantity: 1 }, now)
    addEntry(db, { printingId: p1, imageId: imageOf(spell), quantity: 1 }, now)
    addEntry(db, { printingId: p2, imageId: imageOf(maximum), quantity: 1 }, now)
  })

  it('narrows by card type, with MAXIMUM and LEGEND as their own values', () => {
    expect(both({ rushCardTypes: ['Spell'] })).toEqual(['Rush Draw'])
    expect(both({ rushCardTypes: ['Monster'] })).toEqual(['Sevens Road Magician', 'Twin Giant'])
    expect(both({ rushCardTypes: ['MAXIMUM'] })).toEqual(['Twin Giant'])
    expect(both({ rushCardTypes: ['LEGEND'] })).toEqual(['Twin Giant'])
    expect(both({ rushCardTypes: ['Spell', 'MAXIMUM'] })).toEqual(['Rush Draw', 'Twin Giant'])
    expect(both({ rushCardTypes: ['Trap'] })).toEqual([])
  })

  it('narrows by attribute, type, rarity and set', () => {
    expect(both({ rushAttributes: ['EARTH'] })).toEqual(['Twin Giant'])
    expect(both({ rushTypes: ['Effect'] })).toEqual(['Sevens Road Magician'])
    expect(both({ rushTypes: ['Beast-Warrior', 'Spellcaster'] })).toEqual([
      'Sevens Road Magician',
      'Twin Giant'
    ])
    // The word before a version: Rush Rare (Special Red Version) is a Rush Rare.
    expect(both({ rushRarities: ['Rush Rare'] })).toEqual(['Sevens Road Magician', 'Twin Giant'])
    expect(both({ rushRarities: ['Common'] })).toEqual(['Rush Draw'])
    // A printing's set: Browse lists the card that has one there, the collection the copy.
    const memorial = { rushSets: ['Rush Duel Memorial Rare Pack 1'] }
    expect(browse(memorial)).toEqual(['Sevens Road Magician', 'Twin Giant'])
    expect(owned(memorial)).toEqual(['Twin Giant'])
    expect(browse({ ...memorial, rushRarities: ['Common'] })).toEqual([])
    expect(owned({ rushSets: ['Rush Duel Kaiser Pack 01'], rushRarities: ['Common'] })).toEqual([
      'Rush Draw'
    ])
  })

  it("a tile shows its printing's own art, the filtered rarity's when filtered (an Over Rush Rare)", () => {
    const [rr, orr] = rush.printingIds
    const code = db.prepare('UPDATE card_printings SET set_rarity_code = ? WHERE id = ?')
    // Neither is the card's main picture (rushId(2001), sort_order 0).
    db.prepare(
      "INSERT INTO card_images (image_id, game, card_id, sort_order) VALUES (?, 'rush', ?, 2)"
    ).run(rushId(2003), rush.cardIds[0])
    code.run('RR:2002', rr)
    code.run('ORR:2003', orr)
    const tile = (f: object): { imageId: number; defaultPrintingId: number | null } =>
      browseCards(db, { sort: 'name', dir: 'asc', ...f }).cards.find(
        (c) => c.id === rush.cardIds[0]
      )!
    expect(tile({ rushRarities: ['Over Rush Rare'] })).toMatchObject({
      defaultPrintingId: orr,
      imageId: rushId(2003)
    })
    expect(tile({})).toMatchObject({ defaultPrintingId: rr, imageId: rushId(2002) })
    // Art the card doesn't have (a stale code) leaves the main picture.
    code.run('RR:9999', rr)
    expect(tile({})).toMatchObject({ imageId: rushId(2001) })
  })

  it('narrows by level, ATK and DEF ranges', () => {
    expect(both({ atkMin: 3000 })).toEqual(['Twin Giant'])
    expect(both({ atkMin: 2000, atkMax: 2500 })).toEqual(['Sevens Road Magician'])
    expect(both({ defMax: 1000 })).toEqual(['Sevens Road Magician'])
    expect(both({ levelMin: 8 })).toEqual(['Twin Giant'])
    expect(both({ levelMin: 1, levelMax: 7 })).toEqual(['Sevens Road Magician'])
  })

  it('finds a card by its Japanese name, in Browse, the collection and the card search', () => {
    expect(both({ q: 'セブンス' })).toEqual(['Sevens Road Magician'])
    expect(both({ q: 'ロード・マジ' })).toEqual(['Sevens Road Magician'])
    expect(both({ q: 'ja-Rush' })).toEqual(['Rush Draw'])
    expect(searchCards(db, 'セブンス').map((r) => r.name)).toEqual(['Sevens Road Magician'])
  })

  it('lists only the values present in the scope', () => {
    const b = browseFacets(db)
    expect(b.rushCardTypes).toEqual(['Monster', 'Spell', 'MAXIMUM', 'LEGEND'])
    expect(b.rushAttributes).toEqual(['DARK', 'EARTH'])
    expect(b.rushTypes).toEqual(['Beast-Warrior', 'Effect', 'Spellcaster'])
    expect(b.rushRarities).toEqual(['Common', 'Secret Rare', 'Rush Rare', 'Over Rush Rare'])
    expect(b.rushSets).toEqual(['Rush Duel Kaiser Pack 01', 'Rush Duel Memorial Rare Pack 1'])
    expect(rushFacets(db, LOCAL, [spell])).toEqual({
      rushCardTypes: ['Spell'],
      rushAttributes: [],
      rushTypes: [],
      rushRarities: ['Common'],
      rushSets: ['Rush Duel Kaiser Pack 01']
    })
    db.prepare('DELETE FROM collection_entries WHERE printing_id = ?').run(rush.printingIds[0])
    const g = getFacets(db)
    expect(g.rushCardTypes).toEqual(['Monster', 'Spell', 'MAXIMUM', 'LEGEND'])
    expect(g.rushAttributes).toEqual(['EARTH'])
    expect(g.rushRarities).toEqual(['Common', 'Rush Rare'])
  })

  it('shows the card-level facts of Sevens Road Magician in its details', () => {
    const facts = getCardDetail(db, rush.cardIds[0])?.card.rush
    expect(facts).toEqual({
      cardType: 'Monster',
      attribute: 'DARK',
      types: ['Spellcaster', 'Effect'],
      level: 7,
      atk: 2400,
      def: 1000,
      maximumAtk: null,
      legend: false,
      requirement: 'Discard 1 card.',
      effect: 'Draw 1 card.',
      jaName: JA_NAME,
      archseries: ['Sevens Road']
    })
    const big = getCardDetail(db, maximum)?.card.rush
    expect(big?.maximumAtk).toBe(6000)
    expect(big?.legend).toBe(true)
  })

  it('counts owned copies by card type for the dashboard, MAXIMUM and LEGEND included in Monster', () => {
    expect(getStats(db).byFrameType).toEqual([
      { frameType: 'Monster', count: 2 },
      { frameType: 'Spell', count: 1 }
    ])
  })

  it('ignores the Rush fields on another game', () => {
    setGame('ygo')
    const plain = browse({})
    expect(plain.length).toBeGreaterThan(0)
    expect(
      browse({
        rushCardTypes: ['Spell'],
        rushAttributes: ['EARTH'],
        rushTypes: ['x'],
        rushRarities: ['Common'],
        rushSets: ['x']
      })
    ).toEqual(plain)
    expect(browse({ rushCardTypes: ['Spell'], rushSets: ['x'] })).toEqual(plain)
    expect(owned({ rushCardTypes: ['Spell'], rushSets: ['x'] })).toEqual(owned({}))
    expect(browseFacets(db).rushCardTypes).toBeUndefined()
  })
})
