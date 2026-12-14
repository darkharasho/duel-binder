import { RUSH_RARITY_ABBR } from './games/rush'

/** Rarity names (as stored) to the abbreviations Yugipedia puts in file names. */
export const YGO_RARITY_ABBR: Record<string, string> = {
  common: 'C',
  rare: 'R',
  'super rare': 'SR',
  'ultra rare': 'UR',
  'secret rare': 'ScR',
  'ultimate rare': 'UtR',
  'ghost rare': 'GR',
  'gold rare': 'GUR',
  'gold secret rare': 'GScR',
  'ghost/gold rare': 'GGR',
  'premium gold rare': 'PGR',
  'prismatic secret rare': 'PScR',
  'grand master rare': 'GMR',
  'platinum rare': 'PlR',
  'platinum secret rare': 'PlScR',
  'starlight rare': 'StR',
  "collector's rare": 'CR',
  'quarter century secret rare': 'QCScR',
  'starfoil rare': 'SFR',
  'shatterfoil rare': 'SHR',
  'mosaic rare': 'MSR',
  'short print': 'SP',
  'super short print': 'SSP',
  'parallel rare': 'PR',
  'ultra parallel rare': 'UPR',
  'super parallel rare': 'SPR',
  'normal parallel rare': 'NPR',
  'secret parallel rare': 'ScPR',
  'duel terminal normal parallel rare': 'DNPR',
  'duel terminal rare parallel rare': 'DRPR',
  'duel terminal super parallel rare': 'DSPR',
  'duel terminal ultra parallel rare': 'DUPR',
  'duel terminal secret parallel rare': 'DScPR',
  '10000 secret rare': '10000ScR',
  'holographic rare': 'HR',
  'extra secret rare': 'EScR',
  'millennium rare': 'MLR',
  'millennium secret rare': 'MLScR',
  'millennium ultra rare': 'MLUR',
  'millennium super rare': 'MLSR',
  'millennium gold rare': 'MLGR'
}

/**
 * A rarity's short form, as Yugipedia writes it ("ScR", "SPR", "ORR"): Rush's own names first,
 * then Yu-Gi-Oh!'s; a variant ("Ultra Rare (Overframe)") takes its base's; anything else its
 * words' initials.
 */
export function rarityShort(rarity: string): string {
  if (Object.hasOwn(RUSH_RARITY_ABBR, rarity)) return RUSH_RARITY_ABBR[rarity]
  const known = (r: string): string | undefined =>
    Object.hasOwn(YGO_RARITY_ABBR, r.toLowerCase()) ? YGO_RARITY_ABBR[r.toLowerCase()] : undefined
  const base = rarity.replace(/\s*\(.*\)\s*$/, '')
  return (
    known(rarity) ??
    (Object.hasOwn(RUSH_RARITY_ABBR, base) ? RUSH_RARITY_ABBR[base] : undefined) ??
    known(base) ??
    base
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0].toUpperCase())
      .join('')
  )
}
