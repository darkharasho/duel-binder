import { createHash } from 'node:crypto'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm'
import type { SqlDb } from '../../src/main/db/sql'
import { getMeta } from '../../src/main/db/meta'
import { CloudAuthError, CloudOfflineError, createCloudClient } from '../../src/main/cloud/client'
import { activeOwner, recordSyncIssue } from '../../src/main/cloud/localSync'
import { PHONE_TABLES } from '../../src/shared/catalogFeed'
import type { Me } from '../../src/shared/cloud'
import { encodeFingerprints } from '../../src/shared/scan/fingerprintFile'
import { encodeFingerprintRefs, hashHex } from '../../src/shared/scan/fingerprintRefs'
import { HASH_WORDS } from '../../src/shared/scan/fingerprint'
import { openWasmDb } from '../../src/phone/data/wasmSql'
import { PHONE_FORMAT } from '../../src/phone/data/phoneSchema'
import { createPhoneStore, type PhoneStore, type TrainingSend } from '../../src/phone/data/store'
import { labelParams, type TrainingLabel, type TrainingSummary } from '../../src/shared/training'
import { inProcessPortal, PORTAL, SERVER_NOW } from './cloudHelpers'
import { seedPokemon } from '../fixtures/pokemon'
import { seedOnePiece } from '../fixtures/onePiece'
import { GAMES } from '../../src/shared/games'
import { withGameAccess, withOwnerOnlyPokemon } from '../fixtures/ownerOnlyGame'

withOwnerOnlyPokemon()
withGameAccess('mtg', 'testers')
withGameAccess('op', 'testers')
withGameAccess('rush', 'testers')

type Portal = Awaited<ReturnType<typeof inProcessPortal>>

const DM = 46986414
/** Small pages, so the fixture catalog comes in several. */
const PAGE = 3

let sqlite3: Sqlite3Static
let portal: Portal
let userId: number
let token: string
let me: Me
let db: SqlDb
let clock: Date
/** What the store's fetch does; tests swap it to go offline or break a request. */
let net: typeof fetch
/** Every URL the store asked for, in order. */
let requests: { url: string; headers: Headers }[]
let store: PhoneStore

const offline = (async () => {
  throw new TypeError('Failed to fetch')
}) as typeof fetch

/** The portal, with catalog pages limited to PAGE rows. */
const real = (async (input: RequestInfo | URL, init?: RequestInit) => {
  let url = String(input)
  if (url.includes('/api/catalog/changes')) url += `&limit=${PAGE}`
  return portal.fetch(url, init)
}) as typeof fetch

/**
 * Edits take their time from the system clock (the data handlers use `new Date()`). It runs a day
 * before the server's clock and a minute on per edit, so the server never clamps an edit time to its
 * own and two edits never tie.
 */
let editClock: number
const tick = (): void => {
  editClock += 60_000
  vi.setSystemTime(editClock)
}

const since = (url: string): number => Number(new URL(url).searchParams.get('since'))
const catalogRequests = (): string[] =>
  requests.map((r) => r.url).filter((u) => u.includes('/api/catalog/changes'))

beforeAll(async () => {
  sqlite3 = await sqlite3InitModule()
})

beforeEach(async () => {
  portal = await inProcessPortal()
  userId = portal.addUser('alice')
  token = await portal.desktopToken(userId)
  me = { id: userId, username: 'alice', displayName: 'Alice', avatarUrl: null }
  db = openWasmDb(sqlite3, {})
  clock = new Date(SERVER_NOW)
  editClock = SERVER_NOW.getTime() - 86_400_000
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(editClock)
  net = real
  requests = []
  store = createPhoneStore({
    db,
    portal: PORTAL,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), headers: new Headers(init?.headers) })
      return net(input, init)
    }) as typeof fetch,
    now: () => clock
  })
})
afterEach(() => {
  vi.useRealTimers()
  portal.serverDb.close()
})

/** Signed in and filled, and the background download of the account's other games done. */
async function ready(): Promise<void> {
  await store.signIn(token, me)
  await store.fillCatalog(() => {})
  await store.updateCatalog()
}

/** Dark Magician's first printing and artwork, on the phone. */
function dmPick(): { printingId: number; imageId: number; pkey: string } {
  const p = db
    .prepare('SELECT id, pkey FROM card_printings WHERE card_id = ? ORDER BY id LIMIT 1')
    .get(DM) as { id: number; pkey: string }
  const i = db
    .prepare('SELECT image_id FROM card_images WHERE card_id = ? ORDER BY sort_order LIMIT 1')
    .get(DM) as { image_id: number }
  return { printingId: p.id, imageId: i.image_id, pkey: p.pkey }
}

/** Another card's printing, so two entries don't merge. */
function otherPick(): { printingId: number; imageId: number } {
  const p = db
    .prepare(
      `SELECT p.id, i.image_id FROM card_printings p JOIN card_images i ON i.card_id = p.card_id
       WHERE p.card_id <> ? ORDER BY p.id LIMIT 1`
    )
    .get(DM) as { id: number; image_id: number }
  return { printingId: p.id, imageId: p.image_id }
}

type Pick = { printingId: number; imageId: number }
const add = (pick: Pick, quantity = 1): Promise<{ id: number }> => {
  tick()
  return store.invoke('collection:add', [{ ...pick, quantity }]) as Promise<{ id: number }>
}

type PhoneRow = { uid: string; quantity: number; deleted_at: string | null; dirty: number }
type ServerRow = { uid: string; quantity: number; deleted_at: string | null }
const phoneEntries = (): PhoneRow[] =>
  db
    .prepare('SELECT uid, quantity, deleted_at, dirty FROM collection_entries ORDER BY id')
    .all() as PhoneRow[]

const serverEntries = (): ServerRow[] =>
  portal.serverDb
    .prepare(
      'SELECT uid, quantity, deleted_at FROM collection_entries WHERE user_id = ? ORDER BY server_seq'
    )
    .all(userId) as ServerRow[]

