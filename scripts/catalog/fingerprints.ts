import Database from 'better-sqlite3'
import type { GameId } from '../../src/shared/games'
import { imageUrl, opBandaiArtUrl, opTcgArtUrl, scryfallArtUrl } from '../../src/shared/imageSources'
import { scanProfile, type ScanProfile } from '../../src/shared/scan/profiles'
import { HASH_WORDS, artHash, fingerprintSource, hamming } from '../../src/shared/scan/fingerprint'
import { encodeFingerprints } from '../../src/shared/scan/fingerprintFile'
import { upright } from '../../src/shared/upright'
import { encodeFingerprintRefs } from '../../src/shared/scan/fingerprintRefs'
import { isTokenId, TOKEN_ID_MIN } from '../../src/shared/games/ids'
import { lookRepresentative, type MagicLookRow } from '../../src/shared/scan/magicLook'
export { mtgLookKey, type MagicLookRow } from '../../src/shared/scan/magicLook'
import type { YugipediaClient } from '../../src/main/yugipedia/client'
import { buildRushFingerprints, RUSH_IMAGE_TIMEOUT_MS } from './rushFingerprints'
import {
  buildReferences,
  decodeImage,
  download,
  scanHash,
  type ReferenceOptions,
  type ReferenceResult
} from './references'

const DEFAULT_CONCURRENCY = 6
const OP_CONCURRENCY = 3
const COMMIT_EVERY = 200
/** Waits before each retry; an image is tried once plus once per entry. */
const RETRY_DELAYS_MS = [1000, 2000]
/**
 * Bump when the way an image is hashed changes; v2 hashes only the visible top of Pendulum art, v3
 * keeps Pendulum crops already cut to the visible window whole.
 */
const HASH_VERSION = '3'
/** Pokémon's own cache file has its own version: bump when the full-card crop changes. */
const PKM_HASH_VERSION = '1'
/** One Piece's, likewise: bump when its art crop (OP_PROFILE) changes. */
const OP_HASH_VERSION = '1'
/** Magic's, likewise: bump when its art crop (MTG_PROFILE) changes. */
const MTG_HASH_VERSION = '1'
/** Scryfall's image host is a CDN with no rate limit, but asked gently all the same. */
const MTG_CONCURRENCY = 4
/**
 * New Magic hashes a night: about 70k looks would take one run past the job's timeout, so the
 * first file fills over a few nights (the cache keeps each night's work).
 */
const MTG_FINGERPRINT_BUDGET = 20000
/** Sets released this recently have their images hashed again each night: previews get replaced. */
const MTG_RECENT_DAYS = 21
/**
 * A token with a hash this close to another card's gets no records. Its art is often that card's,
 * and a whole-card scan sits nearer a photo than the art crop does, so it would win the match in
 * apps already shipped. Such a token is still scanned by its printed code.
 */
const TOKEN_MIN_DISTANCE = 80

export interface FingerprintOptions {
  /** The work database; the game's `card_images` decide which ids the file holds. */
  work: Database.Database
  /**
   * SQLite file caching one hash per image id, so each night fetches only new images. Pokémon and
   * One Piece each need a file of their own (`fingerprints-pkm.sqlite`, `fingerprints-op.sqlite`):
   * their versions and ids are their own.
   */
  cachePath: string
  /** Which game's file to build; Yu-Gi-Oh without it. */
  game?: GameId
  fetch?: typeof fetch
  concurrency?: number
  log?: (s: string) => void
  /** Adds Yugipedia printing scans as extra references (see buildReferences); none without it. */
  references?: Omit<ReferenceOptions, 'work' | 'cache' | 'log'>
  /** Finds the scans of token ids, which YGOPRODeck has no art for; they are left out without it. */
  tokenArt?: Pick<YugipediaClient, 'imageUrlsByPageId'>
  /** Magic and Rush: the most new hashes this run (MTG_ or RUSH_FINGERPRINT_BUDGET without it). */
  budget?: number
  /** Rush only: finds the Yugipedia URL of each image (an image id less RUSH_ID_MIN is its file page). */
  rushArt?: Pick<YugipediaClient, 'imageUrlsByPageId'>
  /** Magic only: today, for which sets count as recent. */
  now?: () => Date
  /** Magic only: the User-Agent Scryfall's images are asked for with ("DuelBinder" without it). */
  userAgent?: string
}

