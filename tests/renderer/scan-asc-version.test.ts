import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { describe, expect, it } from 'vitest'
import { applyAscPattern, dropAscLeftover } from '@/features/scan/ascVersion'
import type { VersionCues } from '@/features/scan/vision/pokemonVersion'
import { ascRefOf, ascScores, type AscScores } from '@shared/scan/ascPattern'
import type { BodyStats } from '@shared/scan/reverseHolo'
import type { ScanDraft, ScanPrinting } from '@shared/scan/types'
import { printing } from './scanFakes'

const IMAGE = 401
/** The catalog's image id of ASC 001's art (en/me02.5-001). */
const ODDISH_IMAGE = 3612280714116462
const NORMAL_BODY: BodyStats = { ratio: 1, spread: 0.1 }
const REVERSE_BODY: BodyStats = { ratio: 0.5, spread: 0.1 }

const cues = (asc: AscScores | null, body = REVERSE_BODY, image = IMAGE): VersionCues => ({
  frame: 0,
  art: 0,
  reference: 0,
  firstEdition: 'unknown',
  body,
  ...(asc ? { asc: { [image]: asc } } : {})
})
const rawOf = (version: VersionCues | null, extra = {}) => ({ version, ...extra })

const ENERGY: AscScores = { energy: 0.8, ball: 0.4, rocket: 0.3 }
const BALL: AscScores = { energy: 0.4, ball: 0.8, rocket: 0.3 }
const ROCKET: AscScores = { energy: 0.4, ball: 0.3, rocket: 0.8 }
const FAINT: AscScores = { energy: 0.3, ball: 0.25, rocket: 0.2 }

const opt = (printingId: number, rarity: string, extra: Partial<ScanPrinting> = {}) =>
  printing({
    printingId,
    cardId: 1,
    name: "Erika's Oddish",
    frameType: 'pokemon',
    setCode: 'ASC 001/217',
    rarity,
    language: 'en',
    imageIds: [IMAGE],
    ...extra
  })

/** 001: Normal, Energy, its ball, and the leftover Reverse Holofoil. */
const ODDISH = [
  opt(1, 'Normal'),
  opt(2, 'Energy Symbol Pattern'),
  opt(3, 'Poke Ball Pattern'),
  opt(4, 'Reverse Holofoil')
]
/** A Team Rocket card: Normal, Energy and the R (a real Reverse Holofoil), no ball. */
const TAROUNTULA = [
  opt(11, 'Normal', { setCode: 'ASC 018/217' }),
  opt(12, 'Energy Symbol Pattern', { setCode: 'ASC 018/217' }),
  opt(13, 'Reverse Holofoil', { setCode: 'ASC 018/217' })
]

const draftOf = (options: ScanPrinting[], extra: Partial<ScanDraft> = {}): ScanDraft => ({
  cardId: 1,
  name: options[0].name,
  imageId: IMAGE,
  printingId: options[0].printingId,
  setCode: options[0].setCode,
  rarity: options[0].rarity,
  options,
  flag: 'pick-printing',
  via: 'art',
  game: 'pkm',
  ...extra
})

describe('dropAscLeftover', () => {
  it("drops the Reverse Holofoil of a card that has a ball, and keeps a Team Rocket card's", () => {
    expect(dropAscLeftover(ODDISH).map((o) => o.printingId)).toEqual([1, 2, 3])
    expect(dropAscLeftover(TAROUNTULA).map((o) => o.printingId)).toEqual([11, 12, 13])
  })
})