const count = (table: string): number =>
  Number((db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n)

describe('phone store', () => {
  it("updateUser stores the signed-in account's new me, and nothing else", async () => {
    await store.signIn(token, me)
    const changed = await store.portal<Me>('account:setUsername', ['Seto_2'])
    await store.updateUser(changed)
    expect(await store.account()).toEqual({ state: 'signed-in', user: changed })
    await store.updateUser({ ...changed, id: changed.id + 1, username: 'someone' })
    expect(await store.account()).toEqual({ state: 'signed-in', user: changed })
  })

  it('fill downloads the phone tables page by page and reports progress', async () => {
    // Dark Magician changed after its printings: the feed lists the card after them, on a later page.
    portal.serverDb.prepare('UPDATE cards SET "desc" = "desc" || \' \' WHERE id = ?').run(DM)
    await store.signIn(token, me)
    expect(await store.catalog()).toMatchObject({ filled: false, cursor: 0 })
    const progress: { cursor: number; latest: number }[] = []
    await store.fillCatalog((p) => progress.push(p))

    expect(progress.length).toBeGreaterThan(2)
    for (let i = 1; i < progress.length; i++)
      expect(progress[i].cursor).toBeGreaterThan(progress[i - 1].cursor)
    const latest = progress.at(-1)!.latest
    expect(progress.at(-1)!.cursor).toBe(latest)
    for (const url of catalogRequests())
      expect(new URL(url).searchParams.get('tables')).toBe(PHONE_TABLES.join(','))

    const code = (
      portal.serverDb.prepare('SELECT set_code FROM card_printings LIMIT 1').get() as {
        set_code: string
      }
    ).set_code
    const found = (await store.invoke('scan:printingsByCode', [code])) as unknown[]
    expect(found.length).toBeGreaterThan(0)
    const serverCards = portal.serverDb.prepare('SELECT COUNT(*) AS n FROM cards').get() as {
      n: number
    }
    expect(count('cards')).toBe(serverCards.n)
    expect(await store.invoke('cards:search', ['magician'])).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Dark Magician' })])
    )
    expect(await store.catalog()).toMatchObject({
      filled: true,
      cursor: latest,
      latest,
      lastSyncAt: SERVER_NOW.toISOString()
    })
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
  })

  it('collection:update and collection:remove through invoke sync to the server', async () => {
    await ready()
    const a = await add(dmPick())
    const b = await add(otherPick())
    const [ua, ub] = phoneUids(a.id, b.id)
    await store.sync()
    expect(serverEntries()).toHaveLength(2)

    tick()
    await store.invoke('collection:update', [a.id, { quantity: 3 }])
    tick()
    await store.invoke('collection:remove', [b.id])
    expect((await store.syncState()).waiting).toBe(2)
    const state = await store.sync()
    expect(state).toMatchObject({ waiting: 0, problems: 0, signedOut: false })

    const server = new Map(serverEntries().map((e) => [e.uid, e]))
    expect(server.get(ua)).toMatchObject({ quantity: 3, deleted_at: null })
    expect(server.get(ub)?.deleted_at).not.toBeNull()
  })

  it('invoke rejects a channel that is not a data channel', async () => {
    await expect(store.invoke('friends:overview' as never, [])).rejects.toThrow(/channel/i)
  })

  it("portal('friends:overview') sends the Bearer token", async () => {
    await store.signIn(token, me)
    const overview = await store.portal('friends:overview', [])
    expect(overview).toBeTruthy()
    const call = requests.find((r) => r.url.endsWith('/api/rpc/friends:overview'))
    expect(call?.headers.get('authorization')).toBe(`Bearer ${token}`)

    net = offline
    const err = (await store.portal('friends:overview', []).catch((e: unknown) => e)) as Error
    expect(err).toBeInstanceOf(CloudOfflineError)
    expect(err.message).toBe('Could not reach Duel Binder. Check your connection and try again.')
  })

  it('asks for prices, then syncs them in; nothing signed out or offline', async () => {
    portal.serverDb
      .prepare(
        `INSERT INTO card_printings (card_id, language, set_name, set_code, set_rarity)
         VALUES (?, 'ja', 'Test Set', 'TST-JP001', 'Ultra Rare')`
      )
      .run(DM)
    const asks = (): number =>
      requests.filter((r) => r.url.endsWith('/api/sync/price-requests')).length
    await expect(store.requestPrices([1])).resolves.toBe(0)
    await ready()
    const id = (
      db.prepare("SELECT id FROM card_printings WHERE set_code = 'TST-JP001'").get() as {
        id: number
      }
    ).id
    net = offline
    await expect(store.requestPrices([id])).resolves.toBe(0)
    expect(asks()).toBe(1)
    net = real

    await expect(store.requestPrices([id])).resolves.toBe(1)
    expect(portal.serverDb.prepare('SELECT COUNT(*) AS n FROM price_requests').get()).toEqual({
      n: 1
    })
    expect((await store.sync()).awaitingPrices).toBe(true)

    portal.serverDb
      .prepare(
        `INSERT INTO intl_prices (printing_id, price, listing_count, checked_at)
         SELECT id, 6.5, 3, ? FROM card_printings WHERE set_code = 'TST-JP001'`
      )
      .run(clock.toISOString())
    const after = await store.sync()
    expect(after).toMatchObject({ changed: true, awaitingPrices: false })
    expect(db.prepare('SELECT price FROM intl_prices WHERE printing_id = ?').get(id)).toEqual({
      price: 6.5
    })
  })

  it('resumes a fill after a failed page', async () => {
    await store.signIn(token, me)
    const cursors: number[] = []
    let pages = 0
    net = (async (input, init) => {
      if (String(input).includes('/api/catalog/changes') && ++pages === 3)
        throw new TypeError('Failed to fetch')
      return real(input, init)
    }) as typeof fetch
    await expect(store.fillCatalog((p) => cursors.push(p.cursor))).rejects.toBeInstanceOf(
      CloudOfflineError
    )
    expect(cursors).toHaveLength(2)
    expect((await store.catalog()).cursor).toBe(cursors[1])
    expect((await store.catalog()).filled).toBe(false)

    net = real
    requests = []
    await store.fillCatalog(() => {})
    expect(since(catalogRequests()[0])).toBe(cursors[1])
    const serverCards = portal.serverDb.prepare('SELECT COUNT(*) AS n FROM cards').get() as {
      n: number
    }
    expect(count('cards')).toBe(serverCards.n)
    expect((await store.catalog()).filled).toBe(true)
    // The search index covers cards from both runs.
    expect(await store.invoke('cards:search', ['magician'])).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Dark Magician' })])
    )
  })

  it('update applies a later server change and a tombstone', async () => {
    await ready()
    const gone = (
      portal.serverDb
        .prepare('SELECT pkey FROM card_printings WHERE card_id <> ? ORDER BY id LIMIT 1')
        .get(DM) as { pkey: string }
    ).pkey
    portal.serverDb.prepare('UPDATE cards SET name = ? WHERE id = ?').run('Dark Magician X', DM)
    portal.serverDb.prepare('DELETE FROM card_printings WHERE pkey = ?').run(gone)
    expect(db.prepare('SELECT 1 FROM card_printings WHERE pkey = ?').get(gone)).toBeDefined()

    // Fresh (just filled) and not forced: nothing to do.
    expect(await store.updateCatalog()).toBe(false)
    expect(await store.updateCatalog({ force: true })).toBe(true)
    expect(
      (db.prepare('SELECT name FROM cards WHERE id = ?').get(DM) as { name: string }).name
    ).toBe('Dark Magician X')
    expect(db.prepare('SELECT 1 FROM card_printings WHERE pkey = ?').get(gone)).toBeUndefined()
    const latest = (
      portal.serverDb.prepare('SELECT seq FROM catalog_clock').get() as { seq: number }
    ).seq
    expect(await store.catalog()).toMatchObject({ cursor: latest, latest })

    // A day later an unforced update runs again.
    portal.serverDb.prepare('UPDATE cards SET name = ? WHERE id = ?').run('Dark Magician', DM)
    clock = new Date(SERVER_NOW.getTime() + 25 * 3_600_000)
    expect(await store.updateCatalog()).toBe(true)
    expect(await store.invoke('cards:search', ['magician'])).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Dark Magician' })])
    )
  })

  it('add then sync puts the entry on the server', async () => {
    await ready()
    await add(dmPick())
    const [{ uid }] = phoneEntries()
    expect(await store.syncState()).toMatchObject({ waiting: 1, signedOut: false })
    const state = await store.sync()
    expect(state).toMatchObject({ waiting: 0, problems: 0, signedOut: false })
    expect(state.lastSyncedAt).toBe(SERVER_NOW.toISOString())
    expect(serverEntries()).toEqual([{ uid, quantity: 1, deleted_at: null }])
  })

  it("an entry that can't sync counts as a problem, not as waiting", async () => {
    await ready()
    await add(dmPick())
    await add(otherPick())
    const [{ uid }] = phoneEntries()
    recordSyncIssue(db, activeOwner(db), uid, 'k', 'unknown-printing', clock)
    expect(await store.syncState()).toMatchObject({ waiting: 1, problems: 1 })
  })

  it('sync reports whether it changed what the user sees', async () => {
    await ready()
    expect(await store.sync()).toMatchObject({ changed: false })
    const pkey = dmPick().pkey
    const imageId = dmPick().imageId
    const other = createCloudClient({
      baseUrl: PORTAL,
      token: await portal.desktopToken(userId),
      fetch: portal.fetch
    })
    const at = '2026-10-24T10:00:00.000Z'
    await other.push([
      {
        uid: crypto.randomUUID(),
        pkey,
        imageId,
        quantity: 1,
        notes: '',
        createdAt: at,
        updatedAt: at,
        deletedAt: null
      }
    ])
    expect(await store.sync()).toMatchObject({ changed: true })
    expect(await store.sync()).toMatchObject({ changed: false })
  })

  it('an add made before a failed push syncs once on the next run', async () => {
    await ready()
    await add(dmPick())
    const [{ uid }] = phoneEntries()

    net = offline
    expect(await store.sync()).toMatchObject({ waiting: 1, signedOut: false })
    // The push reaches the server but its answer is lost.
    net = (async (input, init) => {
      const res = await real(input, init)
      if (String(input).includes('/api/sync/push')) throw new TypeError('Network lost')
      return res
    }) as typeof fetch
    expect(await store.sync()).toMatchObject({ waiting: 1 })
    expect(serverEntries()).toEqual([{ uid, quantity: 1, deleted_at: null }])

    net = real
    expect(await store.sync()).toMatchObject({ waiting: 0 })
    expect(serverEntries()).toEqual([{ uid, quantity: 1, deleted_at: null }])
    expect(phoneEntries()).toEqual([{ uid, quantity: 1, deleted_at: null, dirty: 0 }])
  })

  it('an offline add of a card the server already holds merges on sync', async () => {
    await store.signIn(token, me)
    // Seeded through another device's token: uid B, quantity 2.
    const pkey = (
      portal.serverDb
        .prepare('SELECT pkey FROM card_printings WHERE card_id = ? ORDER BY id LIMIT 1')
        .get(DM) as { pkey: string }
    ).pkey
    const imageId = (
      portal.serverDb
        .prepare('SELECT image_id FROM card_images WHERE card_id = ? ORDER BY sort_order LIMIT 1')
        .get(DM) as { image_id: number }
    ).image_id
    const other = createCloudClient({
      baseUrl: PORTAL,
      token: await portal.desktopToken(userId),
      fetch: portal.fetch
    })
    const at = '2026-10-24T10:00:00.000Z'
    const B = crypto.randomUUID()
    await other.push([
      {
        uid: B,
        pkey,
        imageId,
        quantity: 2,
        notes: '',
        createdAt: at,
        updatedAt: at,
        deletedAt: null
      }
    ])

    // First run syncs once, pulling B.
    await store.fillCatalog(() => {})
    expect(phoneEntries()).toEqual([{ uid: B, quantity: 2, deleted_at: null, dirty: 0 }])
    expect(dmPick().pkey).toBe(pkey)

    net = offline
    await add(dmPick())
    expect(await store.sync()).toMatchObject({ waiting: 1 })
    net = real
    expect(await store.sync()).toMatchObject({ waiting: 0 })

    expect(phoneEntries().filter((e) => e.deleted_at === null)).toEqual([
      { uid: B, quantity: 3, deleted_at: null, dirty: 0 }
    ])
    expect(serverEntries().filter((e) => e.deleted_at === null)).toEqual([
      { uid: B, quantity: 3, deleted_at: null }
    ])
  })

  it('first run is not done until the first sync has pulled the collection', async () => {
    await store.signIn(token, me)
    net = (async (input, init) => {
      if (String(input).includes('/api/sync/')) throw new TypeError('Failed to fetch')
      return real(input, init)
    }) as typeof fetch
    await expect(store.fillCatalog(() => {})).rejects.toBeInstanceOf(CloudOfflineError)
    const after = await store.catalog()
    expect(after.filled).toBe(false)
    expect(after.cursor).toBe(after.latest)

    expect(await store.sync()).toMatchObject({ signedOut: false })
    expect((await store.catalog()).filled).toBe(false)

    net = real
    expect(await store.sync()).toMatchObject({ signedOut: false, waiting: 0 })
    expect((await store.catalog()).filled).toBe(true)
  })

  it('another account signing in on a filled phone syncs before first run is done', async () => {
    await ready()
    await store.signOut()
    const bob = portal.addUser('bob')
    await store.signIn(await portal.desktopToken(bob), {
      id: bob,
      username: 'bob',
      displayName: null,
      avatarUrl: null
    })
    expect((await store.catalog()).filled).toBe(false)
    expect(await store.sync()).toMatchObject({ signedOut: false })
    expect((await store.catalog()).filled).toBe(true)

    // The same account again stays done.
    await store.signOut()
    await store.signIn(await portal.desktopToken(bob), {
      id: bob,
      username: 'bob',
      displayName: null,
      avatarUrl: null
    })
    expect((await store.catalog()).filled).toBe(true)
  })

  it('a 401 on sync reports signed-out and keeps dirty rows', async () => {
    await ready()
    await add(dmPick())
    portal.serverDb.prepare('DELETE FROM sessions').run()

    const state = await store.sync()
    expect(state).toMatchObject({ signedOut: true, waiting: 1 })
    expect(await store.account()).toEqual({ state: 'signed-out' })
    expect(phoneEntries()).toMatchObject([{ quantity: 1, dirty: 1 }])
    expect(await store.syncState()).toMatchObject({ signedOut: true, waiting: 1 })
    await expect(store.portal('friends:overview', [])).rejects.toThrow()
  })

  it('a 401 on fill signs out', async () => {
    await store.signIn(token, me)
    portal.serverDb.prepare('DELETE FROM sessions').run()
    await expect(store.fillCatalog(() => {})).rejects.toBeInstanceOf(CloudAuthError)
    expect(await store.account()).toEqual({ state: 'signed-out' })
  })

  it('sign out keeps waiting adds for the same user', async () => {
    await ready()
    expect(await store.account()).toEqual({ state: 'signed-in', user: me })
    net = offline
    await add(dmPick())
    await store.sync()
    net = real

    expect(await store.signOut()).toEqual({ waiting: 1 })
    expect(await store.account()).toEqual({ state: 'signed-out' })
    // The token was revoked on the server.
    const hash = createHash('sha256').update(token).digest('hex')
    expect(portal.serverDb.prepare('SELECT 1 FROM sessions WHERE token_hash = ?').get(hash)).toBe(
      undefined
    )
    expect(await store.syncState()).toMatchObject({ signedOut: true, waiting: 1 })
    expect(phoneEntries()).toHaveLength(1)

    await store.signIn(await portal.desktopToken(userId), me)
    expect(await store.sync()).toMatchObject({ waiting: 0, signedOut: false })
    expect(serverEntries()).toEqual([{ uid: phoneEntries()[0].uid, quantity: 1, deleted_at: null }])
  })

  it('sign out works offline', async () => {
    await store.signIn(token, me)
    net = offline
    expect(await store.signOut()).toEqual({ waiting: 0 })
    expect(await store.account()).toEqual({ state: 'signed-out' })
  })

  it("delete account removes this owner's rows and the token", async () => {
    await ready()
    await add(dmPick())
    await store.sync()
    const before = count('cards')

    await store.deleteAccount()
    const call = requests.find((r) => r.url.endsWith('/api/account/delete'))
    expect(call?.headers.get('authorization')).toBe(`Bearer ${token}`)
    expect(portal.serverDb.prepare('SELECT 1 FROM users WHERE id = ?').get(userId)).toBe(undefined)
    expect(count('collection_entries')).toBe(0)
    expect(count('value_snapshots')).toBe(0)
    expect(count('cloud_accounts')).toBe(0)
    expect(activeOwner(db)).toBe(0)
    expect(db.prepare("SELECT 1 FROM phone_state WHERE key IN ('token', 'user')").get()).toBe(
      undefined
    )
    expect(await store.account()).toEqual({ state: 'signed-out' })
    // The card catalog stays.
    expect(count('cards')).toBe(before)
  })

  it('delete account offline changes nothing', async () => {
    await ready()
    await add(dmPick())
    net = offline
    await expect(store.deleteAccount()).rejects.toBeInstanceOf(CloudOfflineError)
    expect(count('collection_entries')).toBe(1)
    expect(await store.account()).toEqual({ state: 'signed-in', user: me })
  })

  it('fingerprints are downloaded once and then revalidated with If-None-Match', async () => {
    const file = (n: number): Uint8Array =>
      encodeFingerprints(
        Array.from({ length: n }, (_, i) => ({
          imageId: i + 1,
          hash: new Uint32Array(HASH_WORDS).fill(i)
        }))
      )
    const put = (bytes: Uint8Array): Promise<unknown> =>
      portal.images.put('scan/fingerprints.bin', bytes.slice().buffer, {
        httpMetadata: { contentType: 'application/octet-stream' }
      })
    const fpRequests = (): typeof requests =>
      requests.filter((r) => r.url.endsWith('/scan/fingerprints'))

    expect(await store.fingerprints('ygo')).toBeNull()
    expect(await store.refreshFingerprints({ game: 'ygo' })).toEqual({ state: 'missing', count: 0 })

    await put(file(2))
    expect(await store.refreshFingerprints({ game: 'ygo', force: true })).toEqual({
      state: 'ready',
      count: 2,
      updated: true
    })
    expect(new Uint8Array((await store.fingerprints('ygo'))!)).toEqual(file(2))
    expect(fpRequests().at(-1)!.headers.get('if-none-match')).toBeNull()

    // Within the hour: no request.
    const n = fpRequests().length
    expect(await store.refreshFingerprints({ game: 'ygo' })).toEqual({ state: 'ready', count: 2 })
    clock = new Date(SERVER_NOW.getTime() + 59 * 60_000)
    expect(await store.refreshFingerprints({ game: 'ygo' })).toEqual({ state: 'ready', count: 2 })
    expect(fpRequests()).toHaveLength(n)

    // An hour later: revalidated, unchanged (304).
    clock = new Date(SERVER_NOW.getTime() + 61 * 60_000)
    expect(await store.refreshFingerprints({ game: 'ygo' })).toEqual({ state: 'ready', count: 2 })
    const etag = portal.images.store.get('scan/fingerprints.bin')!.etag
    expect(fpRequests().at(-1)!.headers.get('if-none-match')).toBe(etag)
    expect(
      (
        db.prepare("SELECT checked_at FROM phone_files WHERE name = 'fingerprints'").get() as {
          checked_at: string
        }
      ).checked_at
    ).toBe(clock.toISOString())
    // Checked just now: within the hour again.
    expect(await store.refreshFingerprints({ game: 'ygo' })).toEqual({ state: 'ready', count: 2 })
    expect(fpRequests()).toHaveLength(n + 1)

    // A new file on the server, forced.
    await put(file(3))
    expect(await store.refreshFingerprints({ game: 'ygo', force: true })).toEqual({
      state: 'ready',
      count: 3,
      updated: true
    })
    expect(new Uint8Array((await store.fingerprints('ygo'))!)).toEqual(file(3))

    // Offline keeps the file.
    net = offline
    expect(await store.refreshFingerprints({ game: 'ygo', force: true })).toEqual({
      state: 'ready',
      count: 3
    })
    expect(new Uint8Array((await store.fingerprints('ygo'))!)).toEqual(file(3))
  })

  it("refresh pulls each game's fingerprints", async () => {
    // Pokémon is open to everyone in the product, so its file is a public download. The suite's
    // owner-only stand-in would (rightly) hide it from this anonymous fetch.
    GAMES.pkm.access = 'everyone'
    portal.serverDb.close()
    portal = await inProcessPortal({ ADMIN_DISCORD_ID: 'discord-1-alice' })
    userId = portal.addUser('alice')
    token = await portal.desktopToken(userId)
    me = { ...me, id: userId }
    const file = (n: number, fill: number): Uint8Array =>
      encodeFingerprints(
        Array.from({ length: n }, (_, i) => ({
          imageId: i + 1,
          hash: new Uint32Array(HASH_WORDS).fill(fill)
        }))
      )
    for (const [key, bytes] of [
      ['scan/fingerprints.bin', file(2, 1)],
      ['scan/pkm/fingerprints.bin', file(3, 2)]
    ] as const) {
      await portal.images.put(key, bytes.slice().buffer, {
        httpMetadata: { contentType: 'application/octet-stream' }
      })
    }
    await ready()
    for (const game of ['ygo', 'pkm'] as const) {
      await store.refreshFingerprints({ game, force: true })
    }
    expect(new Uint8Array((await store.fingerprints('ygo'))!)).toEqual(file(2, 1))
    expect(new Uint8Array((await store.fingerprints('pkm'))!)).toEqual(file(3, 2))
    expect(requests.some((r) => r.url.endsWith('/scan/fingerprints?game=pkm'))).toBe(true)
  })

  it("downloads a hidden game's fingerprints signed in, as an account that may use it", async () => {
    portal.serverDb.close()
    portal = await inProcessPortal({ ADMIN_DISCORD_ID: 'discord-1-alice' })
    userId = portal.addUser('alice')
    token = await portal.desktopToken(userId)
    me = { ...me, id: userId }
    const bytes = encodeFingerprints([{ imageId: 1, hash: new Uint32Array(HASH_WORDS).fill(7) }])
    await portal.images.put('scan/op/fingerprints.bin', bytes.slice().buffer, {
      httpMetadata: { contentType: 'application/octet-stream' }
    })
    await ready()
    await store.refreshFingerprints({ game: 'op', force: true })
    expect(new Uint8Array((await store.fingerprints('op'))!)).toEqual(bytes)
    const asked = requests.find((r) => r.url.endsWith('/scan/fingerprints?game=op'))!
    expect(asked.headers.get('authorization')).toBe(`Bearer ${token}`)
    // Yu-Gi-Oh's, open to everyone, goes without.
    await store.refreshFingerprints({ game: 'ygo', force: true })
    const ygo = requests.find((r) => r.url.endsWith('/scan/fingerprints'))!
    expect(ygo.headers.get('authorization')).toBeNull()
  })

  it("maps this phone's printing ids to the server's, for printing photos", async () => {
    await ready()
    const rows = db
      .prepare("SELECT id, pkey FROM card_printings WHERE game = 'ygo' ORDER BY id LIMIT 2")
      .all() as { id: number; pkey: string }[]
    expect(rows.length).toBe(2)
    const server = rows.map(
      (r) =>
        (
          portal.serverDb.prepare('SELECT id FROM card_printings WHERE pkey = ?').get(r.pkey) as {
            id: number
          }
        ).id
    )
    expect(await store.printingPhotoIds([rows[0].id, rows[1].id, 999_999_999])).toEqual([
      [rows[0].id, server[0]],
      [rows[1].id, server[1]]
    ])
    expect(await store.printingPhotoIds([])).toEqual([])
    await expect(store.printingPhotoIds(['1' as unknown as number])).rejects.toThrow()
  })

  it("fingerprint refs come down beside the fingerprints, as this phone's printing ids", async () => {
    await ready()
    const printing = db
      .prepare("SELECT id, pkey FROM card_printings WHERE set_code = 'LOB-EN005' LIMIT 1")
      .get() as { id: number; pkey: string }
    const hash = new Uint32Array(HASH_WORDS).fill(7)
    await portal.images.put(
      'scan/fingerprints.bin',
      encodeFingerprints([{ imageId: 1, hash }]).slice().buffer,
      { httpMetadata: { contentType: 'application/octet-stream' } }
    )
    expect(await store.refreshFingerprints({ game: 'ygo', force: true })).toMatchObject({
      updated: true
    })
    // No refs on the server yet: none, and the fingerprints are as they were.
    expect(await store.fingerprintRefs()).toEqual([])

    const refs = encodeFingerprintRefs([
      { imageId: 1, hash, printings: [printing.pkey, 'ja|1|Nowhere|NOPE-JP001|Ultra Rare'] }
    ])
    await portal.images.put('scan/fingerprint-refs.json', refs.slice().buffer, {
      httpMetadata: { contentType: 'application/json' }
    })
    expect(await store.refreshFingerprints({ game: 'ygo', force: true })).toEqual({
      state: 'ready',
      count: 1,
      updated: true
    })
    expect(await store.fingerprintRefs()).toEqual([
      { h: hashHex(hash), imageId: 1, printingIds: [printing.id] }
    ])
    // Unchanged: revalidated, nothing new.
    expect(await store.refreshFingerprints({ game: 'ygo', force: true })).toEqual({
      state: 'ready',
      count: 1
    })
    const refsAsked = requests.filter((r) => r.url.endsWith('/scan/fingerprint-refs'))
    expect(refsAsked.at(-1)!.headers.get('if-none-match')).toBe(
      portal.images.store.get('scan/fingerprint-refs.json')!.etag
    )
  })

  it('a phone from before the refs asks for them at once, then hourly', async () => {
    await ready()
    const hash = new Uint32Array(HASH_WORDS).fill(7)
    await portal.images.put(
      'scan/fingerprints.bin',
      encodeFingerprints([{ imageId: 1, hash }]).slice().buffer,
      { httpMetadata: { contentType: 'application/octet-stream' } }
    )
    await store.refreshFingerprints({ game: 'ygo', force: true })
    // As an older app left it: the fingerprints checked just now, nothing for the refs.
    db.prepare("DELETE FROM phone_files WHERE name = 'fingerprint-refs'").run()
    const asked = (): number =>
      requests.filter((r) => r.url.endsWith('/scan/fingerprint-refs')).length
    const fpAsked = (): number =>
      requests.filter((r) => r.url.endsWith('/scan/fingerprints')).length
    const [refs0, fp0] = [asked(), fpAsked()]
    expect(await store.refreshFingerprints({ game: 'ygo' })).toEqual({ state: 'ready', count: 1 })
    expect([asked(), fpAsked()]).toEqual([refs0 + 1, fp0])
    // The portal had none: not asked again until the hourly check.
    await store.refreshFingerprints({ game: 'ygo' })
    expect(asked()).toBe(refs0 + 1)
    expect(await store.fingerprintRefs()).toEqual([])
  })

  it('an older format resets the catalog but keeps collection entries', async () => {
    await ready()
    const pick = dmPick()
    await add(pick)
    await store.sync()
    const cards = count('cards')
    const entries = phoneEntries()
    db.prepare("UPDATE phone_state SET value = '0' WHERE key = 'format'").run()
    expect((await store.catalog()).filled).toBe(false)

    // The download fails at once: the reset is visible on its own.
    net = (async (input, init) => {
      if (String(input).includes('/api/catalog/changes')) throw new TypeError('Failed to fetch')
      return real(input, init)
    }) as typeof fetch
    await expect(store.fillCatalog(() => {})).rejects.toBeInstanceOf(CloudOfflineError)
    expect(count('cards')).toBe(1)
    expect(count('sets')).toBe(0)
    expect(count('card_printings')).toBe(1)
    expect(phoneEntries()).toEqual(entries)
    expect(getMeta(db, 'catalog_cursor')).toBe('0')
    expect(db.prepare("SELECT value FROM phone_state WHERE key = 'format'").get()).toEqual({
      value: String(PHONE_FORMAT)
    })
    expect(await store.catalog()).toMatchObject({ filled: false, cursor: 0 })

    net = real
    requests = []
    await store.fillCatalog(() => {})
    expect(since(catalogRequests()[0])).toBe(0)
    expect(count('cards')).toBe(cards)
    expect(dmPick()).toEqual(pick)
    expect(phoneEntries()).toEqual(entries)
    expect((await store.catalog()).filled).toBe(true)
  })

  it('the owner gets a Pokémon pass, and an older format resets it too', async () => {
    portal.serverDb.close()
    portal = await inProcessPortal({ ADMIN_DISCORD_ID: 'discord-1-alice' })
    userId = portal.addUser('alice')
    token = await portal.desktopToken(userId)
    me = { ...me, id: userId }
    seedPokemon(portal.serverDb)
    const pkm = (table: string): number =>
      table === 'pokemon_cards'
        ? count(table)
        : Number(
            (
              db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE game = 'pkm'`).get() as {
                n: number
              }
            ).n
          )
    const pkmSinces = (): number[] =>
      catalogRequests()
        .filter((u) => new URL(u).searchParams.get('game') === 'pkm')
        .map(since)

    await ready()
    expect(pkm('cards')).toBe(2)
    expect(pkm('card_printings')).toBe(4)
    expect(pkm('pokemon_cards')).toBe(2)
    expect(pkmSinces()[0]).toBe(0)
    const pkmCursor = Number(getMeta(db, 'catalog_cursor:pkm'))
    expect(pkmCursor).toBeGreaterThan(0)

    // A Pokémon card nobody owns: the reset drops its details before the card.
    db.prepare("UPDATE phone_state SET value = '0' WHERE key = 'format'").run()
    net = (async (input, init) => {
      if (String(input).includes('/api/catalog/changes')) throw new TypeError('Failed to fetch')
      return real(input, init)
    }) as typeof fetch
    await expect(store.fillCatalog(() => {})).rejects.toBeInstanceOf(CloudOfflineError)
    expect(pkm('cards')).toBe(0)
    expect(pkm('pokemon_cards')).toBe(0)
    expect(getMeta(db, 'catalog_cursor:pkm')).toBeNull()

    net = real
    requests = []
    await store.fillCatalog(() => {})
    // First run brings the game shown; Pokémon follows in the background.
    expect(pkmSinces()).toEqual([])
    await store.updateCatalog()
    expect(pkmSinces()[0]).toBe(0)
    expect(pkm('pokemon_cards')).toBe(2)
    expect(Number(getMeta(db, 'catalog_cursor:pkm'))).toBe(pkmCursor)
  })

  it("a game whose feed was empty at the day's check is pulled again the same day", async () => {
    portal.serverDb.close()
    portal = await inProcessPortal({ ADMIN_DISCORD_ID: 'discord-1-alice' })
    userId = portal.addUser('alice')
    token = await portal.desktopToken(userId)
    me = { ...me, id: userId }
    const pkmCards = (): number =>
      Number(
        (db.prepare("SELECT COUNT(*) AS n FROM cards WHERE game = 'pkm'").get() as { n: number }).n
      )

    // The account has Pokémon before its catalog is up: the day's check finds nothing.
    await ready()
    expect(pkmCards()).toBe(0)

    // The catalog goes up an hour later; the next launch's unforced check brings it down.
    seedPokemon(portal.serverDb)
    clock = new Date(SERVER_NOW.getTime() + 3_600_000)
    expect(await store.updateCatalog()).toBe(true)
    expect(pkmCards()).toBe(2)
    // The owner also sees One Piece, which has no catalog yet: a row here keeps its emptiness
    // from re-opening the daily limit, so the check below is about Pokémon alone.
    db.prepare(
      "INSERT INTO cards (id, game, name, type, frame_type, race, \"desc\", updated_at) VALUES (?, 'op', 'Luffy', 'Leader', 'op', '', '', '2026-10-29')"
    ).run(2 ** 39 + 1)
    db.prepare(
      "INSERT INTO cards (id, game, name, type, frame_type, race, \"desc\", updated_at) VALUES (?, 'mtg', 'Bolt', 'Instant', 'mtg', '', '', '2026-10-29')"
    ).run(2 ** 38 + 1)
    // The owner also sees Rush Duel, which has no catalog yet; a row keeps its emptiness from
    // re-opening the limit.
    db.prepare(
      `INSERT INTO cards (id, game, name, type, frame_type, race, "desc", updated_at)
       VALUES (?, 'rush', 'Rush Card', 'Monster', 'rush', '', '', '2026-10-29')`
    ).run(2 ** 37 + 1)

    // Once it has rows, the daily limit holds again.
    requests = []
    expect(await store.updateCatalog()).toBe(false)
    expect(catalogRequests()).toEqual([])
  })

  it('the daily limit holds for an op account once its catalog exists', async () => {
    portal.serverDb.close()
    portal = await inProcessPortal({ ADMIN_DISCORD_ID: 'discord-1-alice' })
    userId = portal.addUser('alice')
    token = await portal.desktopToken(userId)
    me = { ...me, id: userId }
    seedPokemon(portal.serverDb)
    seedOnePiece(portal.serverDb)

    await ready()
    expect(
      Number(
        (db.prepare("SELECT COUNT(*) AS n FROM cards WHERE game = 'op'").get() as { n: number }).n
      )
    ).toBe(1)
    // The owner also sees Magic, which has no catalog yet; a row keeps its emptiness from re-opening the limit.
    db.prepare(
      "INSERT INTO cards (id, game, name, type, frame_type, race, \"desc\", updated_at) VALUES (?, 'mtg', 'Bolt', 'Instant', 'mtg', '', '', '2026-10-29')"
    ).run(2 ** 38 + 1)
    // The owner also sees Rush Duel, which has no catalog yet; a row keeps its emptiness from
    // re-opening the limit.
    db.prepare(
      `INSERT INTO cards (id, game, name, type, frame_type, race, "desc", updated_at)
       VALUES (?, 'rush', 'Rush Card', 'Monster', 'rush', '', '', '2026-10-29')`
    ).run(2 ** 37 + 1)

    clock = new Date(SERVER_NOW.getTime() + 3_600_000)
    requests = []
    expect(await store.updateCatalog()).toBe(false)
    expect(catalogRequests()).toEqual([])

    await store.updateCatalog({ force: true })
    expect(catalogRequests().some((u) => u.includes('game=op'))).toBe(true)
  })

  it('runs one call at a time', async () => {
    await store.signIn(token, me)
    const order: string[] = []
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    net = (async (input, init) => {
      if (String(input).includes('/api/catalog/changes') && order.length === 0) {
        order.push('fill-started')
        await gate
      }
      return real(input, init)
    }) as typeof fetch
    const fill = store.fillCatalog(() => {}).then(() => order.push('fill-done'))
    const sync = store.sync().then(() => order.push('sync'))
    await new Promise((r) => setTimeout(r, 10))
    expect(order).toEqual(['fill-started'])
    release()
    await Promise.all([fill, sync])
    expect(order).toEqual(['fill-started', 'fill-done', 'sync'])
  })

  it('reads answer while a slow sync waits on the network; writes wait for it', async () => {
    await ready()
    const pick = dmPick()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let stalled = false
    net = (async (input, init) => {
      if (String(input).includes('/api/sync/')) {
        stalled = true
        await gate
      }
      return real(input, init)
    }) as typeof fetch
    const code = (
      db.prepare('SELECT set_code FROM card_printings WHERE id = ?').get(pick.printingId) as {
        set_code: string
      }
    ).set_code
    const sync = store.sync()
    await vi.waitFor(() => expect(stalled).toBe(true))
    const added = add(pick).then(() => 'added')

    // Every read the scanner and the pages make, answered while the sync hangs.
    const reads = await Promise.race([
      Promise.all([
        store.account(),
        store.catalog(),
        store.syncState(),
        store.syncProblems(),
        store.fingerprints('ygo'),
        store.invoke('scan:printingsByCode', [code]),
        store.invoke('collection:list', [{}]),
        store.invoke('stats:get', [])
      ]),
      new Promise<'timed out'>((r) => setTimeout(() => r('timed out'), 1000))
    ])
    if (reads === 'timed out') throw new Error('A read waited for the sync')
    const [account, catalog, , , , found] = reads
    expect(account.state).toBe('signed-in')
    expect(catalog.filled).toBe(true)
    expect((found as unknown[]).length).toBeGreaterThan(0)

    // The add is a write: it waits for the sync to end.
    expect(
      await Promise.race([added, new Promise((r) => setTimeout(() => r('waiting'), 50))])
    ).toBe('waiting')
    release()
    await sync
    expect(await added).toBe('added')
  })

  it('a read never lands inside an open transaction', async () => {
    await ready()
    db.exec('BEGIN')
    db.prepare("UPDATE phone_state SET value = ? WHERE key = 'user'").run(
      JSON.stringify({ ...me, displayName: 'Mid-write' })
    )
    let answered = false
    const account = store.account().then((a) => {
      answered = true
      return a
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(answered).toBe(false)
    db.exec('ROLLBACK')
    expect(await account).toEqual({ state: 'signed-in', user: me })
  })

  it("shares the value chart with the account's history on the portal, in full once a day", async () => {
    const snap = portal.serverDb.prepare(
      'INSERT INTO value_snapshots (user_id, date, total_value, total_cards) VALUES (?, ?, ?, ?)'
    )
    snap.run(userId, '2026-01-01', 10, 1)
    snap.run(userId, '2026-01-02', 20, 2)
    // A day only this phone saw goes up to the portal.
    db.prepare(
      'INSERT INTO value_snapshots (owner_id, game, date, total_value, total_cards) VALUES (?, ?, ?, ?, ?)'
    ).run(userId, 'ygo', '2025-12-31', 5, 1)
    await ready()
    const history = async (): Promise<{ date: string; totalValue: number }[]> =>
      (
        (await store.invoke('stats:get', [])) as {
          valueHistory: { date: string; totalValue: number }[]
        }
      ).valueHistory
    expect((await history()).slice(0, 3)).toEqual([
      { date: '2025-12-31', totalValue: 5, totalCards: 1 },
      { date: '2026-01-01', totalValue: 10, totalCards: 1 },
      { date: '2026-01-02', totalValue: 20, totalCards: 2 }
    ])
    expect(
      portal.serverDb
        .prepare(
          "SELECT total_value AS v FROM value_snapshots WHERE user_id = ? AND date = '2025-12-31'"
        )
        .get(userId)
    ).toEqual({ v: 5 })

    // A past day the portal has keeps the portal's value on every device; the full exchange is once a day.
    db.prepare('UPDATE value_snapshots SET total_value = 99 WHERE date = ?').run('2026-01-02')
    snap.run(userId, '2026-01-03', 30, 3)
    const full = (): number => requests.filter((r) => r.url.includes('/api/sync/history')).length
    const before = full()
    expect(before).toBeGreaterThanOrEqual(1)
    clock = new Date(clock.getTime() + 86_400_000)
    await store.sync()
    expect(full()).toBe(before + 1)
    expect((await history()).slice(0, 4).map((p) => p.totalValue)).toEqual([5, 10, 20, 30])
  })

  /** Alice with both games on the portal, each with its own value history. */
  async function twoGames(): Promise<void> {
    portal.serverDb.close()
    portal = await inProcessPortal({ ADMIN_DISCORD_ID: 'discord-1-alice' })
    userId = portal.addUser('alice')
    token = await portal.desktopToken(userId)
    me = { ...me, id: userId, games: ['ygo', 'pkm'] }
    const snap = portal.serverDb.prepare(
      'INSERT INTO value_snapshots (user_id, game, date, total_value, total_cards) VALUES (?, ?, ?, ?, ?)'
    )
    snap.run(userId, 'ygo', '2026-01-01', 10, 1)
    snap.run(userId, 'pkm', '2026-01-01', 5, 1)
    snap.run(userId, 'pkm', '2026-01-02', 7, 2)
  }
  /** The first two days of the shown game's value chart. */
  const values = async (): Promise<number[]> =>
    (
      (await store.invoke('stats:get', [])) as { valueHistory: { totalValue: number }[] }
    ).valueHistory
      .slice(0, 2)
      .map((p) => p.totalValue)
  const historyAsked = (game: string): number =>
    requests.filter((r) => r.url.includes(`/api/sync/history?game=${game}`)).length

  it("fills each game's value chart with that game's history", async () => {
    await twoGames()
    await ready()
    expect((await values())[0]).toBe(10)
    await store.invoke('games:setActive', ['pkm'])
    expect(await values()).toEqual([5, 7])
  })

  it("keeps the other games' history when one game's pull fails, and retries only that one", async () => {
    await twoGames()
    let pkmDown = true
    net = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (pkmDown && String(input).includes('/api/sync/history?game=pkm'))
        return new Response('down', { status: 503 })
      return real(input, init)
    }) as typeof fetch
    await ready()
    expect((await values())[0]).toBe(10)
    pkmDown = false
    await store.sync()
    expect(historyAsked('ygo')).toBe(1)
    expect(historyAsked('pkm')).toBe(2)
    await store.invoke('games:setActive', ['pkm'])
    expect(await values()).toEqual([5, 7])
  })
})

function phoneUids(...ids: number[]): string[] {
  return ids.map(
    (id) =>
      (db.prepare('SELECT uid FROM collection_entries WHERE id = ?').get(id) as { uid: string }).uid
  )
}

describe('phone store: background card data', () => {
  /** The owner, who sees Pokémon too, with a Pokémon catalog on the portal. */
  async function owner(): Promise<void> {
    portal.serverDb.close()
    portal = await inProcessPortal({ ADMIN_DISCORD_ID: 'discord-1-alice' })
    userId = portal.addUser('alice')
    token = await portal.desktopToken(userId)
    me = { ...me, id: userId }
    seedPokemon(portal.serverDb)
  }
  const pkmRequests = (): string[] =>
    catalogRequests().filter((u) => new URL(u).searchParams.get('game') === 'pkm')
  const pkmCards = (): number =>
    Number(
      (db.prepare("SELECT COUNT(*) AS n FROM cards WHERE game = 'pkm'").get() as { n: number }).n
    )

  it('first run brings the game shown; the other games come down after, in the background', async () => {
    await owner()
    await store.signIn(token, me)
    await store.fillCatalog(() => {})
    expect((await store.catalog()).filled).toBe(true)
    expect(pkmRequests()).toEqual([])
    expect(pkmCards()).toBe(0)
    expect((await store.catalogStatus()).missing).toContain('pkm')
    expect((await store.catalogStatus()).missing).not.toContain('ygo')

    expect(await store.updateCatalog()).toBe(true)
    expect(pkmCards()).toBe(2)
    expect(await store.catalogStatus()).toMatchObject({ downloading: null })
    expect((await store.catalogStatus()).missing).not.toContain('pkm')
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
  })

  it('without a first run, the background download brings the game shown first, then the others', async () => {
    await owner()
    await store.signIn(token, me)
    expect((await store.catalog()).filled).toBe(false)
    expect(await store.updateCatalog()).toBe(true)
    // The game shown came first, and the user's entries came down before the next game.
    const games = catalogRequests().map((u) => new URL(u).searchParams.get('game'))
    expect(games[0]).toBe('ygo')
    const sync = requests.findIndex((r) => r.url.includes('/api/sync'))
    expect(sync).toBeGreaterThan(-1)
    expect(sync).toBeLessThan(requests.findIndex((r) => r.url.includes('game=pkm')))
    expect((await store.catalog()).filled).toBe(true)
    expect(pkmCards()).toBe(2)
    expect((await store.catalogStatus()).missing).toEqual([])
  })

  it('an add made while a game downloads lands at once, between its pages', async () => {
    await owner()
    await store.signIn(token, me)
    await store.fillCatalog(() => {})
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let stalled = false
    net = (async (input, init) => {
      const url = String(input)
      if (url.includes('/api/catalog/changes') && url.includes('game=pkm') && since(url) > 0) {
        stalled = true
        await gate
      }
      return real(input, init)
    }) as typeof fetch
    const update = store.updateCatalog()
    await vi.waitFor(() => expect(stalled).toBe(true))

    // The first Pokémon page is in: the status line shows the download.
    expect((await store.catalogStatus()).downloading).toMatchObject({ game: 'pkm' })
    const added = await Promise.race([
      add(dmPick()).then(() => 'added'),
      new Promise((r) => setTimeout(() => r('waiting'), 500))
    ])
    expect(added).toBe('added')

    release()
    expect(await update).toBe(true)
    expect(pkmCards()).toBe(2)
  })

  it('a background download cut off resumes from its last page', async () => {
    await owner()
    await store.signIn(token, me)
    await store.fillCatalog(() => {})
    let pkmPages = 0
    net = (async (input, init) => {
      const url = String(input)
      if (url.includes('/api/catalog/changes') && url.includes('game=pkm') && ++pkmPages === 2)
        throw new TypeError('Failed to fetch')
      return real(input, init)
    }) as typeof fetch
    await expect(store.updateCatalog()).rejects.toBeInstanceOf(CloudOfflineError)
    const cursor = Number(getMeta(db, 'catalog_cursor:pkm'))
    expect(cursor).toBeGreaterThan(0)
    expect((await store.catalogStatus()).missing).toContain('pkm')

    net = real
    requests = []
    expect(await store.updateCatalog()).toBe(true)
    expect(since(pkmRequests()[0])).toBe(cursor)
    expect(pkmCards()).toBe(2)
    expect((await store.catalogStatus()).missing).not.toContain('pkm')
  })

  it('a call while a download runs joins it', async () => {
    await owner()
    await store.signIn(token, me)
    await store.fillCatalog(() => {})
    requests = []
    const [a, b] = await Promise.all([store.updateCatalog(), store.updateCatalog({ force: true })])
    expect(a).toBe(true)
    expect(b).toBe(true)
    expect(pkmRequests().filter((u) => since(u) === 0)).toHaveLength(1)
  })

  it('a phone from before the per-game marks counts the games it pulled as done', async () => {
    await owner()
    await ready()
    db.prepare("DELETE FROM phone_state WHERE key LIKE 'catalog_done:%'").run()
    store = createPhoneStore({ db, portal: PORTAL, fetch: real, now: () => clock })
    const missing = (await store.catalogStatus()).missing
    expect(missing).not.toContain('ygo')
    expect(missing).not.toContain('pkm')
  })
})

describe('phone store: active game', () => {
  const activeGameMeta = (): string | null => getMeta(db, 'active_game')

  it('a sync whose me() no longer lists the shown game switches back to Yu-Gi-Oh!', async () => {
    // Signed in while the account had Pokémon; the server now says it hasn't.
    await store.signIn(token, { ...me, games: ['ygo', 'pkm'] })
    await store.invoke('games:setActive', ['pkm'])
    expect(activeGameMeta()).toBe('pkm')
    const r = await store.sync()
    expect(r.changed).toBe(true)
    expect(activeGameMeta()).toBe('ygo')
    await expect(store.invoke('games:available', [])).resolves.toEqual(['ygo'])
    const account = await store.account()
    expect(account.state === 'signed-in' && account.user.games).toEqual(['ygo'])
  })

  it('portal calls name the shown game', async () => {
    await store.signIn(token, { ...me, games: ['ygo', 'pkm'] })
    await store.portal('friends:overview', [])
    await store.invoke('games:setActive', ['pkm'])
    // The server still holds Pokémon back from this account.
    await expect(store.portal('friends:overview', [])).rejects.toThrow('game-not-allowed')
    const rpc = requests.filter((r) => r.url.includes('/api/rpc/'))
    expect(rpc.map((r) => r.headers.get('x-duel-game'))).toEqual(['ygo', 'pkm'])
  })

  it("a switch doesn't wait for a slow portal call, only for the edits queued before it", async () => {
    await store.signIn(token, { ...me, games: ['ygo', 'pkm'] })
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let stalled = false
    net = (async (input, init) => {
      if (String(input).includes('/api/rpc/')) {
        stalled = true
        await gate
      }
      return real(input, init)
    }) as typeof fetch
    // A queued network job (a sync, a catalog or fingerprint download works the same way).
    const slow = store.portal('friends:overview', [])
    await vi.waitFor(() => expect(stalled).toBe(true))
    await store.invoke('games:setActive', ['pkm'])
    expect(activeGameMeta()).toBe('pkm')

    // An edit queued behind it runs before a later switch, under the game it was made in.
    const order: string[] = []
    const edit = store.invoke('prices:setEbayHidden', [true]).then(() => order.push('edit'))
    const back = store.invoke('games:setActive', ['ygo']).then(() => order.push('switch'))
    await new Promise((r) => setTimeout(r, 10))
    expect(order).toEqual([])
    release()
    await Promise.all([slow, edit, back])
    expect(order).toEqual(['edit', 'switch'])
    expect(activeGameMeta()).toBe('ygo')
  })

  it('a server sign-out shows Yu-Gi-Oh! again', async () => {
    await store.signIn(token, { ...me, games: ['ygo', 'pkm'] })
    await store.invoke('games:setActive', ['pkm'])
    portal.serverDb.prepare('DELETE FROM sessions').run()
    await store.sync()
    expect((await store.account()).state).toBe('signed-out')
    expect(activeGameMeta()).toBe('ygo')
  })
})

describe('phone store: training photos', () => {
  const CID = '0b0f3a52-6c1e-4d3a-9f2e-1a2b3c4d5e6f'
  const LABEL: TrainingLabel = {
    game: 'op',
    cardId: 7,
    printingId: 12,
    holder: 'sleeve',
    device: 'Pixel 8',
    appVersion: '0.54.0',
    takenAt: '2026-11-04T10:00:00.000Z'
  }
  const JPEG = (): ArrayBuffer => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).buffer
  const SUMMARY: TrainingSummary = { total: 3, today: 1, dailyCap: 500 }

  /** Answers every /api/training/ request with `answer`; anything else goes to the portal. */
  function trainingNet(answer: () => Response | Promise<Response>): {
    calls: { url: string; init?: RequestInit }[]
  } {
    const calls: { url: string; init?: RequestInit }[] = []
    net = (async (input, init) => {
      const url = String(input)
      if (!url.includes('/api/training/')) return real(input, init)
      calls.push({ url, init })
      return answer()
    }) as typeof fetch
    return { calls }
  }
  const answer = (status: number, body?: unknown): Response =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: body === undefined ? {} : { 'content-type': 'application/json' }
    })

  it('training upload sends the label as params and the jpeg as body', async () => {
    await store.signIn(token, me)
    const { calls } = trainingNet(() => answer(200, SUMMARY))

    const r = await store.trainingUpload(CID, LABEL, JPEG())

    expect(r).toEqual({ ok: true, summary: SUMMARY })
    expect(calls).toHaveLength(1)
    const url = new URL(calls[0].url)
    expect(`${url.origin}${url.pathname}`).toBe(`${PORTAL}/api/training/photos/${CID}`)
    expect(url.search).toBe(`?${labelParams(LABEL)}`)
    expect(url.searchParams.get('game')).toBe('op')
    expect(url.searchParams.get('card')).toBe('7')
    expect(url.searchParams.get('holder')).toBe('sleeve')
    expect(calls[0].init?.method).toBe('POST')
    const body = calls[0].init?.body as ArrayBuffer
    expect([...new Uint8Array(body)]).toEqual([...new Uint8Array(JPEG())])
    const headers = new Headers(calls[0].init?.headers)
    expect(headers.get('authorization')).toBe(`Bearer ${token}`)
    expect(headers.get('content-type')).toBe('image/jpeg')
  })

  it('training delete and summary name the photo and the game', async () => {
    await store.signIn(token, me)
    const { calls } = trainingNet(() => answer(204))
    expect(await store.trainingDelete(CID)).toEqual({ ok: true, summary: null })
    expect(calls[0].url).toBe(`${PORTAL}/api/training/photos/${CID}`)
    expect(calls[0].init?.method).toBe('DELETE')
    expect(new Headers(calls[0].init?.headers).get('authorization')).toBe(`Bearer ${token}`)

    const summaryCalls = trainingNet(() => answer(200, SUMMARY)).calls
    expect(await store.trainingSummary('op')).toEqual(SUMMARY)
    expect(summaryCalls[0].url).toBe(`${PORTAL}/api/training/summary?game=op`)
    trainingNet(() => answer(404, { error: 'not-found' }))
    expect(await store.trainingSummary('op')).toBeNull()
    trainingNet(() => {
      throw new TypeError('Failed to fetch')
    })
    expect(await store.trainingSummary('op')).toBeNull()
  })

  it('training answers map to retry or drop', async () => {
    const cases: [string, () => Response, TrainingSend][] = [
      ['200', () => answer(200, SUMMARY), { ok: true, summary: SUMMARY }],
      ['204', () => answer(204), { ok: true, summary: null }],
      [
        '429',
        () => answer(429, { error: 'daily-cap' }),
        { ok: false, retry: true, reason: 'daily-cap' }
      ],
      [
        '413',
        () => answer(413, { error: 'too-big' }),
        { ok: false, retry: false, reason: 'too-big' }
      ],
      [
        '404',
        () => answer(404, { error: 'not-found' }),
        { ok: false, retry: false, reason: 'rejected' }
      ],
      [
        '415',
        () => answer(415, { error: 'not-jpeg' }),
        { ok: false, retry: false, reason: 'rejected' }
      ],
      [
        '503',
        () => answer(503, { error: 'unavailable' }),
        { ok: false, retry: true, reason: 'offline' }
      ],
      [
        'a fetch throw',
        () => {
          throw new TypeError('Failed to fetch')
        },
        { ok: false, retry: true, reason: 'offline' }
      ]
    ]
    await store.signIn(token, me)
    for (const [name, respond, expected] of cases) {
      trainingNet(respond)
      expect([name, await store.trainingUpload(CID, LABEL, JPEG())]).toEqual([name, expected])
      expect([name, await store.trainingDelete(CID)]).toEqual([
        name,
        expected.ok ? { ok: true, summary: name === '200' ? SUMMARY : null } : expected
      ])
    }
  })

  it('a training 401 signs the phone out', async () => {
    await store.signIn(token, me)
    trainingNet(() => answer(401, { error: 'signed-out' }))
    expect(await store.trainingUpload(CID, LABEL, JPEG())).toEqual({
      ok: false,
      retry: true,
      reason: 'signed-out'
    })
    expect(await store.account()).toEqual({ state: 'signed-out' })
  })

  it('signed out, training calls answer signed-out with no fetch made', async () => {
    const { calls } = trainingNet(() => answer(200, SUMMARY))
    const signedOut = { ok: false, retry: true, reason: 'signed-out' }
    expect(await store.trainingUpload(CID, LABEL, JPEG())).toEqual(signedOut)
    expect(await store.trainingDelete(CID)).toEqual(signedOut)
    expect(await store.trainingSummary('op')).toBeNull()
    expect(calls).toEqual([])
    expect(requests).toEqual([])
  })

  it("training upload doesn't wait for a catalog fill", async () => {
    await store.signIn(token, me)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let stalled = false
    net = (async (input, init) => {
      const url = String(input)
      if (url.includes('/api/training/')) return answer(200, SUMMARY)
      if (url.includes('/api/catalog/changes')) {
        stalled = true
        await gate
      }
      return real(input, init)
    }) as typeof fetch
    const fill = store.fillCatalog(() => {})
    await vi.waitFor(() => expect(stalled).toBe(true))

    const sent = await Promise.race([
      store.trainingUpload(CID, LABEL, JPEG()),
      new Promise<'waiting'>((r) => setTimeout(() => r('waiting'), 1000))
    ])
    expect(sent).toEqual({ ok: true, summary: SUMMARY })
    release()
    await fill
  })
})
