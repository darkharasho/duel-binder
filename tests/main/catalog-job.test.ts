import { GAME_IDS } from '../../src/shared/games/types'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../../src/main/db/database'
import { getMeta, setMeta } from '../../src/main/db/meta'
import { refreshCatalog } from '../../src/main/sync/catalog'
import { runSync } from '../../src/main/sync/sync'
import type { YgoClient } from '../../src/main/ygo/client'
import type { ApiCard } from '../../src/main/ygo/mapCard'
import type { YugipediaClient } from '../../src/main/yugipedia/client'
import {
  CATALOG_TABLES,
  LEGACY_CATALOG_TABLES,
  type CatalogTable
} from '../../src/shared/catalogTables'
import { diffTable } from '../../scripts/catalog/diff'
import {
  batchFor,
  DEFAULT_BATCH,
  DEFAULT_PACE,
  NO_PAUSE,
  pauseAfter,
  uploadCatalog
} from '../../scripts/catalog/upload'
import type { AccuracyReport } from '../../scripts/catalog/accuracy'
import {
  findShrinks,
  fingerprintBudget,
  newSetArtKeys,
  onePieceArtBudget,
  runJob as runRealJob,
  type JobOptions
} from '../../scripts/catalog/build'
import { ART_BUDGET } from '../../scripts/catalog/onepiece/art'
import type { PokemonReport } from '../../scripts/catalog/pokemon'
import fixture from '../fixtures/cardinfo.sample.json'
import { seedMagic } from '../fixtures/magic'
import { seedOnePiece } from '../fixtures/onePiece'

/** The job with Pokémon and One Piece steps that do nothing, so no test reaches the live sources. */
const runJob = (o: JobOptions): ReturnType<typeof runRealJob> =>
  runRealJob({
    pokemon: async () => ({ reports: [], error: null }),
    onePiece: async () => ({ report: null, error: null, problems: [] }),
    onePieceJapanese: async () => ({ report: null, error: null, problems: [] }),
    magic: async () => ({ report: null, error: null, problems: [] }),
    rush: async () => ({ report: null, error: null, problems: [] }),
    uploadPace: NO_PAUSE,
    ...o
  })

const NOW = new Date('2026-10-23T12:00:00.000Z')
const HOUR = 60 * 60 * 1000
const URL_BASE = 'https://portal.example'
const TOKEN = 'secret-token'

const table = (name: string): CatalogTable => LEGACY_CATALOG_TABLES.find((t) => t.name === name)!

const SETS = [
  { set_name: 'Legend of Blue Eyes White Dragon', set_code: 'LOB', tcg_date: '2002-03-08' },
  { set_name: 'Starter Deck: Yugi', set_code: 'SDY', tcg_date: '2002-03-29' }
]

function fakeYgo(): { client: YgoClient; calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    client: {
      fetchDbVersion: async () => {
        calls.push('fetchDbVersion')
        return { databaseVersion: '1.2', lastUpdate: '2026-10-22' }
      },
      fetchCardInfo: async () => {
        calls.push('fetchCardInfo')
        return fixture.data as ApiCard[]
      },
      fetchCardSets: async () => {
        calls.push('fetchCardSets')
        return SETS
      }
    }
  }
}

const LB = 'Set Card Lists:Legend of Blue Eyes White Dragon (OCG-JP)'

function fakeYugipedia(): { client: YugipediaClient; calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    client: {
      listCategoryPages: async () => {
        calls.push('listCategoryPages')
        return [{ pageId: 1, title: 'Unprinted Token' }]
      },
      filePageIds: async () => new Map(),
      pageRevisions: async () => new Map(),
      imageUrlsByPageId: async () => new Map(),
      rushSetDates: async () => new Map(),
      listSetListTitles: async () => {
        calls.push('listSetListTitles')
        return [LB]
      },
      fetchPages: async (titles) => {
        calls.push('fetchPages')
        return new Map(
          titles
            .filter((t) => t === LB)
            .map((t) => [t, '{{Set list|\nLB-05; Dark Magician; UR\n}}'])
        )
      },
      fetchImageUrls: async (files) => {
        calls.push('fetchImageUrls')
        return new Map(files.map((n) => [n, `https://ms.yugipedia.com/x/${n}`]))
      },
      listPageImages: async () => {
        calls.push('listPageImages')
        return new Map()
      }
    }
  }
}

/** TCGCSV, the Konami product listings and the Konami news list, as the refreshers fetch them. */
const webFetch = vi.fn(async (input: string | URL | Request): Promise<Response> => {
  const url = String(input)
  if (url.endsWith('/groups')) {
    return Response.json({ success: true, results: [{ groupId: 10, modifiedOn: 'a' }] })
  }
  if (url.endsWith('/10/products')) {
    return Response.json({
      success: true,
      results: [
        {
          productId: 1,
          name: 'Blue-Eyes White Dragon',
          imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/1_200w.jpg',
          extendedData: [
            { name: 'Number', value: 'LOB-EN005' },
            { name: 'Rarity', value: 'Ultra Rare' }
          ]
        }
      ]
    })
  }
  if (url.endsWith('/10/prices')) {
    return Response.json({
      success: true,
      results: [{ productId: 1, subTypeName: '1st Edition', marketPrice: 1234.5 }]
    })
  }
  if (url.startsWith('https://www.konami.com/')) {
    return new Response(
      `<script>x({data:${JSON.stringify({ api_name: 'topics', max_page: 1, list: [] })}});</script>`
    )
  }
  if (url.startsWith('https://www.yugioh-card.com/')) return new Response('<html></html>')
  return new Response('unexpected', { status: 404 })
})

const count = (db: Database.Database, t: string): number =>
  (db.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'catalog-job-'))
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  webFetch.mockClear()
  rmSync(dir, { recursive: true, force: true })
})

/** A file-backed work DB loaded with the fixture through the real sync path. */
async function workDb(): Promise<Database.Database> {
  const db = openDatabase(join(dir, 'work.sqlite'))
  await runSync(db, fakeYgo().client, () => {}, NOW)
  return db
}

/** Snapshots `work` to base.sqlite, the way the job advances its base. */
function snapshot(work: Database.Database): Database.Database {
  const path = join(dir, 'base.sqlite')
  work.prepare('VACUUM INTO ?').run(path)
  return openDatabase(path)
}

interface Call {
  path: string
  body: { table?: string; rows?: unknown[]; keys?: unknown[]; meta?: unknown; game?: string }
  auth: string | null
}

function recordingFetch(respond: (call: Call, n: number) => Response): {
  fetch: typeof fetch
  calls: Call[]
} {
  const calls: Call[] = []
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const call: Call = {
      path: new URL(String(input)).pathname,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : {},
      auth: new Headers(init?.headers).get('authorization')
    }
    calls.push(call)
    return respond(call, calls.length)
  }
  return { fetch: fn as typeof fetch, calls }
}

/** Card art isn't under test here: every image is missing, so only portal calls reach `fetch`. */
const noImages = (async () => new Response('', { status: 404 })) as typeof fetch

const ok = (): Response => Response.json({ ok: true })
/** An accuracy gate that passes, so jobs over the tiny fixture catalog upload their fingerprints. */
const passing = async (): Promise<AccuracyReport> => ({ shots: 1, right: 1, wrong: [], missed: [] })

