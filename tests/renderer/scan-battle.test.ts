import { battleRowOf, sessionBattle } from '@/features/scan/window/battle'
import type { ScanRow } from '@/features/scan/session'
import { isToScanWindow, type ScanSet } from '@shared/scanWindow'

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

describe('sessionBattle', () => {
  it('is null when off or with fewer than two sets', () => {
    expect(sessionBattle([row(1)], [BLK], 'price', 10)).toBeNull()
    expect(sessionBattle([row(1)], [BLK, WHT], undefined, 10)).toBeNull()
  })

  it('moves a row to the set of the printing it was switched to', () => {
    const sets = [BLK, WHT]
    const before = sessionBattle([row(1)], sets, 'price', 10)!
    expect(before.sides.map((s) => s.score)).toEqual([4, 0])
    const after = sessionBattle([row(2)], sets, 'price', 10)!
    expect(after.sides.map((s) => s.score)).toEqual([0, 9])
    const away = sessionBattle([row(3)], sets, 'price', 10)!
    expect(away.sides.map((s) => s.score)).toEqual([0, 0])
  })

  it('gives each side the set code of its first counted row', () => {
    const b = sessionBattle([row(1, { setCode: 'SV10-086' })], [BLK, WHT], 'rarity', 10)!
    expect(b.sides.map((s) => s.code)).toEqual(['SV10', null])
  })
})

describe('the battle message', () => {
  it('is a message for the scan window', () => {
    expect(isToScanWindow({ kind: 'battle', battle: null })).toBe(true)
  })
})
