import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  parseRushGallery,
  parseRushPage,
  rushPrintingFile,
  rushSkipReason
} from '../../src/main/yugipedia/rush'
import { rushId } from '../../src/shared/games/ids'
import { rushPrintingImageId, rushRarityAbbr } from '../../src/shared/games/rush'

const fx = (title: string): string =>
  readFileSync(
    join(__dirname, '..', 'fixtures', 'yugipedia', 'rush', `${title.replace(':', ' - ')}.wikitext`),
    'utf8'
  )

describe('parseRushPage', () => {
  it('reads a Rush monster page', () => {
    const p = parseRushPage(fx('Sevens Road Magician'))
    expect(p).not.toBeNull()
    expect(p).toMatchObject({
      jaName: 'セブンスロード・マジシャン',
      cardType: 'Monster',
      property: null,
      attribute: 'DARK',
      types: ['Spellcaster', 'Effect'],
      level: 7,
      atk: 2100,
      def: 1500,
      maximumAtk: null,
      legend: false,
      requirement: 'Send the top card of your Deck to the Graveyard.',
      archseries: ['Sevens Road'],
      image: 'SevensRoadMagician-RDSD0E-JP-C.png'
    })
    expect(p!.effect).toMatch(/^This card gains ATK equal to/)
    expect(p!.printings).toContainEqual({
      code: 'RD/KP01-JP023',
      setName: 'Deck Mod Pack: Hyperspeed Rush Road!!',
      rarity: 'Rush Rare'
    })
    // jp_sets only: no Korean printings.
    expect(p!.printings.every((x) => x.code.includes('-JP'))).toBe(true)
    expect(p!.printings).toHaveLength(19)
  })

  it('makes one printing per rarity on a "Rare, Secret Rare" line', () => {
    const p = parseRushPage(fx('Sevens Road Magician'))!
    expect(p.printings.filter((x) => x.code === 'RD/MRP1-JP009')).toEqual([
      { code: 'RD/MRP1-JP009', setName: 'Megaroad Pack', rarity: 'Rare' },
      { code: 'RD/MRP1-JP009', setName: 'Megaroad Pack', rarity: 'Secret Rare' }
    ])
  })

  it('keeps a bracketed version whole', () => {
    const p = parseRushPage(fx('Sevens Road Magician'))!
    expect(p.printings).toContainEqual({
      code: 'RD/D001-JP001',
      setName: 'Yu-Gi-Oh! SEVENS Complete Challenge 1',
      rarity: 'Rush Rare (Special Red Version)'
    })
    const bewd = parseRushPage(fx('Blue-Eyes White Dragon (Rush Duel)'))!
    expect(bewd.printings).toContainEqual({
      code: 'RD/P004-JP001',
      setName: '"Blue-Eyes White Dragon Secret Rare Special Blue Version" GET Campaign',
      rarity: 'Secret Rare (Special Blue Version)'
    })
  })

  it('reads a MAXIMUM monster and its two sides', () => {
    const centre = parseRushPage(fx('Yggdrago the Sky Emperor'))!
    expect(centre).toMatchObject({
      jaName: '天帝龍樹ユグドラゴ',
      types: ['Cyberse', 'Maximum', 'Effect'],
      level: 10,
      atk: 2000,
      def: 0,
      maximumAtk: 4000,
      requirement: 'Maximum Mode'
    })
    const left = parseRushPage(fx('Yggdrago the Sky Emperor (L)'))!
    expect(left).toMatchObject({ level: 4, atk: 900, def: 0, maximumAtk: null })
    expect(left.types).toContain('Maximum')
    expect(left.printings).toContainEqual({
      code: 'RD/MAX1-JP010',
      setName: 'Maximum Ultra Enhancement Pack',
      rarity: 'Rush Rare'
    })
    const right = parseRushPage(fx('Yggdrago the Sky Emperor (R)'))!
    expect(right).toMatchObject({ level: 3, atk: 600, maximumAtk: null })
  })

  it('marks a LEGEND card from its misc list', () => {
    const p = parseRushPage(fx('Blue-Eyes White Dragon (Rush Duel)'))!
    expect(p.legend).toBe(true)
    expect(p.types).toEqual(['Dragon', 'Normal'])
    expect(p.requirement).toBeNull()
    expect(p.archseries).toEqual(['Blue-Eyes (Rush Duel)'])
    expect(p.printings.filter((x) => x.code === 'RD/LP01-JP028').map((x) => x.rarity)).toEqual([
      'Ultra Rare',
      'Secret Rare'
    ])
  })

  it('reads a Spell', () => {
    const p = parseRushPage(fx('Dark Hole (Rush Duel)'))!
    expect(p).toMatchObject({
      cardType: 'Spell',
      property: 'Normal',
      attribute: null,
      types: [],
      level: null,
      atk: null,
      def: null,
      legend: true,
      requirement: 'None',
      effect: 'Destroy all monsters on the field.',
      archseries: [],
      image: 'DarkHole-RDORP3-JP-ORR.png'
    })
    expect(p.printings).toHaveLength(6)
  })

  it('reads a Trap', () => {
    const p = parseRushPage(fx('Mirror Force (Rush Duel)'))!
    expect(p).toMatchObject({ cardType: 'Trap', property: 'Normal', legend: true })
    expect(p.printings.map((x) => x.code)).toEqual([
      'RD/DD01-JP003',
      'RD/HC01-JP033',
      'RD/SD0E-JP039'
    ])
  })

  it('is null for a page with no jp_sets', () => {
    expect(parseRushPage(fx('The Legacy of Zeil'))).toBeNull()
  })

  it('is null for a page with no CardTable2', () => {
    expect(parseRushPage('{{Navigation}}\nSome text')).toBeNull()
  })
})

