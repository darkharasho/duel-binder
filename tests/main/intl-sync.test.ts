import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getMeta } from '../../src/main/db/meta'
import {
  BATCH_NOTE_MS,
  CARD_MISS_RETRY_MS,
  INTL_INTERVAL_MS,
  normalizeName,
  refreshIntlSets,
  shouldRefreshIntl
} from '../../src/main/sync/intl'
import { yugipediaImageKey } from '../../src/main/images/cache'
import { RARITY_LABEL } from '../../src/main/db/schema'
import { YugipediaError, type YugipediaClient } from '../../src/main/yugipedia/client'
import { runSync } from '../../src/main/sync/sync'
import { saveTcgVariants } from '../../src/main/tcgplayer/catalog'
import type { YgoClient } from '../../src/main/ygo/client'
import type { ApiCard } from '../../src/main/ygo/mapCard'
import fixture from '../fixtures/cardinfo.sample.json'
import { seededDb } from './helpers'

const NOW = new Date('2026-11-01T00:00:00.000Z')

const listPage = (rows: string[], extra = ''): string =>
  `{{Set list|${extra}\n${rows.join('\n')}\n}}`
const infobox = (fields: string): string => `{{Infobox set\n${fields}\n}}`

interface Fake {
  client: YugipediaClient
  pageCalls: string[][]
  lists: string[]
  pages: Map<string, string>
  failCall: number | null
  failListing: boolean
}

function fake(pages: Record<string, string>): Fake {
  const f: Fake = {
    pages: new Map(Object.entries(pages)),
    pageCalls: [],
    lists: Object.keys(pages).filter((t) => t.startsWith('Set Card Lists:')),
    failCall: null,
    failListing: false,
    client: undefined as unknown as YugipediaClient
  }
  f.client = {
    listCategoryPages: async () => [],
    pageRevisions: async () => new Map(),
    filePageIds: async () => new Map(),
    imageUrlsByPageId: async () => new Map(),
    rushSetDates: async () => new Map(),
    listSetListTitles: async () => {
      if (f.failListing) throw new YugipediaError('boom')
      return f.lists
    },
    fetchPages: async (titles) => {
      const idx = f.pageCalls.length
      f.pageCalls.push(titles)
      if (f.failCall === idx) throw new YugipediaError('chunk failed')
      const out = new Map<string, string>()
      for (const t of titles) if (f.pages.has(t)) out.set(t, f.pages.get(t)!)
      return out
    },
    fetchImageUrls: async (files) =>
      new Map(files.map((n) => [n, `https://ms.yugipedia.com/x/${n}`])),
    listPageImages: async () => new Map()
  }
  return f
}

const LB = 'Set Card Lists:Legend of Blue Eyes White Dragon (OCG-JP)'

function intlRows(db: Database.Database): Record<string, unknown>[] {
  return db
    .prepare(
      `SELECT p.id, c.name, p.language, p.set_name, p.set_code, p.set_rarity, p.missing_from_api
       FROM card_printings p JOIN cards c ON c.id = p.card_id WHERE p.language <> 'en'
       ORDER BY p.set_name, p.set_code, p.set_rarity`
    )
    .all() as Record<string, unknown>[]
}

