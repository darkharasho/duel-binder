// @vitest-environment node
// The Rush Duel scanner on real photos: the testers' Contribute shots (npm run scan:pull-training
// -- --game rush), through the app's own path per photo at the live scan's centre crop: the vision
// worker's analyze (detect, warp, art), tesseract on the code and name bands, then resolveSignals
// for game 'rush' with the app's lookups. The photos and the catalog stay out of the (public)
// repo, so this runs only when SCAN_RUSH_DIR points at them. CI's scan-photos job runs them from
// the private darkharasho/duel-binder-scan-corpus repo (rush/); push changes there too.
//   SCAN_RUSH_DIR=<dir>      rush-truth.json, the photos it names (shots-rush/), and rush-work/
//                            (catalog.sqlite and fingerprints-rush.bin, made by
//                            scripts/scan/rush-corpus-work.ts)
//   rush-truth.skip.json     optional, beside the truth file: [{ file, why }] photos left out (no
//                            card in the shot, say); kept apart since each pull rewrites the truth
//   SCAN_RUSH_OUT=<file>     also write the per-photo rows and signals there as JSON
//   SCAN_RUSH_WHOLE=1        scan the whole photo, not the live scan's centre crop
//   SCAN_RUSH_DIR=~/scan-capture npx vitest run --maxWorkers=2 --silent=false tests/main/scan-rush-real.test.ts
// Scoring (helpers/rushScore.ts): right is the photo's code with its rarity, or a rarity pick
// offering it (counted on its own line). Wrong is another code or a claimed wrong rarity. Unsure
// asks the user to pick the printing, reported with whether the photo's printing was offered.
// The bar: 0 wrong, and RUSH_MIN_RIGHT_SHARE right once the first run has set it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { decode } from 'jpeg-js'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { RUSH_MIN_RIGHT_SHARE } from '../../scripts/catalog/accuracy'
import { decodeFingerprints, type FingerprintIndex } from '../../src/shared/scan/fingerprintFile'
import { scanProfile } from '../../src/shared/scan/profiles'
import type { OcrBand, RgbaImage } from '../../src/shared/scan/types'
import { createOcr } from '../../src/main/scan/ocr'
import {
  cardsForImages,
  matchName,
  printingsByCode,
  printingsByNumber,
  printingsForCards
} from '../../src/main/repo/scan'
import { localScope } from '../../src/main/repo/scope'
import { resolveSignals, type ResolveContext } from '../../src/renderer/src/features/scan/resolve'
import { analyze } from '../../src/renderer/src/features/scan/vision/analyze'
import { findCandidates } from '../../src/renderer/src/features/scan/vision/candidates'
import { loadCv, type CV } from '../../src/renderer/src/features/scan/vision/cv'
import { centreCrop } from '../../src/renderer/src/features/scan/crop'
import { readFramed } from '../../src/renderer/src/features/scan/vision/framing'
import { scoreRush } from './helpers/rushScore'

vi.mock('@techstark/opencv-js', async () => {
  const { createRequire } = await import('node:module')
  return { default: createRequire(import.meta.url)('../../vendor/opencv/opencv.js') }
})

interface Truth {
  file: string
  /** 'ja/RD/KP16-JP025' */
  sourceId: string | null
  /** The printing's set_rarity: 'Secret Rare'. */
  version: string | null
  holder: string
  tester: string
}

interface Row {
  file: string
  tester: string
  holder: string
  card: string
  rarity: string
  /** right, wrong, unsure or none. */
  result: string
  rarityPick: boolean
  inOptions: boolean
  got: string
  why: string
  /** Tesseract's reads of the code bands. */
  code: string
  name: string
  /** The closest artwork's code and distance. */
  art: string
  /** The rank (1-based) of the first artwork of the photo's card among the closest, 0 if absent. */
  ownRank: number
  ms: number
}

const home = (p: string): string => p.replace(/^~/, homedir())
const DIR = process.env.SCAN_RUSH_DIR ? home(process.env.SCAN_RUSH_DIR) : undefined
const TRUTH = DIR ? join(DIR, 'rush-truth.json') : undefined
const WORK = DIR ? join(DIR, 'rush-work') : undefined
const WHOLE = process.env.SCAN_RUSH_WHOLE === '1'
const READY =
  !!DIR &&
  existsSync(TRUTH!) &&
  existsSync(join(WORK!, 'catalog.sqlite')) &&
  existsSync(join(WORK!, 'fingerprints-rush.bin'))
