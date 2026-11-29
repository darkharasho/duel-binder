/**
 * Builds src/shared/scan/ascPatterns.json, the Ascended Heroes reverse pattern templates
 * (ascPattern.ts): each pattern's mean foil, as left in its labelled frames once the card's plain
 * art is cleared from the window. Also scores every frame against templates made without its own
 * card's frames, the way a card never seen would be read, and Normal photos against their own art,
 * which no pattern may be named on; then sweeps the floor and lean and prints what each would name.
 *
 *   vite build --config scripts/catalog/vite.config.ts && node out/catalog/asc-patterns.mjs <dir> [--write]
 *
 * Run from the repo root. <dir> holds:
 *   frames.jsonl     rows { file, setCode, pattern, use }: pattern energy, rocket or a ball's name
 *   upright/         <frame name>.png, the scan's upright card (the real-photo test's SCAN_PKM_UPRIGHT)
 *   normal-art/      <number>.png, each card's plain catalog art
 *   types.json       { "ASC 001/217": "Grass", ... }: each card's energy type, as the catalog has it
 *   me-normals/      optional: truth.json ({ file, sourceId } rows), upright/ and art/<me05-nnn>.png,
 *                    Normal photos of cards of the same frame
 * The frames are private and stay out of the repo. Without --write, nothing is written.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import {
  ascRef,
  ascResidual,
  type AscPattern,
  type AscTemplates
} from '../../src/shared/scan/ascPattern'
import { ASC_LEAN_MIN, ASC_SYMBOL_MIN } from '../../src/shared/scan/thresholds'

const OUT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../..',
  'src/shared/scan/ascPatterns.json'
)
const PATTERNS: AscPattern[] = ['energy', 'ball', 'rocket']

interface Shot {
  file: string
  card: string
  pattern: AscPattern | 'normal'
  residual: Float32Array
  fit: number
}

const dot = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s / a.length
}

/** The mean of windows, z-normalised again, rounded to 3 places; null with none. */
function average(windows: Float32Array[]): number[] | null {
  if (!windows.length) return null
  const out = new Float64Array(windows[0].length)
  for (const w of windows) for (let i = 0; i < w.length; i++) out[i] += w[i] / windows.length
  let sum = 0
  let sq = 0
  for (const v of out) {
    sum += v
    sq += v * v
  }
  const mean = sum / out.length
  const sd = Math.sqrt(Math.max(1e-9, sq / out.length - mean * mean))
  return [...out].map((v) => Math.round(((v - mean) / sd) * 1000) / 1000)
}

/** Each pattern's template; one with no frames (a partial run) is all zeros, matching nothing. */
function templatesOf(shots: Shot[]): AscTemplates {
  const n = shots[0].residual.length
  const of = (p: AscPattern): number[] =>
    average(shots.filter((s) => s.pattern === p).map((s) => s.residual)) ??
    new Array<number>(n).fill(0)
  return { energy: of('energy'), ball: of('ball'), rocket: of('rocket') }
}

function load(path: string): { width: number; height: number; data: Uint8Array } {
  const png = PNG.sync.read(readFileSync(path))
  return { width: png.width, height: png.height, data: png.data }
}

function named(
  s: { energy: number; ball: number; rocket: number },
  other: 'ball' | 'rocket',
  min: number,
  lean: number
): AscPattern | null {
  const e = s.energy
  const o = s[other]
  if (Math.max(e, o) < min || Math.abs(o - e) < lean) return null
  return o > e ? other : 'energy'
}

