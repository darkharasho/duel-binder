// Types for set.js: the portal's Rush sweep and the sweepKey pin test import from it.
export const RARITY_ALIASES: Readonly<Record<string, string>>
export const RUSH_RARITY_ALIASES: Readonly<Record<string, string>>
export function sweepKey(code: string): string
export function parseListing(
  title: string,
  key: string
): { code: string | null; rarity: string | null }
/** Every Rush Duel rarity (catalog set_rarity names) the text names. */
export function rushRaritiesIn(text: string): string[]
/** The one Rush Duel rarity the text names; null for none or for two. */
export function rushRarityOf(text: string): string | null
export function setPrices(
  items: { title: string; price?: { value: string; currency: string } }[],
  key: string
): unknown