describe('refreshCatalog', () => {
  it('refreshCatalog runs the same steps desktop startup ran', async () => {
    vi.stubGlobal('fetch', webFetch)
    const db = openDatabase(':memory:')
    const ygo = fakeYgo()
    const wiki = fakeYugipedia()
    const onChanged = vi.fn()
    const progress: string[] = []

    const first = await refreshCatalog(db, {
      client: ygo.client,
      yugipedia: wiki.client,
      version: '0.0.0-test',
      now: () => NOW,
      onSyncProgress: (s) => progress.push(s.state),
      onChanged
    })

    expect(first).toEqual({ changed: true })
    expect(progress.at(-1)).toBe('idle')
    expect(count(db, 'cards')).toBe(3)
    expect(
      db.prepare("SELECT set_name FROM sets WHERE language = 'en' ORDER BY set_name").pluck().all()
    ).toEqual(SETS.map((s) => s.set_name))
    expect(count(db, "card_printings WHERE language = 'ja'")).toBe(1)
    expect(wiki.calls).toContain('listCategoryPages')
    expect(count(db, 'tcgplayer_groups')).toBe(1)
    for (const key of [
      'last_sync_at',
      'tcgplayer_synced_at',
      'pack_art_synced_at',
      'set_logos_synced_at',
      'konami_logos_synced_at',
      'intl_sets_synced_at'
    ] as const) {
      expect(getMeta(db, key), key).toBe(NOW.toISOString())
    }
    expect(onChanged).toHaveBeenCalled()

    const calls = [ygo.calls.length, wiki.calls.length, webFetch.mock.calls.length]
    const second = await refreshCatalog(db, {
      client: ygo.client,
      yugipedia: wiki.client,
      version: '0.0.0-test',
      now: () => new Date(NOW.getTime() + HOUR)
    })
    expect(second).toEqual({ changed: false })
    expect([ygo.calls.length, wiki.calls.length, webFetch.mock.calls.length]).toEqual(calls)
    db.close()
  })
  it('Magic rows alone do not count as stored Yu-Gi-Oh! cards when deciding to read the other-language sets', async () => {
    vi.stubGlobal('fetch', webFetch)
    const db = openDatabase(':memory:')
    seedMagic(db)
    const wiki = fakeYugipedia()
    const empty = fakeYgo()
    empty.client.fetchCardInfo = async () => []
    await refreshCatalog(db, {
      client: empty.client,
      yugipedia: wiki.client,
      version: '0.0.0-test',
      now: () => NOW
    })
    expect(wiki.calls).not.toContain('listSetListTitles')
    expect(getMeta(db, 'intl_sets_synced_at')).toBeNull()
    db.close()
  })
  it('the nightly job keeps TCGplayer prices for every set and matches them to printings', async () => {
    vi.stubGlobal('fetch', webFetch)
    const db = openDatabase(':memory:')
    const deps = {
      client: fakeYgo().client,
      yugipedia: fakeYugipedia().client,
      version: '0.0.0-test',
      now: () => NOW
    }
    await refreshCatalog(db, deps)
    // Desktop (owned scope) with nothing owned fetches no prices.
    expect(webFetch.mock.calls.some(([u]) => String(u).endsWith('/prices'))).toBe(false)
    await refreshCatalog(db, { ...deps, tcgPrices: 'all' })
    expect(
      db
        .prepare("SELECT market_price FROM card_printings WHERE set_code = 'LOB-EN005'")
        .pluck()
        .get()
    ).toBe(1234.5)
    db.close()
  })
  it('without a fixed clock, the TCGplayer catalog is stamped when it finishes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    const later = new Date(NOW.getTime() + 60_000)
    vi.stubGlobal('fetch', async (input: string | URL | Request): Promise<Response> => {
      if (String(input).endsWith('/10/products')) vi.setSystemTime(later)
      return webFetch(input)
    })
    const db = openDatabase(':memory:')
    await refreshCatalog(db, {
      client: fakeYgo().client,
      yugipedia: fakeYugipedia().client,
      version: '0.0.0-test'
    })
    expect(getMeta(db, 'last_sync_at')).toBe(NOW.toISOString())
    expect(getMeta(db, 'tcgplayer_synced_at')).toBe(later.toISOString())
    db.close()
  })
})

describe('diffTable', () => {
  it('diff with no base uploads everything', async () => {
    const work = await workDb()
    for (const t of LEGACY_CATALOG_TABLES) {
      const d = diffTable(work, null, t)
      expect(d.upserts, t.name).toHaveLength(count(work, t.name))
      expect(d.deletes, t.name).toEqual([])
    }
    const printing = diffTable(work, null, table('card_printings')).upserts[0]
    expect(Object.keys(printing).sort()).toEqual([...table('card_printings').columns].sort())
    work.close()
  })

  it('diff sends only changed rows and deletions', async () => {
    const work = await workDb()
    const base = snapshot(work)
    work.prepare("UPDATE card_printings SET set_price = 99.5 WHERE set_code = 'LOB-EN005'").run()
    work.prepare("DELETE FROM sets WHERE language = 'en' AND set_name = 'Starter Deck: Yugi'").run()

    const printings = diffTable(work, base, table('card_printings'))
    expect(printings.deletes).toEqual([])
    expect(printings.upserts).toHaveLength(1)
    expect(printings.upserts[0]).toMatchObject({
      set_code: 'LOB-EN005',
      set_price: 99.5,
      language: 'en'
    })
    expect(printings.upserts[0]).not.toHaveProperty('id')
    expect(printings.upserts[0]).not.toHaveProperty('pkey')

    expect(diffTable(work, base, table('sets'))).toEqual({
      upserts: [],
      deletes: [['en', 'Starter Deck: Yugi']]
    })
    for (const t of LEGACY_CATALOG_TABLES.filter(
      (x) => !['card_printings', 'sets'].includes(x.name)
    )) {
      expect(diffTable(work, base, t), t.name).toEqual({ upserts: [], deletes: [] })
    }
    // The work connection is left as it was found.
    expect(work.prepare('PRAGMA database_list').all()).not.toContainEqual(
      expect.objectContaining({ name: 'base' })
    )
    base.close()
    work.close()
  })
})

