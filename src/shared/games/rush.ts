import { languageInfo } from '../languages'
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
  'Over Rush Rare'
] as const

export const RUSH_CARD_TYPES = ['Monster', 'Spell', 'Trap'] as const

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
  features: { scan: false, pokedex: false },
  cardAspect: { width: 421, height: 614 },
  crossLanguagePriceFallback: false,
  priceRule: 'marketOnly',
  access: 'testers',
  vocab: {
    cardId: 'Card',
    printingCode: 'Set code',
    rarity: 'Rarity',
    regionLabel: (lang) => languageInfo(lang).label
  },
  // Declared and ignored until step 2 wires them to the filter chains. "LEGEND" and "MAXIMUM" are
  // rushCardTypes values added in step 2.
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
    { key: 'requirement', label: 'Requirement' },
    { key: 'effect', label: 'Effect' },
    { key: 'jaName', label: 'Japanese name' },
    { key: 'archseries', label: 'Archetype' }
  ]
}
