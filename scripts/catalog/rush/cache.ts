import Database from 'better-sqlite3'
import type { SetStat } from '../priceShare'

export interface RushCache {
  /** Every stored page revision by title (card pages and `Card Gallery:` pages). */
  allRevs(): Map<string, number>
  putRevs(revs: Map<string, number>): void
  deleteRevs(titles: string[]): void
  getSetStats(setCode: string): SetStat | null
  putSetStats(row: SetStat): void
  close(): void
}

/**
 * How the step reads pages. Raise it when a change reads more from a page or gallery than the
 * stored revisions were read with: a cache from another reader forgets its page revisions (once),
 * so the next night reads every page again. 1: a Rush print's art from the original card's
 * gallery, and the card page's own scan.
 */
export const RUSH_READER = 1

/**
 * The job-local source cache (catalog-work/rush-src.sqlite): the revision of each Yugipedia page last
 * read, so a night re-reads only the pages that changed, and last night's printings per set.
 */
export function openRushCache(path: string): RushCache {
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.exec(
    `CREATE TABLE IF NOT EXISTS page_revs (title TEXT PRIMARY KEY, rev INTEGER NOT NULL);
     CREATE TABLE IF NOT EXISTS set_stats (set_code TEXT PRIMARY KEY, printings INTEGER NOT NULL, priced INTEGER NOT NULL)`
  )
  // The night's per-set counts stay: they don't depend on how pages are read.
  if (db.pragma('user_version', { simple: true }) !== RUSH_READER) {
    db.transaction(() => {
      db.exec('DELETE FROM page_revs')
      db.pragma(`user_version = ${RUSH_READER}`)
    })()
  }
  const all = db.prepare('SELECT title, rev FROM page_revs')
  const put = db.prepare(
    'INSERT INTO page_revs (title, rev) VALUES (?, ?) ON CONFLICT(title) DO UPDATE SET rev = excluded.rev'
  )
  const del = db.prepare('DELETE FROM page_revs WHERE title = ?')
  const sel = db.prepare('SELECT set_code, printings, priced FROM set_stats WHERE set_code = ?')
  const ins = db.prepare(
    'INSERT INTO set_stats (set_code, printings, priced) VALUES (?, ?, ?) ON CONFLICT(set_code) DO UPDATE SET printings = excluded.printings, priced = excluded.priced'
  )
  return {
    allRevs() {
      return new Map((all.all() as { title: string; rev: number }[]).map((r) => [r.title, r.rev]))
    },
    putRevs(revs) {
      db.transaction(() => {
        for (const [title, rev] of revs) put.run(title, rev)
      })()
    },
    deleteRevs(titles) {
      db.transaction(() => {
        for (const t of titles) del.run(t)
      })()
    },
    getSetStats(code) {
      const r = sel.get(code) as { set_code: string; printings: number; priced: number } | undefined
      return r ? { setCode: r.set_code, printings: r.printings, priced: r.priced } : null
    },
    putSetStats(s) {
      ins.run(s.setCode, s.printings, s.priced)
    },
    close() {
      db.close()
    }
  }
}