export interface FingerprintResult {
  bytes: Uint8Array
  /** The refs file that goes with it: which printings its printing scans show (fingerprintRefs.ts). */
  refs: Uint8Array
  fetched: number
  failed: number
  /** Every hash in the file, printing scans included. */
  count: number
  /** Printing scans in the file, and how many were downloaded or failed this run. */
  references: { count: number; fetched: number; failed: number }
}

/**
 * Pokémon languages left out of the fingerprints, by the start of `source_id`: ones the scanner
 * doesn't read, and Simplified Chinese, which it reaches through each card's English twin
 * (chineseOfArt) even once the card shows our copy of its own print.
 */
const UNSCANNED_SOURCES = ['zh-hans', 'zh-hant', 'fr', 'de', 'it', 'es']

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export { upright }

/**
 * Downloads and hashes one cropped art image; 429 and 5xx are retried, a 404 moves on to
 * `fallback` (once), anything else rejects.
 */
export async function hashImage(
  fetchFn: typeof fetch,
  url: string,
  frameType: string,
  profile?: ScanProfile,
  fallback?: string
): Promise<Uint32Array> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchFn(url)
    if (res.status === 404 && fallback) {
      await res.body?.cancel()
      return hashImage(fetchFn, fallback, frameType, profile)
    }
    if (res.ok) {
      const bytes = new Uint8Array(await res.arrayBuffer())
      // Read by its bytes, not its URL: Bandai's One Piece art is PNG, and YGOPRODeck serves some
      // cards' art (Cyber Dragon, the Luminous Mech Dragon) as PNG under a .jpg name.
      const img = decodeImage(bytes)
      if (!img) throw new Error('unreadable image')
      return artHash(fingerprintSource(upright(img), frameType, profile))
    }
    await res.body?.cancel()
    const retry = res.status === 429 || res.status >= 500
    if (!retry || attempt >= RETRY_DELAYS_MS.length) throw new Error(`HTTP ${res.status}`)
    await sleep(RETRY_DELAYS_MS[attempt])
  }
}

/**
 * TCGdex serves a card's image at `${base}/low.jpg` (jpeg-js can't read its webp default); a
 * TCGplayer image is already a full `_200w.jpg` URL.
 */
export function pokemonImageUrl(base: string): string {
  return base.includes('tcgplayer-cdn') ? base : `${base}/low.jpg`
}

/**
 * Where to look when a TCGdex low.jpg is missing: a few cards have only png and webp there
 * (SVI 021 Smoliv, S9a 091 Hisuian Samurott VSTAR, 2026-11-29), so they never got a fingerprint.
 */
const pokemonPngFallback = (url: string): string | undefined =>
  url.endsWith('/low.jpg') ? url.replace(/\/low\.jpg$/, '/low.png') : undefined

/**
 * The token cards with a record within TOKEN_MIN_DISTANCE of a record of any other card, tokens
 * included, so two tokens close to each other are both in it.
 */
function tooCloseTokens(
  records: { imageId: number; hash: Uint32Array }[],
  cardOf: ReadonlyMap<number, number>
): Set<number> {
  const out = new Set<number>()
  for (const token of records) {
    if (!isTokenId(token.imageId)) continue
    const card = cardOf.get(token.imageId)!
    if (out.has(card)) continue
    const close = records.some(
      (r) =>
        cardOf.get(r.imageId) !== card && hamming(token.hash, 0, r.hash, 0) <= TOKEN_MIN_DISTANCE
    )
    if (close) out.add(card)
  }
  return out
}

/**
 * A basic Energy's English name: "Fire Energy", "Basic Water Energy", or one with a printing note
 * after it ("Basic Darkness Energy - 208/SV-P (Championship Series 2025)"). The catalog has no
 * basic/special field, and every printing's `cards.name` is English, Japanese cards included.
 */
const BASIC_ENERGY =
  /^(Basic )?(Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy) Energy( - |$)/

