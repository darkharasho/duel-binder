/**
 * Mirrors grid-sized card art into the portal's R2 ahead of its first viewer:
 *
 *   npm run catalog:art-mirror
 *
 * Env: PORTAL_URL, PORTAL_ADMIN_TOKEN; ART_MIRROR_DB (default catalog-work/work.sqlite),
 * ART_MIRROR_GAMES (default ygo,pkm,rush), ART_MIRROR_BUDGET_MIN (default 30).
 *
 * Art is otherwise stored on first view (workers/portal/src/images.ts), so the first person to open
 * a set waited ~3 s per card and spent their image quota on it. This lists the card art R2 holds,
 * then asks the portal to fetch each catalog image it lacks (`/admin/img/warm-batch`), each game at
 * its own gentle pace. Images with nothing to fetch are remembered in SKIP_FILE and asked again
 * only after RETRY_SKIPPED_DAYS. What one run doesn't reach carries over to the next.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { isTokenId } from '../../src/shared/games/ids'

export type MirrorGame = 'ygo' | 'pkm' | 'rush'
export const MIRROR_GAMES: readonly MirrorGame[] = ['ygo', 'pkm', 'rush']

/**
 * Per game: paths per call and fetches at once on the portal. YGOPRODeck allows 20 requests a
 * second; TCGdex answers bursts with 404s; each Rush image is a Yugipedia API call and a download.
 */
export const PACE: Record<MirrorGame, { batch: number; concurrency: number }> = {
  ygo: { batch: 20, concurrency: 4 },
  pkm: { batch: 15, concurrency: 3 },
  rush: { batch: 5, concurrency: 1 }
}
/** A batch mostly failing means upstream is busy: wait this long before the next. */
const BUSY_PAUSE_MS = 30_000
const RETRY_SKIPPED_DAYS = 30
const SKIP_FILE = 'catalog-work/art-mirror-skip.json'

export interface Image {
  id: number
  game: MirrorGame
}

/**
 * The R2 key the portal keeps an image's small art under (cardArtKey in images.ts): Rush art and
 * tokens have one stored size, the original.
 */
export const smallArtKey = (img: Image): string =>
  img.game === 'rush' || isTokenId(img.id) ? `card/full/${img.id}` : `card/small/${img.id}`

/** The images to warm: those whose key isn't stored and which weren't skipped recently. */
export function todo(
  images: Image[],
  stored: ReadonlySet<string>,
  skip: Readonly<Record<string, string>>,
  now: Date
): Image[] {
  const cutoff = now.getTime() - RETRY_SKIPPED_DAYS * 86_400_000
  return images.filter((img) => {
    if (stored.has(smallArtKey(img))) return false
    const skipped = skip[String(img.id)]
    return !skipped || Date.parse(skipped) < cutoff
  })
}

/** The catalog's images of `games`, from the catalog job's work database. */
export function catalogImages(db: Database.Database, games: readonly MirrorGame[]): Image[] {
  const marks = games.map(() => '?').join(', ')
  return db
    .prepare(
      `SELECT image_id AS id, game FROM card_images
       WHERE game IN (${marks}) AND COALESCE(missing_from_api, 0) = 0`
    )
    .all(...games) as Image[]
}

interface Portal {
  url: string
  token: string
  fetch: typeof fetch
}

const base = (p: Portal): string => p.url.replace(/\/+$/, '')
const auth = (p: Portal): Record<string, string> => ({ authorization: `Bearer ${p.token}` })

async function listKeys(p: Portal, prefix: string): Promise<string[]> {
  const out: string[] = []
  let cursor: string | null = ''
  while (cursor !== null) {
    const res = await p.fetch(
      `${base(p)}/api/admin/thumbs/list?${new URLSearchParams({ prefix, cursor })}`,
      { headers: auth(p) }
    )
    if (!res.ok) throw new Error(`Listing ${prefix} failed: HTTP ${res.status}`)
    const page = (await res.json()) as { objects: { key: string }[]; cursor: string | null }
    for (const o of page.objects) out.push(o.key)
    cursor = page.cursor
  }
  return out
}

type WarmResult = 'stored' | 'cached' | 'missing' | 'failed'

