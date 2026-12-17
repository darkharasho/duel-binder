import { expect, it } from 'vitest'
import { addEntry, removeEntry, updateEntry } from '../../src/main/repo/collection'
import {
  addToFolder,
  effectiveShares,
  removeFolder,
  saveFolder,
  tidyShares
} from '../../src/main/repo/folders'
import { saveGraded } from '../../src/main/repo/graded'
import { userScope } from '../../workers/portal/src/scope'
import { addUser, seededServerDb } from './helpers'

const NOW = new Date('2026-12-17T12:00:00.000Z')

it('removes and tidies a folder of several printings and slabs under unique seqs', async () => {
  const db = await seededServerDb()
  const me = userScope(addUser(db, '1', 'me'), 'ygo')
  const ps = db
    .prepare(
      `SELECT p.id, p.pkey, (SELECT i.image_id FROM card_images i WHERE i.card_id = p.card_id ORDER BY i.sort_order LIMIT 1) AS imageId
       FROM card_printings p WHERE p.game = 'ygo' AND p.pkey IS NOT NULL GROUP BY p.card_id ORDER BY p.card_id LIMIT 2`
    )
    .all() as { id: number; pkey: string; imageId: number }[]
  const dad = saveFolder(db, { game: 'ygo', name: 'Dad' }, NOW, me).uid
  const slabs: string[] = []
  for (const p of ps) {
    addEntry(db, { printingId: p.id, imageId: p.imageId, quantity: 2 }, NOW, me)
    addToFolder(db, p.pkey, p.imageId, 'ygo', dad, 1, NOW, me)
    const uid = saveGraded(db, { printingId: p.id, company: 'PSA', grade: '10' }, NOW, me)
    db.prepare('UPDATE graded_copies SET folder_uid = ? WHERE uid = ?').run(dad, uid)
    slabs.push(uid)
  }
  expect(effectiveShares(db, me).size).toBe(2)
  removeFolder(db, dad, NOW, me)
  expect(effectiveShares(db, me).size).toBe(0)
  const left = db.prepare('SELECT COUNT(*) AS n FROM graded_copies WHERE folder_uid IS NOT NULL').get() as { n: number }
  expect(left.n).toBe(0)

  // Tidy: two stored counts whose entries are gone.
  const mom = saveFolder(db, { game: 'ygo', name: 'Mom' }, NOW, me).uid
  for (const p of ps) addToFolder(db, p.pkey, p.imageId, 'ygo', mom, 1, NOW, me)
  db.prepare('UPDATE collection_entries SET deleted_at = ?').run(NOW.toISOString())
  expect(tidyShares(db, NOW, me)).toBe(2)
})

it('trims, rekeys and removes counts across several folders under unique seqs', async () => {
  const db = await seededServerDb()
  const me = userScope(addUser(db, '1', 'me'), 'ygo')
  const [a, b] = db
    .prepare(
      `SELECT p.id, p.pkey, (SELECT i.image_id FROM card_images i WHERE i.card_id = p.card_id ORDER BY i.sort_order LIMIT 1) AS imageId
       FROM card_printings p WHERE p.game = 'ygo' AND p.pkey IS NOT NULL GROUP BY p.card_id ORDER BY p.card_id LIMIT 2`
    )
    .all() as { id: number; pkey: string; imageId: number }[]
  const dad = saveFolder(db, { game: 'ygo', name: 'Dad' }, NOW, me).uid
  const mom = saveFolder(db, { game: 'ygo', name: 'Mom' }, NOW, me).uid
  const e = addEntry(db, { printingId: a.id, imageId: a.imageId, quantity: 4 }, NOW, me)
  addToFolder(db, a.pkey, a.imageId, 'ygo', dad, 2, NOW, me)
  addToFolder(db, a.pkey, a.imageId, 'ygo', mom, 2, NOW, me)
  updateEntry(db, e.id, { quantity: 1 }, NOW, me)
  expect(effectiveShares(db, me).get(`${a.pkey}|${a.imageId}`)).toEqual([{ folderUid: dad, quantity: 1 }])
  updateEntry(db, e.id, { printingId: b.id, imageId: b.imageId }, NOW, me)
  expect([...effectiveShares(db, me).keys()]).toEqual([`${b.pkey}|${b.imageId}`])
  removeEntry(db, e.id, NOW, me)
  expect(effectiveShares(db, me).size).toBe(0)
})