if (DIR && !READY)
  console.warn(`Rush real-photo run skipped: no rush-truth.json or rush-work/ in ${DIR}`)

const loadImage = (path: string): RgbaImage =>
  decode(readFileSync(path), { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 })

const hasPixels = (b: OcrBand): boolean => b.width > 0 && b.height > 0
const pct = (n: number, of: number): string => `${n}/${of} (${((100 * n) / (of || 1)).toFixed(1)}%)`
const quantile = (xs: number[], q: number): number =>
  [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * q))] ?? 0

function summary(rows: Row[]): Record<string, string | number> {
  return {
    photos: rows.length,
    right: pct(rows.filter((r) => r.result === 'right').length, rows.length),
    'rarity picks': rows.filter((r) => r.rarityPick).length,
    wrong: rows.filter((r) => r.result === 'wrong').length,
    unsure: `${rows.filter((r) => r.result === 'unsure').length} (${rows.filter((r) => r.inOptions).length} with it)`,
    none: rows.filter((r) => r.result === 'none').length,
    'own card top-1': pct(rows.filter((r) => r.ownRank === 1).length, rows.length),
    'code read': pct(rows.filter((r) => r.code).length, rows.length),
    median: `${quantile(
      rows.map((r) => r.ms),
      0.5
    )} ms`,
    p90: `${quantile(
      rows.map((r) => r.ms),
      0.9
    )} ms`
  }
}

