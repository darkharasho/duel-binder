import { surePrinting } from '../owned'
import type { ScanDraft } from '../resolve'
import { priceRange, shownPhoto, versionToPick } from '../scanLook'

export const NORMAL_MS = 4000
export const HIT_MS = 8000
export const FADE_MS = 250

export interface Pull {
  key: number
  /** The id it went to the main window under, whose acknowledgement counts its copies. */
  id?: string
  game?: ScanDraft['game']
  cardId: number
  /** Null while the printing is unsure, so its owned count covers the whole card. */
  printingId: number | null
  name: string
  imageId: number
  /** The printing whose own photo shows (shownPhoto): a sure printing, or one whose art a scan told. */
  photoId: number | null
  setCode: string | null
  setName: string | null
  rarity: string | null
  price: number | null
  /** Its printings' price range, under the assumed price when the printing isn't certain. */
  range: { low: number; high: number } | null
  /** A graded slab, priced as the raw card. */
  raw: boolean
  hit: boolean
  /** The scanner's best guess, so viewers can see it may be corrected. */
  guess?: true
}

/**
 * A pull shows the drafted printing's price. A draft whose printing or rarity isn't certain also
 * shows its options' price range; a Pick printing draft shows no set or rarity, and is a hit on its
 * assumed price, as it counts in the summary.
 * A Pokémon card whose version is unsure, or a Rush Duel card whose printing or rarity is,
 * shows only the range and no rarity: its drafted printing is a placeholder, so its price and
 * rarity are no one version's. A best guess is marked as one and is never a hit:
 * the hit moment is for a card known to be in hand.
 */
export function pullOf(d: ScanDraft, hitPrice: number, key: number): Pull {
  const picked = d.options.find((o) => o.printingId === d.printingId)
  const price = versionToPick(d) ? null : (picked?.price ?? null)
  const range = d.flag === 'pick-printing' || d.flag === 'check-rarity' ? priceRange(d) : null
  const base = {
    key,
    game: d.game,
    cardId: d.cardId,
    printingId: surePrinting(d),
    name: d.name,
    imageId: d.imageId,
    photoId: shownPhoto(d),
    price,
    range,
    raw: d.slab === true,
    ...(d.guess ? { guess: true as const } : {})
  }
  const hit = !d.guess && price !== null && price >= hitPrice
  if (d.flag === 'pick-printing')
    return { ...base, setCode: null, setName: null, rarity: null, hit }
  const rarity = versionToPick(d) ? null : d.rarity
  return { ...base, setCode: d.setCode, setName: picked?.setName ?? null, rarity, hit }
}

export interface OverlayState {
  showing: Pull | null
  until: number
  pending: Pull | null
}

export const NO_OVERLAY: OverlayState = { showing: null, until: 0, pending: null }

/** A new pull shows at once, except that a normal pull waits (latest only) behind a showing hit. */
export function pushPull(s: OverlayState, p: Pull, now: number): OverlayState {
  if (s.showing?.hit && now < s.until && !p.hit) return { ...s, pending: p }
  return {
    showing: p,
    until: now + (p.hit ? HIT_MS : NORMAL_MS),
    pending: p.hit ? s.pending : null
  }
}

/**
 * A pull corrected on the list shows at once, even over a hit (most often the very pull it
 * corrects); a normal pull waiting behind that hit still waits its turn.
 */
export function showPull(s: OverlayState, p: Pull, now: number): OverlayState {
  return { showing: p, until: now + (p.hit ? HIT_MS : NORMAL_MS), pending: s.pending }
}

/**
 * Expires what's showing at `until`. A hit with a normal pull waiting first shows nothing for
 * FADE_MS (so it fades out); the waiting pull then shows for NORMAL_MS from that moment.
 */
export function tickOverlay(s: OverlayState, now: number): OverlayState {
  if (!s.showing) {
    if (!s.pending || now < s.until) return s
    return { showing: s.pending, until: now + NORMAL_MS, pending: null }
  }
  if (now < s.until) return s
  if (s.pending) {
    return s.showing.hit
      ? { showing: null, until: s.until + FADE_MS, pending: s.pending }
      : { showing: s.pending, until: now + NORMAL_MS, pending: null }
  }
  return NO_OVERLAY
}