describe('uploadCatalog', () => {
  it('upload batches, retries a 503 then succeeds', async () => {
    const work = openDatabase(join(dir, 'work.sqlite'))
    const insert = work.prepare(
      `INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at)
       VALUES (?, ?, 'Spell Card', 'spell', 'Normal', '', 'x')`
    )
    work.transaction(() => {
      for (let i = 1; i <= 1001; i++) insert.run(i, `Card ${i}`)
    })()
    setMeta(work, 'db_version', '9.9')
    setMeta(work, 'last_sync_at', NOW.toISOString())

    let failed = false
    const { fetch, calls } = recordingFetch(() => {
      if (!failed) {
        failed = true
        return new Response('busy', { status: 503 })
      }
      return ok()
    })
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const result = uploadCatalog({ url: URL_BASE, token: TOKEN, work, base: null, fetch })
    await vi.runAllTimersAsync()
    expect(await result).toEqual({ upserted: 1001, deleted: 0 })

    expect(
      calls.map((c) => `${c.path} ${c.body.table ?? ''} ${c.body.rows?.length ?? ''}`)
    ).toEqual([
      '/admin/catalog/rows cards 500',
      '/admin/catalog/rows cards 500',
      '/admin/catalog/rows cards 500',
      '/admin/catalog/rows cards 1',
      '/admin/catalog/finish  ',
      '/admin/catalog/warm  ',
      '/admin/catalog/warm  ',
      '/admin/catalog/warm  ',
      '/admin/catalog/warm  ',
      '/admin/catalog/warm  '
    ])
    expect(calls.map((c) => c.body.game).filter(Boolean)).toEqual([
      'ygo',
      'pkm',
      'op',
      'mtg',
      'rush'
    ])
    expect(calls.find((c) => c.path === '/admin/catalog/finish')!.body.meta).toEqual({
      db_version: '9.9',
      last_sync_at: NOW.toISOString()
    })
    expect(calls.every((c) => c.auth === `Bearer ${TOKEN}`)).toBe(true)
    work.close()
  })

  it('sends printings in smaller batches than other tables', async () => {
    expect(batchFor('card_printings')).toBe(250)
    expect(batchFor('cards')).toBe(DEFAULT_BATCH)
    expect(batchFor('mtg_cards')).toBe(DEFAULT_BATCH)
    expect(DEFAULT_BATCH).toBeLessThanOrEqual(500)
    expect(batchFor('card_printings', 7)).toBe(7)

    const work = await workDb()
    const n = work.prepare('SELECT count(*) FROM card_printings').pluck().get() as number
    const { fetch, calls } = recordingFetch(ok)
    await uploadCatalog({
      url: URL_BASE,
      token: TOKEN,
      work,
      base: null,
      fetch,
      pace: NO_PAUSE,
      batch: 2
    })
    const printings = calls.filter((c) => c.body.table === 'card_printings')
    expect(printings.map((c) => c.body.rows!.length)).toEqual(
      Array.from({ length: Math.ceil(n / 2) }, (_, i) => Math.min(2, n - i * 2))
    )
    work.close()
  })

  it('rests after every batch in proportion to how long the portal took', async () => {
    expect(pauseAfter(0, DEFAULT_PACE)).toBe(DEFAULT_PACE.minMs)
    expect(pauseAfter(1000, DEFAULT_PACE)).toBe(500)
    expect(pauseAfter(60_000, DEFAULT_PACE)).toBe(DEFAULT_PACE.maxMs)
    expect(pauseAfter(1000, NO_PAUSE)).toBe(0)

    const work = await workDb()
    const base = snapshot(work)
    work.prepare("UPDATE card_printings SET set_price = 99.5 WHERE set_code = 'LOB-EN005'").run()
    work.prepare("UPDATE card_printings SET set_price = 98.5 WHERE set_code = 'LOB-EN119'").run()
    work.prepare("DELETE FROM sets WHERE language = 'en' AND set_name = 'Starter Deck: Yugi'").run()
    // Each request takes 800 ms on the fake clock.
    let clock = 0
    const events: string[] = []
    const { fetch } = recordingFetch(() => {
      clock += 800
      return ok()
    })
    const recorded: typeof fetch = async (input, init) => {
      events.push(`post ${new URL(String(input)).pathname}`)
      return fetch(input, init)
    }
    await uploadCatalog({
      url: URL_BASE,
      token: TOKEN,
      work,
      base,
      fetch: recorded,
      batch: 1,
      now: () => clock,
      sleep: async (ms) => {
        events.push(`rest ${ms}`)
      }
    })
    expect(events).toEqual([
      'post /admin/catalog/delete',
      'rest 400',
      'post /admin/catalog/rows',
      'rest 400',
      'post /admin/catalog/rows',
      'rest 400',
      'post /admin/catalog/finish',
      // One warm-up per game after the upload, not paced: they come after the batches.
      ...GAME_IDS.map(() => 'post /admin/catalog/warm')
    ])
    base.close()
    work.close()
  })

  it('sends deletions before upserts', async () => {
    const work = await workDb()
    const base = snapshot(work)
    work.prepare("UPDATE card_printings SET set_price = 99.5 WHERE set_code = 'LOB-EN005'").run()
    work.prepare("DELETE FROM sets WHERE language = 'en' AND set_name = 'Starter Deck: Yugi'").run()
    const { fetch, calls } = recordingFetch(ok)
    expect(
      await uploadCatalog({ url: URL_BASE, token: TOKEN, work, base, fetch, pace: NO_PAUSE })
    ).toEqual({
      upserted: 1,
      deleted: 1
    })
    expect(calls.map((c) => `${c.path} ${c.body.table ?? ''}`)).toEqual([
      '/admin/catalog/delete sets',
      '/admin/catalog/rows card_printings',
      '/admin/catalog/finish ',
      '/admin/catalog/warm ',
      '/admin/catalog/warm ',
      '/admin/catalog/warm ',
      '/admin/catalog/warm ',
      '/admin/catalog/warm '
    ])
    base.close()
    work.close()
  })

  it('a failed rollup warm only warns, and is tried once', async () => {
    const work = await workDb()
    const base = snapshot(work)
    work.prepare("UPDATE card_printings SET set_price = 99.5 WHERE set_code = 'LOB-EN005'").run()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { fetch, calls } = recordingFetch((c) =>
      c.path === '/admin/catalog/warm' ? new Response('gone', { status: 503 }) : ok()
    )
    expect(await uploadCatalog({ url: URL_BASE, token: TOKEN, work, base, fetch })).toEqual({
      upserted: 1,
      deleted: 0
    })
    expect(calls.filter((c) => c.path === '/admin/catalog/warm')).toHaveLength(5)
    expect(warn).toHaveBeenCalledTimes(5)
    warn.mockRestore()
    base.close()
    work.close()
  })

  it('warms nothing when nothing changed', async () => {
    const work = await workDb()
    const base = snapshot(work)
    const { fetch, calls } = recordingFetch(ok)
    await uploadCatalog({ url: URL_BASE, token: TOKEN, work, base, fetch })
    expect(calls.map((c) => c.path)).toEqual(['/admin/catalog/finish'])
    base.close()
    work.close()
  })

  it('does not retry a 400', async () => {
    const work = await workDb()
    const { fetch, calls } = recordingFetch(() =>
      Response.json({ error: 'Unknown column x' }, { status: 400 })
    )
    await expect(
      uploadCatalog({ url: URL_BASE, token: TOKEN, work, base: null, fetch, pace: NO_PAUSE })
    ).rejects.toThrow(/400/)
    expect(calls).toHaveLength(1)
    work.close()
  })

  it('failed upload leaves base untouched', async () => {
    const work = await workDb()
    const { fetch, calls } = recordingFetch(() => new Response('down', { status: 500 }))
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const upload = expect(
      uploadCatalog({ url: URL_BASE, token: TOKEN, work, base: null, fetch, pace: NO_PAUSE })
    ).rejects.toThrow(/500/)
    await vi.runAllTimersAsync()
    await upload
    expect(calls).toHaveLength(4) // the first try and three retries

    snapshot(work).close()
    work.prepare("UPDATE card_printings SET set_price = 99.5 WHERE set_code = 'LOB-EN005'").run()
    work.close()

    const job = expect(
      runJob({
        dir,
        url: URL_BASE,
        token: TOKEN,
        fetch,
        imageFetch: noImages,
        checkAccuracy: passing,
        refresh: async () => {},
        log: () => {}
      })
    ).rejects.toThrow(/500/)
    await vi.runAllTimersAsync()
    await job

    const base = openDatabase(join(dir, 'base.sqlite'))
    expect(
      base
        .prepare("SELECT set_price FROM card_printings WHERE set_code = 'LOB-EN005'")
        .pluck()
        .get()
    ).not.toBe(99.5)
    base.close()
    expect(readdirSync(dir).filter((f) => f.includes('tmp'))).toEqual([])
  })

  it('a successful job advances base to the uploaded work', async () => {
    ;(await workDb()).close()
    const { fetch, calls } = recordingFetch(ok)
    await runJob({
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async () => {},
      log: () => {}
    })
    const paths = calls.map((c) => c.path).filter((p) => p !== '/admin/catalog/warm')
    expect(paths.slice(-3)).toEqual([
      '/admin/catalog/finish',
      '/admin/scan/fingerprints',
      '/admin/scan/fingerprint-refs'
    ])
    expect(existsSync(join(dir, 'base.sqlite'))).toBe(true)

    const work = openDatabase(join(dir, 'work.sqlite'))
    const base = openDatabase(join(dir, 'base.sqlite'))
    for (const t of LEGACY_CATALOG_TABLES) {
      expect(diffTable(work, base, t), t.name).toEqual({ upserts: [], deletes: [] })
    }
    base.close()
    work.close()
  })

  it('asks the portal to mirror only new Pokémon set art, after the upload', async () => {
    ;(await workDb()).close()
    const { fetch } = recordingFetch(ok)
    const warmed: string[][] = []
    const warm: JobOptions['warmSetArt'] = async (o) => {
      warmed.push(o.keys)
      return { stored: o.keys.length, cached: 0, failed: 0 }
    }
    const addArt = (key: string) => async (work: Database.Database) => {
      work
        .prepare(
          "INSERT INTO pokemon_set_art (language, set_name, kind, sort_order, image_url, image_key) VALUES ('en', 'Base Set', 'pack', ?, ?, ?)"
        )
        .run(Number(key.slice(-1)), `https://archives.bulbagarden.net/media/upload/${key}.jpg`, key)
      return { reports: [], error: null }
    }
    const job = {
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async () => {},
      warmSetArt: warm,
      log: () => {}
    }
    await runJob({ ...job, pokemon: addArt('bp-0') })
    await runJob({ ...job, pokemon: async () => ({ reports: [], error: null }) })
    await runJob({ ...job, pokemon: addArt('bp-1') })
    expect(warmed).toEqual([['bp-0'], ['bp-1']])
  })

  it('new set art includes One Piece pack shots, which signed-out phones can only get from R2', async () => {
    const work = await workDb()
    const base = openDatabase(join(dir, 'old.sqlite'))
    const shot = (db: Database.Database, name: string, key: string | null): void => {
      db.prepare(
        "INSERT INTO sets (game, language, set_name, set_code, image_url, image_key) VALUES ('op', 'en', ?, ?, ?, ?)"
      ).run(
        name,
        name,
        key ? `https://en.onepiece-cardgame.com/renewal/images/products/${key}.webp` : null,
        key
      )
    }
    shot(base, 'OP01', 'ob-00000000000000000001')
    shot(work, 'OP01', 'ob-00000000000000000001')
    shot(work, 'OP02', 'ob-00000000000000000002')
    shot(work, 'P', null)
    expect(newSetArtKeys(work, base)).toEqual(['ob-00000000000000000002'])
    base.close()
    work.close()
  })

  it('a failing fingerprint upload is logged and the catalog base still advances', async () => {
    ;(await workDb()).close()
    const { fetch } = recordingFetch((call) =>
      call.path === '/admin/scan/fingerprints' ? new Response('', { status: 404 }) : ok()
    )
    const { problems } = await runJob({
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async () => {},
      log: () => {}
    })
    expect(existsSync(join(dir, 'base.sqlite'))).toBe(true)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/^Fingerprints failed: .*404/)
  })

  it('a failing refs upload is a problem of its own, after the fingerprints went up', async () => {
    ;(await workDb()).close()
    const { fetch, calls } = recordingFetch((call) =>
      call.path === '/admin/scan/fingerprint-refs' ? new Response('', { status: 500 }) : ok()
    )
    const { problems } = await runJob({
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async () => {},
      log: () => {}
    })
    expect(calls.map((c) => c.path)).toContain('/admin/scan/fingerprints')
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/^Fingerprint refs failed: .*500/)
  })

  it('a fingerprint file that fails the accuracy gate is held back, and the catalog still uploads', async () => {
    ;(await workDb()).close()
    const { fetch, calls } = recordingFetch(ok)
    const { problems } = await runJob({
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      imageFetch: noImages,
      checkAccuracy: async () => ({
        shots: 2,
        right: 1,
        wrong: ['1.jpg (Dark Magician) as Dark Magician Girl (38033121)'],
        missed: []
      }),
      refresh: async () => {},
      log: () => {}
    })
    expect(calls.map((c) => c.path)).toContain('/admin/catalog/finish')
    expect(calls.map((c) => c.path)).not.toContain('/admin/scan/fingerprints')
    expect(calls.map((c) => c.path)).not.toContain('/admin/scan/fingerprint-refs')
    expect(existsSync(join(dir, 'base.sqlite'))).toBe(true)
    expect(problems).toEqual([
      'Fingerprints held back: took 1 shot(s) for the wrong card: 1.jpg (Dark Magician) as Dark Magician Girl (38033121)'
    ])
  })

  it('a failed card sync is reported as a problem without stopping the upload', async () => {
    ;(await workDb()).close()
    const { fetch, calls } = recordingFetch(ok)
    const { problems } = await runJob({
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async (_work, onProblem) => onProblem('Card sync failed: HTTP 500'),
      log: () => {}
    })
    expect(problems).toEqual(['Card sync failed: HTTP 500'])
    expect(calls.some((c) => c.path === '/admin/catalog/finish')).toBe(true)
  })

  it('refuses to upload a refresh that deletes a large share of a table', async () => {
    const work = await workDb()
    const group = work.prepare(
      "INSERT INTO tcgplayer_groups (group_id, modified_on, name) VALUES (?, 'a', ?)"
    )
    for (let i = 0; i < 200; i++) group.run(1000 + i, `Group ${i}`)
    snapshot(work).close()
    work.prepare('DELETE FROM tcgplayer_groups WHERE group_id >= 1100').run()
    work.close()

    const { fetch, calls } = recordingFetch(ok)
    const job = {
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      imageFetch: noImages,
      checkAccuracy: passing,
      log: () => {}
    }
    await expect(runJob({ ...job, refresh: async () => {} })).rejects.toThrow(
      /tcgplayer_groups \(ygo\) would lose 100 of 200 rows/
    )
    expect(calls).toEqual([])

    const out = await runJob({ ...job, refresh: async () => {}, allowShrink: true })
    expect(out.uploaded?.deleted).toBe(100)
  })

  it('a small, ordinary shrink uploads without the override', async () => {
    const work = await workDb()
    const group = work.prepare(
      "INSERT INTO tcgplayer_groups (group_id, modified_on, name) VALUES (?, 'a', ?)"
    )
    for (let i = 0; i < 200; i++) group.run(1000 + i, `Group ${i}`)
    snapshot(work).close()
    work.prepare('DELETE FROM tcgplayer_groups WHERE group_id >= 1190').run()
    work.close()

    const { fetch } = recordingFetch(ok)
    const out = await runJob({
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async () => {},
      log: () => {}
    })
    expect(out.uploaded?.deleted).toBe(10)
  })

  it('--refresh-sets re-reads the set lists before their weekly timer', async () => {
    const db = await workDb()
    setMeta(db, 'intl_sets_synced_at', NOW.toISOString())
    db.close()
    let stamp: string | null = 'unread'
    await runJob({
      dir,
      dryRun: true,
      refreshSets: true,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async (work) => {
        stamp = getMeta(work, 'intl_sets_synced_at')
      },
      log: () => {}
    })
    expect(stamp).toBeNull()
  })

  it('--refresh-cards reads the card list and TCGplayer catalog before their timers', async () => {
    const seeded = await workDb()
    setMeta(seeded, 'last_sync_at', new Date().toISOString())
    setMeta(seeded, 'tcgplayer_synced_at', new Date().toISOString())
    seeded.close()
    let stamp: string | null = 'unset'
    let tcgStamp: string | null = 'unset'
    await runJob({
      dir,
      dryRun: true,
      refreshCards: true,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async (work) => {
        stamp = getMeta(work, 'last_sync_at')
        tcgStamp = getMeta(work, 'tcgplayer_synced_at')
      },
      log: () => {}
    })
    expect(stamp).toBeNull()
    expect(tcgStamp).toBeNull()
  })

  it('a dry run counts changes without uploading or writing base', async () => {
    ;(await workDb()).close()
    const { fetch, calls } = recordingFetch(ok)
    const out = await runJob({
      dir,
      dryRun: true,
      fetch,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async () => {},
      log: () => {}
    })
    expect(out.counts?.['cards:ygo']).toEqual({ upserts: 3, deletes: 0 })
    expect(out.counts?.['cards:pkm']).toEqual({ upserts: 0, deletes: 0 })
    expect(out.counts?.pack_art).toBeDefined()
    expect(out.counts?.pokemon_cards).toEqual({ upserts: 0, deletes: 0 })
    expect(calls).toEqual([])
    expect(existsSync(join(dir, 'base.sqlite'))).toBe(false)
  })
})