describe('applyAscPattern', () => {
  it('names the energy reverse on an energy read, and drops the leftover row', () => {
    const got = applyAscPattern(draftOf(ODDISH), rawOf(cues(ENERGY)))
    expect(got).toMatchObject({ printingId: 2, rarity: 'Energy Symbol Pattern', flag: null })
    expect(got.options.map((o) => o.printingId)).toEqual([1, 2, 3])
  })

  it("names the card's ball on a ball read", () => {
    expect(applyAscPattern(draftOf(ODDISH), rawOf(cues(BALL)))).toMatchObject({
      printingId: 3,
      rarity: 'Poke Ball Pattern',
      flag: null
    })
  })

  it("names a Team Rocket card's R on a rocket read, and nothing on a ball read", () => {
    expect(applyAscPattern(draftOf(TAROUNTULA), rawOf(cues(ROCKET)))).toMatchObject({
      printingId: 13,
      rarity: 'Reverse Holofoil',
      flag: null
    })
    expect(applyAscPattern(draftOf(TAROUNTULA), rawOf(cues(BALL)))).toMatchObject({
      flag: 'pick-printing'
    })
  })

  it('names nothing on a faint read, and keeps the flag', () => {
    const got = applyAscPattern(draftOf(ODDISH), rawOf(cues(FAINT)))
    expect(got).toMatchObject({ printingId: 1, flag: 'pick-printing' })
    expect(got.options.map((o) => o.printingId)).toEqual([1, 2, 3])
  })

  it('names no Normal from a plain body read: a pattern reverse is foiled only in its symbol', () => {
    // On Grimmeister's frames the body check read 37 pattern reverses as Normal.
    expect(applyAscPattern(draftOf(ODDISH), rawOf(cues(FAINT, NORMAL_BODY)))).toMatchObject({
      printingId: 1,
      flag: 'pick-printing'
    })
  })

  it('leaves an unnamed card on its Normal, to check, as it was drafted', () => {
    const got = applyAscPattern(draftOf(ODDISH, { flag: 'check-rarity' }), rawOf(cues(FAINT)))
    expect(got).toMatchObject({ printingId: 1, flag: 'check-rarity' })
  })

  it("drops a slab's leftover row too, naming nothing", () => {
    const got = applyAscPattern(draftOf(ODDISH), rawOf(cues(ENERGY), { slab: true }))
    expect(got).toMatchObject({ printingId: 1, flag: 'pick-printing' })
    expect(got.options.map((o) => o.printingId)).toEqual([1, 2, 3])
  })

  it('moves a holo rare set to the leftover row to its Holofoil', () => {
    const rare = [
      opt(41, 'Holofoil'),
      opt(42, 'Energy Symbol Pattern'),
      opt(43, 'Poke Ball Pattern'),
      opt(44, 'Reverse Holofoil')
    ]
    const item = { ...draftOf(rare), printingId: 44, rarity: 'Reverse Holofoil' }
    expect(applyAscPattern(item, rawOf(cues(FAINT)))).toMatchObject({ printingId: 41 })
  })

  it('reads only the scores of the matched art', () => {
    const other = rawOf(cues(ENERGY, REVERSE_BODY, IMAGE + 1))
    expect(applyAscPattern(draftOf(ODDISH), other)).toMatchObject({
      flag: 'pick-printing'
    })
  })

  it('names no pattern on art found only by the holder search', () => {
    const got = applyAscPattern(draftOf(ODDISH), rawOf(cues(ENERGY), { artVia: 'holder' }))
    expect(got).toMatchObject({ printingId: 1, flag: 'pick-printing' })
  })

  it('leaves a card with no Energy Symbol Pattern and its ball alone', () => {
    const holo = [opt(21, 'Holofoil'), opt(22, 'Cosmos Holofoil')]
    const item = draftOf(holo)
    expect(applyAscPattern(item, rawOf(cues(ENERGY)))).toBe(item)
  })

  it('leaves a card of another set alone', () => {
    const dlr = [
      opt(31, 'Normal', { setCode: 'DLR 002/103' }),
      opt(32, 'Energy Symbol Pattern', { setCode: 'DLR 002/103' }),
      opt(33, 'Poke Ball Pattern', { setCode: 'DLR 002/103' })
    ]
    const item = draftOf(dlr)
    expect(applyAscPattern(item, rawOf(cues(ENERGY)))).toBe(item)
  })

  it('names no pattern on the plain art of 001 itself, read against its own reference', () => {
    const png = PNG.sync.read(readFileSync(join(__dirname, '../fixtures/scan/asc-001-normal.png')))
    const ref = ascRefOf(ODDISH_IMAGE)!
    expect(ref.type).toBe('Grass')
    const s = ascScores({ width: png.width, height: png.height, data: png.data }, ref.ref, 'Grass')
    const got = applyAscPattern(draftOf(ODDISH), rawOf(cues(s, NORMAL_BODY)))
    expect(got).toMatchObject({ flag: 'pick-printing' })
  })
})
