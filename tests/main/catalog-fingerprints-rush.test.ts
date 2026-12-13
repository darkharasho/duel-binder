import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { encode } from 'jpeg-js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildFingerprints } from '../../scripts/catalog/fingerprints'
import { RUSH_ID_MIN } from '../../src/shared/games/ids'
import { openDatabase } from '../../src/main/db/database'
import { HASH_WORDS } from '../../src/shared/scan/fingerprint'
import {
  buildRushFingerprints,
  rushFingerprintTargets,
  rushSameArt
} from '../../scripts/catalog/rushFingerprints'

const CARD = RUSH_ID_MIN + 1
const img = (page: number): number => RUSH_ID_MIN + page

let dir: string
let work: Database.Database

/** A 32x32 JPEG with its own pattern per seed, so each image hashes differently. */
function jpeg(seed: number): Uint8Array {
  const size = 32
  const data = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const v = (x * (seed + 3) * 7 + y * (seed + 5) * 13) % 256
      data.set([v, v, v, 255], (y * size + x) * 4)
    }
  return new Uint8Array(encode({ data, width: size, height: size }, 90).data)
}

function addImage(page: number, missing = 0): void {
  work
    .prepare(
      `INSERT INTO card_images (image_id, card_id, sort_order, missing_from_api, game) VALUES (?, ?, 0, ?, 'rush')`
    )
    .run(img(page), CARD, missing)
  work.prepare('INSERT INTO rush_images (image_id, file, proof) VALUES (?, ?, 0)').run(img(page), `F${page}.png`)
}

function addPrinting(code: string, rarity: string, rarityCode: string): void {
  work
    .prepare(
      `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, set_rarity_code, missing_from_api, language, game)
       VALUES (?, 'Pack', ?, ?, ?, 0, 'ja', 'rush')`
    )
    .run(CARD, code, rarity, rarityCode)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fp-rush-'))
  work = openDatabase(join(dir, 'work.sqlite'))
  work
    .prepare(
      `INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at, game)
       VALUES (?, 'Rush card', 'Effect Monster', 'effect', '', '', '2026-01-01', 'rush')`
    )
    .run(CARD)
  addImage(100)
  addImage(101)
  addImage(102, 1)
  addPrinting('RD/KP16-JP025', 'Super Rare', 'SR:100')
  addPrinting('RD/KP16-JP025', 'Secret Rare', 'ScR:101')
  addPrinting('RD/KP17-JP001', 'Common', 'C')
  addPrinting('RD/KP18-JP002', 'Ultra Rare', 'UR:102')
})

afterEach(() => {
  work.close()
  rmSync(dir, { recursive: true, force: true })
})

interface Fakes {
  asked: number[][]
  fetched: string[]
  headers: (string | null)[]
  maxAtOnce: number
  fail: Set<string>
}

function fakes(): Fakes & { rushArt: { imageUrlsByPageId(ids: number[]): Promise<Map<number, string>> }; fetch: typeof fetch } {
  const f: Fakes = { asked: [], fetched: [], headers: [], maxAtOnce: 0, fail: new Set() }
  let now = 0
  return {
    ...f,
    get asked() {
      return f.asked
    },
    get fetched() {
      return f.fetched
    },
    get headers() {
      return f.headers
    },
    get maxAtOnce() {
      return f.maxAtOnce
    },
    get fail() {
      return f.fail
    },
    rushArt: {
      async imageUrlsByPageId(ids: number[]) {
        f.asked.push(ids)
        return new Map(ids.map((id) => [id, `https://ms.yugipedia.com/x/${id}.png`]))
      }
    },
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      now++
      f.maxAtOnce = Math.max(f.maxAtOnce, now)
      await new Promise((r) => setTimeout(r, 1))
      now--
      f.fetched.push(url)
      f.headers.push(new Headers(init?.headers).get('User-Agent'))
      if (f.fail.has(url)) {
        f.fail.delete(url)
        return new Response('', { status: 404 })
      }
      const page = Number(/\/(\d+)\.png$/.exec(url)![1])
      return new Response(jpeg(page) as BodyInit)
    }) as typeof fetch
  }
}

