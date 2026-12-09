import { describe, expect, it } from 'vitest'
import { printingArtImageId } from '../../src/main/repo/cards'
import { rushId } from '../../src/shared/games'

const row = (set_rarity_code: string): Parameters<typeof printingArtImageId>[0] => ({
  card_id: rushId(1001),
  language: 'ja',
  set_rarity_code,
  contributed: 0
})

describe('printingArtImageId for Rush', () => {
  it('names the scan a printing links to', () => {
    expect(printingArtImageId(row('RR:812345'))).toBe(rushId(812345))
  })
  it('has none for a printing without a scan, or a contributed one', () => {
    expect(printingArtImageId(row('ORR'))).toBeNull()
    expect(printingArtImageId({ ...row('RR:812345'), contributed: 1 })).toBeNull()
  })
})