/** One Pokémon card with an image, printing, set and pokemon_cards row. */
function addPokemon(db: Database.Database, id = 900001): void {
  db.prepare(
    `INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at, game)
     VALUES (?, 'Pikachu', 'Pokémon', 'pokemon', '', '', 'x', 'pkm')`
  ).run(id)
  db.prepare(
    "INSERT INTO card_images (image_id, card_id, sort_order, game) VALUES (?, ?, 0, 'pkm')"
  ).run(id, id)
  db.prepare(
    `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, language, game)
     VALUES (?, 'Base Set', 'BS-58', 'Common', 'en', 'pkm')`
  ).run(id)
  db.prepare(
    "INSERT INTO sets (game, language, set_name, set_code) VALUES ('pkm', 'en', 'Base Set', 'BS')"
  ).run()
  db.prepare(
    `INSERT INTO pokemon_cards (card_id, category, hp, source_id, image_url, local_name)
     VALUES (?, 'Pokemon', 60, 'base1-58', 'https://img/x', 'Pikachu')`
  ).run(id)
}

describe('game-aware catalog job', () => {
  it('uploads Pokémon rows with game pkm', async () => {
    const work = openDatabase(join(dir, 'work.sqlite'))
    addPokemon(work)
    const { fetch, calls } = recordingFetch(ok)
    await uploadCatalog({ url: URL_BASE, token: TOKEN, work, base: null, fetch, pace: NO_PAUSE })
    const rows = (t: string): Record<string, unknown>[] =>
      calls
        .filter((c) => c.body.table === t)
        .flatMap((c) => c.body.rows as Record<string, unknown>[])
    for (const t of ['cards', 'card_images', 'card_printings', 'sets']) {
      expect(rows(t), t).toHaveLength(1)
      expect(rows(t)[0]).toMatchObject({ game: 'pkm' })
    }
    expect(rows('pokemon_cards')).toEqual([
      expect.objectContaining({ card_id: 900001, source_id: 'base1-58', local_name: 'Pikachu' })
    ])
    expect(rows('pokemon_cards')[0]).not.toHaveProperty('game')
    work.close()
  })

  it('Yu-Gi-Oh-only work uploads the legacy bodies plus game ygo (and no set series)', async () => {
    const work = await workDb()
    const { fetch, calls } = recordingFetch(ok)
    await uploadCatalog({ url: URL_BASE, token: TOKEN, work, base: null, fetch, pace: NO_PAUSE })
    const seen = new Set<string>()
    for (const c of calls.filter((x) => x.path === '/admin/catalog/rows')) {
      const t = c.body.table!
      seen.add(t)
      const legacy = table(t)
      const expected = diffTable(work, null, legacy).upserts
      const stripped = (c.body.rows as Record<string, unknown>[]).map((r) => {
        const { game, ...rest } = r
        if (CATALOG_TABLES.find((x) => x.name === t)!.games.length > 1) expect(game).toBe('ygo')
        if (t !== 'sets') return rest
        const { series, ...set } = rest
        expect(series).toBeNull()
        return set
      })
      expect(stripped, t).toEqual(expected)
    }
    expect(seen.has('pokemon_cards')).toBe(false)
    work.close()
  })

  async function shrinkBase(): Promise<Database.Database> {
    const work = openDatabase(join(dir, 'work.sqlite'))
    work
      .prepare(
        `INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at, game)
       VALUES (1, 'A', 'Spell Card', 'spell', 'Normal', '', 'x', 'ygo'),
              (2, 'B', 'Pokémon', 'pokemon', '', '', 'x', 'pkm')`
      )
      .run()
    const ins = work.prepare(
      `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, language, game)
       VALUES (?, 'S', ?, 'Common', 'en', ?)`
    )
    work.transaction(() => {
      for (let i = 0; i < 3000; i++) ins.run(1, `Y-${i}`, 'ygo')
      for (let i = 0; i < 100; i++) ins.run(2, `P-${i}`, 'pkm')
    })()
    snapshot(work).close()
    return work
  }

  it('refuses 60 pkm deletes of 100 that a whole-table count would allow', async () => {
    const work = await shrinkBase()
    work
      .prepare(
        "DELETE FROM card_printings WHERE game = 'pkm' AND set_code IN (SELECT set_code FROM card_printings WHERE game = 'pkm' ORDER BY set_code LIMIT 60)"
      )
      .run()
    const base = openDatabase(join(dir, 'base.sqlite'))
    expect(findShrinks(work, base)).toEqual(['card_printings (pkm) would lose 60 of 100 rows'])
    base.close()
    work.close()
  })

  it('allows 40 ygo deletes of 3000', async () => {
    const work = await shrinkBase()
    work
      .prepare(
        "DELETE FROM card_printings WHERE game = 'ygo' AND set_code IN (SELECT set_code FROM card_printings WHERE game = 'ygo' ORDER BY set_code LIMIT 40)"
      )
      .run()
    const base = openDatabase(join(dir, 'base.sqlite'))
    expect(findShrinks(work, base)).toEqual([])
    base.close()
    work.close()
  })

  it('a first pkm upload is never a shrink', async () => {
    const work = await workDb()
    snapshot(work).close()
    addPokemon(work)
    const base = openDatabase(join(dir, 'base.sqlite'))
    expect(findShrinks(work, base)).toEqual([])
    base.close()
    work.close()
  })
})

