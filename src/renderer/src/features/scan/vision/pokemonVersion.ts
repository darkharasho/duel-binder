// Which version of a Pokémon card (Normal, Reverse Holofoil, Holofoil...) the foil shows, named
// only when it is decisive: a range across the versions is always an acceptable answer.
import type { ScanProfile } from '@shared/scan/profiles'
import {
  VERSION_ART_FOIL_MIN,
  VERSION_FRAME_PLAIN_MAX,
  VERSION_OTHER_RATIO,
  VERSION_REFERENCE_RATIO
} from '@shared/scan/thresholds'
import { bodyStats, type BodyStats } from '@shared/scan/reverseHolo'
import { ascRefOf, ascScores, type AscScores } from '@shared/scan/ascPattern'
import { gemScores, shrink, type GemScores } from '@shared/scan/gemPattern'
import type { RgbaImage } from '@shared/scan/types'
import { texture } from './foil'

export interface VersionCues {
  /** Texture of the frame strips: a reverse holo's foil shines across the frame. */
  frame: number
  /** Texture of the art window: a holo's foil shines on the art. */
  art: number
  /** Texture of the text box, the same card's yardstick for noise and detailed print. */
  reference: number
  /** The "1st Edition" stamp; never read yet, so a 1st Edition version is never named from it. */
  firstEdition: 'unknown'
  /** Body brightness against the art, and body evenness: the reverse holo check's input. */
  body: BodyStats
  /** How well the Gem Pack patterns' templates match: which version of a Gem Pack card it is. */
  gem?: GemScores
  /**
   * Ascended Heroes' reverse pattern scores (ascPattern.ts), by the matched art's image id: each
   * is read against that art's plain window. Only art with a reference has any.
   */
  asc?: Record<number, AscScores>
}

/** How many of the matched artworks are read for an Ascended Heroes pattern: the likeliest. */
const ASC_ART_DEPTH = 3

/**
 * The foil cues of an upright, straightened card (842x1228), measured like Yu-Gi-Oh's surface
 * (vision/foil.ts), all as the median fine texture; null for a game with no foil boxes.
 */
export function pokemonVersionCues(
  card: RgbaImage,
  profile: ScanProfile,
  artIds: readonly number[] = []
): VersionCues | null {
  if (!profile.foil) return null
  const asc: Record<number, AscScores> = {}
  let small: ReturnType<typeof shrink> | null = null
  for (const id of artIds.slice(0, ASC_ART_DEPTH)) {
    const ref = ascRefOf(id)
    if (!ref) continue
    small ??= shrink(card)
    const s = ascScores(small, ref.ref, ref.type)
    if (s) asc[id] = s
  }
  const strips = profile.foil.frame.map((box) => texture(card, box).floor)
  return {
    frame: strips.reduce((a, b) => a + b, 0) / strips.length,
    art: texture(card, profile.foil.art).floor,
    reference: texture(card, profile.foil.reference).floor,
    firstEdition: 'unknown',
    body: bodyStats(card),
    gem: gemScores(card),
    ...(Object.keys(asc).length ? { asc } : {})
  }
}

/** The versions that carry no stamp; any other label (1st Edition, a promo stamp) is never named. */
const UNSTAMPED = ['Normal', 'Holofoil', 'Reverse Holofoil']

/**
 * The label among options (the versions' labels) the cues name, or null. Foil on the art well
 * over a plain frame is Holofoil, and must also stand well over the card's text box, so noise or
 * detail across the card names nothing. Foil on the frame never names Reverse Holofoil: on real
 * photos a Normal card's frame reads as foil as often as a reverse holo's (a Normal Pawniard was
 * named Reverse Holofoil), so the price is left a range. A card with a stamped version among the
 * options is never named, as the stamp isn't read to tell it from its unstamped twin.
 */
export function pokemonVersion(cues: VersionCues | null, options: string[]): string | null {
  if (!cues || !options.every((o) => UNSTAMPED.includes(o))) return null
  const holo =
    cues.art >= VERSION_ART_FOIL_MIN &&
    cues.frame <= VERSION_FRAME_PLAIN_MAX &&
    cues.art >= cues.frame * VERSION_OTHER_RATIO &&
    cues.art >= cues.reference * VERSION_REFERENCE_RATIO
  return holo && options.includes('Holofoil') ? 'Holofoil' : null
}
