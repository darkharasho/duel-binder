import { beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { handle, type AppDeps } from '../../workers/portal/src/app'
import { addUser, seededServerDb, memoryBucket, noPrintingArt, noPrices } from './helpers'

const BASE = 'https://portal.test'
const NOW = new Date('2026-12-17T12:00:00.000Z')

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

describe('folders RPC', () => {
  let db: Database.Database
  let deps: AppDeps

  const rpc = (channel: string, args: unknown[]): Promise<Response> =>
    handle(
      new Request(`${BASE}/api/rpc/${channel}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: 'session=ta' },
        body: JSON.stringify({ args })
      }),
      deps
    )
  const result = async (channel: string, args: unknown[]): Promise<unknown> => {
    const res = await rpc(channel, args)
    expect(res.status).toBe(200)
    return ((await res.json()) as { result: unknown }).result
  }

  beforeEach(async () => {
    db = await seededServerDb()
    const alice = addUser(db, '1', 'alice')
    db.prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'
    ).run(
      await sha256Hex('ta'),
      alice,
      NOW.toISOString(),
      new Date(NOW.getTime() + 3600_000).toISOString()
    )
    deps = {
      db,
      assets: { fetch: async () => new Response('nope', { status: 404 }) },
      images: memoryBucket(),
      printingArt: noPrintingArt,
      prices: noPrices,
      env: {
        PUBLIC_URL: BASE,
        SITE_URL: 'https://site.test',
        DISCORD_CLIENT_ID: 'c',
        DISCORD_CLIENT_SECRET: 's',
        ADMIN_TOKEN: 'a',
        PRICE_WORKER_URL: 'https://prices.test'
      },
      now: () => NOW,
      fetch: (() => {
        throw new Error('no network')
      }) as unknown as typeof fetch
    }
  })

  it('saves a folder and lists it, files an add, and lists by folder', async () => {
    const folder = (await result('folders:save', [{ game: 'ygo', name: 'Dad' }])) as { uid: string }
    expect(await result('folders:list', [])).toMatchObject([{ uid: folder.uid, name: 'Dad' }])
    const p = db
      .prepare(
        `SELECT p.id AS printingId, (SELECT image_id FROM card_images i WHERE i.card_id = p.card_id LIMIT 1) AS imageId
         FROM card_printings p WHERE p.game = 'ygo' AND p.pkey IS NOT NULL ORDER BY p.id LIMIT 1`
      )
      .get() as { printingId: number; imageId: number }
    await result('collection:add', [{ ...p, quantity: 2, folderUid: folder.uid }])
    const rows = (await result('collection:list', [{ folder: folder.uid }])) as {
      quantity: number
    }[]
    expect(rows.map((r) => r.quantity)).toEqual([2])
    expect(await result('collection:list', [{ folder: 'unfiled' }])).toEqual([])
    expect(await result('folders:summary', [folder.uid])).toMatchObject({ totalCards: 2 })
    await result('folders:remove', [folder.uid])
    expect(await result('folders:list', [])).toEqual([])
  })

  it('answers 400 to bad arguments', async () => {
    for (const [c, a] of [
      ['folders:save', ['nope']],
      ['folders:save', [{ game: 'ygo', name: '' }]],
      ['folders:save', [{ game: 'ygo', name: 'A', sortOrder: 'x' }]],
      ['folders:save', [{ game: 'ygo', name: 'A', sortOrder: 1.5 }]],
      ['folders:remove', ['']],
      ['folders:move', [{ printingId: 'x' }]],
      ['folders:summary', [5]]
    ] as [string, unknown[]][])
      expect((await rpc(c, a)).status, c).toBe(400)
  })
})