/**
 * A basic Energy's printed Japanese or Chinese name ("基本草エネルギー", "基本火能量", "基本【炎】能量").
 * It catches the few whose English name is junk from the source (a Japanese basic Grass Energy
 * named "Training Court").
 */
const BASIC_ENERGY_LOCAL = /^基本.{1,6}(エネルギー|能量)$/

/**
 * Builds the scan fingerprint file for every `card_images` id of the game in `work`: Yu-Gi-Oh
 * from YGOPRODeck's cropped art, Pokémon from the full-card renders and One Piece from Bandai's
 * (both cut to the game's art box by fingerprintSource), with no printing scans. Hashes already in the
 * cache are reused; the rest are downloaded and hashed, and an image that fails is skipped
 * (and counted) so it is tried again next run. Tokens too like another card are left out of the
 * finished set of records (see TOKEN_MIN_DISTANCE), however their hashes were come by.
 * Traditional Chinese and European Pokémon cards stay out: the scanner reads English and Japanese
 * cards only.
 * Art a Chinese card borrows (art_twin_id, traditional_twin_id) stays out too: only a card's own
 * image_url is hashed. Basic Energy stays out: its flat art matches many a frame that holds no
 * card (owner, 2026-11-06), so the scanner never names one from its art. Special Energy (Reversal
 * Energy and the like) has art of its own and stays in (owner, 2026-11-07).
 */
