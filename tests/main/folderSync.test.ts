import { beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { createCloudClient, type CloudClient } from '../../src/main/cloud/client'
import { syncOnce } from '../../src/main/cloud/engine'
import {
  adoptLocalData,
  ensureAccount,
  hasLocalData,
  setActiveOwner
} from '../../src/main/cloud/localSync'
import { addEntry, listEntries } from '../../src/main/repo/collection'
import {
  addToFolder,
  effectiveShares,
  listFolders,
  saveFolder,
  tidyShares
} from '../../src/main/repo/folders'
import { listGraded, saveGraded } from '../../src/main/repo/graded'
import { LOCAL } from '../../src/main/repo/scope'
import { MAX_FOLDERS } from '../../src/shared/folders'
import { applyFoldersPush, checkFoldersPush } from '../../workers/portal/src/folderSync'
import { inProcessPortal, PORTAL } from './cloudHelpers'
import { seededDb } from './helpers'

const T1 = new Date('2026-10-25T11:00:00.000Z')
const T2 = new Date('2026-10-25T12:00:00.000Z')
const T3 = new Date('2026-10-25T13:00:00.000Z')
const NOW = (): Date => new Date('2026-10-25T20:00:00.000Z')

interface P {
  id: number
  imageId: number
  pkey: string
}

const firstPrinting = (db: Database.Database): P =>
  db
    .prepare(
      `SELECT p.id, p.pkey,
         (SELECT i.image_id FROM card_images i WHERE i.card_id = p.card_id ORDER BY i.sort_order LIMIT 1) AS imageId
       FROM card_printings p WHERE p.game = 'ygo' AND p.pkey IS NOT NULL AND p.language = 'en'
       ORDER BY p.id LIMIT 1`
    )
    .get() as P

describe('folders sync', () => {
  let portal: Awaited<ReturnType<typeof inProcessPortal>>
  let user: number
  let a: Database.Database
  let p: P

  const device = async (): Promise<Database.Database> => {
    const db = await seededDb()
    ensureAccount(db, user, 'owner')
    setActiveOwner(db, user)
    return db
  }
  const clientFor = async (): Promise<CloudClient> =>
    createCloudClient({
      baseUrl: PORTAL,
      token: await portal.desktopToken(user),
      fetch: portal.fetch
    })
  const sync = async (db: Database.Database): Promise<void> => {
    await syncOnce(db, user, await clientFor(), NOW)
  }
  const shares = (db: Database.Database): Map<string, number> => {
    const names = new Map(listFolders(db, LOCAL).map((f) => [f.uid, f.name]))
    return new Map(
      (effectiveShares(db, LOCAL).get(`${p.pkey}|${p.imageId}`) ?? []).map((s) => [
        names.get(s.folderUid) ?? s.folderUid,
        s.quantity
      ])
    )
  }
  const liveItems = (db: Database.Database): number =>
    (
      db.prepare('SELECT COUNT(*) AS n FROM folder_items WHERE deleted_at IS NULL').get() as {
        n: number
      }
    ).n

  beforeEach(async () => {
    portal = await inProcessPortal()
    user = portal.addUser('owner')
    a = await device()
    p = firstPrinting(a)
  })

  it('a folder and its counts reach another device', async () => {
    addEntry(a, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    const dad = saveFolder(a, { game: 'ygo', name: 'Dad' }, T1, LOCAL).uid
    addToFolder(a, p.pkey, p.imageId, 'ygo', dad, 2, T1, LOCAL)
    await sync(a)
    const b = await device()
    await sync(b)
    expect(shares(b)).toEqual(new Map([['Dad', 2]]))
    expect(a.prepare('SELECT COUNT(*) AS n FROM folder_items WHERE dirty = 1').get()).toEqual({
      n: 0
    })
  })

  it('the later rename wins on both devices', async () => {
    const dad = saveFolder(a, { game: 'ygo', name: 'Dad' }, T1, LOCAL).uid
    await sync(a)
    const b = await device()
    await sync(b)
    saveFolder(a, { uid: dad, game: 'ygo', name: 'Papa' }, T2, LOCAL)
    saveFolder(b, { uid: dad, game: 'ygo', name: 'Father' }, T3, LOCAL)
    await sync(a)
    await sync(b)
    await sync(a)
    expect(listFolders(a, LOCAL).map((f) => f.name)).toEqual(['Father'])
    expect(listFolders(b, LOCAL).map((f) => f.name)).toEqual(['Father'])
  })

  it('counts of a card removed elsewhere are tidied away, so a re-add lands in Unfiled', async () => {
    const e = addEntry(a, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    const dad = saveFolder(a, { game: 'ygo', name: 'Dad' }, T1, LOCAL).uid
    addToFolder(a, p.pkey, p.imageId, 'ygo', dad, 2, T1, LOCAL)
    await sync(a)
    const b = await device()
    await sync(b)
    expect(shares(b)).toEqual(new Map([['Dad', 2]]))
    // As an old client would: the entry goes, its stored counts stay.
    LOCAL.deleteEntry(a, e.id, T2.toISOString())
    await sync(a)
    await sync(b)
    expect(liveItems(b)).toBe(0)
    expect(tidyShares(b, NOW(), LOCAL)).toBe(0)
    // b told the server, so a hears of it too.
    expect(
      portal.serverDb
        .prepare('SELECT COUNT(*) AS n FROM folder_items WHERE user_id = ? AND deleted_at IS NULL')
        .get(user)
    ).toEqual({ n: 0 })
    await sync(a)
    expect(liveItems(a)).toBe(0)
    addEntry(b, { printingId: p.id, imageId: p.imageId, quantity: 1 }, T3)
    expect(shares(b)).toEqual(new Map())
    expect(listEntries(b, { sort: 'name', dir: 'asc' }).map((x) => x.quantity)).toEqual([1])
  })

  it('a device tidies counts of a card an old client removed, and tells the server', async () => {
    const e = addEntry(a, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    const dad = saveFolder(a, { game: 'ygo', name: 'Dad' }, T1, LOCAL).uid
    addToFolder(a, p.pkey, p.imageId, 'ygo', dad, 2, T1, LOCAL)
    await sync(a)
    const b = await device()
    await sync(b)
    const { uid, created_at } = a
      .prepare('SELECT uid, created_at FROM collection_entries WHERE id = ?')
      .get(e.id) as { uid: string; created_at: string }
    // An app from before folders deletes the card; only the entry's tombstone reaches the server.
    const res = await portal.fetch(`${PORTAL}/api/sync/push`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await portal.desktopToken(user)}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        entries: [
          {
            uid,
            pkey: p.pkey,
            imageId: p.imageId,
            quantity: 3,
            notes: '',
            createdAt: created_at,
            updatedAt: T2.toISOString(),
            deletedAt: T2.toISOString()
          }
        ]
      })
    })
    expect(res.status).toBe(200)
    await sync(b)
    expect(liveItems(b)).toBe(0)
    expect(
      portal.serverDb
        .prepare('SELECT COUNT(*) AS n FROM folder_items WHERE user_id = ? AND deleted_at IS NULL')
        .get(user)
    ).toEqual({ n: 0 })
    await sync(a)
    expect(liveItems(a)).toBe(0)
  })

  it("a count that arrives before its entry isn't tidied away", async () => {
    const b = await device()
    await sync(b)
    // B pulls entries, then A pushes a new entry and its filing, then B pulls folders.
    const client = await clientFor()
    const foldersPull = client.foldersPull.bind(client)
    let raced = false
    client.foldersPull = async (cursor, game) => {
      if (!raced) {
        raced = true
        addEntry(a, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T2)
        const dad = saveFolder(a, { game: 'ygo', name: 'Dad' }, T2, LOCAL).uid
        addToFolder(a, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
        await sync(a)
      }
      return foldersPull(cursor, game)
    }
    await syncOnce(b, user, client, NOW)
    expect(raced).toBe(true)
    expect(liveItems(b)).toBe(1)
    await sync(a)
    expect(shares(a)).toEqual(new Map([['Dad', 2]]))
    await sync(b)
    expect(shares(b)).toEqual(new Map([['Dad', 2]]))
  })

  it("a count for a folder the server skipped isn't tidied away elsewhere", async () => {
    const full = checkFoldersPush(
      {
        entries: Array.from({ length: MAX_FOLDERS }, (_, i) => ({
          uid: `other-${i}`,
          game: 'ygo',
          name: `F${i}`,
          sortOrder: i,
          createdAt: T1.toISOString(),
          updatedAt: T1.toISOString(),
          deletedAt: null
        }))
      },
      NOW()
    )
    applyFoldersPush(portal.serverDb, user, full, ['ygo'])
    addEntry(a, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T2)
    const dad = saveFolder(a, { game: 'ygo', name: 'Dad' }, T2, LOCAL).uid
    addToFolder(a, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    await sync(a)
    const b = await device()
    await sync(b)
    expect(listFolders(b, LOCAL).some((f) => f.uid === dad)).toBe(false)
    expect(liveItems(b)).toBe(1)
    expect(
      portal.serverDb
        .prepare('SELECT COUNT(*) AS n FROM folder_items WHERE user_id = ? AND deleted_at IS NULL')
        .get(user)
    ).toEqual({ n: 1 })
  })

  it('a folder removed elsewhere has its counts tidied', async () => {
    addEntry(a, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    const dad = saveFolder(a, { game: 'ygo', name: 'Dad' }, T1, LOCAL).uid
    addToFolder(a, p.pkey, p.imageId, 'ygo', dad, 2, T1, LOCAL)
    await sync(a)
    const b = await device()
    await sync(b)
    // Only the folder's tombstone reaches the server (as from a device that left its counts).
    const [gone] = checkFoldersPush(
      {
        entries: [
          {
            uid: dad,
            game: 'ygo',
            name: 'Dad',
            sortOrder: 0,
            createdAt: T1.toISOString(),
            updatedAt: T2.toISOString(),
            deletedAt: T2.toISOString()
          }
        ]
      },
      NOW()
    )
    applyFoldersPush(portal.serverDb, user, [gone], ['ygo'])
    await sync(b)
    expect(liveItems(b)).toBe(0)
    expect(
      portal.serverDb
        .prepare('SELECT COUNT(*) AS n FROM folder_items WHERE user_id = ? AND deleted_at IS NULL')
        .get(user)
    ).toEqual({ n: 0 })
  })

  it("an old client's slab push keeps the slab's folder", async () => {
    addEntry(a, { printingId: p.id, imageId: p.imageId, quantity: 1 }, T1)
    const dad = saveFolder(a, { game: 'ygo', name: 'Dad' }, T1, LOCAL).uid
    const uid = saveGraded(
      a,
      { printingId: p.id, company: 'PSA', grade: '10', value: 40, folderUid: dad },
      T1
    )
    await sync(a)
    const folderOf = (): unknown =>
      (
        portal.serverDb
          .prepare('SELECT folder_uid FROM graded_copies WHERE user_id = ? AND uid = ?')
          .get(user, uid) as { folder_uid: string | null }
      ).folder_uid
    expect(folderOf()).toBe(dad)

    // An app from before folders pushes the slab without folderUid.
    const [pushed] = (
      portal.serverDb
        .prepare('SELECT * FROM graded_copies WHERE user_id = ? AND uid = ?')
        .all(user, uid) as Record<string, unknown>[]
    ).map((r) => ({
      uid,
      game: 'ygo',
      pkey: r.pkey,
      imageId: r.image_id,
      company: 'PSA',
      grade: '9',
      label: r.label,
      cert: r.cert,
      subgrades: r.subgrades,
      value: 30,
      paid: null,
      notes: '',
      createdAt: r.created_at,
      updatedAt: T2.toISOString(),
      deletedAt: null
    }))
    const res = await portal.fetch(`${PORTAL}/api/sync/graded-push`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await portal.desktopToken(user)}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ entries: [pushed] })
    })
    expect(await res.json()).toEqual({ results: [{ uid, status: 'applied' }] })
    expect(folderOf()).toBe(dad)

    const b = await device()
    await sync(b)
    expect(listGraded(b, LOCAL)).toEqual([
      expect.objectContaining({ uid, grade: '9', folderUid: dad })
    ])
  })

  it('the server skips a new folder past the cap for its game', () => {
    const wire = (i: number, game = 'ygo'): unknown => ({
      uid: `f-${game}-${i}`,
      game,
      name: `F${i}`,
      sortOrder: i,
      createdAt: T1.toISOString(),
      updatedAt: T1.toISOString(),
      deletedAt: null
    })
    const rows = checkFoldersPush(
      { entries: [...Array.from({ length: MAX_FOLDERS + 1 }, (_, i) => wire(i)), wire(0, 'pkm')] },
      NOW()
    )
    const results = applyFoldersPush(portal.serverDb, user, rows, ['ygo', 'pkm'])
    expect(results.filter((r) => r.status === 'applied')).toHaveLength(MAX_FOLDERS + 1)
    expect(results[MAX_FOLDERS]).toEqual({ uid: `f-ygo-${MAX_FOLDERS}`, status: 'skipped' })
    // A change to a folder the server has still applies at the cap.
    const [rename] = checkFoldersPush(
      { entries: [{ ...(wire(0) as object), name: 'Renamed', updatedAt: T2.toISOString() }] },
      NOW()
    )
    expect(applyFoldersPush(portal.serverDb, user, [rename], ['ygo'])).toEqual([
      { uid: 'f-ygo-0', status: 'applied' }
    ])
  })

  it('a signed-out folder counts as local data and is adopted on sign-in', async () => {
    const local = await seededDb()
    saveFolder(local, { game: 'ygo', name: 'Dad' }, T1, LOCAL)
    expect(hasLocalData(local)).toBe(true)
    ensureAccount(local, user, 'owner')
    adoptLocalData(local, user)
    setActiveOwner(local, user)
    await sync(local)
    const b = await device()
    await sync(b)
    expect(listFolders(b, LOCAL).map((f) => f.name)).toEqual(['Dad'])
  })
})