let db: Database.Database
beforeEach(async () => {
  db = await seededDb()
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('refreshIntlSets', () => {
  it('fetches Japanese and Korean lists before European ones', async () => {
    const de = 'Set Card Lists:Legend of Blue Eyes White Dragon (TCG-DE)'
    const ko = 'Set Card Lists:Legend of Blue Eyes White Dragon (OCG-KR)'
    const f = fake({ [de]: listPage([]), [LB]: listPage([]), [ko]: listPage([]) })
    f.lists = [de, ko, LB]
    await refreshIntlSets(db, f.client, NOW)
    expect(f.pageCalls[0]).toEqual([LB, ko, de])
  })

  it('fetches sets with no English release before the rest', async () => {
    const de = 'Set Card Lists:Alpha Pack (TCG-DE)'
    const ko = 'Set Card Lists:Zeta Pack (OCG-KR)'
    const f = fake({ [de]: listPage([]), [LB]: listPage([]), [ko]: listPage([]) })
    f.lists = [LB, de, ko]
    await refreshIntlSets(db, f.client, NOW)
    expect(f.pageCalls[0]).toEqual([ko, de, LB])
  })

  it('imports a Japanese set as its own set', async () => {
    const englishBefore = db
      .prepare("SELECT * FROM card_printings WHERE language = 'en' ORDER BY id")
      .all()
    const f = fake({
      [LB]: listPage(['LB-05; Dark Magician; UR', 'LB-99; Not A Card; C']),
      'Legend of Blue Eyes White Dragon': infobox(
        '| image = LB-JP.png\n| jp_release_date = March 8, 2002'
      )
    })
    const res = await refreshIntlSets(db, f.client, NOW)
    expect(res).toEqual({ sets: 1, failedSets: 0, unmatchedRows: 1, ok: true })
    const rows = intlRows(db)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      name: 'Dark Magician',
      language: 'ja',
      set_name: 'Legend of Blue Eyes White Dragon',
      set_code: 'LB-05',
      set_rarity: 'Ultra Rare',
      missing_from_api: 0
    })
    expect(db.prepare("SELECT * FROM sets WHERE language = 'ja'").get()).toMatchObject({
      set_name: 'Legend of Blue Eyes White Dragon',
      set_code: '',
      tcg_date: '2002-03-08',
      image_url: 'https://ms.yugipedia.com/x/LB-JP.png',
      image_key: yugipediaImageKey('https://ms.yugipedia.com/x/LB-JP.png'),
      list_rows: 2,
      unmatched_rows: 1
    })
    expect(
      db.prepare("SELECT * FROM card_printings WHERE language = 'en' ORDER BY id").all()
    ).toEqual(englishBefore)
    expect(getMeta(db, 'intl_sets_synced_at')).toBe(NOW.toISOString())
  })

  it('uses the set page from the list when given', async () => {
    const f = fake({
      [LB]: `{{Set page header|set=LB (Japanese)}}\n` + listPage(['LB-05; Dark Magician; UR']),
      'LB (Japanese)': infobox('| jp_release_date = March 8, 2002')
    })
    await refreshIntlSets(db, f.client, NOW)
    expect(db.prepare("SELECT tcg_date FROM sets WHERE language = 'ja'").get()).toEqual({
      tcg_date: '2002-03-08'
    })
  })

  it('one row with several rarities makes one printing per rarity', async () => {
    const f = fake({ [LB]: listPage(['LB-05; Dark Magician; UR, SR']) })
    await refreshIntlSets(db, f.client, NOW)
    expect(intlRows(db).map((r) => r.set_rarity)).toEqual(['Super Rare', 'Ultra Rare'])
  })

  it('an extended-art row makes its own printings, labelled Overframe', async () => {
    const f = fake({
      [LB]: listPage([
        'LB-05; Dark Magician; Ultra Rare, Secret Rare; New',
        'LB-05; Dark Magician; Ultra Rare, Prismatic Secret Rare, Grand Master Rare; New // description::(extended art)'
      ])
    })
    await refreshIntlSets(db, f.client, NOW)
    const rows = db
      .prepare(
        `SELECT p.set_rarity, p.variant, ${RARITY_LABEL} AS label FROM card_printings p
         WHERE p.language = 'ja' ORDER BY label`
      )
      .all()
    expect(rows).toEqual([
      {
        set_rarity: 'Grand Master Rare',
        variant: 'Overframe',
        label: 'Grand Master Rare (Overframe)'
      },
      {
        set_rarity: 'Prismatic Secret Rare',
        variant: 'Overframe',
        label: 'Prismatic Secret Rare (Overframe)'
      },
      { set_rarity: 'Secret Rare', variant: null, label: 'Secret Rare' },
      { set_rarity: 'Ultra Rare', variant: null, label: 'Ultra Rare' },
      { set_rarity: 'Ultra Rare (Overframe)', variant: null, label: 'Ultra Rare (Overframe)' }
    ])
  })

  it('a New artwork row keeps its bare rarities, with the variant New artwork', async () => {
    const card = db.prepare("SELECT id FROM cards WHERE name = 'Dark Magician'").get() as {
      id: number
    }
    const stored = (
      db
        .prepare(
          `INSERT INTO card_printings (card_id, language, set_name, set_code, set_rarity, set_rarity_code,
             set_price, missing_from_api)
           VALUES (?, 'ja', 'Legend of Blue Eyes White Dragon', 'LB-05', 'Ultra Rare', '', NULL, 0)
           RETURNING id`
        )
        .get(card.id) as { id: number }
    ).id
    const f = fake({
      [LB]: listPage([
        'LB-05; Dark Magician; Ultra Rare, Secret Rare; New artwork',
        'LB-05; Dark Magician; Prismatic Secret Rare; New artwork // description::(extended art)'
      ])
    })
    await refreshIntlSets(db, f.client, NOW)
    const rows = db
      .prepare(
        `SELECT p.id, p.set_rarity, p.variant, ${RARITY_LABEL} AS label FROM card_printings p
         WHERE p.language = 'ja' ORDER BY label`
      )
      .all() as { id: number; set_rarity: string; variant: string | null; label: string }[]
    expect(rows.map(({ set_rarity, variant }) => [set_rarity, variant])).toEqual([
      ['Prismatic Secret Rare', 'Overframe'],
      ['Secret Rare', 'New artwork'],
      ['Ultra Rare', 'New artwork']
    ])
    expect(rows.find((r) => r.set_rarity === 'Ultra Rare')!.id).toBe(stored)
  })

  it('a merged printing from before variants keeps its id and stays current', async () => {
    const card = db.prepare("SELECT id FROM cards WHERE name = 'Dark Magician'").get() as {
      id: number
    }
    const insert = db.prepare(
      `INSERT INTO card_printings (card_id, language, set_name, set_code, set_rarity, set_rarity_code,
         set_price, missing_from_api)
       VALUES (?, 'ja', 'Legend of Blue Eyes White Dragon', 'LB-05', ?, '', NULL, 0) RETURNING id`
    )
    const old = Object.fromEntries(
      ['Ultra Rare', 'Secret Rare', 'Prismatic Secret Rare', 'Grand Master Rare'].map((r) => [
        r,
        (insert.get(card.id, r) as { id: number }).id
      ])
    )
    const imageId = (
      db.prepare('SELECT image_id FROM card_images WHERE card_id = ?').get(card.id) as {
        image_id: number
      }
    ).image_id
    const own = db.prepare(
      "INSERT INTO collection_entries (uid, printing_id, image_id, quantity, created_at, updated_at) VALUES (lower(hex(randomblob(16))), ?, ?, 1, 'x', 'x')"
    )
    for (const r of ['Ultra Rare', 'Prismatic Secret Rare', 'Grand Master Rare'])
      own.run(old[r], imageId)
    const f = fake({
      [LB]: listPage([
        'LB-05; Dark Magician; Ultra Rare, Secret Rare; New',
        'LB-05; Dark Magician; Ultra Rare, Prismatic Secret Rare, Grand Master Rare; New // description::(extended art)'
      ])
    })
    await refreshIntlSets(db, f.client, NOW)
    const rows = db
      .prepare(
        "SELECT id, set_rarity, variant, missing_from_api FROM card_printings WHERE language = 'ja'"
      )
      .all() as {
      id: number
      set_rarity: string
      variant: string | null
      missing_from_api: number
    }[]
    expect(rows).toHaveLength(5)
    for (const [r, id] of Object.entries(old)) {
      expect(rows.find((x) => x.id === id)).toMatchObject({ set_rarity: r, missing_from_api: 0 })
    }
    expect(rows.find((x) => x.id === old['Prismatic Secret Rare'])!.variant).toBe('Overframe')
    expect(rows.find((x) => x.id === old['Grand Master Rare'])!.variant).toBe('Overframe')
    expect(rows.find((x) => x.id === old['Ultra Rare'])!.variant).toBeNull()
    expect(rows.find((x) => x.set_rarity === 'Ultra Rare (Overframe)')).toMatchObject({
      missing_from_api: 0
    })
    expect(
      (db.prepare('SELECT count(*) AS n FROM collection_entries').get() as { n: number }).n
    ).toBe(3)
  })

  const OAC = 'Set Card Lists:Original Artwork Collection (OCG-JP)'
  const mangaList = (): string =>
    listPage(
      ['; Dark Magician //description::(Manga-Style)'],
      'region=JP|rarities=Ultra Rare, Secret Rare|print=New as Manga-Style'
    )
  const labelled = (): {
    id: number
    set_rarity: string
    variant: string | null
    label: string
  }[] =>
    db
      .prepare(
        `SELECT p.id, p.set_rarity, p.variant, ${RARITY_LABEL} AS label FROM card_printings p
         WHERE p.language = 'ja' ORDER BY label`
      )
      .all() as { id: number; set_rarity: string; variant: string | null; label: string }[]

  it('a Manga-Style row makes a Color and a Monochrome printing of each rarity', async () => {
    await refreshIntlSets(db, fake({ [OAC]: mangaList() }).client, NOW)
    expect(
      labelled().map(({ set_rarity, variant, label }) => [set_rarity, variant, label])
    ).toEqual([
      ['Secret Rare', 'Manga-Style, Color', 'Secret Rare (Manga-Style, Color)'],
      ['Secret Rare (Manga-Style, Monochrome)', null, 'Secret Rare (Manga-Style, Monochrome)'],
      ['Ultra Rare', 'Manga-Style, Color', 'Ultra Rare (Manga-Style, Color)'],
      ['Ultra Rare (Manga-Style, Monochrome)', null, 'Ultra Rare (Manga-Style, Monochrome)']
    ])
  })

  it('a row Yugipedia already names Color or Monochrome is stored the same way', async () => {
    const f = fake({
      [OAC]: listPage(
        [
          '; Dark Magician //description::(Manga Style - Monochrome)',
          '; Dark Magician //description::(Manga-Style - Color)'
        ],
        'region=JP|rarities=Ultra Rare'
      )
    })
    await refreshIntlSets(db, f.client, NOW)
    expect(labelled().map((r) => r.label)).toEqual([
      'Ultra Rare (Manga-Style, Color)',
      'Ultra Rare (Manga-Style, Monochrome)'
    ])
  })

  it('a Manga-Style printing stored before the split keeps its id and entries as the Color one', async () => {
    const card = db.prepare("SELECT id FROM cards WHERE name = 'Dark Magician'").get() as {
      id: number
    }
    const insert = db.prepare(
      `INSERT INTO card_printings (card_id, language, set_name, set_code, set_rarity, set_rarity_code,
         set_price, missing_from_api, variant)
       VALUES (?, 'ja', 'Original Artwork Collection', '', ?, '', NULL, 0, 'Manga-Style') RETURNING id`
    )
    const old = Object.fromEntries(
      ['Ultra Rare', 'Secret Rare'].map((r) => [r, (insert.get(card.id, r) as { id: number }).id])
    )
    const imageId = (
      db.prepare('SELECT image_id FROM card_images WHERE card_id = ?').get(card.id) as {
        image_id: number
      }
    ).image_id
    db.prepare(
      "INSERT INTO collection_entries (uid, printing_id, image_id, quantity, created_at, updated_at) VALUES ('u1', ?, ?, 1, 'x', 'x')"
    ).run(old['Ultra Rare'], imageId)
    await refreshIntlSets(db, fake({ [OAC]: mangaList() }).client, NOW)
    const rows = labelled()
    expect(rows).toHaveLength(4)
    expect(rows.find((r) => r.id === old['Ultra Rare'])!.label).toBe(
      'Ultra Rare (Manga-Style, Color)'
    )
    expect(rows.find((r) => r.id === old['Secret Rare'])!.label).toBe(
      'Secret Rare (Manga-Style, Color)'
    )
    expect(db.prepare("SELECT printing_id FROM collection_entries WHERE uid = 'u1'").get()).toEqual(
      { printing_id: old['Ultra Rare'] }
    )
    expect(
      db.prepare('SELECT count(*) AS n FROM card_printings WHERE missing_from_api = 1').get()
    ).toEqual({ n: 0 })
  })

  it("codeless sets don't collide", async () => {
    const f = fake({
      'Set Card Lists:Vol.1 (OCG-JP)': listPage(['Dark Magician; UR'], 'options=noabbr'),
      'Set Card Lists:Vol.2 (OCG-JP)': listPage(['Dark Magician; UR'], 'options=noabbr')
    })
    await refreshIntlSets(db, f.client, NOW)
    expect(intlRows(db).map((r) => [r.set_name, r.set_code])).toEqual([
      ['Vol.1', ''],
      ['Vol.2', '']
    ])
  })

  it('matches names despite case, curly quotes and dashes', async () => {
    const f = fake({
      [LB]: listPage(['A-1; Pot Of Greed; C', 'A-2; Harpie’s Feather Duster; C'])
    })
    const res = await refreshIntlSets(db, f.client, NOW)
    expect(res.unmatchedRows).toBe(0)
    expect(
      intlRows(db)
        .map((r) => r.name)
        .sort()
    ).toEqual(["Harpie's Feather Duster", 'Pot of Greed'])
    expect(normalizeName('  Ａ‐B – C  “x” ‘y’ ')).toBe('a-b - c "x" \'y\'')
  })

  it('ignores invisible marks a list leaves in a name', () => {
    expect(normalizeName('Photon Change\u200e')).toBe('photon change')
    expect(normalizeName('Blue-Eyes\u200b Solid Dragon\u200e\u200e')).toBe('blue-eyes solid dragon')
  })

  it('matches a page title disambiguated with (card), and only that suffix', async () => {
    const f = fake({
      [LB]: listPage([
        'A-1; Dark Magician (card); UR',
        'A-2; Pot of Greed (Normal); C',
        'A-3; DARK MAGICIAN (CARD); C'
      ])
    })
    const res = await refreshIntlSets(db, f.client, NOW)
    expect(res.unmatchedRows).toBe(1)
    expect(intlRows(db).map((r) => r.set_code)).toEqual(['A-1', 'A-3'])
  })

  it('skips unknown suffixes, the regional English lists among them', async () => {
    const f = fake({
      [LB]: listPage(['LB-05; Dark Magician; UR']),
      'Set Card Lists:Legend of Blue Eyes White Dragon (TCG-NA)': listPage([
        'LOB-E005; Dark Magician; UR'
      ]),
      'Set Card Lists:Legend of Blue Eyes White Dragon (TCG-EU)': listPage([
        'LOB-E005; Dark Magician; UR'
      ])
    })
    await refreshIntlSets(db, f.client, NOW)
    const fetched = f.pageCalls.flat()
    expect(fetched).toContain(LB)
    expect(fetched.filter((t) => t.includes('TCG-NA') || t.includes('TCG-EU'))).toEqual([])
    expect(intlRows(db)).toHaveLength(1)
  })

  it("a failed chunk keeps that chunk's old rows and does not stamp", async () => {
    const pages: Record<string, string> = {}
    for (let i = 1; i <= 51; i++) {
      pages[`Set Card Lists:S${String(i).padStart(2, '0')} (OCG-JP)`] = listPage([
        `S-${i}; Dark Magician; UR`
      ])
    }
    const first = fake(pages)
    await refreshIntlSets(db, first.client, new Date('2026-10-01T00:00:00.000Z'))
    expect(intlRows(db)).toHaveLength(51)

    pages['Set Card Lists:S01 (OCG-JP)'] = listPage(['S-1; Dark Magician; SR'])
    pages['Set Card Lists:S51 (OCG-JP)'] = listPage(['S-51; Dark Magician; SR'])
    const second = fake(pages)
    second.failCall = 2 // batch 1: set lists (0), set pages (1); batch 2: set lists (2)
    const res = await refreshIntlSets(db, second.client, NOW)
    expect(res.ok).toBe(false)
    expect(res.failedSets).toBe(1)
    const byName = (n: string): unknown[] =>
      intlRows(db)
        .filter((r) => r.set_name === n)
        .map((r) => r.set_rarity)
    expect(byName('S01')).toEqual(['Super Rare'])
    expect(byName('S51')).toEqual(['Ultra Rare'])
    expect(getMeta(db, 'intl_sets_synced_at')).toBe('2026-10-01T00:00:00.000Z')
  })

  it('tells the UI after the first batch, then at most once per BATCH_NOTE_MS', async () => {
    const pages: Record<string, string> = {}
    for (let i = 1; i <= 151; i++) {
      pages[`Set Card Lists:S${String(i).padStart(3, '0')} (OCG-JP)`] = listPage([
        `S-${i}; Dark Magician; UR`
      ])
    }
    let clock = 0
    const f = fake(pages)
    const fetchPages = f.client.fetchPages
    // Each batch fetches lists then set pages, so a batch takes half the gap.
    f.client.fetchPages = async (titles) => {
      clock += BATCH_NOTE_MS / 4
      return fetchPages(titles)
    }
    const notes: number[] = []
    await refreshIntlSets(
      db,
      f.client,
      NOW,
      () => notes.push(clock),
      () => clock
    )
    // 4 batches (151 sets) end at 0.5, 1, 1.5 and 2 gaps: the first, then one a full gap later.
    expect(notes).toEqual([BATCH_NOTE_MS / 2, (3 * BATCH_NOTE_MS) / 2])
  })

  it('a page without {{Set list counts as failed and keeps old rows', async () => {
    const f = fake({ [LB]: listPage(['LB-05; Dark Magician; UR']) })
    await refreshIntlSets(db, f.client, new Date('2026-10-01T00:00:00.000Z'))
    f.pages.set(LB, 'Just prose, no list.')
    const res = await refreshIntlSets(db, f.client, NOW)
    expect(res).toMatchObject({ failedSets: 1, ok: false })
    expect(intlRows(db)).toHaveLength(1)
    expect(getMeta(db, 'intl_sets_synced_at')).toBe('2026-10-01T00:00:00.000Z')
  })

  it('listing failure writes nothing', async () => {
    const f = fake({ [LB]: listPage(['LB-05; Dark Magician; UR']) })
    f.failListing = true
    const res = await refreshIntlSets(db, f.client, NOW)
    expect(res.ok).toBe(false)
    expect(intlRows(db)).toHaveLength(0)
    expect(getMeta(db, 'intl_sets_synced_at')).toBeNull()
  })

  it('an owned printing removed upstream is flagged, an unowned one deleted', async () => {
    const f = fake({ [LB]: listPage(['LB-05; Dark Magician; UR, SR']) })
    await refreshIntlSets(db, f.client, NOW)
    const owned = db
      .prepare(
        "SELECT id, card_id FROM card_printings WHERE set_rarity = 'Ultra Rare' AND language = 'ja'"
      )
      .get() as { id: number; card_id: number }
    const imageId = (
      db.prepare('SELECT image_id FROM card_images WHERE card_id = ?').get(owned.card_id) as {
        image_id: number
      }
    ).image_id
    db.prepare(
      "INSERT INTO collection_entries (uid, printing_id, image_id, quantity, created_at, updated_at) VALUES (lower(hex(randomblob(16))), ?, ?, 1, 'x', 'x')"
    ).run(owned.id, imageId)
    f.pages.set(LB, listPage(['LB-05; Pot of Greed; C']))
    await refreshIntlSets(db, f.client, NOW)
    const rows = intlRows(db)
    expect(rows.find((r) => r.id === owned.id)).toMatchObject({ missing_from_api: 1 })
    expect(rows.filter((r) => r.set_rarity === 'Super Rare')).toHaveLength(0)
    expect(rows.find((r) => r.name === 'Pot of Greed')).toMatchObject({ missing_from_api: 0 })
  })

  it('a set gone upstream is removed only after a clean run', async () => {
    const V2 = 'Set Card Lists:Vol.2 (OCG-JP)'
    const f = fake({
      [LB]: listPage(['LB-05; Dark Magician; UR']),
      [V2]: listPage(['V-1; Pot of Greed; C'])
    })
    await refreshIntlSets(db, f.client, NOW)
    expect(db.prepare("SELECT count(*) AS n FROM sets WHERE language = 'ja'").get()).toEqual({
      n: 2
    })

    // Unclean run: LB's page is broken, Vol.2 is gone from the listing. Nothing is removed.
    f.lists = [LB]
    f.pages.set(LB, 'broken')
    await refreshIntlSets(db, f.client, NOW)
    expect(db.prepare("SELECT count(*) AS n FROM sets WHERE language = 'ja'").get()).toEqual({
      n: 2
    })
    expect(intlRows(db)).toHaveLength(2)

    // Clean run: Vol.2 is removed.
    f.pages.set(LB, listPage(['LB-05; Dark Magician; UR']))
    await refreshIntlSets(db, f.client, NOW)
    expect(db.prepare("SELECT set_name FROM sets WHERE language = 'ja'").all()).toEqual([
      { set_name: 'Legend of Blue Eyes White Dragon' }
    ])
    expect(intlRows(db)).toHaveLength(1)
  })

  it('never touches English sets', async () => {
    db.prepare(
      "INSERT INTO sets (language, set_name, set_code) VALUES ('en', 'Legend of Blue Eyes White Dragon', 'LOB')"
    ).run()
    const f = fake({ [LB]: listPage(['LB-05; Dark Magician; UR']) })
    await refreshIntlSets(db, f.client, NOW)
    f.lists = []
    f.pages.clear()
    f.lists = [LB]
    f.pages.set(LB, listPage(['LB-05; Dark Magician; UR']))
    await refreshIntlSets(db, f.client, NOW)
    expect(db.prepare('SELECT language FROM sets ORDER BY language').all()).toEqual([
      { language: 'en' },
      { language: 'ja' }
    ])
  })

  it('a clean run only prunes languages present in the listing', async () => {
    const f = fake({ [LB]: listPage(['LB-05; Dark Magician; UR']) })
    await refreshIntlSets(db, f.client, NOW)
    const card = db.prepare('SELECT id FROM cards ORDER BY id LIMIT 1').get() as { id: number }
    db.prepare(
      "INSERT INTO sets (language, set_name, set_code) VALUES ('ko', 'Korean Set', '')"
    ).run()
    db.prepare(
      `INSERT INTO card_printings (card_id, language, set_name, set_code, set_rarity, set_rarity_code, missing_from_api)
       VALUES (?, 'ko', 'Korean Set', 'K-1', 'Common', '', 0)`
    ).run(card.id)
    const res = await refreshIntlSets(db, f.client, NOW)
    expect(res.ok).toBe(true)
    expect(db.prepare("SELECT set_name FROM sets WHERE language = 'ko'").all()).toHaveLength(1)
    expect(
      db.prepare("SELECT missing_from_api FROM card_printings WHERE language = 'ko'").all()
    ).toEqual([{ missing_from_api: 0 }])
  })

  it('keeps the stored image when the image lookup fails but the infobox parses', async () => {
    const f = fake({
      [LB]: listPage(['LB-05; Dark Magician; UR']),
      'Legend of Blue Eyes White Dragon': infobox(
        '| image = LB-JP.png\n| jp_release_date = March 8, 2002'
      )
    })
    await refreshIntlSets(db, f.client, NOW)
    const before = db.prepare("SELECT image_url, image_key FROM sets WHERE language = 'ja'").get()
    expect((before as { image_key: string }).image_key).toBeTruthy()
    f.pages.set(
      'Legend of Blue Eyes White Dragon',
      infobox('| image = LB-JP.png\n| jp_release_date = April 1, 2003')
    )
    f.client.fetchImageUrls = async () => {
      throw new YugipediaError('images down')
    }
    await refreshIntlSets(db, f.client, NOW)
    expect(db.prepare("SELECT image_url, image_key FROM sets WHERE language = 'ja'").get()).toEqual(
      before
    )
    expect(db.prepare("SELECT tcg_date FROM sets WHERE language = 'ja'").get()).toEqual({
      tcg_date: '2003-04-01'
    })
  })
})

