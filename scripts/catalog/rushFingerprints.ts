import Database from 'better-sqlite3'
import { RUSH_ID_MIN } from '../../src/shared/games/ids'
import { rushPrintingImageId } from '../../src/shared/games/rush'
import { HASH_WORDS, hamming } from '../../src/shared/scan/fingerprint'
import { encodeFingerprints } from '../../src/shared/scan/fingerprintFile'
import { encodeFingerprintRefs } from '../../src/shared/scan/fingerprintRefs'
import { scanProfile } from '../../src/shared/scan/profiles'
import { RUSH_SAME_ART } from '../../src/shared/scan/thresholds'
import { hashImage, type FingerprintOptions, type FingerprintResult } from './fingerprints'

/**
 * New Rush hashes a run: about 6.2k scans would ask Yugipedia for every one in one night, so the
 * first file fills over about three (the cache keeps each night's work).
 */
export const RUSH_FINGERPRINT_BUDGET = 2000
/** Bump when Rush's art crop (RUSH_PROFILE's art box) changes: every image is hashed again. */
export const RUSH_HASH_VERSION = '1'
const COMMIT_EVERY = 200
/**
 * Failed images in a row before a run stops: Yugipedia refusing us (429s, an outage) is left alone
 * until the next night rather than asked for every image left in the budget.
 */
export const RUSH_MAX_FAILURES_IN_A_ROW = 10
/** The longest one image download may take before it counts as failed. */
export const RUSH_IMAGE_TIMEOUT_MS = 30_000

/**
 * The images the Rush file holds: each printing's own scan or its code's proof, as the catalog
 * writes them to card_images (never borrowed art, which has no row there), leaving out any whose
 * page no longer shows them. Highest id first: Yugipedia's file page ids grow with upload time,
 * so the newest sets' scans come first.
 */
export function rushFingerprintTargets(work: Database.Database): number[] {
  return work
    .prepare(
      `SELECT i.image_id FROM card_images i JOIN rush_images r ON r.image_id = i.image_id
       WHERE i.game = 'rush' AND i.missing_from_api = 0 ORDER BY i.image_id DESC`
    )
    .pluck()
    .all() as number[]
}

/**
 * Rush's file: one record per image, hashed from its Yugipedia scan cut to RUSH_PROFILE's art box.
 * Image URLs are asked for only for images not yet hashed, at most `budget` (RUSH_FINGERPRINT_BUDGET)
 * a run, and each image is downloaded one at a time, as Yu-Gi-Oh!'s printing scans are. A hashed
 * image isn't asked for again (a new scan comes with a new file page, so a new id); a failed image
 * is left for the next run, and RUSH_MAX_FAILURES_IN_A_ROW failures in a row end the run there.
 */