/** The ids and format version of a fingerprint file. */
function idsOf(bytes: Uint8Array): { version: number; ids: number[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const version = view.getUint8(4)
  const count = view.getUint32(7, true)
  const rec = (version === 2 ? 8 : 4) + HASH_WORDS * 4
  const ids: number[] = []
  for (let i = 0; i < count; i++) {
    const o = 11 + i * rec
    ids.push(view.getUint32(o, true) + (version === 2 ? view.getUint32(o + 4, true) * 2 ** 32 : 0))
  }
  return { version, ids }
}

const cachePath = (): string => join(dir, 'fingerprints-rush.sqlite')

describe('buildRushFingerprints', () => {
  it('hashes each Rush image once, in format 2, and leaves out borrowed and missing art', async () => {
    const f = fakes()
    expect(rushFingerprintTargets(work)).toEqual([img(101), img(100)])
    const out = await buildRushFingerprints({ work, cachePath: cachePath(), rushArt: f.rushArt }, f.fetch, () => {})
    expect(idsOf(out.bytes)).toEqual({ version: 2, ids: [img(100), img(101)] })
    expect(out.count).toBe(2)
    expect(out.fetched).toBe(2)
    expect(out.failed).toBe(0)
  })

  it('asks Yugipedia only for images not yet cached', async () => {
    const f = fakes()
    await buildRushFingerprints({ work, cachePath: cachePath(), rushArt: f.rushArt }, f.fetch, () => {})
    const g = fakes()
    const again = await buildRushFingerprints({ work, cachePath: cachePath(), rushArt: g.rushArt }, g.fetch, () => {})
    expect(g.asked.flat()).toEqual([])
    expect(g.fetched).toEqual([])
    expect(again.fetched).toBe(0)
    expect(idsOf(again.bytes).ids).toEqual([img(100), img(101)])
  })

  it('hashes at most the budget, highest id first', async () => {
    addImage(103)
    addImage(104)
    const f = fakes()
    const log: string[] = []
    const out = await buildRushFingerprints(
      { work, cachePath: cachePath(), rushArt: f.rushArt, budget: 2 },
      f.fetch,
      (s) => log.push(s)
    )
    expect(f.asked).toEqual([[104, 103]])
    expect(idsOf(out.bytes).ids).toEqual([img(103), img(104)])
    expect(log).toContain('Rush fingerprints: 2 images left for the next runs')
  })

  it('sends the User-Agent with each image request', async () => {
    const f = fakes()
    await buildFingerprints({
      work,
      game: 'rush',
      cachePath: cachePath(),
      rushArt: f.rushArt,
      fetch: f.fetch,
      userAgent: 'DuelBinder/test'
    })
    expect(f.headers).toEqual(['DuelBinder/test', 'DuelBinder/test'])
  })

  it('does not cache a failed image and tries it again next run', async () => {
    const f = fakes()
    f.fail.add('https://ms.yugipedia.com/x/101.png')
    const first = await buildRushFingerprints({ work, cachePath: cachePath(), rushArt: f.rushArt }, f.fetch, () => {})
    expect(first.failed).toBe(1)
    expect(idsOf(first.bytes).ids).toEqual([img(100)])
    const g = fakes()
    const second = await buildRushFingerprints({ work, cachePath: cachePath(), rushArt: g.rushArt }, g.fetch, () => {})
    expect(g.fetched).toEqual(['https://ms.yugipedia.com/x/101.png'])
    expect(idsOf(second.bytes).ids).toEqual([img(100), img(101)])
  })

  it('fetches one image at a time', async () => {
    addImage(103)
    addImage(104)
    const f = fakes()
    await buildRushFingerprints({ work, cachePath: cachePath(), rushArt: f.rushArt }, f.fetch, () => {})
    expect(f.fetched).toHaveLength(4)
    expect(f.maxAtOnce).toBe(1)
  })

  it('stops after 10 failures in a row, keeping what it hashed, so a refusing host is left alone', async () => {
    for (let p = 103; p < 120; p++) addImage(p)
    const f = fakes()
    for (let p = 102; p < 120; p++) f.fail.add(`https://ms.yugipedia.com/x/${p}.png`)
    const log: string[] = []
    const out = await buildRushFingerprints({ work, cachePath: cachePath(), rushArt: f.rushArt }, f.fetch, (s) =>
      log.push(s)
    )
    // Highest id first: 119 down to 110 fail, and 109 and below are never asked for.
    expect(f.fetched).toHaveLength(10)
    expect(out.failed).toBe(10)
    expect(log).toContain('Rush fingerprints: 10 failures in a row; stopped, 19 left for the next runs')
    expect(idsOf(out.bytes).ids).toEqual([])
  })

  it('gives each image request a time limit', async () => {
    const signals: (AbortSignal | null | undefined)[] = []
    const f = fakes()
    const timed = (async (input: string | URL | Request, init?: RequestInit) => {
      signals.push(init?.signal)
      return f.fetch(input, init)
    }) as typeof fetch
    await buildFingerprints({ work, game: 'rush', cachePath: cachePath(), rushArt: f.rushArt, fetch: timed })
    expect(signals).toHaveLength(2)
    for (const s of signals) expect(s).toBeInstanceOf(AbortSignal)
  })

  it('throws without rushArt', async () => {
    await expect(buildRushFingerprints({ work, cachePath: cachePath() }, fetch, () => {})).rejects.toThrow(
      'Rush fingerprints need rushArt'
    )
  })
})

describe('rushSameArt', () => {
  const hash = (flipped: number): Uint32Array => {
    const h = new Uint32Array(HASH_WORDS)
    for (let b = 0; b < flipped; b++) h[b >> 5] |= 1 << (b & 31)
    return h
  }

  it('counts same-code rarities with the same or different art', () => {
    const near = new Map([
      [img(100), hash(0)],
      [img(101), hash(10)]
    ])
    expect(rushSameArt(work, near, 24)).toEqual({ same: 1, different: 0, noScan: 0 })
    const far = new Map([
      [img(100), hash(0)],
      [img(101), hash(60)]
    ])
    expect(rushSameArt(work, far, 24)).toEqual({ same: 0, different: 1, noScan: 0 })
  })

  it('counts a group where a rarity has no hashed image as without a scan', () => {
    addPrinting('RD/KP17-JP001', 'Super Rare', 'SR:100')
    const near = new Map([
      [img(100), hash(0)],
      [img(101), hash(10)]
    ])
    expect(rushSameArt(work, near, 24)).toEqual({ same: 1, different: 0, noScan: 1 })
  })

  it('counts rarities sharing one image (a proof) as the same art', () => {
    addPrinting('RD/KP19-JP003', 'Rare', 'R:100')
    addPrinting('RD/KP19-JP003', 'Super Rare', 'SR:100')
    const one = new Map([
      [img(100), hash(0)],
      [img(101), hash(10)]
    ])
    expect(rushSameArt(work, one, 24)).toEqual({ same: 2, different: 0, noScan: 0 })
  })
})