export async function buildFingerprints(opts: FingerprintOptions): Promise<FingerprintResult> {
  const fetchFn = opts.fetch ?? fetch
  const log = opts.log ?? ((): void => {})
  const game = opts.game ?? 'ygo'
  const pkm = game === 'pkm'
  const op = game === 'op'
  if (game === 'mtg') {
    // Scryfall asks every client to name itself.
    const headers = { 'User-Agent': opts.userAgent ?? 'DuelBinder' }
    const scryfall = ((input: RequestInfo | URL) => fetchFn(input, { headers })) as typeof fetch
    return buildMagicFingerprints(opts, scryfall, log)
  }
  if (game === 'rush') {
    // Yugipedia, like Scryfall, asks clients to name themselves.
    // A stalled download counts as failed rather than holding the night's step.
    const headers = { 'User-Agent': opts.userAgent ?? 'DuelBinder' }
    const yugipedia = ((input: RequestInfo | URL) =>
      fetchFn(input, { headers, signal: AbortSignal.timeout(RUSH_IMAGE_TIMEOUT_MS) })) as typeof fetch
    return buildRushFingerprints(opts, yugipedia, log)
  }
  const profile = game === 'ygo' ? undefined : scanProfile(game)
  const hashVersion = pkm ? PKM_HASH_VERSION : op ? OP_HASH_VERSION : HASH_VERSION
  const cache = new Database(opts.cachePath)
  try {
    cache.exec('CREATE TABLE IF NOT EXISTS fp (image_id INTEGER PRIMARY KEY, hash BLOB NOT NULL)')
    // A truncated or foreign blob would corrupt the file; drop it so it is fetched again.
    cache.prepare('DELETE FROM fp WHERE length(hash) != ?').run(HASH_WORDS * 4)
    const images = (
      opts.work
        .prepare(
          `SELECT i.image_id, i.card_id, COALESCE(c.frame_type, '') AS frame_type,
                  COALESCE(p.category, '') AS category, COALESCE(c.name, '') AS name,
                  COALESCE(p.local_name, '') AS local_name
           FROM card_images i LEFT JOIN cards c ON c.id = i.card_id
           LEFT JOIN pokemon_cards p ON p.card_id = i.card_id
           WHERE i.game = ? AND ${UNSCANNED_SOURCES.map((l) => `COALESCE(p.source_id, '') NOT LIKE '${l}/%'`).join(' AND ')}`
        )
        .all(game) as {
        image_id: number
        card_id: number
        frame_type: string
        category: string
        name: string
        local_name: string
      }[]
    ).filter(
      (r) =>
        !(
          r.category === 'Energy' &&
          (BASIC_ENERGY.test(r.name) || BASIC_ENERGY_LOCAL.test(r.local_name))
        )
    )
    const frames = new Map(images.map((r) => [r.image_id, r.frame_type]))
    const cardOf = new Map(images.map((r) => [r.image_id, r.card_id]))
    cache.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    const version = cache.prepare("SELECT value FROM meta WHERE key = 'hash_version'").pluck().get()
    if (version !== hashVersion) {
      // Older hashes are only still right for images known not to be Pendulum art (all are
      // stale for Pokémon, whose first version is the only one).
      const keep = (id: number): boolean =>
        game === 'ygo' && frames.has(id) && !frames.get(id)!.includes('pendulum')
      const stale = (cache.prepare('SELECT image_id FROM fp').pluck().all() as number[]).filter(
        (id) => !keep(id)
      )
      const drop = cache.prepare('DELETE FROM fp WHERE image_id = ?')
      cache.transaction(() => {
        for (const id of stale) drop.run(id)
        // Printing scans are hashed again too.
        cache.exec('DROP TABLE IF EXISTS ref_file')
        cache
          .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('hash_version', ?)")
          .run(hashVersion)
      })()
    }
    const cached = new Set(cache.prepare('SELECT image_id FROM fp').pluck().all() as number[])
    const ids = [...frames.keys()]
    const urls = new Map<number, string>()
    if (pkm) {
      for (const r of opts.work
        .prepare(
          `SELECT i.image_id, p.image_url FROM card_images i
           JOIN pokemon_cards p ON p.card_id = i.card_id WHERE i.game = 'pkm' AND p.image_url IS NOT NULL`
        )
        .all() as { image_id: number; image_url: string }[])
        urls.set(r.image_id, pokemonImageUrl(r.image_url))
      // Art taken off a card (it was another card's) takes its hash with it.
      const drop = cache.prepare('DELETE FROM fp WHERE image_id = ?')
      for (const id of [...cached].filter((x) => !urls.has(x))) {
        drop.run(id)
        cached.delete(id)
      }
      // TCGplayer images were hashed as they came until sideways ones were stood upright (upright):
      // theirs are hashed again, once.
      if (cache.prepare("SELECT value FROM meta WHERE key = 'upright'").pluck().get() !== '1') {
        cache.transaction(() => {
          for (const id of [...cached].filter((x) => urls.get(x)?.includes('tcgplayer-cdn'))) {
            drop.run(id)
            cached.delete(id)
          }
          cache.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('upright', '1')").run()
        })()
      }
    }
    if (op) {
      // Bandai's art (`ja:` for Japanese), stamped SAMPLE below the crop; a DON!! card's is TCGplayer's.
      for (const r of opts.work
        .prepare(
          `SELECT i.image_id, o.bandai_id FROM card_images i
           JOIN onepiece_images o ON o.image_id = i.image_id WHERE i.game = 'op'`
        )
        .all() as { image_id: number; bandai_id: string }[]) {
        const url = opTcgArtUrl(r.bandai_id, 'full') ?? opBandaiArtUrl(r.bandai_id)
        if (url) urls.set(r.image_id, url)
      }
      // An image whose art moved to another Bandai id is hashed again.
      cache.exec('CREATE TABLE IF NOT EXISTS src (image_id INTEGER PRIMARY KEY, url TEXT NOT NULL)')
      const srcOf = new Map(
        (cache.prepare('SELECT image_id, url FROM src').all() as { image_id: number; url: string }[]).map((r) => [r.image_id, r.url])
      )
      const drop = cache.prepare('DELETE FROM fp WHERE image_id = ?')
      for (const id of [...cached].filter((x) => urls.get(x) !== srcOf.get(x))) {
        drop.run(id)
        cached.delete(id)
      }
    }
    const putSrc = op ? cache.prepare('INSERT OR REPLACE INTO src (image_id, url) VALUES (?, ?)') : null
    const missing = ids.filter((id) => !cached.has(id))
    const todo = missing.filter((id) => !isTokenId(id))
    const tokens = missing.filter(isTokenId)
    const insert = cache.prepare('INSERT OR REPLACE INTO fp (image_id, hash) VALUES (?, ?)')
    // Commit every few inserts rather than per row, but often enough that a run cut off by the
    // timeout keeps its progress.
    let pending = 0
    cache.exec('BEGIN')

    let fetched = 0
    let failed = 0
    let next = 0
    const worker = async (): Promise<void> => {
      while (next < todo.length) {
        const id = todo[next++]
        try {
          const url = pkm || op ? urls.get(id) : imageUrl('cropped', id)
          if (!url) throw new Error('no image URL')
          const fallback = pkm ? pokemonPngFallback(url) : undefined
          const hash = await hashImage(fetchFn, url, frames.get(id)!, profile, fallback)
          insert.run(id, Buffer.from(hash.buffer, hash.byteOffset, hash.byteLength))
          putSrc?.run(id, url)
          fetched++
          if (++pending >= COMMIT_EVERY) {
            cache.exec('COMMIT; BEGIN')
            pending = 0
          }
        } catch (e) {
          failed++
          log(`Fingerprint for image ${id} failed: ${e instanceof Error ? e.message : e}`)
        }
      }
    }
    // Bandai's site is asked gently, as the One Piece step does.
    const workers = Math.max(1, opts.concurrency ?? (op ? OP_CONCURRENCY : DEFAULT_CONCURRENCY))
    await Promise.all(Array.from({ length: Math.min(workers, todo.length) }, worker))

    // Token art is a Yugipedia scan of the whole card, cut as a photo is; one at a time, like the
    // printing scans from the same host.
    if (tokens.length > 0 && opts.tokenArt) {
      const userAgent = opts.references?.userAgent ?? 'DuelBinder'
      try {
        const art = await opts.tokenArt.imageUrlsByPageId(tokens.map((id) => id - TOKEN_ID_MIN))
        for (const id of tokens) {
          try {
            const url = art.get(id - TOKEN_ID_MIN)
            if (!url) throw new Error('no image URL')
            const img = decodeImage(await download(fetchFn, url, userAgent))
            const hash = img && scanHash(img, frames.get(id)!)
            if (!hash) throw new Error('not a card scan')
            insert.run(id, Buffer.from(hash.buffer, hash.byteOffset, hash.byteLength))
            fetched++
          } catch (e) {
            failed++
            log(`Fingerprint for image ${id} failed: ${e instanceof Error ? e.message : e}`)
          }
        }
      } catch (e) {
        failed += tokens.length
        log(`Token art lookup failed: ${e instanceof Error ? e.message : e}`)
      }
    }

    cache.exec('COMMIT')

    const idSet = new Set(ids)
    const entries: { imageId: number; hash: Uint32Array }[] = []
    for (const row of cache.prepare('SELECT image_id, hash FROM fp ORDER BY image_id').all() as {
      image_id: number
      hash: Buffer
    }[]) {
      if (!idSet.has(row.image_id)) continue
      // Copy: a Buffer's bytes may sit at an unaligned offset in a shared pool.
      const bytes = new Uint8Array(row.hash)
      entries.push({ imageId: row.image_id, hash: new Uint32Array(bytes.buffer) })
    }
    // Printing scans are extras: trouble with them is logged and leaves the card art file as is.
    const references = { count: 0, fetched: 0, failed: 0 }
    const scans: ReferenceResult['entries'] = []
    if (opts.references && game === 'ygo') {
      try {
        const out = await buildReferences({ ...opts.references, work: opts.work, cache, log })
        scans.push(...out.entries.filter((e) => idSet.has(e.imageId)))
        Object.assign(references, { fetched: out.fetched, failed: out.failed })
      } catch (e) {
        log(`Printing scans failed: ${e instanceof Error ? e.message : e}`)
      }
    }
    const records = [...entries, ...scans.map(({ imageId, hash }) => ({ imageId, hash }))]
    const leftOut = tooCloseTokens(records, cardOf)
    if (leftOut.size > 0) {
      const name = opts.work.prepare('SELECT name FROM cards WHERE id = ?').pluck()
      const names = [...leftOut].map((id) => name.get(id)).join(', ')
      log(`Tokens left out of the fingerprints, too close to other art (${leftOut.size}): ${names}`)
    }
    const kept = (e: { imageId: number }): boolean => !leftOut.has(cardOf.get(e.imageId)!)
    const keptScans = scans.filter(kept)
    references.count = keptScans.length
    const finalRecords = records.filter(kept)
    return {
      bytes: encodeFingerprints(finalRecords),
      refs: encodeFingerprintRefs(keptScans.filter((e) => e.printings.length > 0)),
      fetched,
      failed,
      count: finalRecords.length,
      references
    }
  } finally {
    cache.close()
  }
}

