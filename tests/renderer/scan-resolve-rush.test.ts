import { describe, expect, it } from 'vitest'
import { resolveSignals, type ResolveContext, type ScanDraft } from '@/features/scan/resolve'
import type { ArtMatch, RawSignals } from '@/features/scan/engine'
import type { ScanPrinting } from '@shared/scan/types'
import { ART_FAR_DISTANCE } from '@shared/scan/thresholds'

// Card 1 "ブルーアイズ": RD/KP16-JP025 Super Rare (111) and Secret Rare (112, same art), reprinted
// in RD/ORP4-JP055 as Super Rare (113, same art) and Over Rush Rare (114, different art).
// Card 2 "セブンスロード": RD/KP16-JP026 Rare (121), and RD/KP16-JPS25 Secret Rare (122, own art).
// Card 3 "ボーンバッファロー": RD/SD0A-JP001 Common (131) and Super Rare, which has no scan of its
// own and borrows the card's image.
const NAMES: Record<number, string> = { 1: 'ブルーアイズ', 2: 'セブンスロード', 3: 'ボーンバッファロー', 4: 'セレブローズ' }
const P = (
  printingId: number,
  cardId: number,
  setCode: string,
  rarity: string,
  imageIds: number[],
  price: number | null = null
): ScanPrinting => ({
  printingId,
  cardId,
  name: NAMES[cardId],
  frameType: 'rush',
  setName: setCode.slice(3, 7),
  setCode,
  rarity,
  variant: null,
  language: 'ja',
  price,
  imageIds
})
const PRINTINGS: ScanPrinting[] = [
  P(101, 1, 'RD/KP16-JP025', 'Super Rare', [111], 5),
  P(102, 1, 'RD/KP16-JP025', 'Secret Rare', [112], 30),
  P(103, 1, 'RD/ORP4-JP055', 'Super Rare', [113], 4),
  P(104, 1, 'RD/ORP4-JP055', 'Over Rush Rare', [114], 60),
  P(201, 2, 'RD/KP16-JP026', 'Rare', [121], 1),
  P(202, 2, 'RD/KP16-JPS25', 'Secret Rare', [122], 20),
  P(301, 3, 'RD/SD0A-JP001', 'Common', [131], 0.5),
  P(302, 3, 'RD/SD0A-JP001', 'Super Rare', [131], 3),
  // The Common unpriced and the Super Parallel Rare cheap: the lowest rarity still wins.
  P(401, 4, 'RD/AP01-JP041', 'Super Parallel Rare', [141], 2),
  P(402, 4, 'RD/AP01-JP041', 'Common', [141], null)
]
const ofCard = (cardId: number): ScanPrinting[] => PRINTINGS.filter((p) => p.cardId === cardId)

const lookups: ResolveContext['lookups'] = {
  printingsByCode: async (code) =>
    PRINTINGS.filter((p) => p.setCode.toUpperCase() === code.toUpperCase()),
  printingsByNumber: async () => [],
  printingsForCards: async (ids) => PRINTINGS.filter((p) => ids.includes(p.cardId)),
  matchName: async () => null,
  cardsForImages: async (ids) => {
    const out = new Map<number, number>()
    for (const p of PRINTINGS) for (const i of p.imageIds) if (ids.includes(i)) out.set(i, p.cardId)
    return [...out].map(([imageId, cardId]) => ({ imageId, cardId }))
  }
}

const raw = (r: Partial<RawSignals>): RawSignals => ({
  found: true,
  quad: null,
  art: [],
  codeTexts: [],
  nameTexts: [],
  textBands: [],
  cues: null,
  look: null,
  ...r
})
const art = (...pairs: [number, number][]): ArtMatch[] =>
  pairs.map(([imageId, distance]) => ({ imageId, distance }))
const ctx = (over: Partial<ResolveContext> = {}): ResolveContext => ({
  game: 'rush',
  setPrintings: null,
  defaultRarity: null,
  lookups,
  ...over
})

