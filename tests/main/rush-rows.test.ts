import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { rushRows, type RushSource } from '../../scripts/catalog/rush/rows'
import { parseRushPage } from '../../src/main/yugipedia/rush'
import { rushId } from '../../src/shared/games'

const fx = (name: string): string =>
  readFileSync(join(__dirname, '../fixtures/yugipedia/rush', `${name}.wikitext`), 'utf8')

const FILES = [
  'SevensRoadMagician-RDSD0E-JP-C.png',
  'SevensRoadMagician-RDKP01-JP-RR.png',
  'SevensRoadMagician-RDMRP1-JP-OP.png',
  'SevensRoadMagician-RDGRP1-JP-OP.png'
]

function sevens(over: Partial<RushSource> = {}): RushSource {
  return {
    pageId: 707848,
    title: 'Sevens Road Magician',
    page: parseRushPage(fx('Sevens Road Magician'))!,
    galleryFiles: FILES,
    filePageIds: new Map(FILES.map((f, i) => [f, 900001 + i])),
    ...over
  }
}

describe('rushRows', () => {
  test('one card id from the page id, YGO-shaped', () => {
    const r = rushRows([sevens()])
    expect(r.cards).toHaveLength(1)
    expect(r.cards[0]).toMatchObject({
      id: rushId(707848),
      name: 'Sevens Road Magician',
      type: 'Effect Monster',
      frameType: 'effect',
      race: 'Spellcaster',
      attribute: 'DARK'
    })
    expect(r.cards[0].rush.pageId).toBe(707848)
    expect(r.cards[0].desc).toContain(r.cards[0].rush.requirement!)
    expect(r.skipped).toEqual([])
  })

  test('a scanned printing names its file page id, an unscanned one is bare', () => {
    const r = rushRows([sevens()])
    const by = (code: string, rarity: string) =>
      r.printings.find((p) => p.setCode === code && p.setRarity === rarity)!
    expect(by('RD/KP01-JP023', 'Rush Rare').setRarityCode).toBe('RR:900002')
    expect(by('RD/ORP1-JP003', 'Over Rush Rare').setRarityCode).toBe('ORR')
  })

  test('rarities of one code share its proof: one image row, proof 1', () => {
    const r = rushRows([sevens()])
    const rare = r.printings.find((p) => p.setCode === 'RD/MRP1-JP009' && p.setRarity === 'Rare')!
    const secret = r.printings.find(
      (p) => p.setCode === 'RD/MRP1-JP009' && p.setRarity === 'Secret Rare'
    )!
    expect(rare.setRarityCode).toBe('R:900003')
    expect(secret.setRarityCode).toBe('ScR:900003')
    const proofs = r.images.filter((i) => i.file === 'SevensRoadMagician-RDMRP1-JP-OP.png')
    expect(proofs).toEqual([
      expect.objectContaining({ imageId: rushId(900003), proof: 1, cardId: rushId(707848) })
    ])
    expect(new Set(r.images.map((i) => i.imageId)).size).toBe(r.images.length)
  })

  test("the page's image sorts first, the rest by file name", () => {
    const r = rushRows([sevens()])
    expect(r.images.map((i) => [i.file, i.sortOrder])).toEqual([
      ['SevensRoadMagician-RDSD0E-JP-C.png', 0],
      ['SevensRoadMagician-RDGRP1-JP-OP.png', 1],
      ['SevensRoadMagician-RDKP01-JP-RR.png', 2],
      ['SevensRoadMagician-RDMRP1-JP-OP.png', 3]
    ])
  })

  test('a card with no image file has no image rows', () => {
    const r = rushRows([sevens({ galleryFiles: [], filePageIds: new Map() })])
    expect(r.images).toEqual([])
    expect(r.printings.every((p) => !p.setRarityCode.includes(':'))).toBe(true)
  })

  test('one set row per set name, with the code prefix', () => {
    const r = rushRows([sevens()])
    expect(r.sets).toContainEqual({
      setName: 'Deck Mod Pack: Hyperspeed Rush Road!!',
      setCode: 'RD/KP01'
    })
    expect(new Set(r.sets.map((s) => s.setName)).size).toBe(r.sets.length)
  })

  test('a spell is "Spell Card" with its property as race', () => {
    const r = rushRows([
      {
        pageId: 714460,
        title: 'Dark Hole (Rush Duel)',
        page: parseRushPage(fx('Dark Hole (Rush Duel)'))!,
        galleryFiles: [],
        filePageIds: new Map()
      }
    ])
    expect(r.cards[0]).toMatchObject({ type: 'Spell Card', frameType: 'spell', race: 'Normal' })
  })

  test('a page id out of range skips that card, with a reason', () => {
    const r = rushRows([sevens({ pageId: 2 ** 37 }), sevens({ pageId: 5, title: 'Other' })])
    expect(r.cards.map((c) => c.name)).toEqual(['Other'])
    expect(r.skipped).toEqual(['card "Sevens Road Magician": page id 137438953472 is out of range'])
  })

  test('a file page id out of range drops that image only', () => {
    const ids = new Map(FILES.map((f, i) => [f, 900001 + i]))
    ids.set('SevensRoadMagician-RDKP01-JP-RR.png', 2 ** 37)
    const r = rushRows([sevens({ filePageIds: ids })])
    expect(r.printings.find((p) => p.setCode === 'RD/KP01-JP023')!.setRarityCode).toBe('RR')
    expect(r.images.some((i) => i.file.includes('KP01'))).toBe(false)
    expect(r.skipped).toHaveLength(1)
    expect(r.cards).toHaveLength(1)
  })
})