/**
 * The Magic records to build, by image id: one front per look (mtgLookKey) among the images with
 * art of their own (`art_from` NULL), from the look's English row, else its lowest image id; and
 * that row's back under its `back_image_id`. Each with the Scryfall URL it is hashed from and the
 * (lowercase) Scryfall id it shows.
 */
export function magicFingerprintTargets(
  work: Database.Database
): Map<number, { url: string; scryfallId: string }> {
  const rows = work
    .prepare(
      `SELECT m.image_id, m.scryfall_id, m.illustration_id, m.frame, m.border_color, m.full_art,
              m.back_image_id, COALESCE(c.lang, '') AS lang
       FROM mtg_images m JOIN card_images i ON i.image_id = m.image_id
       LEFT JOIN mtg_cards c ON c.card_id = i.card_id
       WHERE m.art_from IS NULL ORDER BY m.image_id`
    )
    .all() as (MagicLookRow & { scryfall_id: string; back_image_id: number | null; lang: string })[]
  const looks = lookRepresentative(rows)
  const targets = new Map<number, { url: string; scryfallId: string }>()
  for (const r of looks.values()) {
    const front = scryfallArtUrl(r.scryfall_id, 'full', 'front')
    if (!front) continue
    targets.set(r.image_id, { url: front, scryfallId: r.scryfall_id.toLowerCase() })
    const back = r.back_image_id === null ? null : scryfallArtUrl(r.scryfall_id, 'full', 'back')
    if (back) targets.set(r.back_image_id!, { url: back, scryfallId: r.scryfall_id.toLowerCase() })
  }
  return targets
}

