import { toDigits } from './setCode'

/**
 * Rush Duel set codes: `RD/` + a four-character set (`KP16`, `5TH1`, `SD0A`) + `-JP` + the card's
 * number, three digits (`025`) or a letter and two digits (`5THS-JPA03`, `KP21-JPS01`). Every
 * Rush printing in the catalog is Japanese, so the region is always `JP`.
 */
const TYPED = /^(?:RD\/)?([A-Z0-9]{4})-?JP([0-9]{3}|[A-Z][0-9]{2})$/

/**
 * A typed code in the catalog's `set_code` form, `RD/KP16-JP025`: `RD/` and the dash are
 * optional, case and spaces don't matter (`kp16 jp025`, `rd/kp16-jp025`). Null for anything else,
 * a Yu-Gi-Oh! (`LOB-EN001`) or One Piece (`OP05-119`) number included.
 */
export function normalizeRushCode(text: string): string | null {
  const t = text.toUpperCase().replace(/\s+/g, '')
  const m = TYPED.exec(t.replace(/^(?:RD\/)?([A-Z0-9]{4})JP/, '$1-JP'))
  return m ? `RD/${m[1]}-JP${m[2]}` : null
}

const IN_TEXT = /(?:RD\/)?([A-Z0-9]{4})\s*[-–]?\s*JP([A-Z0-9]{3})/g

/** Characters tesseract mixes up in a set code, each with what it may have been. */
const CONFUSED: Record<string, string> = {
  '0': 'O',
  O: '0',
  '1': 'IL',
  I: '1L',
  L: '1I',
  '5': 'S',
  S: '5',
  '8': 'B',
  B: '8',
  '6': 'G',
  G: '6',
  '2': 'Z',
  Z: '2'
}

/** Letters that read as digits and start no Rush number, so a number starting with one is digits. */
const DIGIT_LOOKALIKES = new Set(['O', 'I', 'L', 'Z', 'G'])

/** The read set and every spelling it may have been, one confusable character swapped or more. */
function spellings(prefix: string): string[] {
  let out = ['']
  for (const c of prefix) out = out.flatMap((s) => [...c, ...(CONFUSED[c] ?? '')].map((x) => s + x))
  return out
}

/**
 * The numbers a read could be. Three digits once OCR's letters are put back as digits. A first
 * letter that also starts real numbers (`S01` in `KP21-JPS01`, `B09`) gives both readings, and the
 * catalog decides; one that never does (`O`, `I`) is a digit.
 */
function numbers(read: string): string[] {
  const out: string[] = []
  const digits = toDigits(read)
  if (/^\d{3}$/.test(digits)) out.push(digits)
  const tail = toDigits(read.slice(1))
  if (/^[A-Z]$/.test(read[0]) && !DIGIT_LOOKALIKES.has(read[0]) && /^\d{2}$/.test(tail))
    out.push(read[0] + tail)
  return out
}

/**
 * Every Rush code in OCR text, as `RD/KP16-JP025`, once each. With the catalog's `prefixes`
 * (`numberPrefixes()`, `RD/KP16`), a read set is kept only when it, or exactly one spelling of it
 * with confusable characters swapped (`KPL6` → `KP16`, `0RP4` → `ORP4`), is a known set.
 */
export function findRushCodes(text: string, prefixes?: readonly string[]): string[] {
  const known = prefixes && new Set(prefixes.map((p) => p.replace(/^RD\//, '')))
  const out: string[] = []
  for (const m of text.toUpperCase().matchAll(IN_TEXT)) {
    let prefix = m[1]
    if (known && !known.has(prefix)) {
      const matches = [...new Set(spellings(prefix))].filter((s) => known.has(s))
      if (matches.length !== 1) continue
      prefix = matches[0]
    }
    for (const n of numbers(m[2])) {
      const code = `RD/${prefix}-JP${n}`
      if (!out.includes(code)) out.push(code)
    }
  }
  return out
}