async function recognized(r: RawSignals, c: ResolveContext = ctx()): Promise<ScanDraft> {
  const out = await resolveSignals(r, c)
  if (out.kind !== 'recognized') throw new Error(`expected recognized, got ${out.kind}`)
  return out.item
}
const ids = (d: ScanDraft): number[] => d.options.map((o) => o.printingId).sort()

// Card 1's art, where its plain art (111, 112, 113) leads and the Over Rush Rare's is unmatched.
const PLAIN_ART = art([111, 5], [113, 6], [112, 7], [121, 95])

describe('resolveRushSignals', () => {
  it('takes a read code that the art agrees with', async () => {
    const item = await recognized(raw({ codeTexts: ['RD/KP16-JP026'], art: art([121, 5], [111, 80]) }))
    expect(item).toMatchObject({
      game: 'rush',
      cardId: 2,
      setCode: 'RD/KP16-JP026',
      rarity: 'Rare',
      flag: null,
      via: 'code'
    })
  })

  it('is unsure when a read code and confident art name different cards', async () => {
    const out = await resolveSignals(
      raw({ codeTexts: ['RD/SD0A-JP001'], art: art([111, 5], [121, 90]) }),
      ctx()
    )
    expect(out).toEqual({ kind: 'unsure' })
  })

  it("takes the art over a read one digit off the art's code", async () => {
    const item = await recognized(
      raw({ codeTexts: ['RD/KP16-JP026'], art: art([111, 4], [112, 6], [121, 95]) })
    )
    expect(item).toMatchObject({ cardId: 1, setCode: 'RD/KP16-JP025', via: 'art' })
  })

  it('takes no code when the read names two printed codes', async () => {
    const out = await resolveSignals(raw({ codeTexts: ['KP16-JPS25 KP16-JP026'] }), ctx())
    expect(out).toEqual({ kind: 'unsure' })
  })

  it('takes a lone read code when no art is confident', async () => {
    const item = await recognized(raw({ codeTexts: ['rd/kp16-jp026'] }))
    expect(item).toMatchObject({ cardId: 2, setCode: 'RD/KP16-JP026', via: 'code' })
  })

  it("takes the card's only code from art alone", async () => {
    const item = await recognized(raw({ art: art([131, 5], [111, 90]) }))
    expect(item).toMatchObject({ cardId: 3, setCode: 'RD/SD0A-JP001', via: 'art' })
  })

  it("takes a card's code by its own art when its other code's art is unmatched", async () => {
    const item = await recognized(raw({ art: art([121, 5], [111, 90]) }))
    expect(item).toMatchObject({ cardId: 2, setCode: 'RD/KP16-JP026', via: 'art' })
  })

  it("narrows a reprint to the picked set's code", async () => {
    const setPrintings = PRINTINGS.filter((p) => p.setCode === 'RD/ORP4-JP055')
    const item = await recognized(raw({ art: PLAIN_ART }), ctx({ setPrintings }))
    expect(item.setCode).toBe('RD/ORP4-JP055')
    expect(item.flag).not.toBe('other-set')
  })

  it('asks for the printing of a reprint with no set picked', async () => {
    const item = await recognized(raw({ art: PLAIN_ART }))
    expect(item).toMatchObject({ cardId: 1, flag: 'pick-printing', via: 'art' })
    expect(ids(item)).toEqual([101, 102, 103, 104])
  })

  it("asks for the printing when the picked set has none of the card's codes", async () => {
    const item = await recognized(raw({ art: PLAIN_ART }), ctx({ setPrintings: ofCard(2) }))
    expect(item.flag).toBe('pick-printing')
    expect(ids(item)).toEqual([101, 102, 103, 104])
  })

  it("takes a reprint's code by different art", async () => {
    const item = await recognized(raw({ art: art([114, 4], [111, 70], [113, 71], [112, 72]) }))
    expect(item.setCode).toBe('RD/ORP4-JP055')
  })

  it('flags a read code from another set than the picked one', async () => {
    const item = await recognized(
      raw({ codeTexts: ['RD/KP16-JP026'] }),
      ctx({ setPrintings: ofCard(3) })
    )
    expect(item).toMatchObject({ cardId: 2, flag: 'other-set' })
  })

  it('asks for the rarity of a read code from another set, rather than flag the set', async () => {
    const item = await recognized(
      raw({ codeTexts: ['RD/KP16-JP025'] }),
      ctx({ setPrintings: ofCard(3) })
    )
    expect(item.flag).toBe('check-rarity')
  })

  it('is none when the art is far and nothing reads', async () => {
    const out = await resolveSignals(raw({ art: art([111, ART_FAR_DISTANCE + 1]) }), ctx())
    expect(out).toEqual({ kind: 'none', far: true })
  })
})