export async function buildRushFingerprints(
  opts: FingerprintOptions,
  fetchFn: typeof fetch,
  log: (s: string) => void
): Promise<FingerprintResult> {
  if (!opts.rushArt) throw new Error('Rush fingerprints need rushArt')
  const profile = scanProfile('rush')
  const budget = opts.budget ?? RUSH_FINGERPRINT_BUDGET
  const targets = rushFingerprintTargets(opts.work)
  const cache = new Database(opts.cachePath)
  try {
    cache.exec('CREATE TABLE IF NOT EXISTS fp (image_id INTEGER PRIMARY KEY, hash BLOB NOT NULL)')
    cache.exec('CREATE TABLE IF NOT EXISTS src (image_id INTEGER PRIMARY KEY, url TEXT NOT NULL)')
    cache.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    cache.prepare('DELETE FROM fp WHERE length(hash) != ?').run(HASH_WORDS * 4)
    const version = cache.prepare("SELECT value FROM meta WHERE key = 'hash_version'").pluck().get()
    if (version !== RUSH_HASH_VERSION) {
      cache.transaction(() => {
        cache.exec('DELETE FROM fp; DELETE FROM src')
        cache
          .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('hash_version', ?)")
          .run(RUSH_HASH_VERSION)
      })()
    }
    const cached = new Set(
      cache.prepare('SELECT image_id FROM fp JOIN src USING (image_id)').pluck().all() as number[]
    )
    const missing = targets.filter((id) => !cached.has(id))
    const todo = missing.slice(0, budget)
    const urls =
      todo.length > 0
        ? await opts.rushArt.imageUrlsByPageId(todo.map((id) => id - RUSH_ID_MIN))
        : new Map<number, string>()

    const insert = cache.prepare('INSERT OR REPLACE INTO fp (image_id, hash) VALUES (?, ?)')
    const putSrc = cache.prepare('INSERT OR REPLACE INTO src (image_id, url) VALUES (?, ?)')
    let fetched = 0
    let failed = 0
    let pending = 0
    let inARow = 0
    cache.exec('BEGIN')
    try {
      // One at a time: Yugipedia is a wiki, not a CDN.
      for (const id of todo) {
        if (inARow >= RUSH_MAX_FAILURES_IN_A_ROW) break
        try {
          const url = urls.get(id - RUSH_ID_MIN)
          if (!url) throw new Error('no image URL')
          const hash = await hashImage(fetchFn, url, '', profile)
          insert.run(id, Buffer.from(hash.buffer, hash.byteOffset, hash.byteLength))
          putSrc.run(id, url)
          fetched++
          inARow = 0
          if (++pending >= COMMIT_EVERY) {
            cache.exec('COMMIT; BEGIN')
            pending = 0
          }
        } catch (e) {
          failed++
          inARow++
          log(`Fingerprint for image ${id} failed: ${e instanceof Error ? e.message : e}`)
        }
      }
    } finally {
      cache.exec('COMMIT')
    }
    // Every image not hashed yet: past the budget, failed, or not reached after a stop.
    const left = missing.length - fetched
    if (inARow >= RUSH_MAX_FAILURES_IN_A_ROW)
      log(`Rush fingerprints: ${inARow} failures in a row; stopped, ${left} left for the next runs`)
    else if (left > 0) log(`Rush fingerprints: ${left} images left for the next runs`)

    const wanted = new Set(targets)
    const hashes = new Map<number, Uint32Array>()
    for (const row of cache
      .prepare('SELECT image_id, hash FROM fp JOIN src USING (image_id) ORDER BY image_id')
      .all() as { image_id: number; hash: Buffer }[]) {
      if (!wanted.has(row.image_id)) continue
      // Copy: a Buffer's bytes may sit at an unaligned offset in a shared pool.
      hashes.set(row.image_id, new Uint32Array(new Uint8Array(row.hash).buffer))
    }
    const art = rushSameArt(opts.work, hashes, RUSH_SAME_ART)
    log(
      `Rush same-code rarities: ${art.same} same art, ${art.different} different art, ${art.noScan} without a scan`
    )
    const entries = [...hashes].map(([imageId, hash]) => ({ imageId, hash }))
    return {
      bytes: encodeFingerprints(entries),
      refs: encodeFingerprintRefs([]),
      fetched,
      failed,
      count: entries.length,
      references: { count: 0, fetched: 0, failed: 0 }
    }
  } finally {
    cache.close()
  }
}

/**
 * How the rarities of one card's code compare by art, over every code a card prints in two or more
 * rarities: `same` when every pair of their images is within `within` (or they share one image, a
 * proof), `different` when some pair is farther apart (an Over Rush Rare beside a Super Rare, say),
 * `noScan` when a rarity has no hashed image. The scanner's rarity rule leans on these counts.
 */
export function rushSameArt(
  work: Database.Database,
  hashes: Map<number, Uint32Array>,
  within: number
): { same: number; different: number; noScan: number } {
  const rows = work
    .prepare(
      `SELECT card_id, set_code, set_rarity, set_rarity_code FROM card_printings
       WHERE game = 'rush' AND contributed = 0 ORDER BY card_id, set_code`
    )
    .all() as { card_id: number; set_code: string; set_rarity: string; set_rarity_code: string | null }[]
  const groups = new Map<string, { rarities: Set<string>; images: (number | null)[] }>()
  for (const r of rows) {
    const key = `${r.card_id} ${r.set_code}`
    const g = groups.get(key) ?? { rarities: new Set<string>(), images: [] }
    groups.set(key, g)
    if (g.rarities.has(r.set_rarity)) continue
    g.rarities.add(r.set_rarity)
    g.images.push(r.set_rarity_code ? rushPrintingImageId(r.set_rarity_code) : null)
  }
  const out = { same: 0, different: 0, noScan: 0 }
  for (const g of groups.values()) {
    if (g.rarities.size < 2) continue
    const found = g.images.map((id) => (id === null ? undefined : hashes.get(id)))
    if (found.some((h) => h === undefined)) {
      out.noScan++
      continue
    }
    const list = found as Uint32Array[]
    const far = list.some((a, i) => list.slice(i + 1).some((b) => hamming(a, 0, b, 0) > within))
    if (far) out.different++
    else out.same++
  }
  return out
}
