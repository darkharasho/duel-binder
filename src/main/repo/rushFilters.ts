import type { SqlDb } from '../db/sql'
import {
  RUSH_ATTRIBUTES,
  RUSH_CARD_TYPES,
  RUSH_RARITIES,
  rushBaseRaritySql
} from '../../shared/games/rush'
import type { Scope } from './scope'

export interface RushFilterFields {
  rushCardTypes?: string[]
  rushAttributes?: string[]
  rushTypes?: string[]
  levelMin?: number
  levelMax?: number
  atkMin?: number
  atkMax?: number
  defMin?: number
  defMax?: number
}

const marks = (v: readonly unknown[]): string => v.map(() => '?').join(',')
const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`)

/** What each rushCardTypes value means on a rush_cards row `rc`. MAXIMUM and LEGEND are flags. */
const CARD_TYPE_SQL: Record<string, string> = {
  MAXIMUM: 'rc.maximum_atk IS NOT NULL',
  LEGEND: 'rc.legend = 1'
}

/**
 * One WHERE fragment for the Rush card filters, against a cards alias `c`, or null with none set.
 * Details live in `rush_cards` (joined on card_id); `types` is a JSON array matched with json_each.
 * A card type that isn't one of the values matches nothing.
 */
export function rushWhere(f: RushFilterFields): { sql: string; args: unknown[] } | null {
  const parts: string[] = []
  const args: unknown[] = []
  if (f.rushCardTypes?.length) {
    const flags = f.rushCardTypes.flatMap((t) => CARD_TYPE_SQL[t] ?? [])
    const plain = f.rushCardTypes.filter((t) => !(t in CARD_TYPE_SQL))
    const any = [...flags]
    if (plain.length) {
      any.push(`rc.card_type IN (${marks(plain)})`)
      args.push(...plain)
    }
    parts.push(`(${any.join(' OR ')})`)
  }
  if (f.rushAttributes?.length) {
    parts.push(`rc.attribute IN (${marks(f.rushAttributes)})`)
    args.push(...f.rushAttributes)
  }
  if (f.rushTypes?.length) {
    parts.push(
      `EXISTS (SELECT 1 FROM json_each(rc.types) j WHERE j.value IN (${marks(f.rushTypes)}))`
    )
    args.push(...f.rushTypes)
  }
  for (const [col, min, max] of [
    ['level', f.levelMin, f.levelMax],
    ['atk', f.atkMin, f.atkMax],
    ['def', f.defMin, f.defMax]
  ] as const) {
    if (min !== undefined) {
      parts.push(`rc.${col} >= ?`)
      args.push(min)
    }
    if (max !== undefined) {
      parts.push(`rc.${col} <= ?`)
      args.push(max)
    }
  }
  if (!parts.length) return null
  return {
    sql: `c.id IN (SELECT rc.card_id FROM rush_cards rc WHERE ${parts.join(' AND ')})`,
    args
  }
}

/** A Rush search's match on the Japanese name, against a cards alias `c` (a plain substring). */
export function rushLocalName(text: string): { sql: string; params: unknown[] } {
  return {
    sql: `c.id IN (SELECT card_id FROM rush_cards WHERE ja_name LIKE ? ESCAPE '\\')`,
    params: [`%${escapeLike(text)}%`]
  }
}

/** True when the base rarity of `printingCol` is one of `values`; null with none. */
export function rushRarityWhere(
  values: string[] | undefined,
  printingCol: string
): { sql: string; args: unknown[] } | null {
  if (!values?.length) return null
  return { sql: `${rushBaseRaritySql(printingCol)} IN (${marks(values)})`, args: [...values] }
}

/** True when `printingCol` (a set name) is one of `values`; null with none. */
export function rushSetWhere(
  values: string[] | undefined,
  printingCol: string
): { sql: string; args: unknown[] } | null {
  if (!values?.length) return null
  return { sql: `${printingCol} IN (${marks(values)})`, args: [...values] }
}

/** `known` in its order, then anything else sorted. */
const ordered = (known: readonly string[], have: Set<string>): string[] => [
  ...known.filter((v) => have.has(v)),
  ...[...have].filter((v) => !known.includes(v)).sort()
]

/**
 * Card types, attributes, types, base rarities and sets the scope's Rush cards have, limited to
 * `cardIds`, or all of them when null. `owned` reads the rarities and sets from the collection's
 * printings; else from the catalog's, in `language` if given.
 */
export function rushFacets(
  db: SqlDb,
  scope: Scope,
  cardIds: number[] | null,
  opts: { owned?: boolean; language?: string } = {}
): {
  rushCardTypes: string[]
  rushAttributes: string[]
  rushTypes: string[]
  rushRarities: string[]
  rushSets: string[]
} {
  const ids = cardIds ? JSON.stringify(cardIds) : null
  const only = (col: string): string =>
    ids ? ` AND ${col} IN (SELECT value FROM json_each(?))` : ''
  const bind = ids ? [ids] : []
  const src = `SELECT rc.* FROM rush_cards rc JOIN cards c ON c.id = rc.card_id AND +c.game = ${scope.game}${only('rc.card_id')}`
  const values = (sql: string, args: unknown[] = bind): string[] =>
    (db.prepare(sql).all(...args) as { v: string }[]).map((r) => r.v)
  const has = (cond: string): boolean =>
    db
      .prepare(`SELECT 1 FROM (${src}) s WHERE ${cond.replace(/\brc\./g, 's.')} LIMIT 1`)
      .get(...bind) !== undefined
  const cardTypes = new Set(values(`SELECT DISTINCT s.card_type AS v FROM (${src}) s`))
  for (const [name, cond] of Object.entries(CARD_TYPE_SQL)) if (has(cond)) cardTypes.add(name)
  const attributes = new Set(
    values(
      `SELECT DISTINCT s.attribute AS v FROM (${src}) s WHERE s.attribute IS NOT NULL AND s.attribute <> ''`
    )
  )
  const types = new Set(
    values(`SELECT DISTINCT j.value AS v FROM (${src}) s, json_each(s.types) j`)
  )
  const printings = opts.owned
    ? {
        from: `collection_entries e JOIN card_printings p ON p.id = e.printing_id AND +p.game = ${scope.game}
          WHERE ${scope.where('e')} AND p.set_rarity <> ''`,
        args: [] as unknown[]
      }
    : {
        from: `card_printings p WHERE +p.game = ${scope.game} AND p.contributed = 0 AND p.set_rarity <> ''${only('p.card_id')}${
          opts.language ? ' AND p.language = ?' : ''
        }`,
        args: [...bind, ...(opts.language ? [opts.language] : [])]
      }
  const rarities = new Set(
    values(
      `SELECT DISTINCT ${rushBaseRaritySql('p.set_rarity')} AS v FROM ${printings.from}`,
      printings.args
    )
  )
  const sets = new Set(
    values(`SELECT DISTINCT p.set_name AS v FROM ${printings.from}`, printings.args)
  )
  return {
    rushCardTypes: ordered(RUSH_CARD_TYPES, cardTypes),
    rushAttributes: ordered(RUSH_ATTRIBUTES, attributes),
    rushTypes: [...types].sort(),
    rushRarities: ordered(RUSH_RARITIES, rarities),
    rushSets: [...sets].sort()
  }
}