describe('rushSkipReason', () => {
  it('is "not a card" for Duel Markers, Skill Cards and non-game pages', () => {
    expect(rushSkipReason(fx('Duel Marker (Aitsu)'))).toBe('not a card')
    expect(rushSkipReason(fx('Romin Kassidy (Skill Card)'))).toBe('not a card')
    expect(rushSkipReason(fx('The Legacy of Zeil'))).toBe('not a card')
    // Written {{Cardtable2 (lower-case t), which the wiki takes as the same template
    expect(rushSkipReason(fx('Yuga Ohdo (Skill Card)'))).toBe('not a card')
  })

  it('is "no Japanese printing" for announced, English-only and set-less event cards', () => {
    // RD/KP28-JP0?? with no rarity yet
    expect(parseRushPage(fx('Mokey Mokey King (Rush Duel)'))).toBeNull()
    expect(rushSkipReason(fx('Mokey Mokey King (Rush Duel)'))).toBe('no Japanese printing')
    // en_sets only (a World Championship prize card)
    expect(rushSkipReason(fx('Silver Belfry Battery Bastion (Rush Duel)'))).toBe(
      'no Japanese printing'
    )
    // "; Wai Wai Rush Party; Common": no set code
    expect(rushSkipReason(fx('Monster Reborn (Wai Wai Rush Party)'))).toBe('no Japanese printing')
  })

  it('is null for a page with no CardTable2, and for a card the catalog reads', () => {
    expect(rushSkipReason('{{Navigation}}\nSome text')).toBeNull()
    expect(rushSkipReason(fx('Sevens Road Magician'))).toBeNull()
  })
})

describe('parseRushGallery', () => {
  const lines = parseRushGallery(fx('Card Gallery:Sevens Road Magician'))

  it('keeps only the Japanese Rush block', () => {
    expect(lines.every((l) => l.code.includes('-JP'))).toBe(true)
    expect(lines).toHaveLength(36)
  })

  it('reads scan lines and marks ":: OP" lines as proofs', () => {
    expect(lines).toContainEqual({ code: 'RD/KP01-JP023', abbr: 'RR', proof: false })
    expect(lines).toContainEqual({ code: 'RD/KP01-JP023', abbr: '', proof: true })
    expect(lines).toContainEqual({ code: 'RD/D001-JP001', abbr: 'RRRed', proof: false })
    expect(lines.filter((l) => l.code === 'RD/MRP1-JP009')).toEqual([
      { code: 'RD/MRP1-JP009', abbr: '', proof: true },
      { code: 'RD/MRP1-JP009', abbr: 'R', proof: false },
      { code: 'RD/MRP1-JP009', abbr: 'ScR', proof: false }
    ])
  })
})