describe('settleRarity (through resolveRushSignals)', () => {
  const ORP4 = (over: Partial<ResolveContext> = {}): Promise<ScanDraft> =>
    recognized(raw({ codeTexts: ['RD/ORP4-JP055'], art: art([114, 4], [113, 70]) }), ctx(over))
  const KP16_JP025 = (over: Partial<ResolveContext> = {}): Promise<ScanDraft> =>
    recognized(raw({ codeTexts: ['RD/KP16-JP025'], art: art([111, 5], [112, 7]) }), ctx(over))

  it('names the only rarity of a code', async () => {
    const item = await recognized(raw({ codeTexts: ['RD/KP16-JP026'] }))
    expect(item).toMatchObject({ rarity: 'Rare', flag: null })
  })

  it("asks for the rarity when a code's rarities share art", async () => {
    const item = await KP16_JP025()
    expect(item.flag).toBe('check-rarity')
    expect(ids(item)).toEqual([101, 102])
  })

  it('never takes the scan settings\' rarity, which is set for Yu-Gi-Oh! and hidden for Rush', async () => {
    const item = await KP16_JP025({ defaultRarity: 'Secret Rare' })
    expect(item.flag).toBe('check-rarity')
  })

  it("ignores a default rarity the code doesn't come in", async () => {
    const item = await KP16_JP025({ defaultRarity: 'Over Rush Rare' })
    expect(item.flag).toBe('check-rarity')
  })

  it('settles a rarity by clearly different art', async () => {
    const item = await ORP4({ artDistance: async () => 66 })
    expect(item).toMatchObject({ printingId: 104, rarity: 'Over Rush Rare', flag: null })
  })

  it("keeps the pick when the other rarity's art is close", async () => {
    const item = await ORP4({ artDistance: async () => 10 })
    expect(item.flag).toBe('check-rarity')
  })

  it('never settles a rarity by art too far to be a match', async () => {
    const item = await recognized(
      raw({ codeTexts: ['RD/ORP4-JP055'], art: art([121, 70], [114, 85], [111, 115]) }),
      ctx({ artDistance: async () => 66 })
    )
    expect(item.flag).toBe('check-rarity')
  })

  it('keeps the pick without artDistance', async () => {
    const item = await ORP4()
    expect(item.flag).toBe('check-rarity')
  })

  it('never settles a rarity by art when a sibling borrows art', async () => {
    const item = await recognized(
      raw({ codeTexts: ['RD/SD0A-JP001'], art: art([131, 3]) }),
      ctx({ artDistance: async () => 90 })
    )
    expect(item.flag).toBe('check-rarity')
  })

  it('drafts an unsettled code as its most common rarity, to check', async () => {
    const item = await ORP4()
    expect(item.printingId).toBe(103)
  })

  it('the most common rarity wins over a cheaper or priced one', async () => {
    const item = await recognized(raw({ codeTexts: ['RD/AP01-JP041'], art: art([141, 5]) }))
    expect(item).toMatchObject({ printingId: 402, rarity: 'Common', flag: 'check-rarity' })
  })
})