/**
 * Magic's file: one record per look (mtgLookKey) among the images with art of their own
 * (`art_from` NULL), hashed from Scryfall's `large` image of the look's English row (else its
 * lowest image id), cut to MTG_PROFILE's art box; a two-faced card's back is hashed under its
 * `back_image_id`. At most `budget` new hashes a run; images of sets released in the last
 * MTG_RECENT_DAYS are hashed again each run, and a look whose row or URL changes is hashed again.
 */
async function buildMagicFingerprints(
  opts: FingerprintOptions,
  fetchFn: typeof fetch,
  log: (s: string) => void
): Promise<FingerprintResult> {
  const profile = scanProfile('mtg')
  const budget = opts.budget ?? MTG_FINGERPRINT_BUDGET
  const now = opts.now?.() ?? new Date()
  const targets = magicFingerprintTargets(opts.work)
  // Printings point at their Scryfall object by set_rarity_code (magic/write.ts).
  const since = new Date(now.getTime() - MTG_RECENT_DAYS * 86400000).toISOString().slice(0, 10)
  const recent = new Set(
    (
      opts.work
        .prepare(
          `SELECT DISTINCT lower(p.set_rarity_code) FROM card_printings p
           JOIN sets s ON s.game = 'mtg' AND s.language = p.language AND s.set_name = p.set_name
           WHERE p.game = 'mtg' AND s.tcg_date >= ?`
        )
        .pluck()
        .all(since) as string[]
    )
  )

  const cache = new Database(opts.cachePath)
  try {
    cache.exec('CREATE TABLE IF NOT EXISTS fp (image_id INTEGER PRIMARY KEY, hash BLOB NOT NULL)')
    cache.exec('CREATE TABLE IF NOT EXISTS src (image_id INTEGER PRIMARY KEY, url TEXT NOT NULL)')
    cache.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    cache.prepare('DELETE FROM fp WHERE length(hash) != ?').run(HASH_WORDS * 4)
    const version = cache.prepare("SELECT value FROM meta WHERE key = 'hash_version'").pluck().get()
    if (version !== MTG_HASH_VERSION) {
      cache.transaction(() => {
        cache.exec('DELETE FROM fp; DELETE FROM src')
        cache
          .prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('hash_version', ?)")
          .run(MTG_HASH_VERSION)
      })()
    }
    const srcOf = new Map(
      (cache.prepare('SELECT image_id, url FROM src').all() as { image_id: number; url: string }[]).map(
        (r) => [r.image_id, r.url]
      )
    )
    const cached = new Set(
      (cache.prepare('SELECT image_id FROM fp').pluck().all() as number[]).filter(
        (id) => targets.has(id) && srcOf.get(id) === targets.get(id)!.url
      )
    )
    const ids = [...targets.keys()].sort((a, b) => a - b)
    // New looks first, up to the budget; then this month's sets again, whose old hash stays
    // until a new one replaces it.
    const todo = [
      ...ids.filter((id) => !cached.has(id)).slice(0, budget),
      ...ids.filter((id) => cached.has(id) && recent.has(targets.get(id)!.scryfallId))
    ]
    const insert = cache.prepare('INSERT OR REPLACE INTO fp (image_id, hash) VALUES (?, ?)')
    const putSrc = cache.prepare('INSERT OR REPLACE INTO src (image_id, url) VALUES (?, ?)')
    let pending = 0
    let fetched = 0
    let failed = 0
    let next = 0
    cache.exec('BEGIN')
    const worker = async (): Promise<void> => {
      while (next < todo.length) {
        const id = todo[next++]
        const { url } = targets.get(id)!
        try {
          const hash = await hashImage(fetchFn, url, '', profile)
          insert.run(id, Buffer.from(hash.buffer, hash.byteOffset, hash.byteLength))
          putSrc.run(id, url)
          fetched++
          if (++pending >= COMMIT_EVERY) {
            cache.exec('COMMIT; BEGIN')
            pending = 0
          }
        } catch (e) {
          failed++
          log(`Fingerprint for image ${id} failed: ${e instanceof Error ? e.message : e}`)
        }
      }
    }
    const workers = Math.max(1, opts.concurrency ?? MTG_CONCURRENCY)
    await Promise.all(Array.from({ length: Math.min(workers, todo.length) }, worker))
    cache.exec('COMMIT')
    const left = ids.filter((id) => !cached.has(id)).length - Math.min(budget, ids.length)
    if (left > 0) log(`Magic fingerprints: ${left} looks left for the next runs`)

    const entries: { imageId: number; hash: Uint32Array }[] = []
    // Only hashes of this run's targets, from the URL each is hashed from today.
    for (const row of cache
      .prepare('SELECT f.image_id, f.hash, s.url FROM fp f JOIN src s USING (image_id) ORDER BY f.image_id')
      .all() as { image_id: number; hash: Buffer; url: string }[]) {
      if (targets.get(row.image_id)?.url !== row.url) continue
      const bytes = new Uint8Array(row.hash)
      entries.push({ imageId: row.image_id, hash: new Uint32Array(bytes.buffer) })
    }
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

export interface UploadFingerprintsOptions {
  url: string
  token: string
  bytes: Uint8Array
  game: GameId
  fetch?: typeof fetch
}

async function put(opts: UploadFingerprintsOptions, path: string, type: string): Promise<number> {
  const fetchFn = opts.fetch ?? fetch
  const query = opts.game === 'ygo' ? '' : `?game=${opts.game}`
  const res = await fetchFn(`${opts.url.replace(/\/+$/, '')}${path}${query}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${opts.token}`, 'content-type': type },
    body: opts.bytes as BodyInit
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`${path} failed: HTTP ${res.status} ${text}`.trim())
  }
  return ((await res.json()) as { count: number }).count
}

/** PUTs the fingerprint file to the portal and returns the count it stored. */
export const uploadFingerprints = (opts: UploadFingerprintsOptions): Promise<number> =>
  put(opts, '/admin/scan/fingerprints', 'application/octet-stream')

/** PUTs the fingerprint refs file to the portal and returns the count of refs it stored. */
export const uploadFingerprintRefs = (
  opts: Omit<UploadFingerprintsOptions, 'game'>
): Promise<number> =>
  put({ ...opts, game: 'ygo' }, '/admin/scan/fingerprint-refs', 'application/json')
