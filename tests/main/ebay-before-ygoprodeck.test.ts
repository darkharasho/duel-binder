import type Database from 'better-sqlite3'
import { beforeAll, describe, expect, it } from 'vitest'
import { getCardDetail } from '../../src/main/repo/cards'
import { getChecklist } from '../../src/main/repo/sets'
import { seededDb } from './helpers'

// RP01-EN091 Blast Sphere: no TCGplayer market price (no recent sales), YGOPRODeck's set price a stale
// $1,826, eBay ~$100. Every view takes eBay ahead of YGOPRODeck, as the collection list already did.
const SET = 'Fallback Test Set'
let db: Database.Database
let cardId: number
let withEbay: number
let withoutEbay: number

beforeAll(async () => {
  db = await seededDb()
  cardId = (db.prepare('SELECT id FROM cards ORDER BY id LIMIT 1').get() as { id: number }).id
  const add = (code: string, rarity: string): number =>
    Number(
      db
        .prepare(
          `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, language, market_price, set_price)
           VALUES (?, ?, ?, ?, 'en', NULL, 1826.24)`
        )
        .run(cardId, SET, code, rarity).lastInsertRowid
    )
  withEbay = add('FBK-EN001', 'Secret Rare')
  withoutEbay = add('FBK-EN002', 'Ultra Rare')
  db.prepare(
    'INSERT INTO intl_prices (printing_id, price, listing_count, checked_at) VALUES (?, 99.97, 2, ?)'
  ).run(withEbay, 'T')
})

describe('English Yu-Gi-Oh! eBay price before YGOPRODeck', () => {
  it('the set checklist takes eBay, else YGOPRODeck', () => {
    const rarities = getChecklist(db, SET, 'en')!.cards.flatMap((c) => c.rarities)
    expect(rarities.find((r) => r.rarity === 'Secret Rare')!.price).toBe(99.97)
    expect(rarities.find((r) => r.rarity === 'Ultra Rare')!.price).toBe(1826.24)
  })

  it('the card panel printing list takes eBay, else YGOPRODeck', () => {
    const prices = Object.fromEntries(
      getCardDetail(db, cardId)!.printings.map((p) => [p.id, p.setPrice])
    )
    expect(prices[withEbay]).toBe(99.97)
    expect(prices[withoutEbay]).toBe(1826.24)
  })
})