describe('shouldRefreshIntl', () => {
  it('is true when unset, false 6 days after, true 7 days after', () => {
    expect(shouldRefreshIntl(db, NOW)).toBe(true)
    db.prepare("INSERT INTO meta (key, value) VALUES ('intl_sets_synced_at', ?)").run(
      NOW.toISOString()
    )
    expect(shouldRefreshIntl(db, new Date(NOW.getTime() + 6 * 86400000))).toBe(false)
    expect(shouldRefreshIntl(db, new Date(NOW.getTime() + INTL_INTERVAL_MS))).toBe(true)
  })

  it('is true for an unparseable stamp', () => {
    db.prepare("INSERT INTO meta (key, value) VALUES ('intl_sets_synced_at', 'garbage')").run()
    expect(shouldRefreshIntl(db, NOW)).toBe(true)
  })
})

describe('refreshIntlSets list pages', () => {
  const DE = 'Set Card Lists:Rarity Pack (TCG-DE)'

  it('keeps a printing stored under a rarity abbreviation it now spells out, and adds no twin', async () => {
    const insert = db.prepare(
      `INSERT INTO card_printings (card_id, language, set_name, set_code, set_rarity)
       VALUES (46986414, 'de', 'Rarity Pack', ?, ?) RETURNING id`
    )
    const plain = (insert.get('RP-DE001', 'PlScR') as { id: number }).id
    const art = (insert.get('RP-DE001', 'PlScR (7th artwork)') as { id: number }).id
    const imageId = db
      .prepare('SELECT image_id FROM card_images WHERE card_id = 46986414')
      .pluck()
      .get()
    db.prepare(
      "INSERT INTO collection_entries (uid, printing_id, image_id, quantity, created_at, updated_at) VALUES ('u1', ?, ?, 1, 'x', 'x')"
    ).run(plain, imageId)
    const f = fake({
      [DE]: listPage([
        'RP-DE001; Dark Magician; PlScR',
        'RP-DE001; Dark Magician; PlScR // description::(7th artwork)',
        'RP-DE002; Dark Magician; PlScR'
      ])
    })
    expect((await refreshIntlSets(db, f.client, NOW)).ok).toBe(true)
    expect(intlRows(db).map((r) => [r.id, r.set_code, r.set_rarity, r.missing_from_api])).toEqual([
      [plain, 'RP-DE001', 'PlScR', 0],
      [art, 'RP-DE001', 'PlScR (7th artwork)', 0],
      [expect.any(Number), 'RP-DE002', 'Platinum Secret Rare', 0]
    ])
  })

  it('passes over a page that only pulls in its subpages, but not a page that is missing', async () => {
    const parent = 'Set Card Lists:Figure promos (TCG-DE)'
    const f = fake({
      [parent]: '{{Set page header}}\n{{Set Card Lists:Figure promos: Series 1 (TCG-DE)}}',
      'Set Card Lists:Figure promos: Series 1 (TCG-DE)': listPage(['FP-DE001; Dark Magician; UR'])
    })
    const res = await refreshIntlSets(db, f.client, NOW)
    expect(res).toMatchObject({ failedSets: 0, ok: true })
    expect(getMeta(db, 'intl_sets_synced_at')).toBe(NOW.toISOString())
    expect(intlRows(db).map((r) => r.set_name)).toEqual(['Figure promos: Series 1'])
    expect(db.prepare("SELECT set_name FROM sets WHERE language = 'de'").pluck().all()).toEqual([
      'Figure promos: Series 1'
    ])

    // A listed page that comes back empty-handed still counts as failed.
    f.lists.push('Set Card Lists:Gone (TCG-DE)')
    const later = new Date(NOW.getTime() + INTL_INTERVAL_MS)
    expect(await refreshIntlSets(db, f.client, later)).toMatchObject({ failedSets: 1, ok: false })
    expect(getMeta(db, 'intl_sets_synced_at')).toBe(NOW.toISOString())
  })
})

