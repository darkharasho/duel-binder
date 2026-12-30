import { beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { createCloudClient } from '../../src/main/cloud/client'
import { syncOnce } from '../../src/main/cloud/engine'
import { ensureAccount, setActiveOwner } from '../../src/main/cloud/localSync'
import { createDataHandlers } from '../../src/main/ipc/dataHandlers'
import { clearCollection, collectionSize } from '../../src/main/repo/clearCollection'
import { addEntry, listEntries } from '../../src/main/repo/collection'
import { effectiveShares, listFolders, saveFolder } from '../../src/main/repo/folders'
import { listGraded, saveGraded } from '../../src/main/repo/graded'
import { LOCAL, localScope } from '../../src/main/repo/scope'
import { listWishlist, setWish } from '../../src/main/repo/wishlist'
import { inProcessPortal, PORTAL } from './cloudHelpers'
import { seededDb } from './helpers'

const ALL = { sort: 'name', dir: 'asc' } as const
const T1 = new Date('2026-10-25T10:00:00.000Z')
const T2 = new Date('2026-10-25T11:00:00.000Z')

const printings = (db: Database.Database): { id: number; imageId: number }[] =>
  db
    .prepare(
      `SELECT p.id,
         (SELECT i.image_id FROM card_images i WHERE i.card_id = p.card_id ORDER BY i.sort_order LIMIT 1) AS imageId
       FROM card_printings p WHERE p.game = 'ygo' AND p.pkey IS NOT NULL ORDER BY p.id LIMIT 3`
    )
    .all() as { id: number; imageId: number }[]

const live = (db: Database.Database, table: string, where = '1'): number =>
  (
    db
      .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE deleted_at IS NULL AND ${where}`)
      .get() as { n: number }
  ).n

function fill(db: Database.Database): void {
  const [a, b, c] = printings(db)
  const dad = saveFolder(db, { game: 'ygo', name: 'Dad' }, T1, LOCAL).uid
  addEntry(db, { printingId: a.id, imageId: a.imageId, quantity: 3, folderUid: dad }, T1)
  addEntry(db, { printingId: b.id, imageId: b.imageId, quantity: 2 }, T1)
  setWish(db, c.id, 1)
  saveGraded(
    db,
    {
      printingId: a.id,
      company: 'PSA',
      grade: '10',
      label: '',
      cert: '',
      subgrades: '',
      value: null,
      paid: null,
      notes: ''
    },
    T1
  )
}

describe('clearCollection', () => {
  let db: Database.Database
  beforeEach(async () => {
    db = await seededDb()
  })

  it('removes cards, slabs and folder counts, and keeps folders and wishes', () => {
    fill(db)
    expect(collectionSize(db, 'ygo')).toEqual({ cards: 5, slabs: 1 })
    expect(clearCollection(db, 'ygo', T2)).toEqual({ cards: 5, slabs: 1 })
    expect(collectionSize(db, 'ygo')).toEqual({ cards: 0, slabs: 0 })
    expect(listEntries(db, ALL)).toEqual([])
    expect(listGraded(db)).toEqual([])
    expect(listFolders(db).map((f) => f.name)).toEqual(['Dad'])
    expect(effectiveShares(db, LOCAL).size).toBe(0)
    expect(live(db, 'folder_items')).toBe(0)
    expect(listWishlist(db)).toHaveLength(1)
  })

  it('starts a card added again as Unfiled', () => {
    fill(db)
    clearCollection(db, 'ygo', T2)
    const [a] = printings(db)
    addEntry(db, { printingId: a.id, imageId: a.imageId, quantity: 3 }, T2)
    expect([...effectiveShares(db, LOCAL).values()].flat()).toEqual([])
  })

  it('refuses a game that is not the one shown, and changes nothing', () => {
    fill(db)
    for (const game of ['pkm', undefined, 'nope'])
      expect(() => clearCollection(db, game, T2)).toThrow('Nothing was removed')
    expect(collectionSize(db, 'ygo')).toEqual({ cards: 5, slabs: 1 })
  })

  it("leaves another game's and another owner's rows alone", () => {
    fill(db)
    db.prepare("UPDATE collection_entries SET game = 'pkm' WHERE quantity = 2").run()
    db.prepare('UPDATE graded_copies SET owner_id = 9').run()
    expect(clearCollection(db, 'ygo', T2)).toEqual({ cards: 3, slabs: 0 })
    expect(live(db, 'collection_entries', "game = 'pkm'")).toBe(1)
    expect(live(db, 'graded_copies', 'owner_id = 9')).toBe(1)
    expect(collectionSize(db, 'pkm', localScope("'pkm'"))).toEqual({ cards: 2, slabs: 0 })
  })

  it('tells the account once and records the empty value', async () => {
    fill(db)
    let edits = 0
    const h = createDataHandlers({
      db,
      onEdit: () => edits++,
      availableGames: () => ['ygo'],
      onGameChanged: () => {}
    })
    expect(await h['collection:size']('ygo')).toEqual({ cards: 5, slabs: 1 })
    expect(edits).toBe(0)
    await h['collection:clear']('ygo')
    expect(edits).toBe(1)
    const last = db
      .prepare('SELECT total_cards FROM value_snapshots ORDER BY date DESC LIMIT 1')
      .get()
    expect(last).toEqual({ total_cards: 0 })
  })
})

describe('clearing a synced collection', () => {
  it('empties the server and the other device', async () => {
    const portal = await inProcessPortal()
    const user = portal.addUser('owner')
    const device = async (): Promise<Database.Database> => {
      const db = await seededDb()
      ensureAccount(db, user, 'owner')
      setActiveOwner(db, user)
      return db
    }
    const sync = async (db: Database.Database): Promise<void> => {
      const token = await portal.desktopToken(user)
      const client = createCloudClient({ baseUrl: PORTAL, token, fetch: portal.fetch })
      await syncOnce(db, user, client, () => new Date('2026-10-25T20:00:00.000Z'))
    }
    const a = await device()
    const b = await device()
    fill(a)
    await sync(a)
    await sync(b)
    expect(collectionSize(b, 'ygo')).toEqual({ cards: 5, slabs: 1 })

    clearCollection(a, 'ygo', T2)
    await sync(a)
    await sync(b)
    for (const table of ['collection_entries', 'graded_copies', 'folder_items'])
      expect(live(portal.serverDb, table), table).toBe(0)
    for (const db of [a, b]) {
      expect(collectionSize(db, 'ygo')).toEqual({ cards: 0, slabs: 0 })
      expect(live(db, 'folder_items')).toBe(0)
      expect(listFolders(db)).toHaveLength(1)
      expect(listWishlist(db)).toHaveLength(1)
    }
  })
})
