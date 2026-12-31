import type { BattleRow } from '@shared/battle'
import { scanSetKey } from '@shared/scanWindow'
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
