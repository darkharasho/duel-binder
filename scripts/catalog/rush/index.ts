import type Database from 'better-sqlite3'
import {
  parseRushPage,
  rushSkipReason,
  type RushSkipReason
} from '../../../src/main/yugipedia/rush'
import type { YugipediaClient } from '../../../src/main/yugipedia/client'
import { pricedShareProblems, type SetStat } from '../priceShare'
import { openRushCache, type RushCache } from './cache'
import { rushRows, type RushSource } from './rows'
import { writeRush, type RushReport } from './write'

const CATEGORY = 'Category:Rush Duel cards'
const galleryTitle = (title: string): string => `Card Gallery:${title}`

const RUSH_SUFFIX = ' (Rush Duel)'

/**
 * The gallery titles a card page may use, first choice first. A "<name> (Rush Duel)" page, the
 * Rush print of an OCG card, almost always keeps its scans in a `type=rush` block of the OCG
 * card's gallery (`Card Gallery:<name>`); a few have a gallery of their own, which wins.
 */
const galleryTitles = (title: string): string[] =>
  title.endsWith(RUSH_SUFFIX)
    ? [galleryTitle(title), galleryTitle(title.slice(0, -RUSH_SUFFIX.length))]
    : [galleryTitle(title)]

/** The RUSH_LIMIT env (a positive whole number), or null when unset or not one. */
function rushLimit(): number | null {
  const n = Number(process.env['RUSH_LIMIT'])
  return Number.isInteger(n) && n > 0 ? n : null
}

export interface RushStepOpts {
  /** The job-local source cache (catalog-work/rush-src.sqlite). */
  cachePath: string
  log: (l: string) => void
  client: Pick<
    YugipediaClient,
    | 'listCategoryPages'
    | 'fetchPages'
    | 'listPageImages'
    | 'filePageIds'
    | 'pageRevisions'
    | 'rushSetDates'
  >
  now?: () => Date
}

export interface RushStepResult {
  report: RushReport | null
  error: string | null
  problems: string[]
  /** Category members left out because they are list pages, not cards (not a problem). */
  notCards?: number
  /** Card pages read and left out, by reason (Duel Markers, announced cards; not a problem). */
  skipped?: Partial<Record<RushSkipReason, number>>
}

/**
 * The nightly job's Rush Duel step: the cards of Yugipedia's `Category:Rush Duel cards` and their
 * Japanese galleries, as rush rows. A night costs the category listing plus one revisions call per
 * 50 titles; only a card whose page or gallery revision moved (or that the work database lacks) is
 * read again. A card whose page left the category is removed. Any throw is returned as `error`: the
 * revisions are stored only after the write commits, so a failed night reads the same pages again.
 */
