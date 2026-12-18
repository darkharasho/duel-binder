import { describe, expect, it, vi } from 'vitest'
import {
  createTcgplayerLookup,
  largeImageUrl,
  refreshTcgCatalog,
  shouldRefreshTcgCatalog,
  variantLabel
} from '../../src/main/tcgplayer/catalog'
import { runSync } from '../../src/main/sync/sync'
import type { YgoClient } from '../../src/main/ygo/client'
import type { ApiCard } from '../../src/main/ygo/mapCard'
import { seedMagic } from '../fixtures/magic'
import fixture from '../fixtures/cardinfo.sample.json'
import { printingImageKey } from '../../src/main/images/cache'
import { createPrintingArtResolver } from '../../src/main/yugipedia/artResolver'
import type { YugipediaClient } from '../../src/main/yugipedia/client'
import { seededDb } from './helpers'

const json = (results: unknown[]): Response =>
  new Response(JSON.stringify({ success: true, results }), { status: 200 })

const product = (
  id: number,
  number: string,
  rarity: string,
  imageCount = 1,
  name = 'Card'
): unknown => ({
  productId: id,
  name,
  imageUrl: `https://tcgplayer-cdn.tcgplayer.com/product/${id}_200w.jpg`,
  imageCount,
  extendedData: [
    { name: 'Number', value: number },
    { name: 'Rarity', value: rarity }
  ]
})

function catalogFetch(
  groups: { groupId: number; modifiedOn: string; name?: string }[],
  products: Record<number, unknown[]>
): ReturnType<typeof vi.fn<(url: string) => Promise<Response>>> {
  return vi.fn<(url: string) => Promise<Response>>(async (url) => {
    if (url.endsWith('/groups')) return json(groups)
    const id = Number(/\/(\d+)\/products$/.exec(url)?.[1])
    if (products[id]) return json(products[id])
    return new Response('nope', { status: 500 })
  })
}

const printingId = (db: Awaited<ReturnType<typeof seededDb>>, code: string): number =>
  (db.prepare('SELECT id FROM card_printings WHERE set_code = ?').get(code) as { id: number }).id

