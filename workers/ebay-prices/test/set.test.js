import { sweepKey, parseListing, setPrices, RUSH_RARITY_ALIASES, rushRarityOf } from '../src/set.js'

const item = (title, value, currency = 'USD') => ({
  title,
  price: { value: String(value), currency }
})

describe('sweepKey', () => {
  it('strips the number', () => {
    expect(sweepKey('CORI-JP025')).toBe('CORI-JP')
    expect(sweepKey('LOB-K001')).toBe('LOB-K')
  })
})

describe('parseListing', () => {
  it('reads code and short rarity', () => {
    expect(parseListing('Yugioh CORI-JP025 Rayrage UR Japanese', 'CORI-JP')).toEqual({
      code: 'CORI-JP025',
      rarity: 'Ultra Rare'
    })
  })

  it('reads Grand Master Rare however sellers write it, never the bare card-name word', () => {
    for (const t of [
      'YAC1-JP004 GMR Serial',
      'YAC1-JP004 Grandmaster Rare',
      'YAC1-JP004 Grand Master Rare'
    ])
      expect(parseListing(t, 'YAC1-JP').rarity).toBe('Grand Master Rare')
    expect(parseListing('Grandmaster of the Six Samurai SPRG-JP001 UR', 'SPRG-JP').rarity).toBe(
      'Ultra Rare'
    )
  })

  it('prefers the longest rarity', () => {
    expect(parseListing('CORI-JP001 QCSE Quarter Century Secret', 'CORI-JP').rarity).toBe(
      'Quarter Century Secret Rare'
    )
    expect(parseListing('cori-jp001 Quarter Century Secret Rare', 'CORI-JP')).toEqual({
      code: 'CORI-JP001',
      rarity: 'Quarter Century Secret Rare'
    })
  })

  it('gives null on conflicting rarities', () => {
    expect(parseListing('CORI-JP001 UR SE', 'CORI-JP').rarity).toBeNull()
  })

  it('does not read R inside words', () => {
    expect(parseListing('CORI-JP010 Rescue Rabbit', 'CORI-JP').rarity).toBeNull()
  })

  it("leaves Rock 'n' Roll, Link-R and Normal Monster without a rarity", () => {
    expect(parseListing("CORI-JP010 Rock 'n' Roll", 'CORI-JP').rarity).toBeNull()
    expect(parseListing('CORI-JP010 Link-R', 'CORI-JP').rarity).toBeNull()
    expect(parseListing('CORI-JP010 Normal Monster', 'CORI-JP').rarity).toBeNull()
  })

  it('prefers the longest spelled-out name', () => {
    expect(parseListing('CORI-JP001 Prismatic Secret Rare', 'CORI-JP').rarity).toBe(
      'Prismatic Secret Rare'
    )
    expect(parseListing('CORI-JP001 Ultra Parallel Rare', 'CORI-JP').rarity).toBe(
      'Ultra Parallel Rare'
    )
  })

  it('reads the newer spelled-out names', () => {
    expect(parseListing('RC04-JP021 Extra Secret Rare', 'RC04-JP').rarity).toBe('Extra Secret Rare')
    expect(parseListing('RC04-JP021 Rare Parallel Rare', 'RC04-JP').rarity).toBe(
      'Rare Parallel Rare'
    )
    expect(parseListing('RC04-JP021 Super Short Print', 'RC04-JP').rarity).toBe('Super Short Print')
    expect(parseListing('RC04-JP021 Short Print', 'RC04-JP').rarity).toBe('Short Print')
  })

  it.each([
    'Secret Parallel Rare',
    'Super Parallel Rare',
    'Extra Secret Parallel Rare',
    '20th Secret Rare',
    '10000 Secret Rare',
    'Gold Secret Rare',
    'Ultra Secret Rare',
    'Millennium Super Rare',
    'Millennium Ultra Rare',
    'Millennium Gold Rare',
    'Millennium Secret Rare',
    'Premium Gold Rare',
    'Holographic Rare',
    'Holographic Parallel Rare',
    'Kaiba Corporation Ultra Rare',
    'Kaiba Corporation Common',
    'Duel Terminal Normal Parallel Rare',
    'Duel Terminal Normal Rare Parallel Rare',
    'Duel Terminal Rare Parallel Rare',
    'Duel Terminal Secret Parallel Rare',
    'Duel Terminal Super Parallel Rare',
    'Duel Terminal Ultra Parallel Rare'
  ])('reads %s as itself, not an inner alias', (rarity) => {
    expect(parseListing(`Yugioh CORI-JP001 Dragon ${rarity} Japanese NM`, 'CORI-JP').rarity).toBe(
      rarity
    )
  })

  it('reads catalog art-variant rarities whole', () => {
    expect(parseListing('CORI-JP001 Secret Rare (Alternate art)', 'CORI-JP').rarity).toBe(
      'Secret Rare (Alternate art)'
    )
  })

  it('never reads a condition M as Millennium Rare', () => {
    expect(parseListing('CORI-JP001 Dragon Mint (M) Japanese', 'CORI-JP').rarity).toBeNull()
    expect(parseListing('CORI-JP001 Dragon M/NM Japanese', 'CORI-JP').rarity).toBeNull()
    expect(parseListing('CORI-JP001 Dragon UR M/NM', 'CORI-JP').rarity).toBe('Ultra Rare')
    expect(parseListing('CORI-JP001 Dragon Millennium Rare', 'CORI-JP').rarity).toBe(
      'Millennium Rare'
    )
  })

  it('reads 25th only next to Secret', () => {
    expect(parseListing('RC04-JP001 25th Anniversary Dragon', 'RC04-JP').rarity).toBeNull()
    expect(parseListing('RC04-JP001 Dragon 25th Secret', 'RC04-JP').rarity).toBe(
      'Quarter Century Secret Rare'
    )
    expect(parseListing('RC04-JP001 Dragon 25th Secret Rare', 'RC04-JP').rarity).toBe(
      'Quarter Century Secret Rare'
    )
    expect(parseListing('RC04-JP001 Dragon 25th Anniversary Secret Rare', 'RC04-JP').rarity).toBe(
      'Quarter Century Secret Rare'
    )
  })

  it('gives a null code when the key is absent', () => {
    expect(parseListing('Blue-Eyes White Dragon', 'CORI-JP')).toEqual({ code: null, rarity: null })
  })
})