function main(): void {
  const [dirArg, flag] = process.argv.slice(2)
  if (!dirArg) throw new Error('usage: asc-patterns <dir> [--write]')
  const dir = resolve(dirArg)
  const rows = readFileSync(join(dir, 'frames.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as { file: string; setCode: string; pattern: string; use: boolean })
  const refs = new Map<string, number[]>()
  const refOf = (card: string): number[] | null => {
    if (!refs.has(card)) {
      const path = join(dir, 'normal-art', `${card.split(' ')[1].split('/')[0]}.png`)
      if (!existsSync(path)) return null
      refs.set(card, ascRef(load(path)))
    }
    return refs.get(card)!
  }
  const shots: Shot[] = []
  const skipped: string[] = []
  for (const r of rows) {
    if (!r.use) continue
    const path = join(dir, 'upright', basename(r.file).replace(/\.[^.]+$/, '.png'))
    const ref = refOf(r.setCode)
    if (!existsSync(path) || !ref) continue
    const read = ascResidual(load(path), ref)
    if (!read) {
      skipped.push(basename(path))
      continue
    }
    const pattern: AscPattern =
      r.pattern === 'energy' ? 'energy' : r.pattern === 'rocket' ? 'rocket' : 'ball'
    shots.push({ file: basename(path), card: r.setCode, pattern, ...read })
  }
  // Normal photos of cards of the same frame, each read against its own plain art.
  const normals: Shot[] = []
  const meDir = join(dir, 'me-normals')
  if (existsSync(join(meDir, 'truth.json'))) {
    const truth = JSON.parse(readFileSync(join(meDir, 'truth.json'), 'utf8')) as {
      file: string
      sourceId: string
    }[]
    for (const t of truth) {
      const path = join(meDir, 'upright', basename(t.file).replace(/\.[^.]+$/, '.png'))
      const artPath = join(meDir, 'art', `${t.sourceId.replace(/^en\//, '')}.png`)
      if (!existsSync(path) || !existsSync(artPath)) continue
      const read = ascResidual(load(path), ascRef(load(artPath)))
      if (read) normals.push({ file: basename(path), card: t.sourceId, pattern: 'normal', ...read })
    }
  }
  // A card's other pattern: Team Rocket cards' R, every other card's ball.
  const rocketCards = new Set(shots.filter((s) => s.pattern === 'rocket').map((s) => s.card))
  const otherOf = (card: string): 'ball' | 'rocket' => (rocketCards.has(card) ? 'rocket' : 'ball')
  // Held out by card: each frame scored by templates made without that card's frames, its energy
  // by its own type's symbol where other cards of the type have one. A Normal photo is scored by
  // every type's symbol and the best kept, the strictest reading.
  const types: Record<string, string> = JSON.parse(readFileSync(join(dir, 'types.json'), 'utf8'))
  const byType = (from: Shot[]): Record<string, number[]> => {
    const out: Record<string, number[]> = {}
    for (const type of new Set(Object.values(types))) {
      const t = average(
        from.filter((o) => o.pattern === 'energy' && types[o.card] === type).map((o) => o.residual)
      )
      if (t) out[type] = t
    }
    return out
  }
  const all: AscTemplates & { byType: Record<string, number[]> } = {
    ...templatesOf(shots),
    byType: byType(shots)
  }
  const scored = [...shots, ...normals].map((s) => {
    const t = s.pattern === 'normal' ? all : templatesOf(shots.filter((o) => o.card !== s.card))
    const energies =
      s.pattern === 'normal'
        ? [t.energy, ...Object.values(all.byType)]
        : [
            average(
              shots
                .filter(
                  (o) =>
                    o.card !== s.card && o.pattern === 'energy' && types[o.card] === types[s.card]
                )
                .map((o) => o.residual)
            ) ?? t.energy
          ]
    const scores = {
      energy: Math.max(...energies.map((e) => dot(s.residual, e))),
      ball: dot(s.residual, t.ball),
      rocket: dot(s.residual, t.rocket)
    }
    return { s, scores }
  })
  const round = (n: number): number => Math.round(n * 1000) / 1000
  for (const { s, scores } of scored) {
    const others: ('ball' | 'rocket')[] =
      s.pattern === 'normal' ? ['ball', 'rocket'] : [otherOf(s.card)]
    const n =
      others.map((o) => named(scores, o, ASC_SYMBOL_MIN, ASC_LEAN_MIN)).find(Boolean) ?? null
    const mark = n === null ? '-' : n === s.pattern ? 'ok' : 'WRONG'
    const show = {
      e: round(scores.energy),
      b: round(scores.ball),
      r: round(scores.rocket),
      fit: round(s.fit)
    }
    console.log(`${s.file}\t${s.card}\t${s.pattern}\t${n ?? '-'}\t${mark}\t${JSON.stringify(show)}`)
  }
  const tally = (min: number, lean: number): Record<string, number> => {
    let right = 0
    let wrong = 0
    let normal = 0
    for (const { s, scores } of scored) {
      if (s.pattern === 'normal') {
        normal += named(scores, 'ball', min, lean) || named(scores, 'rocket', min, lean) ? 1 : 0
        continue
      }
      const n = named(scores, otherOf(s.card), min, lean)
      if (n === s.pattern) right++
      else if (n) wrong++
    }
    return { min, lean, right, wrong, normal, of: shots.length, normals: normals.length }
  }
  if (skipped.length) console.log(`no window read: ${skipped.join(' ')}`)
  console.table([tally(ASC_SYMBOL_MIN, ASC_LEAN_MIN)])
  const sweep: Record<string, number>[] = []
  for (let min = 0; min <= 0.6001; min += 0.05)
    for (let lean = 0.02; lean <= 0.4001; lean += 0.02) {
      const t = tally(Math.round(min * 100) / 100, Math.round(lean * 100) / 100)
      if (t.wrong === 0 && t.normal === 0) sweep.push(t)
    }
  sweep.sort((a, b) => b.right - a.right || b.min - a.min || b.lean - a.lean)
  console.log('clean settings (no wrong, no Normal named), best first:')
  console.table(sweep.slice(0, 10))
  if (flag === '--write') {
    const missing = PATTERNS.filter((p) => !shots.some((s) => s.pattern === p))
    if (missing.length) throw new Error(`no frames of ${missing.join(', ')}: not written`)
    writeFileSync(OUT, JSON.stringify(all) + '\n')
    console.log(`wrote ${OUT}`)
  }
}

main()