describe('rushPrintingFile', () => {
  const files = [
    'SevensRoadMagician-RDKP01-JP-RR.png',
    'SevensRoadMagician-RDKP01-JP-OP.png',
    'SevensRoadMagician-RDGRP1-JP-OP.png',
    'SevensRoadMagician-RDMRP1-JP-ScR.png',
    'SevensRoadMagician-RDMRP1-JP-R.png',
    'SevensRoadMagician-RDD001-JP-RRRed.png'
  ]

  it('takes the own scan over the proof', () => {
    expect(rushPrintingFile(files, 'RD/KP01-JP023', 'RR')).toEqual({
      file: 'SevensRoadMagician-RDKP01-JP-RR.png',
      proof: false
    })
  })

  it('falls back to the proof when there is no scan', () => {
    expect(rushPrintingFile(files, 'RD/GRP1-JP001', 'GRR')).toEqual({
      file: 'SevensRoadMagician-RDGRP1-JP-OP.png',
      proof: true
    })
  })

  it('takes a proof named with its rarity', () => {
    expect(rushPrintingFile(['X-RDKP01-JP-RR-OP.jpg'], 'RD/KP01-JP023', 'RR')).toEqual({
      file: 'X-RDKP01-JP-RR-OP.jpg',
      proof: true
    })
  })

  it('is null with no match', () => {
    expect(rushPrintingFile(files, 'RD/ORP1-JP003', 'ORR')).toBeNull()
  })

  it('is null with two matches', () => {
    expect(
      rushPrintingFile(['A-RDKP01-JP-RR.png', 'B-RDKP01-JP-RR.jpg'], 'RD/KP01-JP023', 'RR')
    ).toBeNull()
  })

  it('never matches SR to a ScR file, nor RR to RRRed', () => {
    expect(rushPrintingFile(['A-RDMRP1-JP-ScR.png'], 'RD/MRP1-JP009', 'SR')).toBeNull()
    expect(rushPrintingFile(['A-RDD001-JP-RRRed.png'], 'RD/D001-JP001', 'RR')).toBeNull()
    expect(rushPrintingFile(files, 'RD/MRP1-JP009', 'R')).toEqual({
      file: 'SevensRoadMagician-RDMRP1-JP-R.png',
      proof: false
    })
  })
})

describe('Rush rarity abbreviations', () => {
  it('maps rarity words to gallery abbreviations', () => {
    expect(rushRarityAbbr('Super Rare')).toBe('SR')
    expect(rushRarityAbbr('Secret Rare')).toBe('ScR')
    expect(rushRarityAbbr('Rush Rare (Special Red Version)')).toBe('RRRed')
    expect(rushRarityAbbr('Secret Rare (Special Blue Version)')).toBe('ScRBlue')
    expect(rushRarityAbbr('Ultra Parallel Rare')).toBe('UPR')
    expect(rushRarityAbbr('Made-up Rare')).toBeNull()
    expect(rushRarityAbbr('toString')).toBeNull()
  })

  it('has an abbreviation for every rarity in the fixtures', () => {
    const titles = [
      'Sevens Road Magician',
      'Blue-Eyes White Dragon (Rush Duel)',
      'Dark Hole (Rush Duel)',
      'Mirror Force (Rush Duel)',
      'Yggdrago the Sky Emperor',
      'Yggdrago the Sky Emperor (L)',
      'Yggdrago the Sky Emperor (R)'
    ]
    for (const t of titles)
      for (const { rarity } of parseRushPage(fx(t))!.printings)
        expect(rushRarityAbbr(rarity), rarity).not.toBeNull()
  })

  it('reads the image id from a set_rarity_code', () => {
    expect(rushPrintingImageId('RR:812345')).toBe(rushId(812345))
    expect(rushPrintingImageId('RR')).toBeNull()
    expect(rushPrintingImageId('RRRed:5')).toBe(rushId(5))
  })
})
