import { migrate } from '../../src/main/db/database'
import { rushId } from '../../src/shared/games'
import { seedRush } from '../fixtures/rush'
import { databaseAt } from './helpers'

const OLD = '2026-12-14T03:07:42.020Z'

describe('migration V55 (Rush entries take their printing’s own art)', () => {
  it("moves an entry saved with the other rarity's picture onto its printing's, and marks it to sync", () => {
    const db = databaseAt(54)
    const { printingIds, imageIds } = seedRush(db)
    const [rr, orr, scr] = printingIds
    const [rrArt, orrArt] = imageIds
    const code = db.prepare('UPDATE card_printings SET set_rarity_code = ? WHERE id = ?')
    code.run('RR:2001', rr)
    code.run('ORR:2002', orr)
    code.run('ScR', scr) // no art of its own
    const entry = db.prepare(
      `INSERT INTO collection_entries (uid, owner_id, printing_id, image_id, quantity, created_at,
         updated_at, deleted_at, dirty)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, 0)`
    )
    entry.run('wrong', 0, orr, rrArt, OLD, OLD, null)
    entry.run('right', 0, rr, rrArt, OLD, OLD, null)
    entry.run('no-art', 0, scr, rrArt, OLD, OLD, null)
    entry.run('gone', 0, orr, rrArt, OLD, OLD, OLD)
    // Another account already holds the ORR with its own art; this one's is moved all the same.
    entry.run('other-owner', 7, orr, orrArt, OLD, OLD, null)
    entry.run('other-owner-wrong', 7, rr, orrArt, OLD, OLD, null)
    // The same account holding both: moving would clash with the live unique index, so it stays.
    entry.run('clash-held', 3, orr, orrArt, OLD, OLD, null)
    entry.run('clash', 3, orr, rrArt, OLD, OLD, null)

    migrate(db)

    expect(db.pragma('user_version', { simple: true })).toBe(55)
    const rows = Object.fromEntries(
      (
        db.prepare('SELECT uid, image_id, dirty, updated_at FROM collection_entries').all() as {
          uid: string
          image_id: number
          dirty: number
          updated_at: string
        }[]
      ).map((r) => [r.uid, r])
    )
    expect(rows.wrong).toMatchObject({ image_id: orrArt, dirty: 1 })
    expect(rows.wrong.updated_at > OLD).toBe(true)
    expect(rows['other-owner-wrong']).toMatchObject({ image_id: rrArt, dirty: 1 })
    for (const uid of ['right', 'no-art', 'gone', 'other-owner', 'clash-held', 'clash'])
      expect(rows[uid]).toMatchObject({ dirty: 0, updated_at: OLD })
    expect(rows.clash.image_id).toBe(rrArt)
    expect(rushId(2002)).toBe(orrArt)
    db.close()
  })
})
