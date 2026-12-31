import { battleRowOf } from '@/features/scan/window/battle'
import type { ScanRow } from '@/features/scan/session'
import { isFromScanWindow, isToScanWindow, type ScanSet } from '@shared/scanWindow'

const BLK: ScanSet = { setName: 'Black Bolt', language: 'en' }
const WHT: ScanSet = { setName: 'White Flare', language: 'en' }
const OTHER: ScanSet = { setName: 'Destined Rivals', language: 'en' }

const option = (printingId: number, set: ScanSet, o: Record<string, unknown> = {}) => ({
  printingId,
  cardId: 1,
  name: 'Zekrom ex',
  frameType: 'pokemon',
  setName: set.setName,
  language: set.language,
  setCode: `${set.setName.slice(0, 3).toUpperCase()}-${printingId}`,
  rarity: 'Holofoil',
  printedRarity: 'Double Rare',
  price: 4,
  imageIds: [1],
  ...o
})

const row = (printingId: number | null, o: Partial<ScanRow> = {}): ScanRow =>
  ({
    key: `k${printingId}`,
    quantity: 1,
    addedAt: 1,
    cardId: 1,
    name: 'Zekrom ex',
    imageId: 1,
    printingId,
    setCode: 'BLK-1',
    rarity: 'Holofoil',
    flag: null,
    via: 'art',
    game: 'pkm',
    options: [option(1, BLK), option(2, WHT, { price: 9 }), option(3, OTHER)],
    ...o
  }) as ScanRow

describe('battleRowOf', () => {
  it('takes the set, printed rarity and price from the chosen printing', () => {
    expect(battleRowOf(row(2))).toEqual({
      setKey: 'en|White Flare',
      game: 'pkm',
      name: 'Zekrom ex',
      rarity: 'Holofoil',
      printedRarity: 'Double Rare',
      price: 9,
      quantity: 1,
      guess: false
    })
  })

  it('has no set with no printing, and is Yu-Gi-Oh! with no game', () => {
    expect(battleRowOf(row(null)).setKey).toBeNull()
    const ygo = battleRowOf(
      row(1, { game: undefined, options: [option(1, BLK, { printedRarity: undefined })] })
    )
    expect(ygo.game).toBe('ygo')
    expect(ygo.printedRarity).toBeNull()
  })
})

describe('the battle message', () => {
  it('goes to the scan window, and its side keys come back', () => {
    expect(isToScanWindow({ kind: 'battle', battle: null })).toBe(true)
    expect(isFromScanWindow({ kind: 'side', index: 0 })).toBe(true)
  })
})
