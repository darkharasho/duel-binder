import { describe, expect, it } from 'vitest'
import { priceRange, printingOf, versionToPick } from '@/features/scan/scanLook'
import { flagText, FLAG_TEXT } from '@/features/scan/ScanRowItem'
import type { ScanDraft, ScanPrinting } from '@shared/scan/types'

const option = (printingId: number, rarity: string, price: number): ScanPrinting => ({
  printingId,
  cardId: 1,
  name: 'ブルーアイズ',
  frameType: 'rush',
  setName: 'KP16',
  setCode: 'RD/KP16-JP025',
  rarity,
  variant: null,
  language: 'ja',
  price,
  imageIds: [printingId]
})

const rush = (over: Partial<ScanDraft> = {}): ScanDraft => ({
  game: 'rush',
  cardId: 1,
  name: 'ブルーアイズ',
  imageId: 101,
  printingId: 101,
  setCode: 'RD/KP16-JP025',
  rarity: 'Super Rare',
  options: [option(101, 'Super Rare', 3), option(102, 'Secret Rare', 40)],
  flag: 'check-rarity',
  via: 'code',
  ...over
})

describe('a Rush row in the scan list', () => {
  it('a Rush row with its rarity to check is priced as its (most common) printing, as Yu-Gi-Oh!', () => {
    const row = rush()
    expect(versionToPick(row)).toBe(false)
    expect(printingOf(row)).toBe(101)
  })

  it("a Rush row whose printing is still to pick has none and shows its options' range", () => {
    const row = rush({ flag: 'pick-printing' })
    expect(versionToPick(row)).toBe(true)
    expect(printingOf(row)).toBeNull()
    expect(priceRange(row)).toEqual({ low: 3, high: 40 })
  })

  it('a settled Rush row is priced as its printing', () => {
    const row = rush({ flag: null })
    expect(versionToPick(row)).toBe(false)
    expect(printingOf(row)).toBe(101)
  })

  it('Yu-Gi-Oh! check-rarity rows are unchanged', () => {
    const row = rush({ game: undefined })
    expect(versionToPick(row)).toBe(false)
    expect(printingOf(row)).toBe(101)
  })

  it('a Rush row to check says rarity, not version', () => {
    expect(flagText(rush())).toBe(FLAG_TEXT['check-rarity'])
    expect(flagText(rush({ flag: 'pick-printing' }))).toBe(FLAG_TEXT['pick-printing'])
  })
})
