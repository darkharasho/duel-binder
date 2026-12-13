/**
 * Builds the Rush work folder the real-photo run reads (tests/main/scan-rush-real.test.ts): a
 * Rush-only copy of a catalog, every Rush card (the whole game is ~3k cards, so no sampling), and
 * the nightly fingerprint file beside it. A tool, not shipped.
 *
 *   vite build --config scripts/catalog/vite.config.ts && ELECTRON_RUN_AS_NODE=1 npx electron \
 *     out/catalog/rush-corpus-work.mjs <collection.db> <fingerprints-rush.bin> <out dir>
 *
 * <collection.db> is an app database that has pulled Rush (a tester's). <fingerprints-rush.bin>
 * is the nightly file the app downloads (in the app's data folder once Rush has scanned once).
 * Writes <out>/catalog.sqlite (the source's schema, the Rush rows only) and copies the file to
 * <out>/fingerprints-rush.bin. Rerun after a catalog or fingerprint change, then push the folder
 * to rush/rush-work/ in the corpus repo.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { decodeFingerprints } from '../../src/shared/scan/fingerprintFile'

const [source, binPath, out] = process.argv.slice(2)
if (!source || !binPath || !out) {
  console.error('usage: rush-corpus-work.mjs <collection.db> <fingerprints-rush.bin> <out dir>')
  process.exit(2)
}

const src = new Database(source, { readonly: true, fileMustExist: true })
const rushCards = src
  .prepare("SELECT COUNT(*) FROM cards WHERE game = 'rush'")
  .pluck()
  .get() as number
if (!rushCards) {
  console.error(`${source} has no Rush cards: open Rush in the app first`)
  process.exit(1)
}
const fingerprints = decodeFingerprints(readFileSync(binPath))

mkdirSync(out, { recursive: true })
const catalogPath = join(out, 'catalog.sqlite')
for (const f of [catalogPath, `${catalogPath}-wal`, `${catalogPath}-shm`])
  if (existsSync(f)) rmSync(f)
const db = new Database(catalogPath)
// The source's schema, tables and indexes first, then triggers once the rows are in.
const schema = src
  .prepare(
    "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type = 'trigger', rowid"
  )
  .all() as { type: string; sql: string; name: string }[]
// A virtual table (full-text search) makes its own shadow tables.
const virtual = schema.filter((s) => /^CREATE VIRTUAL TABLE/i.test(s.sql)).map((s) => `${s.name}_`)
const ownSchema = schema.filter((s) => !virtual.some((v) => s.name.startsWith(v)))
db.exec(
  ownSchema
    .filter((s) => s.type !== 'trigger')
    .map((s) => `${s.sql};`)
    .join('\n')
)
src.close()
db.exec(`ATTACH DATABASE '${source.replace(/'/g, "''")}' AS src`)
db.exec("CREATE TEMP TABLE ids AS SELECT id AS card_id FROM src.cards WHERE game = 'rush'")
/** Copies the rows of a table that match `where`, by its plain columns (a generated one can't be written). */
const copy = (table: string, where: string): void => {
  const cols = (
    db
      .prepare(`SELECT name FROM pragma_table_xinfo(?) WHERE hidden = 0`)
      .pluck()
      .all(table) as string[]
  )
    .map((c) => `"${c}"`)
    .join(', ')
  db.exec(`INSERT INTO main.${table} (${cols}) SELECT ${cols} FROM src.${table} WHERE ${where}`)
}
db.transaction(() => {
  copy('cards', 'id IN (SELECT card_id FROM ids)')
  copy('rush_cards', 'card_id IN (SELECT card_id FROM ids)')
  copy('card_images', 'card_id IN (SELECT card_id FROM ids)')
  copy('rush_images', 'image_id IN (SELECT image_id FROM main.card_images)')
  copy('card_printings', "game = 'rush'")
  copy('sets', "game = 'rush'")
  copy('meta', "key = 'db_version'")
})()
db.exec('DETACH DATABASE src')
for (const s of ownSchema.filter((x) => x.type === 'trigger')) db.exec(`${s.sql};`)
db.exec('VACUUM')

const count = (sql: string): number => db.prepare(sql).pluck().get() as number
const images = count('SELECT COUNT(*) FROM card_images')
console.log(
  `Cards ${count('SELECT COUNT(*) FROM cards')}, printings ${count('SELECT COUNT(*) FROM card_printings')}, images ${images}`
)
db.close()

copyFileSync(binPath, join(out, 'fingerprints-rush.bin'))
console.log(
  `Fingerprints: ${fingerprints.count} records, ${statSync(join(out, 'fingerprints-rush.bin')).size} bytes`
)