describe('refreshIntlSets batching', () => {
  it('saves each batch as it goes, new sets first, and reports each batch', async () => {
    const db = await seededDb()
    const pages: Record<string, string> = {}
    for (let i = 1; i <= 60; i++) {
      pages[`Set Card Lists:S${String(i).padStart(2, '0')} (OCG-JP)`] = listPage([
        `S-${i}; Dark Magician; UR`
      ])
    }
    const f = fake(pages)
    const savedAtBatch: number[] = []
    let clock = 0
    await refreshIntlSets(
      db,
      f.client,
      NOW,
      () => {
        const { n } = db.prepare("SELECT count(*) AS n FROM sets WHERE language = 'ja'").get() as {
          n: number
        }
        savedAtBatch.push(n)
      },
      // A full gap between batches, so each one is reported.
      () => (clock += BATCH_NOTE_MS)
    )
    expect(savedAtBatch).toEqual([50, 60])
  })
})

describe('English printings from the TCG-EN lists', () => {
  const MGED = 'Set Card Lists:Maximum Gold: El Dorado (TCG-EN)'
  const LOB = 'Set Card Lists:Legend of Blue Eyes White Dragon (TCG-EN)'
  const DM = 46986414
  const POT = 55144522
  const DM_MGED = 'MGED-EN002; Dark Magician; PGR // description::(alternate art)'

  interface EnRow {
    id: number
    card_id: number
    set_name: string
    set_code: string
    set_rarity: string
    set_rarity_code: string
    variant: string | null
    missing_from_api: number
    yugipedia: number
  }
  const enRows = (): EnRow[] =>
    db
      .prepare(
        `SELECT id, card_id, set_name, set_code, set_rarity, set_rarity_code, variant, missing_from_api,
           yugipedia FROM card_printings WHERE language = 'en' ORDER BY set_code, set_rarity`
      )
      .all() as EnRow[]
  const filled = (): EnRow[] => enRows().filter((r) => r.yugipedia === 1)
  const own = (printingId: number): void => {
    const imageId = db
      .prepare(
        'SELECT image_id FROM card_images WHERE card_id = (SELECT card_id FROM card_printings WHERE id = ?)'
      )
      .pluck()
      .get(printingId)
    db.prepare(
      "INSERT INTO collection_entries (uid, printing_id, image_id, quantity, created_at, updated_at) VALUES (lower(hex(randomblob(16))), ?, ?, 1, 'x', 'x')"
    ).run(printingId, imageId)
  }
  /** A YGOPRODeck card sync whose Dark Magician also lists `extra`. */
  const ygoSync = async (
    extra: {
      set_name: string
      set_code: string
      set_rarity: string
      set_rarity_code: string
    }[] = []
  ): Promise<void> => {
    const data = (fixture.data as ApiCard[]).map((c) =>
      c.id === DM ? { ...c, card_sets: [...(c.card_sets ?? []), ...extra] } : c
    )
    const client: YgoClient = {
      fetchDbVersion: async () => ({ databaseVersion: '2', lastUpdate: '2026-11-01' }),
      fetchCardInfo: async () => data,
      fetchCardSets: async () => []
    }
    await runSync(db, client, () => {}, NOW)
  }

  beforeEach(() => {
    db.prepare(
      "INSERT INTO sets (language, set_name, set_code) VALUES ('en', 'Maximum Gold: El Dorado', 'MGED')"
    ).run()
  })

  it('adds the printings YGOPRODeck lacks, under its set names, and none it has', async () => {
    const before = enRows()
    const f = fake({
      [MGED]: listPage([DM_MGED]),
      [LOB]: listPage([
        // YGOPRODeck has these two.
        'LOB-EN005; Dark Magician; UR',
        'LOB-EN119; Pot of Greed; R',
        // Codes YGOPRODeck has: an art variant beside its plain rarity (added), another rarity
        // and another card (not).
        'LOB-EN005; Dark Magician; UR // description::(alternate art)',
        'LOB-EN005; Dark Magician; ScR',
        'LOB-EN119; Dark Magician; SR',
        // A code YGOPRODeck lacks, its rarity spelled out as YGOPRODeck spells it.
        'LOB-EN201; Pot of Greed; PlScR',
        // A placeholder code, and a code this list already gave another card.
        'LOB-EN2??; Pot of Greed; C',
        'LOB-EN201; Dark Magician; C'
      ]),
      // No YGOPRODeck set by this name: the set the code's siblings are in, else the list's own.
      'Set Card Lists:Yugi Promos (TCG-EN)': listPage([
        'SDY-050; Pot of Greed; C',
        'YP-EN001; Pot of Greed; C'
      ])
    })
    const res = await refreshIntlSets(db, f.client, NOW)
    expect(res.ok).toBe(true)
    expect(filled()).toEqual([
      expect.objectContaining({
        card_id: DM,
        set_code: 'LOB-EN005',
        set_rarity: 'Ultra Rare (Alternate Art)',
        variant: null
      }),
      expect.objectContaining({
        card_id: POT,
        set_name: 'Legend of Blue Eyes White Dragon',
        set_code: 'LOB-EN201',
        set_rarity: 'Platinum Secret Rare',
        variant: null,
        missing_from_api: 0
      }),
      expect.objectContaining({
        card_id: DM,
        set_name: 'Maximum Gold: El Dorado',
        set_code: 'MGED-EN002',
        set_rarity: 'Premium Gold Rare',
        set_rarity_code: '',
        variant: 'Alternate Art'
      }),
      expect.objectContaining({
        card_id: POT,
        set_name: 'Starter Deck: Yugi',
        set_code: 'SDY-050'
      }),
      expect.objectContaining({ card_id: POT, set_name: 'Yugi Promos', set_code: 'YP-EN001' })
    ])
    // YGOPRODeck's rows and the English sets are left as they were; set pages aren't read.
    expect(f.pageCalls.flat()).not.toContain('Maximum Gold: El Dorado')
    expect(enRows().filter((r) => r.yugipedia === 0)).toEqual(before)
    expect(db.prepare("SELECT set_name FROM sets WHERE language = 'en'").pluck().all()).toEqual([
      'Maximum Gold: El Dorado'
    ])
    expect(
      db
        .prepare(`SELECT ${RARITY_LABEL} FROM card_printings p WHERE set_code = 'MGED-EN002'`)
        .pluck()
        .get()
    ).toBe('Premium Gold Rare (Alternate Art)')
  })

  it('gives the rarity code YGOPRODeck gives that rarity', async () => {
    const f = fake({ [LOB]: listPage(['LOB-EN006; Pot of Greed; UR']) })
    await refreshIntlSets(db, f.client, NOW)
    expect(filled()).toEqual([
      expect.objectContaining({
        set_code: 'LOB-EN006',
        set_rarity: 'Ultra Rare',
        set_rarity_code: '(UR)'
      })
    ])
  })

  it('writes a printing two lists hold once, under the first', async () => {
    const zeta = 'Set Card Lists:Zeta Promos (TCG-EN)'
    const alpha = 'Set Card Lists:Alpha Promos (TCG-EN)'
    const f = fake({
      [alpha]: listPage(['MGED-EN002; Dark Magician; PGR']),
      [zeta]: listPage(['MGED-EN002; Dark Magician; PGR'])
    })
    f.lists = [zeta, alpha]
    await refreshIntlSets(db, f.client, NOW)
    expect(filled().map((r) => r.set_name)).toEqual(['Zeta Promos'])
  })

  it('survives a YGOPRODeck sync, which takes it over when it lists the printing', async () => {
    const f = fake({ [MGED]: listPage([DM_MGED]) })
    await refreshIntlSets(db, f.client, NOW)
    const [row] = filled()
    own(row.id)
    await ygoSync()
    expect(filled()).toEqual([row])

    await ygoSync([
      {
        set_name: 'Maximum Gold: El Dorado',
        set_code: 'MGED-EN002',
        set_rarity: 'Premium Gold Rare',
        set_rarity_code: '(PG)'
      }
    ])
    const taken = enRows().filter((r) => r.set_code === 'MGED-EN002')
    expect(taken).toEqual([{ ...row, set_rarity_code: '(PG)', yugipedia: 0 }])
    expect(db.prepare('SELECT printing_id FROM collection_entries').pluck().all()).toEqual([row.id])

    // The next read of the lists leaves YGOPRODeck's row be and adds no twin.
    await refreshIntlSets(db, f.client, NOW)
    expect(enRows().filter((r) => r.set_code === 'MGED-EN002')).toEqual(taken)
  })

  it('gives way to YGOPRODeck listing it under another spelling of the rarity', async () => {
    const f = fake({
      [MGED]: listPage(['MGED-EN002; Dark Magician; PGR', 'MGED-EN003; Dark Magician; PGR'])
    })
    await refreshIntlSets(db, f.client, NOW)
    const [owned] = filled()
    own(owned.id)
    await ygoSync(
      ['MGED-EN002', 'MGED-EN003'].map((code) => ({
        set_name: 'Maximum Gold: El Dorado',
        set_code: code,
        set_rarity: 'PGR',
        set_rarity_code: '(PG)'
      }))
    )
    await refreshIntlSets(db, f.client, NOW)
    // The owned one stays, flagged, with its entry; the other is gone.
    expect(filled()).toEqual([{ ...owned, missing_from_api: 1 }])
    expect(enRows().filter((r) => r.set_rarity === 'PGR')).toHaveLength(2)
  })

  it('drops the printings no list holds any more, flagging owned ones, only on a full run', async () => {
    const f = fake({
      [MGED]: listPage(['MGED-EN002; Dark Magician; PGR', 'MGED-EN003; Dark Magician; PGR']),
      [LB]: listPage(['LB-05; Dark Magician; UR'])
    })
    await refreshIntlSets(db, f.client, NOW)
    const [kept, dropped] = filled()
    own(kept.id)
    f.pages.set(MGED, listPage(['MGED-EN004; Dark Magician; PGR']))

    // A failed fetch keeps them.
    f.failCall = f.pageCalls.length
    expect((await refreshIntlSets(db, f.client, NOW)).ok).toBe(false)
    expect(filled().map((r) => r.set_code)).toEqual(['MGED-EN002', 'MGED-EN003'])

    f.failCall = null
    expect((await refreshIntlSets(db, f.client, NOW)).ok).toBe(true)
    expect(filled().map((r) => [r.set_code, r.missing_from_api])).toEqual([
      ['MGED-EN002', 1],
      ['MGED-EN004', 0]
    ])
    expect(enRows().some((r) => r.id === dropped.id)).toBe(false)
  })

  it("adds an overframe beside the plain rarity YGOPRODeck has, as MAMS-EN001's before TCGplayer lists it", async () => {
    // YGOPRODeck has LOB-EN005's plain Ultra Rare; the list adds overframe Ultra and Secret Rares.
    const f = fake({
      [LOB]: listPage([
        'LOB-EN005; Dark Magician; UR',
        'LOB-EN005; Dark Magician; UR, ScR // description::(extended art)'
      ])
    })
    await refreshIntlSets(db, f.client, NOW)
    expect(filled()).toEqual([
      expect.objectContaining({
        card_id: DM,
        set_name: 'Legend of Blue Eyes White Dragon',
        set_code: 'LOB-EN005',
        set_rarity: 'Ultra Rare (Overframe)',
        set_rarity_code: '(UR)',
        variant: null
      })
    ])
    // A rarity YGOPRODeck lacks (the Secret Rare) stays TCGplayer's to add.
    expect(
      enRows()
        .filter((r) => r.set_code === 'LOB-EN005')
        .map((r) => r.set_rarity)
    ).toEqual(['Ultra Rare', 'Ultra Rare (Overframe)'])
  })

  it("marks a rarity the list prints only overframe, as MAMS-EN001's Starlight Rare, and the TCGplayer sync keeps it", async () => {
    // YGOPRODeck has LOB-EN005's Ultra Rare and Starlight Rare; the list prints the Starlight
    // only on the extended-art row.
    await ygoSync([
      {
        set_name: 'Legend of Blue Eyes White Dragon',
        set_code: 'LOB-EN005',
        set_rarity: 'Starlight Rare',
        set_rarity_code: '(StR)'
      }
    ])
    const f = fake({
      [LOB]: listPage([
        'LOB-EN005; Dark Magician; UR',
        'LOB-EN005; Dark Magician; UR, StR // description::(extended art)'
      ])
    })
    await refreshIntlSets(db, f.client, NOW)
    const lob = (): [string, string | null][] =>
      enRows()
        .filter((r) => r.set_code === 'LOB-EN005')
        .map((r) => [r.set_rarity, r.variant])
    expect(lob()).toEqual([
      ['Starlight Rare', 'Overframe'],
      ['Ultra Rare', null],
      ['Ultra Rare (Overframe)', null]
    ])
    // TCGplayer names the Starlight plainly; its sync keeps the list's variant.
    saveTcgVariants(db)
    expect(lob()).toContainEqual(['Starlight Rare', 'Overframe'])
  })

  it('adds no art variant of a rarity that already has one, nor of another card', async () => {
    db.prepare(
      `INSERT INTO card_printings (card_id, language, set_name, set_code, set_rarity, set_rarity_code)
       VALUES (?, 'en', 'Legend of Blue Eyes White Dragon', 'LOB-EN005', 'Ultra Rare (Alternate Art)', '(UR)')`
    ).run(DM)
    const f = fake({
      [LOB]: listPage([
        'LOB-EN005; Dark Magician; UR',
        'LOB-EN005; Dark Magician; UR // description::(extended art)',
        // Pot of Greed's code.
        'LOB-EN119; Dark Magician; R',
        'LOB-EN119; Dark Magician; R // description::(extended art)'
      ])
    })
    await refreshIntlSets(db, f.client, NOW)
    expect(filled()).toEqual([])
  })

  it('leaves token cards to the token sync', async () => {
    db.prepare(
      `INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at)
       VALUES (9000000001, 'Sheep Token', 'Token', 'token', 'Beast', '', 'x')`
    ).run()
    const f = fake({ [LOB]: listPage(['LOB-EN200; Sheep Token; C']) })
    await refreshIntlSets(db, f.client, NOW)
    expect(filled()).toEqual([])
  })
})

