import {
  buildQuery,
  titleMatches,
  isSingleCard,
  namesOtherRarity,
  namesLongerRarity,
  askingPrice,
  rarityTone,
  titleTone,
  matchesTone,
  isOverframe,
  namesOverframe,
  namesBareRarity,
  rarityText
} from '../src/price.js'

describe('buildQuery', () => {
  it('quotes a code that already carries a language', () => {
    expect(
      buildQuery({
        code: 'LOB-DE001',
        name: 'Blue-Eyes',
        set: 'LOB',
        rarity: 'Ultra Rare',
        lang: 'de'
      })
    ).toBe('"LOB-DE001" Ultra Rare')
  })

  it('adds the language word when the code has none', () => {
    expect(
      buildQuery({
        code: 'LB-05',
        name: 'Dark Magician',
        set: 'Vol.1',
        rarity: 'Ultra Rare',
        lang: 'ja'
      })
    ).toBe('"LB-05" Japanese Ultra Rare')
  })

  it('uses name, set and language word when there is no code', () => {
    expect(
      buildQuery({
        code: '',
        name: 'Dark Magician',
        set: 'Vol.1',
        rarity: 'Ultra Rare',
        lang: 'ja'
      })
    ).toBe('"Dark Magician" Vol.1 Japanese Ultra Rare')
  })

  it('omits an empty rarity', () => {
    expect(buildQuery({ code: 'LOB-DE001', name: 'x', set: 's', rarity: '', lang: 'de' })).toBe(
      '"LOB-DE001"'
    )
  })
})

describe('Manga-Style tones', () => {
  it('queries a toned rarity by its base rarity', () => {
    expect(
      buildQuery({
        code: '',
        name: 'Zoa',
        set: 'Original Artwork Collection',
        rarity: 'Secret Rare (Manga-Style, Monochrome)',
        lang: 'ja'
      })
    ).toBe('"Zoa" Original Artwork Collection Japanese Secret Rare')
  })

  it('reads the tone a rarity asks for', () => {
    expect(rarityTone('Ultra Rare (Manga-Style, Color)')).toBe('color')
    expect(rarityTone('Secret Rare (Manga-Style, Monochrome)')).toBe('monochrome')
    expect(rarityTone('Ultra Rare (Overframe)')).toBeNull()
    expect(rarityTone('Ultra Rare')).toBeNull()
  })

  it.each([
    ['Zoa YAC1 Monochrome Ultra Rare', 'monochrome'],
    ['Zoa Black & White Edition', 'monochrome'],
    ['Zoa Black and White UR', 'monochrome'],
    ['Zoa B&W Secret Rare', 'monochrome'],
    ['Zoa Monochrome Ver. SER', 'monochrome'],
    ['ゾーア 白黒 YAC1', 'monochrome'],
    ['ゾーア モノクロ', 'monochrome'],
    ['Zoa Full Color Edition', 'color'],
    ['Zoa Colour Ver. UR', 'color'],
    ['ゾーア カラー YAC1', 'color'],
    ['Zoa Ultra Rare Manga Style', null],
    ['Zoa Color & Monochrome set of 2', null],
    ['Colorful Dragon Ultra Rare', null]
  ])('tells the tone of %s', (title, tone) => {
    expect(titleTone(title)).toBe(tone)
  })

  it('keeps only listings of the asked tone, any listing for an untoned rarity', () => {
    expect(matchesTone('Zoa Black & White', 'Ultra Rare (Manga-Style, Monochrome)')).toBe(true)
    expect(matchesTone('Zoa Full Color', 'Ultra Rare (Manga-Style, Monochrome)')).toBe(false)
    expect(matchesTone('Zoa Manga Style', 'Ultra Rare (Manga-Style, Color)')).toBe(false)
    expect(matchesTone('Zoa Manga Style', 'Ultra Rare')).toBe(true)
  })
})

describe('titleMatches', () => {
  it('is case-insensitive and prefers the code', () => {
    expect(titleMatches('yugioh lob-de001 holo', { code: 'LOB-DE001', name: 'Blue-Eyes' })).toBe(
      true
    )
    expect(titleMatches('Blue-Eyes White Dragon', { code: 'LOB-DE001', name: 'Blue-Eyes' })).toBe(
      false
    )
  })

  it('falls back to the name without a code', () => {
    expect(titleMatches('DARK MAGICIAN vol.1', { code: '', name: 'Dark Magician' })).toBe(true)
    expect(titleMatches('Red-Eyes', { code: '', name: 'Dark Magician' })).toBe(false)
  })
})

