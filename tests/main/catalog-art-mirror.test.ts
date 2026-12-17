import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { rushId, tokenId } from '../../src/shared/games/ids'
import {
  catalogImages,
  runMirror,
  smallArtKey,
  todo,
  type Image
} from '../../scripts/catalog/artMirror'

const NOW = new Date('2026-12-14T00:00:00.000Z')

describe('card art mirror (catalog job)', () => {
  it('keys small art the way the portal stores it', () => {
    expect(smallArtKey({ id: 46986414, game: 'ygo' })).toBe('card/small/46986414')
    expect(smallArtKey({ id: tokenId(3), game: 'ygo' })).toBe(`card/full/${tokenId(3)}`)
    expect(smallArtKey({ id: rushId(9), game: 'rush' })).toBe(`card/full/${rushId(9)}`)
  })

  it('wants images not stored, retrying skipped ones after 30 days', () => {
    const images: Image[] = [
      { id: 1, game: 'ygo' },
      { id: 2, game: 'ygo' },
      { id: 3, game: 'pkm' },
      { id: 4, game: 'pkm' }
    ]
    const stored = new Set(['card/small/1'])
    const skip = { '3': '2026-12-01T00:00:00.000Z', '4': '2026-10-01T00:00:00.000Z' }
    expect(todo(images, stored, skip, NOW).map((i) => i.id)).toEqual([2, 4])
  })

  it('reads the chosen games from the catalog, leaving out images upstream lost', () => {
    const db = new Database(':memory:')
    db.exec(
      'CREATE TABLE card_images (image_id INTEGER, card_id INTEGER, sort_order INTEGER, missing_from_api INTEGER, game TEXT)'
    )
    const add = db.prepare('INSERT INTO card_images VALUES (?, ?, 0, ?, ?)')
    add.run(1, 1, 0, 'ygo')
    add.run(2, 2, 1, 'ygo')
    add.run(3, 3, null, 'pkm')
    add.run(4, 4, 0, 'mtg')
    expect(catalogImages(db, ['ygo', 'pkm'])).toEqual([
      { id: 1, game: 'ygo' },
      { id: 3, game: 'pkm' }
    ])
  })

  it('warms what is missing in paced batches, remembers nothing-to-fetch, stops at the budget', async () => {
    const calls: { paths: string[]; concurrency: number }[] = []
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(String(input))
      if (u.pathname === '/api/admin/thumbs/list') {
        const prefix = u.searchParams.get('prefix')
        const objects = prefix === 'card/small/' ? [{ key: 'card/small/1' }] : []
        return Response.json({ objects, cursor: null })
      }
      expect(u.pathname).toBe('/admin/img/warm-batch')
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer t')
      const body = JSON.parse(String(init?.body)) as { paths: string[]; concurrency: number }
      calls.push(body)
      return Response.json({
        results: body.paths.map((p) => (p === 'small/3' ? 'missing' : 'stored'))
      })
    }) as typeof fetch
    const images: Image[] = [
      { id: 1, game: 'ygo' },
      { id: 2, game: 'ygo' },
      { id: 3, game: 'pkm' },
      { id: rushId(1), game: 'rush' }
    ]
    const skip: Record<string, string> = {}
    const r = await runMirror({ url: 'https://portal.test/', token: 't', fetch: fakeFetch }, images, {
      skip,
      budgetMs: 60_000,
      now: () => NOW.getTime()
    })
    expect(r.ygo).toMatchObject({ catalog: 2, needed: 1, stored: 1, left: 0 })
    expect(r.pkm).toMatchObject({ needed: 1, missing: 1 })
    expect(r.rush).toMatchObject({ needed: 1, stored: 1 })
    expect(skip).toEqual({ '3': NOW.toISOString() })
    expect(calls.find((c) => c.paths[0] === `small/${rushId(1)}`)?.concurrency).toBe(1)

    // Past the budget nothing is sent; all of it is left for next time.
    calls.length = 0
    let t = NOW.getTime()
    const late = await runMirror({ url: 'https://portal.test', token: 't', fetch: fakeFetch }, images, {
      skip: {},
      budgetMs: 0,
      now: () => (t += 1)
    })
    expect(calls).toEqual([])
    expect(late.ygo.left).toBe(1)
  })

  it('counts a refused batch as failed and pauses before the next', async () => {
    const pauses: number[] = []
    const fakeFetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('/list')) return Response.json({ objects: [], cursor: null })
      return new Response('down', { status: 503 })
    }) as typeof fetch
    const images: Image[] = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, game: 'ygo' as const }))
    const r = await runMirror({ url: 'https://p.test', token: 't', fetch: fakeFetch }, images, {
      skip: {},
      budgetMs: 60_000,
      now: () => NOW.getTime(),
      sleep: async (ms) => {
        pauses.push(ms)
      }
    })
    expect(r.ygo).toMatchObject({ failed: 25, left: 0 })
    expect(pauses).toEqual([30_000, 30_000])
  })
})
