import { describe, expect, it } from 'vitest'
import templates from '../../src/shared/scan/ascPatterns.json'
import refsFile from '../../src/shared/scan/ascRefs.json'
import {
  ASC_REF,
  ASC_SYMBOL,
  ascPattern,
  ascRef,
  ascRefOf,
  ascScores,
  decodeRef,
  encodeRef,
  type AscScores
} from '../../src/shared/scan/ascPattern'
import { H, W } from '../../src/shared/scan/gemPattern'
import { ASC_LEAN_MIN, ASC_SYMBOL_MIN } from '../../src/shared/scan/thresholds'
import type { RgbaImage } from '../../src/shared/scan/types'

const CARD_W = 842
const CARD_H = 1228

/**
 * A card's plain art: grey with soft printed stripes and blobs, the same every call, so a photo of it
 * can be made by drawing a foil symbol on top.
 */
function art(): Float32Array {
  const v = new Float32Array(W * H)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      v[y * W + x] = 128 + 30 * Math.sin(x / 3.1) * Math.cos(y / 4.7) + 20 * Math.sin((x + y) / 9)
  return v
}

/** Lightens art by a half-size template drawn over the symbol's box, as foil would show. */
function withSymbol(base: Float32Array, values: ArrayLike<number>, strength = 25): Float32Array {
  const v = base.slice()
  for (let y = 0; y < ASC_REF.h * ASC_REF.f; y++)
    for (let x = 0; x < ASC_REF.w * ASC_REF.f; x++) {
      const t = values[Math.floor(y / ASC_REF.f) * ASC_REF.w + Math.floor(x / ASC_REF.f)]
      v[(ASC_SYMBOL.y0 + y) * W + ASC_SYMBOL.x0 + x] += strength * t
    }
  return v
}

/** An upright card from a shrunk grey card: each shrunk pixel a block, as the shrink reads back. */
function card(grey: Float32Array): RgbaImage {
  const data = new Uint8ClampedArray(CARD_W * CARD_H * 4)
  for (let y = 0; y < CARD_H; y++)
    for (let x = 0; x < CARD_W; x++) {
      const g =
        grey[
          Math.min(H - 1, Math.floor((y * H) / CARD_H)) * W +
            Math.min(W - 1, Math.floor((x * W) / CARD_W))
        ]
      const i = (y * CARD_W + x) * 4
      data[i] = data[i + 1] = data[i + 2] = Math.max(0, Math.min(255, g))
      data[i + 3] = 255
    }
  return { width: CARD_W, height: CARD_H, data }
}

describe('ascScores', () => {
  const plain = art()
  const ref = ascRef(card(plain))

  it('names the foil drawn over the card art, against that art', () => {
    // A Grass card: its energy is the Grass symbol, which the set-wide energy mean is too near the
    // ball's to tell apart.
    const drawn = { energy: templates.byType.Grass, ball: templates.ball, rocket: templates.rocket }
    for (const p of ['energy', 'ball', 'rocket'] as const) {
      const s = ascScores(card(withSymbol(plain, drawn[p])), ref, 'Grass')
      expect(s).not.toBeNull()
      expect(ascPattern(s, p === 'energy' ? 'ball' : p)).toBe(p)
    }
  })

  it('names nothing on the plain art itself, a Normal', () => {
    const s = ascScores(card(plain), ref, 'Grass')
    expect(ascPattern(s, 'ball')).toBeNull()
    expect(ascPattern(s, 'rocket')).toBeNull()
  })

  it("reads energy against the card's own type's symbol when there is one", () => {
    const t = { ...templates, energy: templates.ball, byType: { Fire: templates.energy } }
    const photo = card(withSymbol(plain, templates.energy))
    expect(ascPattern(ascScores(photo, ref, 'Fire', t), 'rocket')).toBe('energy')
    // Another type falls back to the set-wide energy symbol (here the ball's, so it leans ball).
    expect(ascScores(photo, ref, 'Water', t)!.energy).toBeLessThan(
      ascScores(photo, ref, 'Fire', t)!.energy
    )
  })

  it('scores nothing on a flat card, which has no window to read', () => {
    expect(ascScores(card(new Float32Array(W * H).fill(128)), ref)).toBeNull()
  })
})

describe('ascPattern', () => {
  const at = (s: Partial<AscScores>): AscScores => ({ energy: 0, ball: 0, rocket: 0, ...s })
  const top = ASC_SYMBOL_MIN + 0.1

  it("names the card's other pattern or energy only past the floor and by the lean", () => {
    expect(ascPattern(at({ ball: top, energy: top - ASC_LEAN_MIN - 0.01 }), 'ball')).toBe('ball')
    expect(ascPattern(at({ energy: top, ball: top - ASC_LEAN_MIN - 0.01 }), 'ball')).toBe('energy')
    expect(ascPattern(at({ ball: top, energy: top - ASC_LEAN_MIN + 0.01 }), 'ball')).toBeNull()
    expect(ascPattern(at({ ball: ASC_SYMBOL_MIN - 0.01, energy: -0.5 }), 'ball')).toBeNull()
  })

  it("weighs only the card's own other pattern", () => {
    // A Team Rocket card has no ball: a ball-like read says nothing about it.
    expect(ascPattern(at({ ball: top, energy: -0.5, rocket: -0.5 }), 'rocket')).toBeNull()
    expect(ascPattern(null, 'ball')).toBeNull()
  })
})

describe('reference windows', () => {
  it('round-trip through their stored form', () => {
    const ref = ascRef(card(art()))
    const back = decodeRef(encodeRef(ref))
    expect(back).toHaveLength(ASC_REF.w * ASC_REF.h)
    back.forEach((v, i) => expect(v).toBeCloseTo(ref[i], 1))
  })

  it('are stored for Ascended Heroes art only', () => {
    expect(ascRefOf(1)).toBeNull()
  })

  it("carry the card's energy type", () => {
    const [id] = Object.keys(refsFile.refs)
    const got = ascRefOf(Number(id))
    expect(got?.type).toMatch(/^[A-Z][a-z]+$/)
    expect(got?.ref).toHaveLength(ASC_REF.w * ASC_REF.h)
  })
})