describe('askingPrice', () => {
  it('drops outliers and takes the median', () => {
    expect(askingPrice([10, 11, 12, 100])).toEqual({ price: 11, listingCount: 3 })
  })
  it('needs at least two listings', () => {
    expect(askingPrice([5])).toEqual({ price: null, listingCount: 1 })
    expect(askingPrice([])).toEqual({ price: null, listingCount: 0 })
  })
  it('rounds to cents', () => {
    expect(askingPrice([1.001, 1.004]).price).toBe(1)
  })
})

describe('isSingleCard', () => {
  it('rejects slabs, lots and proxies', () => {
    for (const t of [
      'PSA 10 LOB-JP001',
      'BGS 9.5 Blue-Eyes',
      'Lot of 5 LB-01',
      'LB-01 Orica proxy'
    ]) {
      expect(isSingleCard(t)).toBe(false)
    }
    expect(isSingleCard('LB-01 Blue-Eyes White Dragon Ultra Rare NM')).toBe(true)
  })

  it('rejects listings of several copies', () => {
    for (const t of [
      '3x Cyber Dragon GFP2-EN178 Ghost Rare PLAYSET',
      'Cyber Dragon 2x GFP2-EN178',
      'Ash Blossom x3 RA01-EN008',
      '3 x Ash Blossom RA01-EN008',
      'Ash Blossom RA01-EN008 Playset',
      'Set of 3 Ash Blossom RA01-EN008',
      'Ash Blossom RA01-EN008 - 2 copies'
    ]) {
      expect(isSingleCard(t), t).toBe(false)
    }
    for (const t of [
      'Number 39: Utopia LC01-EN039 1st Edition',
      'Dragon Master Knight DRLG-EN001 x1',
      'LOB-EN001 1x Blue-Eyes'
    ]) {
      expect(isSingleCard(t), t).toBe(true)
    }
  })
})

describe('namesOtherRarity', () => {
  it('flags a rarity the request does not contain', () => {
    expect(namesOtherRarity('SDK-001 Secret Rare', 'Common')).toBe(true)
    expect(namesOtherRarity('SDK-001 Prismatic Secret Rare', 'Secret Rare')).toBe(true)
    expect(namesOtherRarity('SDK-001 Super Rare', 'Rare')).toBe(true)
  })

  it('allows the same rarity or none named', () => {
    expect(namesOtherRarity('SDK-001 ULTRA RARE', 'Ultra Rare')).toBe(false)
    expect(namesOtherRarity('SDK-001 Prismatic Secret Rare', 'Prismatic Secret Rare')).toBe(false)
    expect(namesOtherRarity('SDK-001 Blue-Eyes NM', 'Common')).toBe(false)
    expect(namesOtherRarity('SDK-001 Ultra Parallel Rare', 'Ultra Parallel Rare')).toBe(false)
  })
})

describe('namesLongerRarity', () => {
  const qc = 'Pot of Prosperity RC04-JP067 Quarter Century Secret Rare'
  it('flags a longer rarity that contains the requested one', () => {
    expect(namesLongerRarity(qc, 'Secret Rare')).toBe(true)
    expect(namesLongerRarity('RC04-JP067 Extra Secret Rare', 'Secret Rare')).toBe(true)
    expect(namesLongerRarity('SDK-001 Ultra Rare', 'Rare')).toBe(true)
    expect(namesLongerRarity('SDK-001 Ultra Parallel Rare', 'Ultra Rare')).toBe(true)
  })
  it.each([
    ['Gold Secret Rare', 'Secret Rare'],
    ['Ultra Secret Rare', 'Secret Rare'],
    ['20th Secret Rare', 'Secret Rare'],
    ['Secret Parallel Rare', 'Secret Rare'],
    ['Super Parallel Rare', 'Super Rare'],
    ['Extra Secret Parallel Rare', 'Secret Parallel Rare'],
    ['Millennium Super Rare', 'Super Rare'],
    ['Millennium Ultra Rare', 'Ultra Rare'],
    ['Premium Gold Rare', 'Gold Rare'],
    ['Holographic Rare', 'Rare'],
    ['Duel Terminal Ultra Parallel Rare', 'Ultra Parallel Rare']
  ])('flags %s for a %s', (longer, rarity) => {
    expect(namesLongerRarity(`RC04-JP067 Dragon ${longer}`, rarity)).toBe(true)
    expect(namesLongerRarity(`RC04-JP067 Dragon ${longer}`, longer)).toBe(false)
    expect(namesOtherRarity(`RC04-JP067 Dragon ${longer}`, longer)).toBe(false)
  })
  it('allows the same rarity or an unrelated one', () => {
    expect(namesLongerRarity(qc, '')).toBe(false)
    expect(namesLongerRarity(qc, 'Quarter Century Secret Rare')).toBe(false)
    expect(namesLongerRarity('Pot of Prosperity RC04-JP067 Secret Rare', 'Secret Rare')).toBe(false)
    expect(namesLongerRarity('SDK-001 Ultra Rare', 'Secret Rare')).toBe(false)
  })
})

