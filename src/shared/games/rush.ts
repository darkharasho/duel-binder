import { languageInfo } from '../languages'
import { rushId } from './ids'
import type { GameDef } from './types'

/** Rush Duel rarities, low to high. */
export const RUSH_RARITIES = [
  'Common',
  'Rare',
  'Super Rare',
  'Ultra Rare',
  'Secret Rare',
  'Rush Rare',
  'Gold Rush Rare',
  'Over Rush Rare',
  'Full Over Rush Rare'
] as const

const PARALLEL_OF: Record<string, string> = {
  'Normal Parallel Rare': 'Common',
  'Super Parallel Rare': 'Super Rare',
  'Ultra Parallel Rare': 'Ultra Rare'
}

/**
 * A Rush rarity's place in RUSH_RARITIES, low to high. A parallel rare ranks just above its base
 * ("Super Parallel Rare" over "Super Rare"), as does a version ("Over Rush Rare (Premium Black
 * Version)"); a rarity it doesn't know ranks last.
 */
export function rushRarityRank(rarity: string): number {
  const tiers: readonly string[] = RUSH_RARITIES
  const exact = tiers.indexOf(rarity)
  if (exact !== -1) return exact
  const base = rarity.replace(/\s*\(.*\)\s*$/, '')
  const of = tiers.indexOf(PARALLEL_OF[base] ?? base)
  return of !== -1 ? of + 0.5 : tiers.length
}

/**
 * Rarity words, as card pages write them, to the abbreviation Yugipedia's gallery puts in a scan's
 * file name (`<Name>-RDKP01-JP-RR.png`). From Module:Data/static/rarity/data: its Rush and parallel
 * entries plus the special versions Rush printings use.
 */
export const RUSH_RARITY_ABBR: Record<string, string> = {
  Common: 'C',
  Rare: 'R',
  'Super Rare': 'SR',
  'Ultra Rare': 'UR',
  'Secret Rare': 'ScR',
  'Rush Rare': 'RR',
  'Over Rush Rare': 'ORR',
  'Gold Rush Rare': 'GRR',
  'Full Over Rush Rare': 'FORR',
  'Normal Parallel Rare': 'NPR',
  'Ultra Parallel Rare': 'UPR',
  'Super Parallel Rare': 'SPR',
  'Ultra Rare (Special Blue Version)': 'URBlue',
  'Ultra Rare (Special Purple Version)': 'URPurple',
  'Ultra Rare (Special Red Version)': 'URRed',
  'Secret Rare (Special Blue Version)': 'ScRBlue',
  'Secret Rare (Special Red Version)': 'ScRRed',
  'Rush Rare (Special Red Version)': 'RRRed',
  'Over Rush Rare (Premium Black Version)': 'ORRBlack'
}

export const rushRarityAbbr = (rarity: string): string | null =>
  Object.hasOwn(RUSH_RARITY_ABBR, rarity) ? RUSH_RARITY_ABBR[rarity] : null

/**
 * The image a printing shows, from its set_rarity_code: `<ABBR>:<file page id>` names the scan's
 * file page; a bare `<ABBR>` has no image.
 */
export function rushPrintingImageId(setRarityCode: string): number | null {
  const m = /^[^:]+:(\d+)$/.exec(setRarityCode)
  return m ? rushId(Number(m[1])) : null
}

/**
 * The rushCardTypes values. MAXIMUM is a monster with a MAXIMUM ATK, LEGEND a card marked LEGEND;
 * both are also Monsters (or whatever their card_type says).
 */
export const RUSH_CARD_TYPES = ['Monster', 'Spell', 'Trap', 'MAXIMUM', 'LEGEND'] as const

/** SQL for a Rush printing's base rarity: the word before a ' (' version in `col`. */
export const rushBaseRaritySql = (col: string): string =>
  `CASE WHEN instr(${col}, ' (') > 0 THEN substr(${col}, 1, instr(${col}, ' (') - 1) ELSE ${col} END`

export const RUSH_ATTRIBUTES = [
  'LIGHT',
  'DARK',
  'EARTH',
  'WATER',
  'FIRE',
  'WIND',
  'DIVINE'
] as const

export const RUSH: GameDef = {
  id: 'rush',
  name: 'Rush Duel',
  color: '#e11d48',
  features: { scan: true, pokedex: false },
  cardAspect: { width: 421, height: 614 },
  crossLanguagePriceFallback: false,
  defaultLanguage: 'ja',
  priceRule: 'marketOnly',
  access: 'everyone',
  vocab: {
    cardId: 'Card',
    printingCode: 'Set code',
    rarity: 'Rarity',
    regionLabel: (lang) => languageInfo(lang).label
  },
  filters: [
    { key: 'rushCardTypes', label: 'Card type', kind: 'multi' },
    { key: 'rushAttributes', label: 'Attribute', kind: 'multi' },
    { key: 'rushTypes', label: 'Type', kind: 'multi' },
    { key: 'rushRarities', label: 'Rarity', kind: 'multi' },
    { key: 'rushSets', label: 'Set', kind: 'multi' },
    { key: 'level', label: 'Level', kind: 'range' },
    { key: 'atk', label: 'ATK', kind: 'range' },
    { key: 'def', label: 'DEF', kind: 'range' }
  ],
  // Keys mirror the rush_cards columns (camelCased).
  details: [
    { key: 'cardType', label: 'Card type' },
    { key: 'attribute', label: 'Attribute' },
    { key: 'types', label: 'Type' },
    { key: 'level', label: 'Level' },
    { key: 'atk', label: 'ATK' },
    { key: 'def', label: 'DEF' },
    { key: 'maximumAtk', label: 'MAXIMUM ATK' },
    { key: 'legend', label: 'LEGEND' },
    { key: 'requirement', label: 'Requirement' },
    { key: 'effect', label: 'Effect' },
    { key: 'jaName', label: 'Japanese name' },
    { key: 'archseries', label: 'Archetype' }
  ]
}