describe('set-list rows named unlike YGOPRODeck', () => {
  const LOCH = 'Set Card Lists:Limit Over Collection: The Heroes (OCG-KR)'
  const ODD_EYES = 'Odd-Eyes Pendulum Dragon, Four Heavenly Dragons'
  const cardPage = (password: string): string =>
    `{{CardTable2\n| ko_name = 사천의 용\n| attribute = DARK\n| password              = ${password}\n}}`
  const addOddEyes = (): void => {
    db.prepare(
      `INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at)
       VALUES (75787708, 'Odd-Eyes Pendulum Dragon of the Four Heavenly Dragons',
         'Pendulum Effect Monster', 'effect_pendulum', 'Dragon', '', 'x')`
    ).run()
  }
  beforeEach(addOddEyes)

  const lochRows = (): unknown[] =>
    intlRows(db)
      .filter((r) => r.set_name === 'Limit Over Collection: The Heroes')
      .map((r) => [r.name, r.set_code, r.set_rarity])
  const cardFetches = (f: Fake, title: string): number =>
    f.pageCalls.filter((c) => c.includes(title)).length

  it("matches a row by the password on its card page when the name doesn't match", async () => {
    const f = fake({
      [LOCH]: listPage([`LOCH-KR013; ${ODD_EYES}; Ultra Rare`]),
      [ODD_EYES]: cardPage('75787708')
    })
    const res = await refreshIntlSets(db, f.client, NOW)
    expect(res.unmatchedRows).toBe(0)
    expect(lochRows()).toEqual([
      ['Odd-Eyes Pendulum Dragon of the Four Heavenly Dragons', 'LOCH-KR013', 'Ultra Rare']
    ])
    expect(db.prepare("SELECT unmatched_rows FROM sets WHERE language = 'ko'").pluck().get()).toBe(
      0
    )
  })

  it('takes a password that is an alternate artwork id as its card', async () => {
    const f = fake({
      [LB]: listPage(['LB-05; Dark Magician (Arkana); UR']),
      'Dark Magician (Arkana)': cardPage('46986415')
    })
    expect((await refreshIntlSets(db, f.client, NOW)).unmatchedRows).toBe(0)
    expect(intlRows(db).map((r) => r.name)).toEqual(['Dark Magician'])
  })

  it('never fetches a card page for a row whose name matches', async () => {
    const f = fake({
      [LB]: listPage(['LB-05; Dark Magician; UR', 'LB-06; Pot of Greed (card); R'])
    })
    await refreshIntlSets(db, f.client, NOW)
    const fetched = f.pageCalls.flat()
    expect(fetched).not.toContain('Dark Magician')
    expect(fetched).not.toContain('Pot of Greed (card)')
    expect(intlRows(db)).toHaveLength(2)
  })

  it('never fetches a card page for a Rush Duel row', async () => {
    const f = fake({ [LB]: listPage(['RD/SJMP-JP001; Road Magic - Explosion; UR']) })
    const res = await refreshIntlSets(db, f.client, NOW)
    expect(res.unmatchedRows).toBe(1)
    expect(f.pageCalls.flat()).not.toContain('Road Magic - Explosion')
  })

  it('remembers a resolved name, so the next run fetches no card page', async () => {
    const f = fake({
      [LOCH]: listPage([`LOCH-KR013; ${ODD_EYES}; Ultra Rare`]),
      [ODD_EYES]: cardPage('75787708')
    })
    await refreshIntlSets(db, f.client, NOW)
    expect(cardFetches(f, ODD_EYES)).toBe(1)
    f.pages.delete(ODD_EYES)
    const res = await refreshIntlSets(db, f.client, new Date(NOW.getTime() + INTL_INTERVAL_MS))
    expect(cardFetches(f, ODD_EYES)).toBe(1)
    expect(res.unmatchedRows).toBe(0)
    expect(lochRows()).toHaveLength(1)
  })

  it('remembers a password YGOPRODeck lacks, and matches once the card arrives', async () => {
    db.prepare('DELETE FROM cards WHERE id = 75787708').run()
    const f = fake({
      [LOCH]: listPage([`LOCH-KR013; ${ODD_EYES}; Ultra Rare`]),
      [ODD_EYES]: cardPage('75787708')
    })
    expect((await refreshIntlSets(db, f.client, NOW)).unmatchedRows).toBe(1)
    addOddEyes()
    expect((await refreshIntlSets(db, f.client, NOW)).unmatchedRows).toBe(0)
    expect(cardFetches(f, ODD_EYES)).toBe(1)
    expect(lochRows()).toHaveLength(1)
  })

  it('remembers a miss, and asks again only after CARD_MISS_RETRY_MS', async () => {
    const tip = 'The strategy of Warriors, part 1'
    const f = fake({
      [LB]: listPage([`DB2-DE001; ${tip}; C`, 'LB-07; Not A Page; C']),
      [tip]: '{{CardTable2\n| lore = Tip card\n}}'
    })
    await refreshIntlSets(db, f.client, NOW)
    expect(cardFetches(f, tip)).toBe(1)
    expect(cardFetches(f, 'Not A Page')).toBe(1)

    await refreshIntlSets(db, f.client, new Date(NOW.getTime() + CARD_MISS_RETRY_MS - 1))
    expect(cardFetches(f, tip)).toBe(1)
    expect(cardFetches(f, 'Not A Page')).toBe(1)

    f.pages.set('Not A Page', cardPage('55144522'))
    const res = await refreshIntlSets(db, f.client, new Date(NOW.getTime() + CARD_MISS_RETRY_MS))
    expect(cardFetches(f, tip)).toBe(2)
    expect(cardFetches(f, 'Not A Page')).toBe(2)
    expect(res.unmatchedRows).toBe(1)
    expect(intlRows(db).map((r) => r.name)).toEqual(['Pot of Greed'])
  })

  it("doesn't remember names whose card page fetch failed", async () => {
    const f = fake({
      [LOCH]: listPage([`LOCH-KR013; ${ODD_EYES}; Ultra Rare`]),
      [ODD_EYES]: cardPage('75787708')
    })
    f.failCall = 2 // set lists (0), set pages (1), card pages (2)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await refreshIntlSets(db, f.client, NOW)).toMatchObject({ ok: true, unmatchedRows: 1 })
    f.failCall = null
    expect((await refreshIntlSets(db, f.client, NOW)).unmatchedRows).toBe(0)
    expect(lochRows()).toHaveLength(1)
  })

  it('looks each name up once a run, 50 titles a request', async () => {
    const names = Array.from({ length: 60 }, (_, i) => `Unknown Card ${i}`)
    const f = fake({
      [LB]: listPage(names.map((n, i) => `LB-${i}; ${n}; C`)),
      [LOCH]: listPage(names.slice(0, 5).map((n, i) => `LOCH-KR${i}; ${n}; C`))
    })
    await refreshIntlSets(db, f.client, NOW)
    const cardCalls = f.pageCalls.filter((c) => c.some((t) => t.startsWith('Unknown Card')))
    expect(cardCalls.map((c) => c.length)).toEqual([50, 10])
  })
})