export async function runRushStep(
  work: Database.Database,
  o: RushStepOpts
): Promise<RushStepResult> {
  const problems: string[] = []
  let opened: RushCache | undefined
  let notCards = 0
  const skipped: Partial<Record<RushSkipReason, number>> = {}
  try {
    // Inside the try: a corrupt or locked cache file is tonight's error, not a failed job.
    const cache = (opened = openRushCache(o.cachePath))
    const date = o.now?.() ?? new Date()

    const members = await o.client.listCategoryPages(CATEGORY)
    if (members.length === 0) throw new Error(`${CATEGORY} listed no pages`)
    // The category also holds index pages ("List of Rush Duel cards by ..."): not cards, not problems.
    // (The client lists the main namespace only.)
    const listed = members.filter((p) => !p.title.startsWith('List of '))
    notCards = members.length - listed.length
    if (notCards > 0) o.log(`Rush: ${notCards} category page(s) left out as not cards (lists)`)
    const inCategory = new Set(listed.map((p) => p.pageId))

    const revs = await o.client.pageRevisions(
      listed.flatMap((p) => [p.title, ...galleryTitles(p.title)])
    )
    // Each card's gallery: the first that exists, else its own title (no page, revision 0).
    const gallery = new Map(
      listed.map((p) => {
        const titles = galleryTitles(p.title)
        return [p.title, titles.find((t) => revs.has(t)) ?? titles[0]] as const
      })
    )
    const galleryOf = (title: string): string => gallery.get(title)!
    const stored = cache.allRevs()
    const have = new Set(
      (work.prepare('SELECT page_id FROM rush_cards').pluck().all() as number[]).filter((id) =>
        inCategory.has(id)
      )
    )
    // A gallery page that doesn't exist has no revision: it counts as 0 rather than as unread.
    const newRevs = new Map<string, number>()
    const unread = listed.filter((p) => {
      const card = revs.get(p.title)
      const gallery = revs.get(galleryOf(p.title)) ?? 0
      if (card === undefined) {
        problems.push(`Rush page "${p.title}" has no revision`)
        return false
      }
      newRevs.set(p.title, card)
      newRevs.set(galleryOf(p.title), gallery)
      return (
        !have.has(p.pageId) ||
        stored.get(p.title) !== card ||
        stored.get(galleryOf(p.title)) !== gallery
      )
    })

    // RUSH_LIMIT (dry runs only; unset = no cap) caps how many card pages are read. The pages
    // left unread keep no stored revision, so a later uncapped night reads them.
    const limit = rushLimit()
    const changed = limit === null ? unread : unread.slice(0, limit)
    for (const p of unread.slice(changed.length)) {
      newRevs.delete(p.title)
      newRevs.delete(galleryOf(p.title))
    }

    const sources: RushSource[] = []
    if (changed.length > 0) {
      const texts = await o.client.fetchPages(changed.map((p) => p.title))
      const galleries = await o.client.listPageImages(changed.map((p) => galleryOf(p.title)))
      const pages = new Map(
        changed.map((p) => {
          const text = texts.get(p.title)
          return [p.title, text === undefined ? null : parseRushPage(text)] as const
        })
      )
      // A card's files: its gallery's, plus the scan its own page shows (often the only one a
      // card with no gallery has).
      const cardFiles = (title: string): string[] => {
        const own = pages.get(title)?.image
        const files = galleries.get(galleryOf(title)) ?? []
        return own && !files.includes(own) ? [...files, own] : files
      }
      const files = new Set(changed.flatMap((p) => cardFiles(p.title)))
      const ids = await o.client.filePageIds([...files])
      for (const p of changed) {
        const text = texts.get(p.title)
        const page = pages.get(p.title) ?? null
        const skip = page || text === undefined ? null : rushSkipReason(text)
        if (skip) {
          // Not in the catalog (yet), and nothing to fix: its page is read again each night (it
          // has no row) and joins the catalog once Yugipedia lists a Japanese printing.
          skipped[skip] = (skipped[skip] ?? 0) + 1
          o.log(`Rush: left out "${p.title}" (${skip})`)
          continue
        }
        if (!page) {
          problems.push(`Rush page "${p.title}" is not a readable Rush Duel card`)
          // Not stored, so it is read again tomorrow (and stays a problem) until the page is fixed.
          newRevs.delete(p.title)
          newRevs.delete(galleryOf(p.title))
          continue
        }
        const galleryFiles = cardFiles(p.title)
        sources.push({
          pageId: p.pageId,
          title: p.title,
          page,
          galleryFiles,
          filePageIds: new Map(
            galleryFiles.flatMap((f) => (ids.has(f) ? [[f, ids.get(f)!] as const] : []))
          )
        })
      }
    }

    const left = Object.entries(skipped).map(([why, n]) => `${n} ${why}`)
    if (left.length > 0) o.log(`Rush: card pages left out: ${left.join(', ')}`)

    const rows = rushRows(sources)
    const changedIds = new Set(rows.cards.map((c) => c.id))
    // Cards the database has whose page is no longer in the category.
    const gone = work.prepare('SELECT card_id, page_id FROM rush_cards').all() as {
      card_id: number
      page_id: number
    }[]
    const departed = gone.filter((r) => !inCategory.has(r.page_id))
    for (const r of departed) changedIds.add(r.card_id)
    const report = writeRush(work, rows, changedIds, { nowIso: date.toISOString() })

    // Release dates, for "newest first" (the price sweep, the Sets list). One query a night; a
    // failure keeps yesterday's dates.
    try {
      const dates = await o.client.rushSetDates()
      const setDate = work.prepare(
        "UPDATE sets SET tcg_date = ? WHERE game = 'rush' AND language = 'ja' AND set_name = ? AND tcg_date IS NOT ?"
      )
      const names = work
        .prepare("SELECT set_name FROM sets WHERE game = 'rush' AND language = 'ja'")
        .pluck()
        .all() as string[]
      work.transaction(() => {
        for (const name of names) {
          const d = dates.get(name) ?? null
          if (d !== null) setDate.run(d, name, d)
        }
      })()
    } catch (e) {
      problems.push(`Rush set release dates not read: ${e instanceof Error ? e.message : String(e)}`)
    }

    // The rows are committed by now: a failure from here on is a problem, not a skipped night.
    try {
      cache.putRevs(newRevs)
      const leftTitles = [...stored.keys()].filter((t) => !newRevs.has(t))
      cache.deleteRevs(leftTitles)
      const old = new Map<string, SetStat>()
      for (const s of report.perSet) {
        const prev = cache.getSetStats(s.setCode)
        if (prev) old.set(s.setCode, prev)
      }
      const now = report.perSet.map((s) => ({ ...s, priced: 0 }))
      problems.push(...pricedShareProblems(old, now))
      for (const s of now) cache.putSetStats(s)
    } catch (e) {
      problems.push(`Rush source cache not saved: ${e instanceof Error ? e.message : String(e)}`)
    }
    return { report, error: null, problems, notCards, skipped }
  } catch (e) {
    return {
      report: null,
      error: e instanceof Error ? e.message : String(e),
      problems,
      notCards,
      skipped
    }
  } finally {
    opened?.close()
  }
}

/** The step's summary line, then every skipped card or image. */
export function logRush(r: RushReport, log: (line: string) => void): void {
  log(
    `Rush: ${r.cards} cards read, ${r.printings} printings (${r.ownArt} with their own scan, ${r.proofArt} with a proof, ${r.noArt} without), ${r.perSet.length} sets, ${r.skipped.length} skipped`
  )
  for (const s of r.skipped) log(`Rush skipped: ${s}`)
}