describe('Pokémon step in the nightly job', () => {
  const report = (over: Partial<PokemonReport> = {}): PokemonReport => ({
    lang: 'en',
    sets: 1,
    cards: 1,
    versions: 2,
    priced: 1,
    images: 1,
    unmatchedSets: ['sv01 Scarlet & Violet'],
    unmatchedCards: 3,
    englishNamed: 0,
    artFilled: 0,
    artRemoved: 0,
    artMissing: {},
    artTwins: {},
    artTraditional: {},
    artJapanese: {},
    japaneseNames: 0,
    unverified: 0,
    problems: [],
    ...over
  })

  it('a failed Pokémon step is a problem, Yu-Gi-Oh still uploads, and pkm rows stay', async () => {
    const work = await workDb()
    addPokemon(work)
    snapshot(work).close()
    work.close()
    const { fetch, calls } = recordingFetch(ok)
    const out = await runJob({
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async () => {},
      pokemon: async () => ({ reports: [], error: 'boom' }),
      log: () => {}
    })
    expect(out.problems).toContain('Pokémon refresh skipped: boom')
    expect(calls.map((c) => c.path)).toContain('/admin/catalog/finish')
    expect(calls.flatMap((c) => (c.body.keys ?? []) as unknown[])).toEqual([])
    const after = openDatabase(join(dir, 'work.sqlite'))
    expect(count(after, "cards WHERE game = 'pkm'")).toBe(1)
    after.close()
  })

  it('a successful step is part of the diff and is logged per language', async () => {
    ;(await workDb()).close()
    const lines: string[] = []
    const out = await runJob({
      dir,
      dryRun: true,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async () => {},
      pokemon: async (work) => {
        addPokemon(work)
        return { reports: [report(), report({ lang: 'ja', unmatchedSets: [] })], error: null }
      },
      log: (l) => lines.push(l)
    })
    expect(out.counts?.['card_printings:pkm']).toEqual({ upserts: 1, deletes: 0 })
    expect(out.problems).toEqual([])
    expect(lines).toContain(
      'Pokémon en: 1 sets, 1 cards, 2 versions (1 priced, 1 unpriced), 1 images (0 from a checked product, 0 wrong ones removed, 0 cards without), 3 cards unmatched, 0 with unverified finishes, 0 named in English by species or name, 0 with no English name, 0 notes'
    )
    expect(lines).toContain('Pokémon en: unmatched sets: sv01 Scarlet & Violet')
    expect(lines.some((l) => l.startsWith('Pokémon ja: 1 sets'))).toBe(true)
    expect(lines.some((l) => l.startsWith('Pokémon ja: unmatched sets'))).toBe(false)
  })

  it('logs every report problem as a note, not a job problem', async () => {
    ;(await workDb()).close()
    const lines: string[] = []
    const many = Array.from({ length: 25 }, (_, i) => `p${i}`)
    const out = await runJob({
      dir,
      dryRun: true,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async () => {},
      pokemon: async () => ({ reports: [report({ problems: many })], error: null }),
      log: (l) => lines.push(l)
    })
    expect(out.problems).toEqual([])
    for (const p of many) expect(lines.some((l) => l.includes(p))).toBe(true)
  })

  /** The job over Yu-Gi-Oh and one Pokémon card, recording every URL it sends to the portal. */
  async function gatedJob(
    gate: JobOptions['checkAccuracy'],
    over: Partial<JobOptions> = {}
  ): Promise<{ urls: string[]; problems: string[] }> {
    const work = await workDb()
    addPokemon(work)
    work.close()
    const urls: string[] = []
    const { fetch } = recordingFetch(ok)
    const { problems } = await runJob({
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch: ((input: string | URL | Request, init?: RequestInit) => {
        urls.push(String(input))
        return fetch(input, init)
      }) as typeof fetch,
      imageFetch: noImages,
      checkAccuracy: gate,
      refresh: async () => {},
      log: () => {},
      ...over
    })
    return { urls: urls.filter((u) => u.includes('/admin/scan/fingerprints')), problems }
  }

  it('failing pkm gate holds back only the pkm file', async () => {
    const games: string[] = []
    const { urls, problems } = await gatedJob(async (_work, _bytes, game) => {
      games.push(game)
      return game === 'pkm'
        ? { shots: 3, right: 2, wrong: ['1.jpg (Pikachu) as Pikachu (900002)'], missed: [] }
        : passing()
    })
    expect(games).toEqual(['ygo', 'pkm'])
    expect(urls).toEqual([`${URL_BASE}/admin/scan/fingerprints`])
    expect(problems).toEqual([
      'Pokémon fingerprints held back: took 1 shot(s) for the wrong card: 1.jpg (Pikachu) as Pikachu (900002)'
    ])
  })

  it('a passing pkm gate uploads the pkm file after the Yu-Gi-Oh one', async () => {
    const { urls, problems } = await gatedJob(passing)
    expect(urls).toEqual([
      `${URL_BASE}/admin/scan/fingerprints`,
      `${URL_BASE}/admin/scan/fingerprints?game=pkm`
    ])
    expect(problems).toEqual([])
  })

  it('skipPokemon builds no pkm fingerprints', async () => {
    const games: string[] = []
    const { urls } = await gatedJob(
      async (_work, _bytes, game) => {
        games.push(game)
        return passing()
      },
      { skipPokemon: true }
    )
    expect(urls).toEqual([`${URL_BASE}/admin/scan/fingerprints`])
    expect(games).toEqual(['ygo'])
  })

  it('skipPokemon leaves the step out', async () => {
    ;(await workDb()).close()
    const pokemon = vi.fn(async () => ({ reports: [], error: null }))
    await runJob({
      dir,
      dryRun: true,
      skipPokemon: true,
      imageFetch: noImages,
      checkAccuracy: passing,
      refresh: async () => {},
      pokemon,
      log: () => {}
    })
    expect(pokemon).not.toHaveBeenCalled()
  })

  it('--stage runs that stage alone', async () => {
    ;(await workDb()).close()
    const refresh = vi.fn(async () => {})
    const pokemon = vi.fn(async () => ({ reports: [], error: null }))
    const gate = vi.fn<NonNullable<JobOptions['checkAccuracy']>>(passing)
    const common = {
      dir,
      url: URL_BASE,
      token: TOKEN,
      imageFetch: noImages,
      checkAccuracy: gate,
      refresh,
      pokemon,
      log: (): void => {}
    }
    const upload = vi.fn(async () => Response.json({ ok: true }))

    await runJob({ ...common, fetch: upload as never, stage: 'ygo' })
    expect([
      refresh.mock.calls.length,
      pokemon.mock.calls.length,
      upload.mock.calls.length
    ]).toEqual([1, 0, 0])
    await runJob({ ...common, fetch: upload as never, stage: 'pokemon' })
    expect([
      refresh.mock.calls.length,
      pokemon.mock.calls.length,
      upload.mock.calls.length
    ]).toEqual([1, 1, 0])
    expect(gate).not.toHaveBeenCalled()
    await runJob({ ...common, fetch: upload as never, stage: 'fingerprints-ygo' })
    expect(gate.mock.calls.map((c) => c[2])).toEqual(['ygo'])
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('--stage does not go with --dry-run', async () => {
    await expect(runJob({ dir, dryRun: true, stage: 'ygo' })).rejects.toThrow('--dry-run')
  })
})

describe('One Piece step in the nightly job', () => {
  /** A fake op step that seeds the fixture's op rows once. */
  const seeding = async (
    work: Database.Database
  ): Promise<{ report: null; error: null; problems: string[] }> => {
    if (!work.prepare("SELECT 1 FROM cards WHERE game = 'op'").get()) seedOnePiece(work)
    return { report: null, error: null, problems: [] }
  }
  const common = (): Partial<JobOptions> => ({
    dir,
    imageFetch: noImages,
    checkAccuracy: passing,
    refresh: async () => {},
    log: () => {}
  })
  async function ygoAndPkm(): Promise<void> {
    const work = await workDb()
    addPokemon(work)
    work.close()
  }
  const rowsOf = (calls: Call[], t: string): Record<string, unknown>[] =>
    calls
      .filter((c) => c.body.table === t)
      .flatMap((c) => (c.body.rows ?? []) as Record<string, unknown>[])

  it('a failed op step is a problem; ygo and pkm still upload', async () => {
    await ygoAndPkm()
    const { fetch, calls } = recordingFetch(ok)
    const out = await runJob({
      ...common(),
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      onePiece: async () => ({ report: null, error: 'boom', problems: [] })
    })
    expect(out.problems).toContain('One Piece refresh skipped: boom')
    expect(calls.map((c) => c.path)).toContain('/admin/catalog/finish')
    const games = new Set(rowsOf(calls, 'card_printings').map((r) => r['game']))
    expect([...games].sort()).toEqual(['pkm', 'ygo'])
  })

  it('an op step that throws is a problem; ygo and pkm still upload', async () => {
    await ygoAndPkm()
    const { fetch, calls } = recordingFetch(ok)
    const out = await runJob({
      ...common(),
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      onePiece: async () => {
        throw new Error('file is not a database')
      }
    })
    expect(out.problems).toEqual(['One Piece refresh skipped: file is not a database'])
    expect(calls.map((c) => c.path)).toContain('/admin/catalog/finish')
    const games = new Set(rowsOf(calls, 'card_printings').map((r) => r['game']))
    expect([...games].sort()).toEqual(['pkm', 'ygo'])
  })

  it('the default op step over a corrupt source cache is a problem; the upload goes ahead', async () => {
    await ygoAndPkm()
    writeFileSync(join(dir, 'onepiece-src.sqlite'), 'garbage '.repeat(64))
    const { fetch, calls } = recordingFetch(ok)
    const out = await runRealJob({
      ...common(),
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      pokemon: async () => ({ reports: [], error: null }),
      onePieceJapanese: async () => ({ report: null, error: null, problems: [] }),
      magic: async () => ({ report: null, error: null, problems: [] }),
      rush: async () => ({ report: null, error: null, problems: [] }),
      uploadPace: NO_PAUSE
    })
    expect(out.problems).toHaveLength(1)
    expect(out.problems[0]).toMatch(/^One Piece refresh skipped: .*not a database/i)
    expect(calls.map((c) => c.path)).toContain('/admin/catalog/finish')
  })

  it('a rejected ONEPIECE_ART_BUDGET is logged', () => {
    const lines: string[] = []
    expect(onePieceArtBudget('0500', (l) => lines.push(l))).toBe(ART_BUDGET)
    expect(lines).toEqual([
      `ONEPIECE_ART_BUDGET="0500" is not a positive integer; using ${ART_BUDGET}`
    ])
  })

  it('MTG_FINGERPRINT_BUDGET sets the Magic fingerprint budget for one run', () => {
    const lines: string[] = []
    const log = (l: string): number => lines.push(l)
    const budget = (v: string | undefined): number | undefined =>
      fingerprintBudget('MTG_FINGERPRINT_BUDGET', v, log)
    expect(budget(undefined)).toBeUndefined()
    expect(budget('')).toBeUndefined()
    expect(budget(' 35000 ')).toBe(35000)
    expect(budget('lots')).toBeUndefined()
    expect(lines).toEqual([
      'MTG_FINGERPRINT_BUDGET="lots" is not a positive integer; using the nightly budget'
    ])
  })

  it('RUSH_FINGERPRINT_BUDGET names itself when it is no number', () => {
    const lines: string[] = []
    expect(fingerprintBudget('RUSH_FINGERPRINT_BUDGET', '50', (l) => lines.push(l))).toBe(50)
    expect(fingerprintBudget('RUSH_FINGERPRINT_BUDGET', 'x', (l) => lines.push(l))).toBeUndefined()
    expect(lines).toEqual([
      'RUSH_FINGERPRINT_BUDGET="x" is not a positive integer; using the nightly budget'
    ])
  })

  it('op problems fail the run but the upload goes ahead', async () => {
    await ygoAndPkm()
    const { fetch, calls } = recordingFetch(ok)
    const out = await runJob({
      ...common(),
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      onePiece: async (work) => ({
        ...(await seeding(work)),
        problems: ['Bandai art changed: OP17-005_p1']
      })
    })
    expect(out.problems).toEqual(['Bandai art changed: OP17-005_p1'])
    expect(calls.map((c) => c.path)).toContain('/admin/catalog/finish')
    expect(rowsOf(calls, 'card_printings').filter((r) => r['game'] === 'op')).toHaveLength(2)
  })

  it('ONEPIECE_ART_BUDGET overrides the art budget only when it is a positive integer', () => {
    expect(onePieceArtBudget('500')).toBe(500)
    for (const v of [undefined, '', '0', '-3', '2.5', 'lots']) {
      expect(onePieceArtBudget(v)).toBe(ART_BUDGET)
    }
  })

  it('skipOnePiece leaves the step out', async () => {
    await ygoAndPkm()
    const onePiece = vi.fn(seeding)
    const onePieceJapanese = vi.fn(async () => ({ report: null, error: null, problems: [] }))
    await runJob({ ...common(), dir, dryRun: true, skipOnePiece: true, onePiece, onePieceJapanese })
    expect(onePiece).not.toHaveBeenCalled()
    expect(onePieceJapanese).not.toHaveBeenCalled()
  })

  it('the Japanese op step runs after the English one; skipOnePieceJapanese leaves only it out', async () => {
    await ygoAndPkm()
    const order: string[] = []
    const onePiece = vi.fn(async (w: Database.Database) => (order.push('en'), seeding(w)))
    const onePieceJapanese = vi.fn(
      async () => (
        order.push('ja'),
        { report: null, error: null, problems: ['Bandai Japanese art changed: OP17-001'] }
      )
    )
    const out = await runJob({ ...common(), dir, dryRun: true, onePiece, onePieceJapanese })
    expect(order).toEqual(['en', 'ja'])
    expect(out.problems).toContain('Bandai Japanese art changed: OP17-001')
    order.length = 0
    await runJob({
      ...common(),
      dir,
      dryRun: true,
      onePiece,
      onePieceJapanese,
      skipOnePieceJapanese: true
    })
    expect(order).toEqual(['en'])
  })

  it('a Japanese op step that fails is a problem; English op still uploads', async () => {
    await ygoAndPkm()
    const { fetch, calls } = recordingFetch(ok)
    const out = await runJob({
      ...common(),
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      onePiece: seeding,
      onePieceJapanese: async () => {
        throw new Error('file is not a database')
      }
    })
    expect(out.problems).toEqual(['One Piece Japanese refresh skipped: file is not a database'])
    expect(rowsOf(calls, 'card_printings').filter((r) => r['game'] === 'op')).toHaveLength(2)
  })

  it('--stage onepiece runs it alone', async () => {
    await ygoAndPkm()
    const refresh = vi.fn(async () => {})
    const pokemon = vi.fn(async () => ({ reports: [], error: null }))
    const onePiece = vi.fn(seeding)
    const gate = vi.fn<NonNullable<JobOptions['checkAccuracy']>>(passing)
    const upload = vi.fn(async () => Response.json({ ok: true }))
    const out = await runJob({
      ...common(),
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch: upload as never,
      checkAccuracy: gate,
      refresh,
      pokemon,
      onePiece,
      stage: 'onepiece'
    })
    expect(out.problems).toEqual([])
    expect([
      onePiece.mock.calls.length,
      refresh.mock.calls.length,
      pokemon.mock.calls.length
    ]).toEqual([1, 0, 0])
    expect(upload).not.toHaveBeenCalled()
    expect(gate).not.toHaveBeenCalled()
    // Its rows wait in the work database for the upload stage.
    const work = openDatabase(join(dir, 'work.sqlite'))
    expect(count(work, "card_printings WHERE game = 'op'")).toBe(2)
    work.close()
  })

  it('the op step adds only op rows to the diff', async () => {
    await ygoAndPkm()
    const without = await runJob({ ...common(), dir, dryRun: true, skipOnePiece: true })
    const withOp = await runJob({ ...common(), dir, dryRun: true, onePiece: seeding })
    const others = (c: Record<string, unknown> | null): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries(c ?? {}).filter(([k]) => k.endsWith(':ygo') || k.endsWith(':pkm'))
      )
    expect(Object.keys(others(withOp.counts)).length).toBeGreaterThan(0)
    expect(others(withOp.counts)).toEqual(others(without.counts))
    expect(withOp.counts?.['cards:op']).toEqual({ upserts: 1, deletes: 0 })
    expect(without.counts?.['cards:op']).toEqual({ upserts: 0, deletes: 0 })
  })

  it('the op rows upload with game op and pass findShrinks on a second night with no change', async () => {
    await ygoAndPkm()
    const first = recordingFetch(ok)
    const night1 = await runJob({
      ...common(),
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch: first.fetch,
      onePiece: seeding
    })
    expect(night1.problems).toEqual([])
    for (const t of ['cards', 'card_images', 'card_printings']) {
      expect(rowsOf(first.calls, t).filter((r) => r['game'] === 'op').length, t).toBeGreaterThan(0)
    }
    expect(rowsOf(first.calls, 'onepiece_cards')).toHaveLength(1)
    expect(rowsOf(first.calls, 'onepiece_images')).toHaveLength(2)

    const second = recordingFetch(ok)
    const night2 = await runJob({
      ...common(),
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch: second.fetch,
      onePiece: seeding
    })
    expect(night2.problems).toEqual([])
    const work = openDatabase(join(dir, 'work.sqlite'))
    const base = openDatabase(join(dir, 'base.sqlite'))
    expect(findShrinks(work, base)).toEqual([])
    base.close()
    work.close()
    expect(rowsOf(second.calls, 'card_printings').filter((r) => r['game'] === 'op')).toEqual([])
    expect(second.calls.flatMap((c) => (c.body.keys ?? []) as unknown[])).toEqual([])
  })
})

describe('Magic step in the nightly job', () => {
  /** A fake mtg step that seeds the fixture's mtg rows once. */
  const seeding = async (
    work: Database.Database
  ): Promise<{ report: null; error: null; problems: string[] }> => {
    if (!work.prepare("SELECT 1 FROM cards WHERE game = 'mtg'").get()) seedMagic(work)
    return { report: null, error: null, problems: [] }
  }
  const common = (): Partial<JobOptions> => ({
    dir,
    imageFetch: noImages,
    checkAccuracy: passing,
    refresh: async () => {},
    log: () => {}
  })
  async function ygoAndPkm(): Promise<void> {
    const work = await workDb()
    addPokemon(work)
    work.close()
  }

  it('a failed mtg step is a problem; the others still upload', async () => {
    await ygoAndPkm()
    const { fetch, calls } = recordingFetch(ok)
    const out = await runJob({
      ...common(),
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      magic: async () => ({ report: null, error: 'boom', problems: ['M15 priced share fell'] })
    })
    expect(out.problems).toEqual(['Magic refresh skipped: boom', 'M15 priced share fell'])
    expect(calls.map((c) => c.path)).toContain('/admin/catalog/finish')
    const games = new Set(
      calls
        .filter((c) => c.body.table === 'card_printings')
        .flatMap((c) => (c.body.rows ?? []) as Record<string, unknown>[])
        .map((r) => r['game'])
    )
    expect([...games].sort()).toEqual(['pkm', 'ygo'])
  })

  it('a step that throws is a problem too', async () => {
    await ygoAndPkm()
    const out = await runJob({
      ...common(),
      dir,
      dryRun: true,
      magic: async () => {
        throw new Error('file is not a database')
      }
    })
    expect(out.problems).toEqual(['Magic refresh skipped: file is not a database'])
  })

  it('skipMagic leaves the step out', async () => {
    await ygoAndPkm()
    const magic = vi.fn(seeding)
    await runJob({ ...common(), dir, dryRun: true, skipMagic: true, magic })
    expect(magic).not.toHaveBeenCalled()
  })

  it('skipRush leaves the Rush step out', async () => {
    await ygoAndPkm()
    const rush = vi.fn(async () => ({ report: null, error: null, problems: [] }))
    await runJob({ ...common(), dir, dryRun: true, skipRush: true, rush })
    expect(rush).not.toHaveBeenCalled()
    await runJob({ ...common(), dir, dryRun: true, rush })
    expect(rush).toHaveBeenCalledTimes(1)
  })

  it('a Rush error or problem is a job problem, and the upload still goes ahead', async () => {
    await ygoAndPkm()
    const { fetch, calls } = recordingFetch(ok)
    const out = await runJob({
      ...common(),
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch,
      rush: async () => ({ report: null, error: 'boom', problems: ['Rush page "X" is bad'] })
    })
    expect(out.problems).toEqual(['Rush refresh skipped: boom', 'Rush page "X" is bad'])
    expect(calls.map((c) => c.path)).toContain('/admin/catalog/finish')
  })

  it('--stage rush runs only the Rush step', async () => {
    await ygoAndPkm()
    const refresh = vi.fn(async () => {})
    const pokemon = vi.fn(async () => ({ reports: [], error: null }))
    const magic = vi.fn(seeding)
    const rush = vi.fn(async () => ({ report: null, error: null, problems: [] }))
    const upload = vi.fn(async () => Response.json({ ok: true }))
    const out = await runJob({
      ...common(),
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch: upload as never,
      refresh,
      pokemon,
      magic,
      rush,
      stage: 'rush'
    })
    expect(out.problems).toEqual([])
    expect([
      rush.mock.calls.length,
      magic.mock.calls.length,
      refresh.mock.calls.length,
      pokemon.mock.calls.length
    ]).toEqual([1, 0, 0, 0])
    expect(upload).not.toHaveBeenCalled()
  })

  it('a test without a rush stub rejects rather than reaching Yugipedia', async () => {
    await ygoAndPkm()
    await expect(runJob({ ...common(), dir, dryRun: true, rush: undefined })).rejects.toThrow(
      /default Rush step would read live Yugipedia/
    )
  })

  it('--stage magic runs it alone', async () => {
    await ygoAndPkm()
    const refresh = vi.fn(async () => {})
    const pokemon = vi.fn(async () => ({ reports: [], error: null }))
    const onePiece = vi.fn(async () => ({ report: null, error: null, problems: [] }))
    const magic = vi.fn(seeding)
    const upload = vi.fn(async () => Response.json({ ok: true }))
    const out = await runJob({
      ...common(),
      dir,
      url: URL_BASE,
      token: TOKEN,
      fetch: upload as never,
      refresh,
      pokemon,
      onePiece,
      magic,
      stage: 'magic'
    })
    expect(out.problems).toEqual([])
    expect([
      magic.mock.calls.length,
      onePiece.mock.calls.length,
      refresh.mock.calls.length,
      pokemon.mock.calls.length
    ]).toEqual([1, 0, 0, 0])
    expect(upload).not.toHaveBeenCalled()
    const work = openDatabase(join(dir, 'work.sqlite'))
    expect(count(work, "card_printings WHERE game = 'mtg'")).toBeGreaterThan(0)
    work.close()
  })

  it('the mtg step adds only mtg rows to the diff', async () => {
    await ygoAndPkm()
    const without = await runJob({ ...common(), dir, dryRun: true, skipMagic: true })
    const withMtg = await runJob({ ...common(), dir, dryRun: true, magic: seeding })
    const others = (c: Record<string, unknown> | null): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries(c ?? {}).filter(
          ([k]) => k.endsWith(':ygo') || k.endsWith(':pkm') || k.endsWith(':op')
        )
      )
    expect(Object.keys(others(withMtg.counts)).length).toBeGreaterThan(0)
    expect(others(withMtg.counts)).toEqual(others(without.counts))
    expect(withMtg.counts?.['cards:mtg']).toEqual({ upserts: 1, deletes: 0 })
    expect(without.counts?.['cards:mtg']).toEqual({ upserts: 0, deletes: 0 })
  })
})
