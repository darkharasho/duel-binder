import { describe, expect, it } from 'vitest'
import type { ScanDraft, ScanPrinting } from '../../src/shared/scan/types'
import type { ScanOutcome } from '../../src/renderer/src/features/scan/resolve'
import { scoreRush } from './helpers/rushScore'

const p = (printingId: number, setCode: string, rarity: string, cardId = 1): ScanPrinting => ({
  printingId,
  cardId,
  name: 'Card',
  frameType: 'normal',
  setName: 'Set',
  setCode,
  rarity,
  language: 'ja',
  price: null,
  imageIds: [printingId]
})

const SR = p(1, 'RD/KP16-JP025', 'Super Rare')
const SEC = p(2, 'RD/KP16-JP025', 'Secret Rare')
const REPRINT = p(3, 'RD/ORP4-JP010', 'Super Rare')

const got = (
  printing: ScanPrinting,
  flag: ScanDraft['flag'],
  options: ScanPrinting[] = [SR, SEC]
): ScanOutcome => ({
  kind: 'recognized',
  item: {
    game: 'rush',
    cardId: printing.cardId,
    name: printing.name,
    imageId: printing.imageIds[0],
    printingId: printing.printingId,
    setCode: printing.setCode,
    rarity: printing.rarity,
    options,
    flag,
    via: 'code'
  }
})

const truth = { code: 'RD/KP16-JP025', rarity: 'Secret Rare' }

describe('scoreRush', () => {
  it('counts the right code and rarity as right', () => {
    expect(scoreRush(got(SEC, null), truth)).toMatchObject({ result: 'right', rarityPick: false })
  })

  it('compares codes without regard to case', () => {
    expect(scoreRush(got(SEC, null), { ...truth, code: 'rd/kp16-jp025' }).result).toBe('right')
  })

  it('counts a rarity pick offering the right rarity as right, on its own line', () => {
    expect(scoreRush(got(SR, 'check-rarity'), truth)).toMatchObject({
      result: 'right',
      rarityPick: true
    })
  })

  it('counts a rarity pick that does not offer the right rarity as wrong', () => {
    expect(scoreRush(got(SR, 'check-rarity', [SR]), truth)).toMatchObject({
      result: 'wrong',
      why: 'rarity not offered'
    })
  })

  it('counts a claimed wrong rarity as wrong', () => {
    expect(scoreRush(got(SR, null), truth)).toMatchObject({ result: 'wrong', why: 'rarity' })
  })

  it('counts another code as wrong, even flagged other-set', () => {
    expect(scoreRush(got(REPRINT, 'other-set', [REPRINT]), truth)).toMatchObject({
      result: 'wrong',
      why: 'code'
    })
  })

  it('counts another code as wrong even when its rarity is only a pick', () => {
    expect(scoreRush(got(REPRINT, 'check-rarity', [REPRINT]), truth).result).toBe('wrong')
  })

  it('counts a printing pick as unsure, noting whether the photo’s printing was offered', () => {
    expect(scoreRush(got(SR, 'pick-printing', [SR, SEC, REPRINT]), truth)).toMatchObject({
      result: 'unsure',
      inOptions: true
    })
    expect(scoreRush(got(SR, 'pick-printing', [SR, REPRINT]), truth)).toMatchObject({
      result: 'unsure',
      inOptions: false
    })
  })

  it('passes unsure and none through', () => {
    expect(scoreRush({ kind: 'unsure' }, truth).result).toBe('unsure')
    expect(scoreRush({ kind: 'none' }, truth).result).toBe('none')
  })
})