describe('overframes', () => {
  it('knows an overframe rarity', () => {
    expect(isOverframe('Ultra Rare (Overframe)')).toBe(true)
    expect(isOverframe('Common (Overframe)')).toBe(true)
    expect(isOverframe('Ultra Rare')).toBe(false)
    expect(isOverframe('Ultra Rare (Manga-Style, Color)')).toBe(false)
  })

  it('queries an overframe without rarity words', () => {
    expect(
      buildQuery({
        code: 'MAMS-EN001',
        name: 'Blue-Eyes',
        set: 'Magnificent Maestros',
        rarity: 'Ultra Rare (Overframe)',
        lang: 'en'
      })
    ).toBe('"MAMS-EN001"')
  })

  it.each([
    'MAMS-EN001 Blue-Eyes Ultra Rare Overframe',
    'Blue-Eyes MAMS-EN001 1st Ed OverFrame',
    'Blue-Eyes Over-Frame MAMS-EN001',
    'Blue-Eyes White Dragon Extended Art MAMS-EN001',
    'Blue-Eyes (Extended) MAMS-EN001 Ultra LP',
    'Blue-Eyes Ext Art MAMS-EN001',
    'Blue-Eyes - MAMS-EN001 Ultra Rare (Exte...',
    'ブルーアイズ オーバーフレーム'
  ])('reads an overframe in %s', (title) => {
    expect(namesOverframe(title)).toBe(true)
  })

  it('does not read a plain listing as an overframe', () => {
    expect(namesOverframe('Blue-Eyes MAMS-EN001 Ultra Rare 1st Ed NM')).toBe(false)
    expect(namesOverframe('Blue-Eyes MAMS-EN001 Full Frame Ultra')).toBe(false)
  })

  it('reads a rarity sellers write without "Rare", the card name aside', () => {
    const r = 'Ultra Rare (Overframe)'
    expect(namesBareRarity('Blue-Eyes (Extended) MAMS-EN001 Starlight', r, 'Blue-Eyes')).toBe(true)
    expect(namesBareRarity('Blue-Eyes Extended Art Ghost MAMS-EN001', r, 'Blue-Eyes')).toBe(true)
    expect(namesBareRarity('Starlight Road MAMS-EN050 Extended Art', r, 'Starlight Road')).toBe(
      false
    )
    expect(namesBareRarity('Blue-Eyes MAMS-EN001 Extended Ultra', r, 'Blue-Eyes')).toBe(false)
    expect(namesBareRarity('X Starlight Rare Overframe', 'Starlight Rare (Overframe)', 'X')).toBe(
      false
    )
  })
})

describe('Grand Master Rare spellings', () => {
  it('reads "Grandmaster" as the catalog\'s two words', () => {
    expect(rarityText('YAC1-JP004 Grandmaster Rare')).toBe('yac1-jp004 grand master rare')
    expect(rarityText('YAC1-JP004 Grand-Master Rare')).toBe('yac1-jp004 grand master rare')
  })

  it('keeps a Grandmaster listing for a Grand Master Rare and drops it for other rarities', () => {
    expect(namesOtherRarity('YAC1-JP004 Grandmaster Rare', 'Grand Master Rare')).toBe(false)
    expect(namesOtherRarity('YAC1-JP004 Grandmaster Rare', 'Ultra Rare')).toBe(true)
    expect(namesOtherRarity('MAMS-EN001 Grand Master Rare', 'Starlight Rare')).toBe(true)
    expect(namesBareRarity('MAMS-EN001 Grandmaster Rare', 'Ultra Rare (Overframe)')).toBe(true)
  })

  it('never reads the Six Samurai card name as the rarity', () => {
    expect(
      namesBareRarity(
        'Grandmaster of the Six Samurai Ultra Rare',
        'Ultra Rare',
        'Grandmaster of the Six Samurai'
      )
    ).toBe(false)
  })

  it('asks eBay for every spelling', () => {
    expect(buildQuery({ code: 'YAC1-JP004', rarity: 'Grand Master Rare', lang: 'ja' })).toBe(
      '"YAC1-JP004" (grandmaster,gmr,grand)'
    )
  })
})
