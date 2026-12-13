/**
 * Measuring aid for RUSH_PROFILE (src/shared/scan/profiles.ts); not shipped. Picks one printing
 * with its own Yugipedia scan for each Rush layout from a desktop catalog, downloads the scans
 * one at a time and draws the profile's boxes on each, one PNG per card, to check every box is
 * true on every card it covers.
 *
 *   node scripts/scan/rush-regions.ts <out-dir> [collection.db]
 *
 * The catalog defaults to the desktop app's (~/.config/duel-binder/collection.db), read only.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import jpeg from 'jpeg-js'
import { PNG } from 'pngjs'

type Box = readonly [number, number, number, number]

/** RUSH_ID_MIN (src/shared/games/ids.ts), inlined: Node's type stripping can't load extensionless imports. */
const RUSH_ID_MIN = 2 ** 37
const USER_AGENT = 'DuelBinder/dev (https://github.com/darkharasho/duel-binder)'

/** What to look for: a name for the sheet and a WHERE clause on printing p and card c. */
const WANTED: [string, string][] = [
  ['normal monster', "c.card_type = 'Monster' AND c.types LIKE '%Normal%' AND p.set_rarity = 'Common'"],
  [
    'effect monster',
    "c.card_type = 'Monster' AND c.types LIKE '%Effect%' AND c.maximum_atk IS NULL AND c.legend = 0 AND p.set_rarity = 'Common'"
  ],
  ['fusion', "c.types LIKE '%Fusion%' AND p.set_rarity = 'Super Rare'"],
  ['ritual', "c.types LIKE '%Ritual%' AND p.set_rarity = 'Super Rare'"],
  ['spell', "c.card_type = 'Spell' AND p.set_rarity = 'Common'"],
  ['trap', "c.card_type = 'Trap' AND p.set_rarity = 'Common'"],
  ['maximum', "c.maximum_atk IS NOT NULL AND p.set_rarity = 'Ultra Rare'"],
  ['legend', "c.legend = 1 AND p.set_rarity = 'Ultra Rare'"],
  ['over rush rare', "p.set_rarity = 'Over Rush Rare'"],
  ['secret rare', "p.set_rarity = 'Secret Rare'"],
  ['super parallel rare', "p.set_rarity = 'Super Parallel Rare'"]
]

/** The boxes to check, with a colour each (RGB). */
const BOXES: [string, Box, [number, number, number]][] = [
  ['art', [0.08, 0.15, 0.92, 0.59], [255, 0, 0]],
  ['window', [0.048, 0.105, 0.951, 0.717], [0, 200, 0]],
  ['text frame', [0.048, 0.717, 0.951, 0.935], [255, 255, 255]],
  ['code', [0.66, 0.935, 0.99, 0.985], [255, 160, 0]],
  ['name', [0.04, 0.025, 0.82, 0.1], [255, 255, 0]],
  ['text', [0.07, 0.75, 0.93, 0.93], [160, 0, 255]]
]

function draw(img: { width: number; height: number; data: Uint8Array }, box: Box, rgb: number[]): void {
  const [x0, y0, x1, y1] = [box[0] * img.width, box[1] * img.height, box[2] * img.width, box[3] * img.height].map(
    Math.round
  )
  const put = (x: number, y: number): void => {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) return
    const i = (y * img.width + x) * 4
    img.data[i] = rgb[0]
    img.data[i + 1] = rgb[1]
    img.data[i + 2] = rgb[2]
  }
  for (let x = x0; x <= x1; x++) for (const y of [y0, y1]) put(x, y)
  for (let y = y0; y <= y1; y++) for (const x of [x0, x1]) put(x, y)
}

function decode(bytes: Uint8Array): { width: number; height: number; data: Uint8Array } {
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    const png = PNG.sync.read(Buffer.from(bytes))
    return { width: png.width, height: png.height, data: new Uint8Array(png.data) }
  }
  return jpeg.decode(bytes, { useTArray: true })
}

async function imageUrl(pageId: number): Promise<string> {
  const q = new URLSearchParams({
    action: 'query',
    prop: 'imageinfo',
    iiprop: 'url',
    pageids: String(pageId),
    format: 'json',
    formatversion: '2'
  })
  const res = await fetch(`https://yugipedia.com/api.php?${q}`, { headers: { 'User-Agent': USER_AGENT } })
  if (!res.ok) throw new Error(`imageinfo ${pageId}: ${res.status}`)
  const body = (await res.json()) as { query?: { pages?: { imageinfo?: { url: string }[] }[] } }
  const url = body.query?.pages?.[0]?.imageinfo?.[0]?.url
  if (!url) throw new Error(`imageinfo ${pageId}: no url`)
  return url
}

async function main(): Promise<void> {
  const [out, dbPath = join(homedir(), '.config/duel-binder/collection.db')] = process.argv.slice(2)
  if (!out) throw new Error('usage: rush-regions.ts <out-dir> [collection.db]')
  mkdirSync(out, { recursive: true })
  const db = new Database(dbPath, { readonly: true })
  for (const [name, where] of WANTED) {
    // The newest such printing with a scan of its own (a set_rarity_code naming its file page).
    const row = db
      .prepare(
        `SELECT p.set_code, p.set_rarity, p.set_rarity_code, c.page_id FROM card_printings p
         JOIN rush_cards c ON c.card_id = p.card_id
         JOIN rush_images i ON i.image_id = ? + CAST(substr(p.set_rarity_code, instr(p.set_rarity_code, ':') + 1) AS INTEGER)
         WHERE p.game = 'rush' AND instr(p.set_rarity_code, ':') > 0 AND i.proof = 0 AND ${where}
         ORDER BY i.image_id DESC LIMIT 1`
      )
      .get(RUSH_ID_MIN) as { set_code: string; set_rarity: string; set_rarity_code: string } | undefined
    if (!row) {
      console.log(`${name}: none found`)
      continue
    }
    const filePage = Number(row.set_rarity_code.split(':')[1])
    const url = await imageUrl(filePage)
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
    if (!res.ok) throw new Error(`${url}: ${res.status}`)
    const img = decode(new Uint8Array(await res.arrayBuffer()))
    const plain = join(out, `${name.replace(/\W+/g, '-')}-${row.set_code.replace(/\W+/g, '-')}`)
    const write = (file: string): void => {
      const png = new PNG({ width: img.width, height: img.height })
      png.data = Buffer.from(img.data)
      writeFileSync(file, PNG.sync.write(png))
    }
    write(`${plain}-plain.png`)
    for (const [, box, rgb] of BOXES) draw(img, box, rgb)
    write(`${plain}.png`)
    console.log(`${name}: ${row.set_code} ${row.set_rarity} ${img.width}x${img.height} → ${plain}.png`)
    await new Promise((r) => setTimeout(r, 1000))
  }
  db.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
