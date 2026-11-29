/**
 * Builds src/shared/scan/ascRefs.json: the reference window (ascPattern.ts) and energy type of the
 * plain art of every English Ascended Heroes card printed with an Energy Symbol Pattern reverse.
 *
 *   vite build --config scripts/catalog/vite.config.ts && ELECTRON_RUN_AS_NODE=1 npx electron out/catalog/asc-refs.mjs [catalog.sqlite]
 *
 * Run from the repo root. The art comes from the portal's image cache (WebP, decoded with dwebp,
 * which must be on the PATH). The default catalog is ~/.config/duel-binder/collection.db, opened
 * read-only. Exits non-zero if any image can't be fetched.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { decodeImage } from '../catalog/references'
import { ascRef, encodeRef } from '../../src/shared/scan/ascPattern'
import type { RgbaImage } from '../../src/shared/scan/types'
import { upright } from '../../src/shared/upright'

const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../..',
  'src/shared/scan/ascRefs.json'
)
const PORTAL = 'https://app.duelbinder.com/img/full/'

/** Each row's stored ref, "<type>:<window>"; the ids whose image couldn't be loaded are in `failed`. */
export async function buildAscRefs(
  rows: { imageId: number; type: string }[],
  load: (imageId: number) => Promise<RgbaImage | null>
): Promise<{ refs: Record<string, string>; failed: number[] }> {
  const refs: Record<string, string> = {}
  const failed: number[] = []
  for (const row of rows) {
    let img: RgbaImage | null = null
    for (let attempt = 0; attempt < 3 && !img; attempt++) {
      try {
        img = await load(row.imageId)
      } catch {
        img = null
      }
    }
    if (!img) {
      failed.push(row.imageId)
      continue
    }
    refs[String(row.imageId)] = `${row.type}:${encodeRef(ascRef(upright(img)))}`
  }
  return { refs, failed }
}

async function fetchImage(imageId: number): Promise<RgbaImage | null> {
  const res = await fetch(PORTAL + imageId)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes[0] !== 0x52 || bytes[1] !== 0x49) return decodeImage(bytes) // not RIFF/WebP
  const dir = mkdtempSync(join(tmpdir(), 'asc-ref-'))
  try {
    writeFileSync(join(dir, 'a.webp'), bytes)
    execFileSync('dwebp', [join(dir, 'a.webp'), '-o', join(dir, 'a.png')], { stdio: 'ignore' })
    return decodeImage(new Uint8Array(readFileSync(join(dir, 'a.png'))))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  const { default: Database } = await import('better-sqlite3')
  const path = process.argv[2] ?? join(homedir(), '.config', 'duel-binder', 'collection.db')
  const db = new Database(path, { readonly: true })
  const rows = (
    db
      .prepare(
        `SELECT DISTINCT i.image_id AS imageId, p.types AS types FROM card_images i
         JOIN pokemon_cards p ON p.card_id = i.card_id
         JOIN card_printings cp ON cp.card_id = i.card_id
         WHERE i.game = 'pkm' AND cp.language = 'en' AND cp.set_code LIKE 'ASC %'
           AND cp.set_rarity = 'Energy Symbol Pattern'`
      )
      .all() as { imageId: number; types: string }[]
  ).map((r) => ({ imageId: r.imageId, type: (JSON.parse(r.types) as string[])[0] ?? 'Colorless' }))
  db.close()
  const { refs, failed } = await buildAscRefs(rows, fetchImage)
  const sorted = Object.fromEntries(Object.entries(refs).sort(([a], [b]) => Number(a) - Number(b)))
  writeFileSync(OUT, JSON.stringify({ v: 1, refs: sorted }, null, 1) + '\n')
  console.log(`${Object.keys(refs).length} refs, ${failed.length} failed`)
  if (failed.length) {
    console.error('failed:', failed.join(', '))
    process.exit(1)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