export interface MirrorReport {
  catalog: number
  needed: number
  stored: number
  cached: number
  missing: number
  failed: number
  left: number
}

export async function runMirror(
  p: Portal,
  images: Image[],
  opts: {
    skip: Record<string, string>
    budgetMs: number
    now?: () => number
    sleep?: (ms: number) => Promise<void>
  }
): Promise<Record<MirrorGame, MirrorReport>> {
  const now = opts.now ?? Date.now
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const deadline = now() + opts.budgetMs
  const keys = await Promise.all([listKeys(p, 'card/small/'), listKeys(p, 'card/full/')])
  const stored = new Set(keys.flat())
  const queue = todo(images, stored, opts.skip, new Date(now()))
  const reports = {} as Record<MirrorGame, MirrorReport>

  const runGame = async (game: MirrorGame): Promise<void> => {
    const mine = queue.filter((i) => i.game === game)
    const r: MirrorReport = {
      catalog: images.filter((i) => i.game === game).length,
      needed: mine.length,
      stored: 0,
      cached: 0,
      missing: 0,
      failed: 0,
      left: 0
    }
    reports[game] = r
    const { batch, concurrency } = PACE[game]
    let i = 0
    for (; i < mine.length && now() < deadline; i += batch) {
      const chunk = mine.slice(i, i + batch)
      let results: WarmResult[]
      try {
        const res = await p.fetch(`${base(p)}/admin/img/warm-batch`, {
          method: 'POST',
          headers: { ...auth(p), 'content-type': 'application/json' },
          body: JSON.stringify({ paths: chunk.map((c) => `small/${c.id}`), concurrency }),
          signal: AbortSignal.timeout(120_000)
        })
        results = res.ok
          ? ((await res.json()) as { results: WarmResult[] }).results
          : chunk.map(() => 'failed' as const)
      } catch {
        results = chunk.map(() => 'failed' as const)
      }
      const at = new Date(now()).toISOString()
      results.forEach((result, j) => {
        r[result]++
        if (result === 'missing') opts.skip[String(chunk[j].id)] = at
      })
      if (results.filter((x) => x === 'failed').length * 2 > results.length)
        await sleep(BUSY_PAUSE_MS)
    }
    r.left = Math.max(0, mine.length - i)
  }

  await Promise.all(MIRROR_GAMES.filter((g) => images.some((i) => i.game === g)).map(runGame))
  for (const [game, r] of Object.entries(reports))
    console.log(
      `Art mirror ${game}: ${r.catalog} images, ${r.needed} not stored; stored ${r.stored}, already there ${r.cached}, nothing to fetch ${r.missing}, ${r.failed} failed, ${r.left} for next time.`
    )
  return reports
}

async function main(): Promise<void> {
  const url = process.env['PORTAL_URL']
  const token = process.env['PORTAL_ADMIN_TOKEN']
  if (!url || !token) throw new Error('PORTAL_URL and PORTAL_ADMIN_TOKEN must both be set')
  const dbPath = process.env['ART_MIRROR_DB'] || 'catalog-work/work.sqlite'
  const games = (process.env['ART_MIRROR_GAMES'] || MIRROR_GAMES.join(','))
    .split(',')
    .map((g) => g.trim())
    .filter((g): g is MirrorGame => (MIRROR_GAMES as readonly string[]).includes(g))
  const budgetMs = Number(process.env['ART_MIRROR_BUDGET_MIN'] || 30) * 60_000
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  const images = catalogImages(db, games)
  db.close()
  const skip = existsSync(SKIP_FILE)
    ? (JSON.parse(readFileSync(SKIP_FILE, 'utf8')) as Record<string, string>)
    : {}
  const reports = await runMirror({ url, token, fetch }, images, { skip, budgetMs })
  writeFileSync(SKIP_FILE, JSON.stringify(skip))
  // Most of a night's requests failing means the portal is down, not that upstream is slow.
  const all = Object.values(reports)
  const failed = all.reduce((n, r) => n + r.failed, 0)
  const ok = all.reduce((n, r) => n + r.stored + r.cached + r.missing, 0)
  if (failed > 0 && failed >= ok) process.exitCode = 1
}

if (process.argv[1]?.endsWith('art-mirror.mjs')) {
  main().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