describe('TCGplayer catalog', () => {
  it('largeImageUrl turns the listed thumbnail into the 1000px photo', () => {
    expect(largeImageUrl('https://tcgplayer-cdn.tcgplayer.com/product/635874_200w.jpg')).toBe(
      'https://tcgplayer-cdn.tcgplayer.com/product/635874_in_1000x1000.jpg'
    )
    expect(largeImageUrl('https://evil.example/635874_200w.jpg')).toBeNull()
  })

  it('stores products, matches printings by number and rarity, and skips unchanged groups', async () => {
    const db = await seededDb()
    const groups = [{ groupId: 10, modifiedOn: 'a' }]
    const fetchFn = catalogFetch(groups, {
      10: [
        product(1, 'LOB-EN005', 'Secret Rare'),
        product(2, 'LOB-EN005', 'Ultra Rare'),
        product(3, 'LOB-EN119', 'Short Print'),
        product(4, 'SDY-006', 'Ultra Rare', 0)
      ]
    })
    const now = new Date('2026-10-24T00:00:00Z')
    const r = await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: fetchFn as unknown as typeof fetch,
      now
    })
    expect(r).toMatchObject({ groups: 1, updatedGroups: 1, ok: true })
    expect(shouldRefreshTcgCatalog(db, now)).toBe(false)
    // A new set's cards are listed days after the set: looked for again the next day.
    expect(shouldRefreshTcgCatalog(db, new Date('2026-10-24T19:00:00Z'))).toBe(false)
    expect(shouldRefreshTcgCatalog(db, new Date('2026-10-24T21:00:00Z'))).toBe(true)

    const lookup = createTcgplayerLookup(db)
    // Same rarity wins over another product with that number.
    expect(lookup(printingId(db, 'LOB-EN005'))).toBe(
      'https://tcgplayer-cdn.tcgplayer.com/product/2_in_1000x1000.jpg'
    )
    // A lone product under a differently named rarity still counts.
    expect(lookup(printingId(db, 'LOB-EN119'))).toBe(
      'https://tcgplayer-cdn.tcgplayer.com/product/3_in_1000x1000.jpg'
    )
    // Products without a photo are left out.
    expect(lookup(printingId(db, 'SDY-006'))).toBeNull()

    fetchFn.mockClear()
    await refreshTcgCatalog(db, { version: '1', fetchFn: fetchFn as unknown as typeof fetch, now })
    expect(fetchFn).toHaveBeenCalledTimes(1) // just the group list
  })

  it('matches a rarity TCGplayer names with an extra word in front, when only one does', async () => {
    const db = await seededDb()
    const run = async (products: unknown[]): Promise<string | null> => {
      db.prepare('DELETE FROM tcgplayer_groups').run()
      await refreshTcgCatalog(db, {
        version: '1',
        fetchFn: catalogFetch([{ groupId: 10, modifiedOn: String(Math.random()) }], {
          10: products
        }) as unknown as typeof fetch
      })
      return createTcgplayerLookup(db)(printingId(db, 'LOB-EN005'))
    }
    // YGOPRODeck's "Ultra Rare" is TCGplayer's "Prismatic Ultra Rare".
    expect(
      await run([
        product(1, 'LOB-EN005', 'Prismatic Ultra Rare'),
        product(2, 'LOB-EN005', 'Super Rare')
      ])
    ).toBe('https://tcgplayer-cdn.tcgplayer.com/product/1_in_1000x1000.jpg')
    // Only "Prismatic" counts as such a word: a Platinum Ultra Rare is its own rarity.
    expect(
      await run([
        product(1, 'LOB-EN005', 'Platinum Ultra Rare'),
        product(2, 'LOB-EN005', 'Super Rare')
      ])
    ).toBeNull()
  })

  it("a Magic printing with a ygo printing's code does not make that code shared", async () => {
    const db = await seededDb()
    const row = db
      .prepare(
        "SELECT id, set_rarity FROM card_printings WHERE set_code = 'LOB-EN005' AND language = 'en'"
      )
      .get() as { id: number; set_rarity: string }
    const { printingIds } = seedMagic(db)
    db.prepare("UPDATE card_printings SET set_code = 'LOB-EN005' WHERE id = ?").run(printingIds[0])
    await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch([{ groupId: 10, modifiedOn: 'a' }], {
        10: [product(1, 'LOB-EN005', row.set_rarity, 1, 'Not This Card')]
      }) as unknown as typeof fetch
    })
    expect(createTcgplayerLookup(db)(row.id)).toBe(
      'https://tcgplayer-cdn.tcgplayer.com/product/1_in_1000x1000.jpg'
    )
  })

  it('a code two cards share gives each only the product named for it', async () => {
    const db = await seededDb()
    const row = db
      .prepare(
        "SELECT id, card_id FROM card_printings WHERE set_code = 'LOB-EN005' AND language = 'en'"
      )
      .get() as { id: number; card_id: number }
    const wrong = db
      .prepare(
        `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, set_rarity_code, language, game)
         SELECT 55144522, set_name, set_code, set_rarity, set_rarity_code, 'en', 'ygo'
         FROM card_printings WHERE id = ?`
      )
      .run(row.id).lastInsertRowid as number
    const { name } = db.prepare('SELECT name FROM cards WHERE id = ?').get(row.card_id) as {
      name: string
    }
    const rarity = (
      db.prepare('SELECT set_rarity FROM card_printings WHERE id = ?').get(row.id) as {
        set_rarity: string
      }
    ).set_rarity
    await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch([{ groupId: 10, modifiedOn: 'a' }], {
        10: [product(1, 'LOB-EN005', rarity, 1, name)]
      }) as unknown as typeof fetch
    })
    const lookup = createTcgplayerLookup(db)
    expect(lookup(row.id)).toContain('/1_')
    expect(lookup(wrong)).toBeNull()
  })

  it('gives an art variant with no product of its own only a product labelled with its art', async () => {
    const db = await seededDb()
    const insert = db.prepare(
      `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, set_rarity_code, language,
         variant, yugipedia)
       VALUES (46986414, 'Legend of Blue Eyes White Dragon', ?, ?, '', 'en', ?, ?) RETURNING id`
    )
    const id = (code: string, rarity: string, variant: string | null, yugipedia = 1): number =>
      (insert.get(code, rarity, variant, yugipedia) as { id: number }).id
    // Filled in from Yugipedia's lists, beside codes TCGplayer sells only plain: an alternate-art
    // Secret Rare (TCGplayer's lone product is another rarity), and an overframe beside a plain
    // Ultra Rare (MAMS-EN001's before release).
    const alt = id('LOB-EN300', 'Secret Rare', 'Alternate Art')
    const over = id('LOB-EN301', 'Ultra Rare (Overframe)', null)
    id('LOB-EN301', 'Ultra Rare', null, 0)
    // YGOPRODeck's overframe-only Starlight Rare, its one product labelled so (MAMO-EN013's).
    const starlight = id('LOB-EN302', 'Starlight Rare', null, 0)
    // A foil colour of the usual art takes the plain photo.
    const blue = id('LOB-EN303', 'Rare', 'Blue')
    await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch([{ groupId: 10, modifiedOn: 'a' }], {
        10: [
          product(1, 'LOB-EN300', 'Ultra Rare', 1, 'Dark Magician'),
          product(2, 'LOB-EN301', 'Ultra Rare', 1, 'Dark Magician'),
          product(
            3,
            'LOB-EN302',
            'Starlight Rare',
            1,
            'Dark Magician (Starlight Rare) (Extended Art)'
          ),
          product(4, 'LOB-EN303', 'Rare', 1, 'Dark Magician')
        ]
      }) as unknown as typeof fetch
    })
    const lookup = createTcgplayerLookup(db)
    expect(lookup(alt)).toBeNull()
    expect(lookup(over)).toBeNull()
    expect(lookup(starlight)).toContain('/3_')
    expect(lookup(blue)).toContain('/4_')
  })

  it("gives an all-overframe rarity its rarity's unlabelled product (MAMS-EN002)", async () => {
    const db = await seededDb()
    const insert = db.prepare(
      `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, set_rarity_code, language,
         variant, yugipedia, tcg_product_id)
       VALUES (46986414, 'Magnificent Maestros', ?, ?, '', 'en', ?, 0, ?) RETURNING id`
    )
    const id = (
      rarity: string,
      variant: string | null,
      product: number | null = null,
      code = 'MAMS-EN002'
    ): number => (insert.get(code, rarity, variant, product) as { id: number }).id
    // As the catalog has them: overframe Grand Master and Starlight Rares with no product of their
    // own, the plain Ultra Rare, and the overframe Ultra Rare TCGplayer labels "Extended Art".
    const gmr = id('Grand Master Rare', 'Overframe')
    const starlight = id('Starlight Rare', 'Overframe')
    const plainUr = id('Ultra Rare', null)
    const overUr = id('Ultra Rare (Overframe)', null, 4)
    // A code with a plain Starlight Rare beside the overframe one: the plain photo is not its.
    const mixed = id('Starlight Rare (Overframe)', null, null, 'MAMS-EN099')
    id('Starlight Rare', null, null, 'MAMS-EN099')
    const name = 'Dark Magician'
    await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch([{ groupId: 10, modifiedOn: 'a' }], {
        10: [
          product(1, 'MAMS-EN002', 'Ultra Rare', 1, name),
          product(2, 'MAMS-EN002', 'Starlight Rare', 1, `${name} (Starlight Rare)`),
          product(3, 'MAMS-EN002', 'Grand Master Rare', 1, `${name} (GMR)`),
          product(4, 'MAMS-EN002', 'Ultra Rare', 1, `${name} (Extended Art)`),
          product(5, 'MAMS-EN099', 'Starlight Rare', 1, `${name} (Starlight Rare)`)
        ]
      }) as unknown as typeof fetch
    })
    const lookup = createTcgplayerLookup(db)
    expect(lookup(gmr)).toContain('/3_')
    expect(lookup(starlight)).toContain('/2_')
    expect(lookup(plainUr)).toContain('/1_')
    expect(lookup(overUr)).toContain('/4_')
    expect(lookup(mixed)).toBeNull()
  })

  it('never gives an art variant a product labelled with another art', async () => {
    const db = await seededDb()
    const starlight = (
      db
        .prepare(
          `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, set_rarity_code,
             language, variant, yugipedia)
           VALUES (46986414, 'Magnificent Maestros', 'MAMS-EN098', 'Starlight Rare', '', 'en',
             'Overframe', 1) RETURNING id`
        )
        .get() as { id: number }
    ).id
    // Stored as is: a refresh would label the printing with its lone product's art.
    db.prepare(
      `INSERT INTO tcgplayer_products (product_id, group_id, number, rarity, name, image_url)
       VALUES (1, 10, 'MAMS-EN098', 'Starlight Rare', ?, ?)`
    ).run(
      'Dark Magician (Starlight Rare) (Alternate Art)',
      'https://tcgplayer-cdn.tcgplayer.com/product/1_in_1000x1000.jpg'
    )
    expect(createTcgplayerLookup(db)(starlight)).toBeNull()
  })

  it('never takes a one-word rarity for the end of a longer one', async () => {
    const db = await seededDb()
    await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch([{ groupId: 10, modifiedOn: 'a' }], {
        10: [product(1, 'LOB-EN119', 'Common'), product(2, 'LOB-EN119', 'Super Rare')]
      }) as unknown as typeof fetch
    })
    // LOB-EN119 is a Rare: "Super Rare" ends in "Rare" but is another card.
    expect(createTcgplayerLookup(db)(printingId(db, 'LOB-EN119'))).toBeNull()
  })

  it('keeps going past a failed group and does not mark the catalog fresh', async () => {
    const db = await seededDb()
    const fetchFn = catalogFetch(
      [
        { groupId: 10, modifiedOn: 'a' },
        { groupId: 11, modifiedOn: 'a' }
      ],
      { 10: [product(2, 'LOB-EN005', 'Ultra Rare')] }
    )
    const now = new Date('2026-10-24T00:00:00Z')
    const r = await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: fetchFn as unknown as typeof fetch,
      now
    })
    expect(r).toMatchObject({ updatedGroups: 1, failedGroups: 1, ok: false })
    expect(shouldRefreshTcgCatalog(db, now)).toBe(true)
    expect(createTcgplayerLookup(db)(printingId(db, 'LOB-EN005'))).not.toBeNull()
  })

  it('never rejects when the listing fails', async () => {
    const db = await seededDb()
    const fetchFn = vi.fn(async () => {
      throw new Error('offline')
    })
    const r = await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: fetchFn as unknown as typeof fetch
    })
    expect(r.ok).toBe(false)
  })

  it('printingImageKey accepts TCGplayer photos and Yugipedia scans only', () => {
    expect(
      printingImageKey('https://tcgplayer-cdn.tcgplayer.com/product/1_in_1000x1000.jpg')
    ).toMatch(/^tp-[0-9a-f]{20}$/)
    expect(printingImageKey('https://ms.yugipedia.com/a/b.png')).toMatch(/^yp-/)
    expect(printingImageKey('https://tcgplayer-cdn.tcgplayer.com/other/1.jpg')).toBeNull()
  })

  it('the art resolver uses a quick TCGplayer match without asking Yugipedia', async () => {
    const db = await seededDb()
    const listPageImages = vi.fn(async () => new Map<string, string[]>())
    const client: YugipediaClient = {
      listCategoryPages: async () => [],
      pageRevisions: async () => new Map(),
      filePageIds: async () => new Map(),
      imageUrlsByPageId: async () => new Map(),
      rushSetDates: async () => new Map(),
      listSetListTitles: async () => [],
      fetchPages: async () => new Map(),
      listPageImages,
      fetchImageUrls: async () => new Map()
    }
    const art = createPrintingArtResolver({
      db,
      client,
      batchWaitMs: 0,
      quickUrl: () => 'https://tcgplayer-cdn.tcgplayer.com/product/2_in_1000x1000.jpg'
    })
    expect(await art.url(printingId(db, 'LOB-EN005'))).toContain('tcgplayer')
    expect(listPageImages).not.toHaveBeenCalled()
  })

  it('variantLabel keeps what sets a product apart, not its rarity', () => {
    expect(variantLabel('Audhumla', 'Ultra Rare')).toBe('')
    expect(variantLabel('Audhumla (Extended Art)', 'Ultra Rare')).toBe('Overframe')
    expect(variantLabel('Audhumla (Starlight Rare) (Extended Art)', 'Starlight Rare')).toBe(
      'Overframe'
    )
    expect(
      variantLabel('Danger! Bigfoot! (Alternate Art) (PCR)', "Prismatic Collector's Rare")
    ).toBe('Alternate Art')
    expect(variantLabel('"A Case for K9" (Emblazoned Secret Rare)', 'Secret Rare')).toBe(
      'Emblazoned'
    )
    expect(variantLabel('Raigeki (Ultra Rare)', 'Ultra Rare')).toBe('')
    expect(variantLabel('Penguin Soldier (Blue)', 'Rare')).toBe('Blue')
  })

  it('adds a printing for each art variant, with its own photo, kept across card syncs', async () => {
    const db = await seededDb()
    const products = [
      product(7, 'LOB-EN005', 'Ultra Rare', 1, 'Blue-Eyes (Extended Art)'),
      product(8, 'LOB-EN005', 'Ultra Rare', 1, 'Blue-Eyes'),
      product(9, 'LOB-EN005', 'Ultra Rare', 1, 'Blue-Eyes (Misprint)')
    ]
    const now = new Date('2026-10-24T00:00:00Z')
    await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch([{ groupId: 10, modifiedOn: 'a' }], {
        10: products
      }) as unknown as typeof fetch,
      now
    })
    const rows = db
      .prepare(
        "SELECT id, set_rarity, tcg_product_id FROM card_printings WHERE set_code = 'LOB-EN005' ORDER BY id"
      )
      .all() as { id: number; set_rarity: string; tcg_product_id: number | null }[]
    expect(rows.map((r) => [r.set_rarity, r.tcg_product_id])).toEqual([
      ['Ultra Rare', null],
      ['Ultra Rare (Overframe)', 7]
    ])
    const lookup = createTcgplayerLookup(db)
    // The plain card keeps the plain photo even though the variant has the lower product id.
    expect(lookup(rows[0].id)).toBe(
      'https://tcgplayer-cdn.tcgplayer.com/product/8_in_1000x1000.jpg'
    )
    expect(lookup(rows[1].id)).toBe(
      'https://tcgplayer-cdn.tcgplayer.com/product/7_in_1000x1000.jpg'
    )

    const client: YgoClient = {
      fetchDbVersion: async () => ({ databaseVersion: '2', lastUpdate: '2026-10-24' }),
      fetchCardInfo: async () => fixture.data as ApiCard[],
      fetchCardSets: async () => []
    }
    await runSync(db, client, () => {}, now)
    expect(
      db.prepare('SELECT count(*) AS n FROM card_printings WHERE tcg_product_id = 7').get()
    ).toEqual({ n: 1 })

    // An overframe-only rarity: its single product is the variant, so the printing is labelled.
    const sdy = printingId(db, 'SDY-006')
    await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch([{ groupId: 10, modifiedOn: 'c' }], {
        10: [
          ...products,
          product(11, 'SDY-006', 'Ultra Rare', 1, 'Dark Magician (Extended Art)'),
          product(12, 'LOB-EN119', 'Rare', 1, 'Card (UTR)')
        ]
      }) as unknown as typeof fetch,
      now
    })
    expect(db.prepare('SELECT variant FROM card_printings WHERE id = ?').get(sdy)).toEqual({
      variant: 'Overframe'
    })
    // A rarity abbreviation isn't a variant.
    expect(
      db.prepare('SELECT variant FROM card_printings WHERE id = ?').get(printingId(db, 'LOB-EN119'))
    ).toEqual({ variant: null })
    expect(db.prepare('SELECT variant FROM card_printings WHERE id = ?').get(rows[0].id)).toEqual({
      variant: null
    })

    // Gone from the catalog: removed.
    await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch([{ groupId: 10, modifiedOn: 'd' }], {
        10: [products[1]]
      }) as unknown as typeof fetch,
      now
    })
    expect(
      db.prepare('SELECT count(*) AS n FROM card_printings WHERE tcg_product_id IS NOT NULL').get()
    ).toEqual({
      n: 0
    })
  })

  it('adds English printings TCGplayer sells but YGOPRODeck leaves out, kept across card syncs', async () => {
    const db = await seededDb()
    const insertIntl = db.prepare(
      `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, set_rarity_code, language)
       VALUES (?, 'Elsewhere', ?, 'Common', '', 'de')`
    )
    insertIntl.run(46986414, 'LOB-DE200') // Dark Magician's German copy of the missing code
    insertIntl.run(55144522, 'XYZ-DE001') // Pot of Greed, while TCGplayer names Dark Magician
    // Asia numbers its own way: Pot of Greed under LOB-AE200 doesn't make LOB-EN200 two cards.
    db.prepare(
      `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, set_rarity_code, language)
       VALUES (?, 'Elsewhere', ?, 'Common', '', ?)`
    ).run(55144522, 'LOB-AE200', 'ae')
    const lob = db
      .prepare("SELECT set_name, set_rarity_code FROM card_printings WHERE set_code = 'LOB-EN005'")
      .get() as { set_name: string; set_rarity_code: string }
    const groups = [
      { groupId: 10, modifiedOn: 'a', name: 'LOB group' },
      { groupId: 20, modifiedOn: 'a', name: 'Structure Deck: Fire Kings' }
    ]
    const products = {
      10: [
        product(1, 'LOB-EN200', 'Ultra Rare', 1, 'Dunkler Magier Promo'),
        product(2, 'XYZ-EN001', 'Rare', 1, 'Dark Magician'),
        product(3, 'TKN-EN001', 'Common', 1, 'Token: Sheep')
      ],
      20: [
        product(4, 'SR14-EN023', 'Common', 1, 'Pot of Greed (Alternate Art)'),
        product(5, 'SR14-EN023', 'Common', 1, 'Pot of Greed'),
        product(6, 'SR14-EN023', 'Common', 1, 'Pot of Greed (Misprint)')
      ]
    }
    const now = new Date('2026-10-24T00:00:00Z')
    const r = await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch(groups, products) as unknown as typeof fetch,
      now
    })
    expect(r.addedPrintings).toBe(3)
    const added = (): unknown[] =>
      db
        .prepare(
          `SELECT card_id, set_name, set_code, set_rarity, set_rarity_code, tcg_product_id FROM card_printings
           WHERE language = 'en' AND set_code IN ('LOB-EN200', 'XYZ-EN001', 'TKN-EN001', 'SR14-EN023')
           ORDER BY tcg_product_id`
        )
        .all()
    const expected = [
      // Matched through its German copy; the set named like the other LOB-EN cards.
      {
        card_id: 46986414,
        set_name: lob.set_name,
        set_code: 'LOB-EN200',
        set_rarity: 'Ultra Rare',
        set_rarity_code: lob.set_rarity_code,
        tcg_product_id: 1
      },
      // Matched by name, in the set TCGplayer lists it under; the art variant beside it.
      {
        card_id: 55144522,
        set_name: 'Structure Deck: Fire Kings',
        set_code: 'SR14-EN023',
        set_rarity: 'Common (Alternate Art)',
        set_rarity_code: '',
        tcg_product_id: 4
      },
      {
        card_id: 55144522,
        set_name: 'Structure Deck: Fire Kings',
        set_code: 'SR14-EN023',
        set_rarity: 'Common',
        set_rarity_code: '',
        tcg_product_id: 5
      }
    ]
    expect(added()).toEqual(expected)
    const lookup = createTcgplayerLookup(db)
    expect(
      lookup(
        (
          db.prepare('SELECT id FROM card_printings WHERE tcg_product_id = 5').get() as {
            id: number
          }
        ).id
      )
    ).toBe('https://tcgplayer-cdn.tcgplayer.com/product/5_in_1000x1000.jpg')

    const client: YgoClient = {
      fetchDbVersion: async () => ({ databaseVersion: '2', lastUpdate: '2026-10-24' }),
      fetchCardInfo: async () => fixture.data as ApiCard[],
      fetchCardSets: async () => []
    }
    await runSync(db, client, () => {}, now)
    expect(added()).toEqual(expected)

    // A second run adds nothing new.
    const again = await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch(groups, products) as unknown as typeof fetch,
      now
    })
    expect(again.addedPrintings).toBe(0)

    // Sets stored before names were kept refresh once to list them.
    expect(shouldRefreshTcgCatalog(db, now)).toBe(false)
    db.prepare('UPDATE tcgplayer_groups SET name = NULL WHERE group_id = 20').run()
    expect(shouldRefreshTcgCatalog(db, now)).toBe(true)

    // Gone from the catalog: removed.
    await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch([{ ...groups[0], modifiedOn: 'b' }], {
        10: products[10].slice(1)
      }) as unknown as typeof fetch,
      now
    })
    expect(added()).toEqual([])
  })

  it('adds a rarity TCGplayer sells under a number YGOPRODeck lists with fewer rarities', async () => {
    const db = await seededDb()
    const lob = db
      .prepare(
        "SELECT card_id, set_name, set_rarity FROM card_printings WHERE set_code = 'LOB-EN005' AND language = 'en'"
      )
      .get() as { card_id: number; set_name: string; set_rarity: string }
    const groups = [
      { groupId: 10, modifiedOn: 'a', name: 'LOB group' },
      { groupId: 20, modifiedOn: 'a', name: 'LOB: 25th Anniversary Edition' }
    ]
    const products = {
      10: [product(1, 'LOB-EN005', lob.set_rarity, 1, 'Blue-Eyes White Dragon')],
      20: [
        // The Prismatic form of the rarity YGOPRODeck has: not a new rarity.
        product(2, 'LOB-EN005', `Prismatic ${lob.set_rarity}`, 1, 'Blue-Eyes White Dragon (PUR)'),
        product(3, 'LOB-EN005', 'Quarter Century Secret Rare', 1, 'Blue-Eyes White Dragon (QCSR)'),
        product(
          4,
          'LOB-EN005',
          'Quarter Century Secret Rare',
          1,
          'Blue-Eyes White Dragon (Alternate Art) (QCSR)'
        ),
        product(5, 'LOB-EN005', 'Promo', 1, 'Blue-Eyes White Dragon (Oversized)')
      ]
    }
    const refresh = (
      p: Record<number, unknown[]>,
      modifiedOn: string
    ): ReturnType<typeof refreshTcgCatalog> =>
      refreshTcgCatalog(db, {
        version: '1',
        fetchFn: catalogFetch(
          groups.map((g) => ({ ...g, modifiedOn })),
          p
        ) as unknown as typeof fetch
      })
    const r = await refresh(products, 'a')
    expect(r.addedPrintings).toBe(2)
    const rows = (): unknown[] =>
      db
        .prepare(
          `SELECT card_id, set_name, set_rarity, tcg_product_id FROM card_printings
           WHERE language = 'en' AND set_code = 'LOB-EN005' AND tcg_product_id IS NOT NULL
           ORDER BY tcg_product_id`
        )
        .all()
    const both = [
      {
        card_id: lob.card_id,
        set_name: lob.set_name,
        set_rarity: 'Quarter Century Secret Rare',
        tcg_product_id: 3
      },
      {
        card_id: lob.card_id,
        set_name: lob.set_name,
        set_rarity: 'Quarter Century Secret Rare (Alternate Art)',
        tcg_product_id: 4
      }
    ]
    expect(rows()).toEqual(both)

    // Kept, and not added again, on the next run.
    expect((await refresh(products, 'b')).addedPrintings).toBe(0)
    expect(rows()).toEqual(both)

    // Not while the number holds a placeholder rarity YGOPRODeck has yet to fill in.
    db.prepare(
      `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, set_rarity_code, language)
       VALUES (?, ?, 'LOB-EN005', 'New', '', 'en')`
    ).run(lob.card_id, lob.set_name)
    await refresh(products, 'c')
    expect(rows()).toEqual([])
  })

  it('takes over a printing filled in from Yugipedia that it sells, and leaves the rest be', async () => {
    const db = await seededDb()
    const insert = db.prepare(
      `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, set_rarity_code, language,
         variant, yugipedia)
       VALUES (46986414, 'Legend of Blue Eyes White Dragon', ?, ?, '', 'en', 'Alternate Art', 1)
       RETURNING id`
    )
    const sold = (insert.get('LOB-EN200', 'Ultra Rare') as { id: number }).id
    const unsold = (insert.get('LOB-EN201', 'Common') as { id: number }).id
    const r = await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch([{ groupId: 10, modifiedOn: 'a', name: 'LOB group' }], {
        10: [product(1, 'LOB-EN200', 'Ultra Rare', 1, 'Dark Magician')]
      }) as unknown as typeof fetch,
      now: new Date('2026-10-24T00:00:00Z')
    })
    expect(r.addedPrintings).toBe(0)
    const row = (id: number): unknown =>
      db
        .prepare('SELECT tcg_product_id, variant, yugipedia FROM card_printings WHERE id = ?')
        .get(id)
    expect(row(sold)).toEqual({ tcg_product_id: 1, variant: null, yugipedia: 0 })
    expect(row(unsold)).toEqual({ tcg_product_id: null, variant: 'Alternate Art', yugipedia: 1 })
  })

  it('takes over an overframe filled in beside a YGOPRODeck rarity once it sells it, adding no twin', async () => {
    const db = await seededDb()
    const filled = (
      db
        .prepare(
          `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, set_rarity_code, language,
             yugipedia)
           VALUES (46986414, 'Legend of Blue Eyes White Dragon', 'LOB-EN005', 'Ultra Rare (Overframe)',
             '(UR)', 'en', 1)
           RETURNING id`
        )
        .get() as { id: number }
    ).id
    await refreshTcgCatalog(db, {
      version: '1',
      fetchFn: catalogFetch([{ groupId: 10, modifiedOn: 'a', name: 'LOB group' }], {
        10: [
          product(1, 'LOB-EN005', 'Ultra Rare', 1, 'Dark Magician'),
          product(2, 'LOB-EN005', 'Ultra Rare', 1, 'Dark Magician (Extended Art)')
        ]
      }) as unknown as typeof fetch,
      now: new Date('2026-10-24T00:00:00Z')
    })
    expect(
      db
        .prepare(
          `SELECT id, set_rarity, tcg_product_id, yugipedia FROM card_printings
           WHERE set_code = 'LOB-EN005' ORDER BY set_rarity`
        )
        .all()
    ).toEqual([
      expect.objectContaining({ set_rarity: 'Ultra Rare' }),
      { id: filled, set_rarity: 'Ultra Rare (Overframe)', tcg_product_id: 2, yugipedia: 0 }
    ])
  })
})