describe.skipIf(!READY)('the Rush Duel scanner on real photos', () => {
  let cv: CV
  let index: FingerprintIndex
  let db: Database.Database
  const ocr = createOcr()
  const rows: Row[] = []
  const raws: Record<string, unknown> = {}
  const skipped: string[] = []
  let expected = 0

  beforeAll(async () => {
    cv = await loadCv()
    index = decodeFingerprints(readFileSync(join(WORK!, 'fingerprints-rush.bin')))
    db = new Database(join(WORK!, 'catalog.sqlite'), { readonly: true, fileMustExist: true })
    const scope = localScope("'rush'")
    const lookups: ResolveContext['lookups'] = {
      printingsByCode: async (code) => printingsByCode(db, code, scope),
      printingsByNumber: async (n) => printingsByNumber(db, n, scope),
      printingsForCards: async (ids) => printingsForCards(db, ids, scope),
      matchName: async (text) => matchName(db, text, scope),
      cardsForImages: async (ids) => cardsForImages(db, ids, scope)
    }
    const cardOfCode = db.prepare<[string], number>(
      `SELECT card_id FROM card_printings WHERE game = 'rush' AND set_code = ? COLLATE NOCASE LIMIT 1`
    )
    const truth = JSON.parse(readFileSync(TRUTH!, 'utf8')) as Truth[]
    const skipPath = TRUTH!.replace(/\.json$/, '.skip.json')
    const skip = new Map<string, string>(
      existsSync(skipPath)
        ? (JSON.parse(readFileSync(skipPath, 'utf8')) as { file: string; why: string }[]).map(
            (s) => [s.file, s.why]
          )
        : []
    )
    const profile = scanProfile('rush')

    for (const t of truth) {
      const path = join(DIR!, t.file)
      if (skip.has(t.file)) {
        skipped.push(`${t.file}: ${skip.get(t.file)}`)
        continue
      }
      expected++
      if (!t.sourceId || !t.version) {
        skipped.push(`${t.file}: no card`)
        continue
      }
      if (!existsSync(path)) {
        skipped.push(`${t.file}: no such file`)
        continue
      }
      // 'ja/RD/KP16-JP025': the language, then the code (which has a slash of its own).
      const code = t.sourceId.slice(t.sourceId.indexOf('/') + 1)
      const ownCard = cardOfCode.pluck().get(code)
      const img = loadImage(path)
      const start = performance.now()
      const signals = readFramed(
        img,
        WHOLE ? null : centreCrop(img.width, img.height),
        (im, first) => analyze(cv, im, index, null, true, false, profile, true, first, true),
        (im) => findCandidates(cv, im, profile)
      )
      const read = (bands: OcrBand[], kind: 'code' | 'name'): Promise<string[]> => {
        const withPixels = bands.filter(hasPixels)
        return signals.found && withPixels.length
          ? ocr.read(withPixels, kind).then(
              (xs) => xs.map((x) => x.trim()).filter(Boolean),
              () => []
            )
          : Promise.resolve([])
      }
      const [codes, names] = await Promise.all([
        read(signals.codeBands, 'code'),
        read(signals.nameBands, 'name')
      ])
      const signalsRead = {
        found: signals.found,
        quad: signals.quad,
        art: signals.art,
        codeTexts: codes,
        nameTexts: names,
        version: signals.version,
        slab: signals.slab
      }
      const outcome = await resolveSignals(
        { ...signalsRead, textBands: [], cues: null, look: null },
        {
          game: 'rush',
          setPrintings: null,
          defaultRarity: null,
          filterLanguage: 'ja',
          artDistance: async (a, b) => index.distanceBetween(a, b),
          lookups
        }
      )
      const ms = Math.round(performance.now() - start)
      if (process.env.SCAN_RUSH_OUT) raws[t.file] = signalsRead

      const score = scoreRush(outcome, { code, rarity: t.version })
      const got =
        outcome.kind === 'recognized'
          ? `${outcome.item.setCode} ${outcome.item.flag === null ? outcome.item.rarity : outcome.item.flag} (${outcome.item.via})`
          : '-'
      const cardsOfArt = signals.art.map((a) => cardsForImages(db, [a.imageId], scope)[0]?.cardId)
      const top = signals.art[0]
      const topCode = top
        ? (printingsForCards(
            db,
            cardsOfArt.slice(0, 1).filter((x) => x !== undefined),
            scope
          ).find((p) => p.imageIds.includes(top.imageId))?.setCode ?? '?')
        : '-'
      rows.push({
        file: t.file.replace(/^shots-rush\//, '').slice(0, 8),
        tester: t.tester,
        holder: t.holder,
        card: code,
        rarity: t.version,
        result: score.result,
        rarityPick: score.rarityPick,
        inOptions: score.inOptions,
        got,
        why: score.why,
        code: codes.join(' | '),
        name: names.join(' | '),
        art: top ? `${topCode} @${top.distance}` : '-',
        ownRank: ownCard === undefined ? 0 : cardsOfArt.indexOf(ownCard) + 1,
        ms
      })
    }
    console.table(rows)
    if (process.env.SCAN_RUSH_OUT)
      writeFileSync(
        home(process.env.SCAN_RUSH_OUT),
        JSON.stringify({ rows, raws, skipped }, null, 1)
      )
    if (skipped.length) console.log(`Left out:\n  ${skipped.join('\n  ')}`)
    const groups: Record<string, Row[]> = { all: rows }
    for (const holder of new Set(rows.map((r) => r.holder)))
      groups[holder] = rows.filter((r) => r.holder === holder)
    for (const tester of new Set(rows.map((r) => r.tester)))
      groups[`by ${tester}`] = rows.filter((r) => r.tester === tester)
    console.table(Object.fromEntries(Object.entries(groups).map(([k, rs]) => [k, summary(rs)])))
  }, 3_600_000)

  afterAll(async () => {
    await ocr.dispose()
    db?.close()
  })

  it('ran on every truth row not left out', () => {
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.length).toBe(expected)
  })

  it('names no card, code or rarity wrong', () => {
    expect(
      rows
        .filter((r) => r.result === 'wrong')
        .map((r) => `${r.file} (${r.card} ${r.rarity}) as ${r.got}: ${r.why}`)
    ).toEqual([])
  })

  it.skipIf(RUSH_MIN_RIGHT_SHARE === null)(
    `names the right printing on at least ${(RUSH_MIN_RIGHT_SHARE ?? 0) * 100}% of the photos`,
    () => {
      const right = rows.filter((r) => r.result === 'right').length
      expect(right).toBeGreaterThanOrEqual(Math.ceil(rows.length * (RUSH_MIN_RIGHT_SHARE ?? 0)))
    }
  )
})
