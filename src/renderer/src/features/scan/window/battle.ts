import { battleScore, type Battle, type BattleMode, type BattleRow } from '@shared/battle'
import { scanSetKey, type ScanSet } from '@shared/scanWindow'
import { priceOf, printingOf } from '../scanLook'
import type { ScanRow } from '../session'

/** A session row as the rip battle scores it: by its chosen printing's set, rarity and price. */
export function battleRowOf(row: ScanRow): BattleRow {
  const id = printingOf(row)
  const own = id === null ? undefined : row.options.find((o) => o.printingId === id)
  return {
    setKey: own ? scanSetKey(own) : null,
    game: row.game ?? 'ygo',
    name: row.name,
    rarity: row.rarity,
    printedRarity: own?.printedRarity ?? null,
    price: priceOf(row) ?? null,
    quantity: row.quantity,
    guess: row.guess === true
  }
}

/** The set code before its number: "SV10" of "SV10-086". */
const codeOf = (setCode: string | null): string | null => setCode?.split('-')[0] || null

/**
 * The rip battle between the picked sets, worked out from the session's rows; null unless a mode
 * is on and at least two sets are picked.
 */
export function sessionBattle(
  rows: ScanRow[],
  sets: ScanSet[],
  mode: BattleMode | undefined,
  hitPrice: number
): Battle | null {
  if (!mode || sets.length < 2) return null
  const scored = rows.map((r) => ({ row: r, battle: battleRowOf(r) }))
  const battle = battleScore(
    scored.map((s) => s.battle),
    sets.map((s) => ({ key: scanSetKey(s), setName: s.setName })),
    mode,
    hitPrice
  )
  for (const side of battle.sides) {
    const first = scored.find((s) => s.battle.setKey === side.key && s.battle.setKey !== null)
    side.code = codeOf(first?.row.setCode ?? null)
  }
  return battle
}
