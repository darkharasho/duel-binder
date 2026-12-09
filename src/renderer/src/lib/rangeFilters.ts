import type { FilterDef } from '@shared/games'

/** The filter fields behind each of the games' range filters (GameDef.filters, kind 'range'). */
export const RANGE_FIELDS = {
  level: { min: 'levelMin', max: 'levelMax' },
  atk: { min: 'atkMin', max: 'atkMax' },
  def: { min: 'defMin', max: 'defMax' },
  hp: { min: 'hpMin', max: 'hpMax' },
  cost: { min: 'costMin', max: 'costMax' },
  power: { min: 'powerMin', max: 'powerMax' },
  counter: { min: 'counterMin', max: 'counterMax' },
  manaValue: { min: 'manaValueMin', max: 'manaValueMax' },
  mtgPower: { min: 'mtgPowerMin', max: 'mtgPowerMax' },
  mtgToughness: { min: 'mtgToughnessMin', max: 'mtgToughnessMax' }
} as const

export type RangeKey = keyof typeof RANGE_FIELDS
export type RangeField = (typeof RANGE_FIELDS)[RangeKey]['min' | 'max']

/** A game's range filters that the page's filters have fields for. */
export const rangeFilters = (filters: FilterDef[]): (FilterDef & { key: RangeKey })[] =>
  filters.filter(
    (f): f is FilterDef & { key: RangeKey } => f.kind === 'range' && f.key in RANGE_FIELDS
  )
