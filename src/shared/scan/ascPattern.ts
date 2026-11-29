// Which reverse of an Ascended Heroes card a photo shows. The set prints each common and uncommon in
// two reverse holos with one big symbol foiled across the middle of the body: an energy symbol, or
// (by card) a Poké, Friend, Love, Quick or Dusk Ball, or a Team Rocket card's R. The catalog knows
// which ball a card has, so the balls share one template.
//
// The foil is faint next to the card's own print (the attack text runs across it), so the photo's
// window is first cleared of the print: less its share of the same window of the card's plain art
// (ascRefs.json, by scripts/scan/asc-refs.ts). What is left is the foil, matched against each
// pattern's mean of that residue (ascPatterns.json, by scripts/scan/asc-patterns.ts from
// Grimmeister's phone clips). Everything is read in luma, at half the shrink's size.
import refs from './ascRefs.json'
import templates from './ascPatterns.json'
import { blur, shrink, type Shrunk, window } from './gemPattern'
import { ASC_LEAN_MIN, ASC_SYMBOL_MIN } from './thresholds'
import type { RgbaImage } from './types'

/**
 * An upright card's pattern scores, or null when none could be read. energy, ball, rocket: how well
 * the foil left once the print is cleared matches each pattern's (normalised cross-correlation,
 * -1 to 1). fit: how well the photo's window matches the plain art's at all.
 */
export interface AscScores {
  energy: number
  ball: number
  rocket: number
  fit?: number
}

/** The pattern a card's reverse shows: its energy symbol or its other one. */
export type AscPattern = 'energy' | 'ball' | 'rocket'

/** Each pattern's mean foil, and the energy symbol's by the card's type where frames had it. */
export type AscTemplates = Record<AscPattern, ArrayLike<number>> & {
  byType?: Record<string, ArrayLike<number>>
}

/** Where on the shrunk card (gemPattern's W x H) the symbol sits: the middle of the body. */
export const ASC_SYMBOL = { x0: 20, y0: 60, w: 44, h: 46 }
/** The size windows are read and stored at: ASC_SYMBOL's box shrunk by f. */
export const ASC_REF = { f: 2, w: 22, h: 23 }
/** How far the photo's window is slid to line up with the art's: a straightened photo is off by a few pixels. */
const SHIFT = 4

const dot = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s / a.length
}

/** Zero mean, unit deviation; null when flat or not finite. */
function normalise(v: Float32Array): Float32Array | null {
  let sum = 0
  let sq = 0
  for (const x of v) {
    sum += x
    sq += x * x
  }
  const mean = sum / v.length
  const sd = Math.sqrt(Math.max(0, sq / v.length - mean * mean))
  if (!(sd > 1e-6)) return null
  return v.map((x) => (x - mean) / sd)
}

/** The symbol's window of a blurred luma card at an offset, at ASC_REF's size. */
function small(luma: Float32Array, dx: number, dy: number): Float32Array | null {
  const w = window(luma, ASC_SYMBOL, dx, dy)
  const out = new Float32Array(ASC_REF.w * ASC_REF.h)
  for (let y = 0; y < ASC_REF.h * ASC_REF.f; y++)
    for (let x = 0; x < ASC_REF.w * ASC_REF.f; x++)
      out[Math.floor(y / ASC_REF.f) * ASC_REF.w + Math.floor(x / ASC_REF.f)] +=
        w[y * ASC_SYMBOL.w + x]
  return normalise(out)
}

const lumaOf = (card: RgbaImage | Shrunk): Float32Array =>
  blur(('channels' in card ? card : shrink(card)).channels[0])

/** The reference window of a card's plain art (842x1228, or any size of that shape). */
export function ascRef(art: RgbaImage): number[] {
  const w = small(lumaOf(art), 0, 0)
  return w ? Array.from(w) : new Array<number>(ASC_REF.w * ASC_REF.h).fill(0)
}

/**
 * The foil of an upright card: its window lined up with the art's, less the art's share of it,
 * normalised; and how well it lined up. Null when the window is flat.
 */
export function ascResidual(
  card: RgbaImage | Shrunk,
  ref: ArrayLike<number>
): { residual: Float32Array; fit: number } | null {
  const luma = lumaOf(card)
  let fit = -2
  let at: Float32Array | null = null
  for (let dy = -SHIFT; dy <= SHIFT; dy++)
    for (let dx = -SHIFT; dx <= SHIFT; dx++) {
      const w = small(luma, dx, dy)
      if (!w) continue
      const c = dot(w, ref)
      if (c > fit) {
        fit = c
        at = w
      }
    }
  if (!at) return null
  const lined = at
  const residual = normalise(lined.map((v, i) => v - fit * ref[i]))
  return residual && { residual, fit }
}

/**
 * The pattern scores of an upright card against its plain art's reference window. The energy
 * symbol differs by type, so a card's own type's template is used when there is one.
 */
export function ascScores(
  card: RgbaImage | Shrunk,
  ref: ArrayLike<number>,
  type?: string | null,
  t: AscTemplates = templates as unknown as AscTemplates
): AscScores | null {
  const r = ascResidual(card, ref)
  if (!r) return null
  const round = (n: number): number => Math.round(n * 1000) / 1000
  return {
    energy: round(dot(r.residual, (type && t.byType?.[type]) || t.energy)),
    ball: round(dot(r.residual, t.ball)),
    rocket: round(dot(r.residual, t.rocket)),
    fit: round(r.fit)
  }
}

/**
 * Which of a card's two reverses the scores name, given its other pattern (a ball, or a Team Rocket
 * card's R): the better of energy and that one, when it matches well enough and beats the other by
 * the lean. Null otherwise, and on a Normal, whose cleared window is only noise.
 */
export function ascPattern(
  s: AscScores | null | undefined,
  other: 'ball' | 'rocket'
): AscPattern | null {
  if (!s) return null
  const e = s.energy
  const o = s[other]
  if (Math.max(e, o) < ASC_SYMBOL_MIN || Math.abs(o - e) < ASC_LEAN_MIN) return null
  return o > e ? other : 'energy'
}

/** A reference window as stored: each value times 32, clamped to a signed byte, in base64. */
export function encodeRef(ref: ArrayLike<number>): string {
  const bytes = Uint8Array.from(ref, (v) => Math.max(-128, Math.min(127, Math.round(v * 32))) & 255)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}

export function decodeRef(stored: string): number[] {
  const bin = atob(stored)
  const out = new Array<number>(bin.length)
  for (let i = 0; i < bin.length; i++) {
    const b = bin.charCodeAt(i)
    out[i] = (b > 127 ? b - 256 : b) / 32
  }
  return out
}

export interface AscRef {
  ref: number[]
  /** The card's energy type, as the catalog has it: Grass, Fire, ... */
  type: string
}

const decoded = new Map<number, AscRef>()

/** The reference window and type of an Ascended Heroes artwork; null for any other. */
export function ascRefOf(imageId: number): AscRef | null {
  const had = decoded.get(imageId)
  if (had) return had
  // Stored as "<type>:<window>".
  const stored = (refs.refs as Record<string, string>)[String(imageId)]
  if (!stored) return null
  const at = stored.indexOf(':')
  const got = { type: stored.slice(0, at), ref: decodeRef(stored.slice(at + 1)) }
  decoded.set(imageId, got)
  return got
}
