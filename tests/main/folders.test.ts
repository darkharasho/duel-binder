import { beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { addEntry, removeEntry, updateEntry } from '../../src/main/repo/collection'
import { adjustPrinting } from '../../src/main/repo/sets'
import { CollectionError } from '../../src/main/repo/collection'
import {
  addToFolder,
  effectiveShares,
  folderSummary,
  listFolders,
  moveCopies,
  removeFolder,
  saveFolder,
  tidyShares
} from '../../src/main/repo/folders'
import { saveGraded } from '../../src/main/repo/graded'
import { LOCAL } from '../../src/main/repo/scope'
import { MAX_FOLDERS, UNFILED } from '../../src/shared/folders'
import { listEntries } from '../../src/main/repo/collection'
import { listGraded } from '../../src/main/repo/graded'
import { createDataHandlers } from '../../src/main/ipc/dataHandlers'
import { seededDb } from './helpers'

const ALL = { sort: 'name', dir: 'asc' } as const
const T1 = new Date('2026-12-17T10:00:00.000Z')
const T2 = new Date('2026-12-17T11:00:00.000Z')
const T3 = new Date('2026-12-17T12:00:00.000Z')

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

describe('folders repo', () => {
  let db: Database.Database
  let p: P
  let dad: string
  let mom: string
  const key = (): string => `${p.pkey}|${p.imageId}`
  const eff = (uid: string): number =>
    effectiveShares(db, LOCAL)
      .get(key())
      ?.find((s) => s.folderUid === uid)?.quantity ?? 0
  const unfiled = (owned: number): number =>
    owned - (effectiveShares(db, LOCAL).get(key()) ?? []).reduce((n, s) => n + s.quantity, 0)

  beforeEach(async () => {
    db = await seededDb()
    p = firstPrinting(db)
    db.prepare('UPDATE card_printings SET market_price = 5 WHERE id = ?').run(p.id)
    dad = saveFolder(db, { game: 'ygo', name: 'Dad' }, T1, LOCAL).uid
    mom = saveFolder(db, { game: 'ygo', name: 'Mom' }, T2, LOCAL).uid
  })

  it('saves and lists folders in order, with a cap per game', () => {
    expect(listFolders(db, LOCAL).map((f) => f.name)).toEqual(['Dad', 'Mom'])
    for (let i = 2; i < MAX_FOLDERS; i++) saveFolder(db, { game: 'ygo', name: `F${i}` }, T3, LOCAL)
    expect(() => saveFolder(db, { game: 'ygo', name: 'one too many' }, T3, LOCAL)).toThrow(
      CollectionError
    )
    expect(() => saveFolder(db, { game: 'ygo', name: '  ' }, T3, LOCAL)).toThrow(CollectionError)
    // Another game has its own cap; renaming an existing one is fine at the cap.
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('active_game', 'pkm')").run()
    expect(saveFolder(db, { game: 'pkm', name: 'Pika' }, T3, LOCAL).game).toBe('pkm')
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('active_game', 'ygo')").run()
    expect(saveFolder(db, { uid: dad, game: 'ygo', name: 'Papa' }, T3, LOCAL).name).toBe('Papa')
  })

  it('shows stored counts when they fit the entry', () => {
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    addToFolder(db, p.pkey, p.imageId, 'ygo', mom, 1, T2, LOCAL)
    expect([eff(dad), eff(mom), unfiled(3)]).toEqual([2, 1, 0])
  })

  it('clamps in folder order when the entry shrinks behind its back', () => {
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    addToFolder(db, p.pkey, p.imageId, 'ygo', mom, 1, T2, LOCAL)
    db.prepare('UPDATE collection_entries SET quantity = 2').run()
    expect([eff(dad), eff(mom), unfiled(2)]).toEqual([2, 0, 0])
    const keyed = effectiveShares(db, LOCAL, [{ pkey: p.pkey, imageId: p.imageId }])
    expect(keyed.get(key())).toEqual([{ folderUid: dad, quantity: 2 }])
  })

  it('moves copies from Unfiled, never more than the source holds', () => {
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    moveCopies(
      db,
      { printingId: p.id, imageId: p.imageId, from: null, to: dad, quantity: 2 },
      T2,
      LOCAL
    )
    expect([eff(dad), unfiled(3)]).toEqual([2, 1])
    expect(() =>
      moveCopies(
        db,
        { printingId: p.id, imageId: p.imageId, from: null, to: dad, quantity: 5 },
        T2,
        LOCAL
      )
    ).toThrow(CollectionError)
    // Folder to folder, and folder to Unfiled.
    moveCopies(
      db,
      { printingId: p.id, imageId: p.imageId, from: dad, to: mom, quantity: 1 },
      T3,
      LOCAL
    )
    expect([eff(dad), eff(mom), unfiled(3)]).toEqual([1, 1, 1])
    moveCopies(
      db,
      { printingId: p.id, imageId: p.imageId, from: mom, to: null, quantity: 1 },
      T3,
      LOCAL
    )
    expect([eff(dad), eff(mom), unfiled(3)]).toEqual([1, 0, 2])
  })

  it('removing a folder files its copies as Unfiled and frees its slabs', () => {
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    const slab = saveGraded(db, { printingId: p.id, company: 'PSA', grade: '10', value: 40 }, T2)
    db.prepare('UPDATE graded_copies SET folder_uid = ? WHERE uid = ?').run(dad, slab)
    removeFolder(db, dad, T3, LOCAL)
    expect(listFolders(db, LOCAL).map((f) => f.uid)).toEqual([mom])
    expect([eff(dad), unfiled(3)]).toEqual([0, 3])
    const g = db.prepare('SELECT folder_uid, dirty FROM graded_copies WHERE uid = ?').get(slab) as {
      folder_uid: string | null
      dirty: number
    }
    expect(g).toEqual({ folder_uid: null, dirty: 1 })
    expect(
      (db.prepare('SELECT quantity FROM collection_entries').get() as { quantity: number }).quantity
    ).toBe(3)
  })

  it('tidies shares whose entry is gone, so a re-add starts Unfiled', () => {
    const e = addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    // As a synced removal from another device arrives: a tombstone, at or after the filing.
    db.prepare('UPDATE collection_entries SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
      T2.toISOString(),
      T2.toISOString(),
      e.id
    )
    expect(tidyShares(db, T3, LOCAL)).toBe(1)
    expect(tidyShares(db, T3, LOCAL)).toBe(0)
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 4 }, T3)
    expect([eff(dad), unfiled(4)]).toEqual([0, 4])
  })

  it('never tidies on absence: an unseen entry, a removal before the filing, an unseen folder', () => {
    // A count whose entry hasn't reached this device yet.
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    expect(tidyShares(db, T3, LOCAL)).toBe(0)
    // Copies removed before the count was written (the count is for copies added since).
    const e = addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 1 }, T1)
    db.prepare('UPDATE collection_entries SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
      T1.toISOString(),
      T1.toISOString(),
      e.id
    )
    expect(tidyShares(db, T3, LOCAL)).toBe(0)
    // A count for a folder this device has never held.
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 2 }, T2)
    db.prepare(
      `INSERT INTO folder_items (owner_id, folder_uid, pkey, image_id, game, quantity, updated_at)
       VALUES (0, 'elsewhere', ?, ?, 'ygo', 1, ?)`
    ).run(p.pkey, p.imageId, T2.toISOString())
    expect(tidyShares(db, T3, LOCAL)).toBe(0)
    expect(liveItems()).toBe(2)
  })

  it('tidies the counts of a folder held here as a tombstone', () => {
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    // As another device's folder removal arrives: the folder's tombstone, not yet its counts'.
    db.prepare('UPDATE folders SET deleted_at = ?, updated_at = ? WHERE uid = ?').run(
      T3.toISOString(),
      T3.toISOString(),
      dad
    )
    expect(tidyShares(db, T3, LOCAL)).toBe(1)
    expect(liveItems()).toBe(0)
  })

  const secondPrinting = (): P =>
    db
      .prepare(
        `SELECT p.id, p.pkey,
           (SELECT i.image_id FROM card_images i WHERE i.card_id = p.card_id ORDER BY i.sort_order LIMIT 1) AS imageId
         FROM card_printings p WHERE p.game = 'ygo' AND p.pkey IS NOT NULL AND p.card_id <> (SELECT card_id FROM card_printings WHERE id = ?)
         ORDER BY p.id LIMIT 1`
      )
      .get(p.id) as P
  const liveItems = (): number =>
    (
      db.prepare('SELECT COUNT(*) AS n FROM folder_items WHERE deleted_at IS NULL').get() as {
        n: number
      }
    ).n

  it('lowering with no folder in view takes from Unfiled first, then folders', () => {
    const e = addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    updateEntry(db, e.id, { quantity: 2 }, T3, LOCAL)
    expect([eff(dad), unfiled(2)]).toEqual([2, 0])
    updateEntry(db, e.id, { quantity: 1 }, T3, LOCAL)
    expect([eff(dad), unfiled(1)]).toEqual([1, 0])
  })

  it('lowering in a folder view takes from that folder first', () => {
    const e = addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    updateEntry(db, e.id, { quantity: 2, folderUid: dad }, T3, LOCAL)
    expect([eff(dad), unfiled(2)]).toEqual([1, 1])
  })

  it('raising in a folder view files the new copies there', () => {
    const e = addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    updateEntry(db, e.id, { quantity: 4, folderUid: dad }, T3, LOCAL)
    expect([eff(dad), unfiled(4)]).toEqual([3, 1])
  })

  it('changing the printing carries the counts, and a merge adds onto the target', () => {
    const q = secondPrinting()
    const e = addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 2 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    updateEntry(db, e.id, { printingId: q.id, imageId: q.imageId }, T3, LOCAL)
    const at = (x: P): number =>
      effectiveShares(db, LOCAL)
        .get(`${x.pkey}|${x.imageId}`)
        ?.find((s) => s.folderUid === dad)?.quantity ?? 0
    expect([at(p), at(q)]).toEqual([0, 2])
    // Merge: an entry of p (Dad 1 of 2) moves onto q's entry (Dad 2 of 2).
    const e2 = addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 2 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 1, T2, LOCAL)
    updateEntry(db, e2.id, { printingId: q.id, imageId: q.imageId }, T3, LOCAL)
    expect([at(p), at(q)]).toEqual([0, 3])
  })

  it('removing an entry or the last copy drops its counts', () => {
    const e = addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    removeEntry(db, e.id, T3, LOCAL)
    expect(liveItems()).toBe(0)
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 1 }, T3)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 1, T3, LOCAL)
    const set = db
      .prepare('SELECT set_name, language FROM card_printings WHERE id = ?')
      .get(p.id) as {
      set_name: string
      language: 'en'
    }
    adjustPrinting(db, set.set_name, set.language, p.id, -1, T3, LOCAL)
    expect(liveItems()).toBe(0)
    expect(db.prepare('SELECT COUNT(*) AS n FROM collection_entries').get()).toEqual({ n: 0 })
  })

  it('summarises a folder with its slabs, and Unfiled', () => {
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    const slab = saveGraded(db, { printingId: p.id, company: 'PSA', grade: '10', value: 40 }, T2)
    db.prepare('UPDATE graded_copies SET folder_uid = ? WHERE uid = ?').run(dad, slab)
    expect(folderSummary(db, dad, LOCAL)).toEqual({
      totalCards: 2,
      uniqueCards: 1,
      totalValue: 10,
      slabs: 1,
      slabValue: 40
    })
    expect(folderSummary(db, UNFILED, LOCAL)).toEqual({
      totalCards: 1,
      uniqueCards: 1,
      totalValue: 5,
      slabs: 0,
      slabValue: 0
    })
  })

  it('files copies on add, in the add itself, and a gone folder files to Unfiled', () => {
    const add = { printingId: p.id, imageId: p.imageId, quantity: 1, folderUid: dad }
    addEntry(db, add, T1)
    const e = addEntry(db, add, T2)
    expect([e.quantity, eff(dad)]).toEqual([2, 2])
    const gone = addEntry(db, { ...add, folderUid: 'no-such-folder' }, T3)
    expect([gone.quantity, eff(dad), unfiled(3)]).toEqual([3, 2, 1])
    removeFolder(db, mom, T3, LOCAL)
    const dead = addEntry(db, { ...add, folderUid: mom }, T3)
    expect([dead.quantity, unfiled(4)]).toEqual([4, 2])
  })

  it('a repeated named add through the handler files once', async () => {
    const handlers = createDataHandlers({
      db,
      onEdit: () => undefined,
      availableGames: () => ['ygo'],
      onGameChanged: () => undefined
    })
    const input = {
      printingId: p.id,
      imageId: p.imageId,
      quantity: 1,
      folderUid: dad,
      requestId: 'r1'
    }
    await handlers['collection:add'](input)
    const again = (await handlers['collection:add'](input)) as { quantity: number }
    expect([again.quantity, eff(dad)]).toEqual([1, 1])
  })

  it('raising a quantity with a gone folder keeps the quantity and files to Unfiled', () => {
    const e = addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 1 }, T1)
    const up = updateEntry(db, e.id, { quantity: 3, folderUid: 'no-such-folder' }, T2, LOCAL)
    expect([up.quantity, eff(dad), unfiled(3)]).toEqual([3, 0, 3])
    removeFolder(db, mom, T3, LOCAL)
    expect(updateEntry(db, e.id, { quantity: 4, folderUid: mom }, T3, LOCAL).quantity).toBe(4)
  })

  // An old client lowers 3 copies (Dad 2, Mom 1) to 1 without touching the stored counts.
  const oldClientLowersTo = (n: number): void => {
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    addToFolder(db, p.pkey, p.imageId, 'ygo', mom, 1, T2, LOCAL)
    db.prepare('UPDATE collection_entries SET quantity = ?').run(n)
  }

  it('a new copy filed after an old client lowered the quantity lands where it was filed', () => {
    oldClientLowersTo(1)
    expect([eff(dad), eff(mom)]).toEqual([1, 0])
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 1, folderUid: mom }, T3)
    expect([eff(dad), eff(mom), unfiled(2)]).toEqual([1, 1, 0])
  })

  it('an Unfiled add after an old client lowered the quantity stays Unfiled', () => {
    oldClientLowersTo(1)
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 1 }, T3)
    expect([eff(dad), eff(mom), unfiled(2)]).toEqual([1, 0, 1])
  })

  it('a raise in a folder view files there even with stale counts elsewhere', () => {
    oldClientLowersTo(2)
    expect([eff(dad), eff(mom)]).toEqual([2, 0])
    const id = (db.prepare('SELECT id FROM collection_entries').get() as { id: number }).id
    updateEntry(db, id, { quantity: 3, folderUid: dad }, T3, LOCAL)
    expect([eff(dad), eff(mom), unfiled(3)]).toEqual([3, 0, 0])
  })

  it('a printing and quantity change in one edit in a folder view keeps the counts consistent', () => {
    const q = secondPrinting()
    const e = addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    // Lowering 3 → 2 in Dad's view takes from Dad, as it does without a printing change.
    updateEntry(db, e.id, { printingId: q.id, imageId: q.imageId, quantity: 2, folderUid: dad }, T3)
    const at = (x: P, uid: string): number =>
      effectiveShares(db, LOCAL)
        .get(`${x.pkey}|${x.imageId}`)
        ?.find((s) => s.folderUid === uid)?.quantity ?? 0
    expect([at(p, dad), at(q, dad)]).toEqual([0, 1])
    expect(listEntries(db, { ...ALL, folder: UNFILED }, LOCAL).map((r) => r.quantity)).toEqual([1])
    expect(liveItems()).toBe(1)
  })

  it("lists one folder or Unfiled with that folder's counts, sorted by them", () => {
    const q = secondPrinting()
    db.prepare('UPDATE card_printings SET market_price = 1 WHERE id = ?').run(q.id)
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 3 }, T1)
    addEntry(db, { printingId: q.id, imageId: q.imageId, quantity: 2 }, T1)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 2, T2, LOCAL)
    const all = listEntries(db, ALL, LOCAL)
    expect(all.map((e) => e.quantity).sort()).toEqual([2, 3])
    const inDad = listEntries(db, { ...ALL, folder: dad }, LOCAL)
    expect(inDad.map((e) => [e.printing.id, e.quantity, e.totalValue])).toEqual([[p.id, 2, 10]])
    const rest = listEntries(db, { ...ALL, folder: UNFILED, sort: 'quantity', dir: 'desc' }, LOCAL)
    expect(rest.map((e) => [e.printing.id, e.quantity])).toEqual([
      [q.id, 2],
      [p.id, 1]
    ])
    expect(listEntries(db, { ...ALL, folder: mom }, LOCAL)).toEqual([])
  })

  it('files a slab and lists it by folder', () => {
    const uid = saveGraded(
      db,
      { printingId: p.id, company: 'PSA', grade: '10', folderUid: dad },
      T1,
      LOCAL
    )
    const other = saveGraded(db, { printingId: p.id, company: 'PSA', grade: '9' }, T1, LOCAL)
    expect(listGraded(db, LOCAL, { folder: dad }).map((s) => s.uid)).toEqual([uid])
    expect(listGraded(db, LOCAL, { folder: UNFILED }).map((s) => s.uid)).toEqual([other])
    // Editing without a folder leaves it filed; a gone folder files to Unfiled.
    saveGraded(db, { uid, printingId: p.id, company: 'PSA', grade: '10' }, T2, LOCAL)
    expect(listGraded(db, LOCAL).find((s) => s.uid === uid)?.folderUid).toBe(dad)
    saveGraded(
      db,
      { uid, printingId: p.id, company: 'PSA', grade: '10', folderUid: null },
      T2,
      LOCAL
    )
    expect(listGraded(db, LOCAL).find((s) => s.uid === uid)?.folderUid).toBeNull()
  })
})