describe('setPrices', () => {
  it('leaves rarity-less listings off multi-rarity codes', () => {
    const { codes } = setPrices(
      [
        item('CORI-JP001 UR', 10),
        item('CORI-JP001 UR', 12),
        item('CORI-JP001 SE', 30),
        item('CORI-JP001 SE', 34),
        item('CORI-JP001 Rayrage', 20)
      ],
      'CORI-JP'
    )
    expect(codes['CORI-JP001'].byRarity['Ultra Rare'].price).toBe(11)
    expect(codes['CORI-JP001'].byRarity['Secret Rare'].price).toBe(32)
    expect(codes['CORI-JP001'].all.listingCount).toBe(5)
  })

  it('drops lots and non-USD', () => {
    const { codes } = setPrices(
      [
        item('CORI-JP002 UR', 10),
        item('CORI-JP002 UR', 12),
        item('CORI-JP002 UR lot of cards', 5),
        item('CORI-JP002 UR', 900, 'JPY')
      ],
      'CORI-JP'
    )
    expect(codes['CORI-JP002'].all).toEqual({ price: 11, listingCount: 2 })
  })
})

describe('Rush Duel rarity words', () => {
  it.each([
    ['KP01-JP023 RR Japanese', 'Rush Rare'],
    ['KP01-JP023 Rush Rare', 'Rush Rare'],
    ['KP01-JP023 ORR', 'Over Rush Rare'],
    ['KP01-JP023 Over Rush Rare', 'Over Rush Rare'],
    ['KP01-JP023 Over Rush', 'Over Rush Rare'],
    ['KP01-JP023 Full Over Rush Rare', 'Full Over Rush Rare'],
    ['KP01-JP023 FORR', 'Full Over Rush Rare'],
    ['KP01-JP023 GRR', 'Gold Rush Rare'],
    ['KP01-JP023 Gold Rush Rare', 'Gold Rush Rare'],
    ['KP01-JP023 Gold Rush', 'Gold Rush Rare'],
    ['KP01-JP023 Secret Rare', 'Secret Rare'],
    ['KP01-JP023 ScR', 'Secret Rare'],
    ['KP01-JP023 SE', 'Secret Rare'],
    ['KP01-JP023 Secret', 'Secret Rare'],
    ['KP01-JP023 UR', 'Ultra Rare'],
    ['KP01-JP023 SR', 'Super Rare'],
    ['KP01-JP023 R', 'Rare'],
    ['KP01-JP023 N', 'Common'],
    ['KP01-JP023 C', 'Common'],
    ['KP01-JP023 NPR', 'Normal Parallel Rare'],
    ['KP01-JP023 SPR', 'Super Parallel Rare'],
    ['KP01-JP023 UPR', 'Ultra Parallel Rare'],
    ['KP01-JP023 Rush Rare Red Version', 'Rush Rare (Special Red Version)'],
    ['KP01-JP023 RRRed', 'Rush Rare (Special Red Version)'],
    ['KP01-JP023 Ultra Rare Special Purple Version', 'Ultra Rare (Special Purple Version)'],
    ['KP01-JP023 ORRBlack', 'Over Rush Rare (Premium Black Version)'],
    ['KP01-JP023 Over Rush Rare Premium Black Version', 'Over Rush Rare (Premium Black Version)']
  ])('%s -> %s', (title, rarity) => expect(rushRarityOf(title)).toBe(rarity))

  it('the longest name wins over the shorter one inside it', () => {
    expect(rushRarityOf('Full Over Rush Rare')).toBe('Full Over Rush Rare')
    expect(rushRarityOf('Over Rush Rare')).toBe('Over Rush Rare')
    expect(rushRarityOf('Gold Rush Rare')).toBe('Gold Rush Rare')
  })

  it('N/A and C/ are not Common', () => {
    expect(rushRarityOf('KP01-JP023 N/A')).toBeNull()
    expect(rushRarityOf('KP01-JP023 Condition N/A')).toBeNull()
    expect(rushRarityOf('KP01-JP023 C/NM')).toBeNull()
  })

  it('two different rarities, none, or a bare version colour read as nothing', () => {
    expect(rushRarityOf('KP01-JP023 RR ORR')).toBeNull()
    expect(rushRarityOf('KP01-JP023 Japanese NM')).toBeNull()
    expect(rushRarityOf('KP01-JP023 Red Version')).toBeNull()
    expect(rushRarityOf('KP01-JP023 Rare card')).toBeNull()
  })

  it('short tokens are whole upper-case words only', () => {
    expect(rushRarityOf('Rescue Rush Duel card')).toBeNull()
    expect(rushRarityOf("Rock 'n' Roll")).toBeNull()
  })

  it('every alias names a Rush rarity', () => {
    expect(Object.values(RUSH_RARITY_ALIASES).every((r) => /Rare|Common/.test(r))).toBe(true)
  })
})
