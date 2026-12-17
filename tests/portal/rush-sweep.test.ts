import { beforeEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { migrateServer } from '../../workers/portal/src/migrate'
import {
  RUSH_MAX_DAILY_CALLS,
  RUSH_PRINTINGS_SQL,
  RUSH_SET_CALLS,
  RUSH_SWEEP_BATCH,
  assignRushSweep,
  forceRushSweep,
  parseRushListing,
  refreshRushQueue,
  runRushSweep,
  rushDailyCalls,
  rushSetOf,
  rushSetPrices,
  type RushSetPrinting
} from '../../workers/portal/src/rushSweep'
import { yugiohDue, yugiohReserve } from '../../workers/portal/src/pokemonSweep'
import { runPokemonSweep } from '../../workers/portal/src/pokemonSweep'
import { runOnePieceSweep } from '../../workers/portal/src/onePieceSweep'
import {
  SWEEP_DAILY_CALLS,
  SWEEP_RESERVE,
  SweepRateLimited,
  runSweep,
  sweepClientFor,
  type PokemonListing,
  type PokemonListings,
  type SweepClient
} from '../../workers/portal/src/sweep'
import { runPriceAlarm } from '../../workers/portal/src/prices'
import { getMeta, setMeta } from '../../src/main/db/meta'
import { rushId } from '../../src/shared/games'
import { addUser } from './helpers'

const NOW = new Date('2026-12-09T12:00:00.000Z')
const DAY = 24 * 3600 * 1000
const ago = (days: number): string => new Date(NOW.getTime() - days * DAY).toISOString()

describe('the setting', () => {
  it.each([
    [undefined, 0],
    ['', 0],
    ['0', 0],
    ['off', 0],
    ['2.5', 0],
    ['40', 40],
    ['5000', 200]
  ])('%s -> %s', (raw, calls) => expect(rushDailyCalls(raw)).toBe(calls))

  it('is capped at 200', () => expect(RUSH_MAX_DAILY_CALLS).toBe(200))
})

describe('rushSetOf', () => {
  it('reads the set a printing code is in', () => {
    expect(rushSetOf('RD/KP01-JP023')).toBe('KP01')
    expect(rushSetOf('RD/SD01-JP001')).toBe('SD01')
    expect(rushSetOf('RD/LDD1-JP001')).toBe('LDD1')
    expect(rushSetOf('KP01-JP023')).toBeNull()
    expect(rushSetOf('RD/KP01-EN023')).toBeNull()
    expect(rushSetOf('OP05-119')).toBeNull()
    expect(rushSetOf('')).toBeNull()
  })
})

describe('parseRushListing', () => {
  it('takes one raw Japanese single of the set', () => {
    expect(parseRushListing('KP01-JP023 Over Rush Rare Japanese', 'KP01')).toEqual({
      code: 'RD/KP01-JP023',
      rarity: 'Over Rush Rare'
    })
    expect(parseRushListing('RD/KP01-JP023 Rush Rare JP', 'KP01')).toEqual({
      code: 'RD/KP01-JP023',
      rarity: 'Rush Rare'
    })
    expect(parseRushListing('Yu-Gi-Oh Rush Duel kp01-jp023 Japanese', 'KP01')).toEqual({
      code: 'RD/KP01-JP023',
      rarity: null
    })
    expect(parseRushListing('KP01-JP023 Full Over Rush Rare', 'KP01')?.rarity).toBe(
      'Full Over Rush Rare'
    )
  })

  it('the longest rarity name wins', () => {
    expect(parseRushListing('KP01-JP023 Full Over Rush Rare', 'KP01')?.rarity).toBe(
      'Full Over Rush Rare'
    )
    expect(parseRushListing('KP01-JP023 Over Rush Rare', 'KP01')?.rarity).toBe('Over Rush Rare')
    expect(parseRushListing('KP01-JP023 Gold Rush Rare', 'KP01')?.rarity).toBe('Gold Rush Rare')
  })

  it.each([
    ['two codes', 'KP01-JP023 KP01-JP024 Rush Rare Japanese', 'KP01'],
    ['graded', 'PSA 10 KP01-JP023 Over Rush Rare Japanese', 'KP01'],
    ['English', 'KP01-JP023 Rush Rare English', 'KP01'],
    ['Korean', 'KP01-JP023 Rush Rare Korean', 'KP01'],
    ['another set', 'KP02-JP023 Rush Rare Japanese', 'KP01'],
    ['an English-language code', 'KP01-EN023 Rush Rare', 'KP01'],
    ['two rarities', 'KP01-JP023 Rush Rare Over Rush Rare ORR UR', 'KP01'],
    ['a lot', 'KP01-JP023 Rush Rare Japanese lot of 4', 'KP01'],
    ['a set of cards', 'KP01-JP023 Rush Rare Japanese 3 Card Set', 'KP01'],
    ['sealed', 'Rush Duel KP01 Booster Box KP01-JP023 Japanese', 'KP01'],
    ['a fake', 'KP01-JP023 Rush Rare Japanese Proxy Custom', 'KP01'],
    ['damaged', 'KP01-JP023 Rush Rare Japanese Damaged', 'KP01']
  ])('drops %s', (_, title, set) => {
    expect(parseRushListing(title, set)).toBeNull()
  })
})

describe('rushSetPrices', () => {
  const P = (id: number, code: string, rarity: string): RushSetPrinting => ({ id, code, rarity })
  const items = (title: string, prices: number[]): PokemonListing[] =>
    prices.map((price, i) => ({ title, price, seller: `s${title.length}-${i}` }))
  const printings = [
    P(1, 'RD/KP01-JP023', 'Rush Rare'),
    P(2, 'RD/KP01-JP023', 'Over Rush Rare'),
    P(3, 'RD/KP01-JP023', 'Rush Rare (Special Red Version)'),
    P(4, 'RD/KP01-JP001', 'Common'),
    P(5, 'RD/KP01-JP002', 'Rush Rare'),
    P(6, 'RD/KP01-JP002', 'Rush Rare')
  ]
  const priced = (out: ReturnType<typeof rushSetPrices>): Record<number, number> =>
    Object.fromEntries([...out].map(([id, p]) => [id, p.price]))

  it('three sellers of the Over Rush Rare price that printing only', () => {
    const out = rushSetPrices(
      items('KP01-JP023 Over Rush Rare Japanese', [10, 11, 12]),
      printings,
      'KP01'
    )
    expect(priced(out)).toEqual({ 2: 11 })
    expect(out.get(2)?.listingCount).toBe(3)
  })

  it('Rush Rare listings never price the Over Rush Rare, nor the red version', () => {
    const out = rushSetPrices(
      items('KP01-JP023 Rush Rare Japanese', [3, 3.5, 4]),
      printings,
      'KP01'
    )
    expect(priced(out)).toEqual({ 1: 3.5 })
    const red = rushSetPrices(
      items('KP01-JP023 Rush Rare Red Version Japanese', [30, 31, 32]),
      printings,
      'KP01'
    )
    expect(priced(red)).toEqual({ 3: 31 })
  })

  it.each([
    'KP01-JP023 Rush Rare Red Japanese',
    'KP01-JP023 RR Red Ver. Japanese',
    'KP01-JP023 Red Rush Rare',
    'KP01-JP023 RR Red'
  ])('%s never prices the plain printing when a red version exists', (title) => {
    expect(rushSetPrices(items(title, [3, 3.5, 4]), printings, 'KP01').size).toBe(0)
  })

  it('a colour word skips the plain printing only when the code has that version printing', () => {
    const more = [
      ...printings,
      P(7, 'RD/KP01-JP030', 'Ultra Rare'),
      P(8, 'RD/KP01-JP031', 'Ultra Rare'),
      P(9, 'RD/KP01-JP031', 'Ultra Rare (Special Blue Version)'),
      P(10, 'RD/KP01-JP032', 'Over Rush Rare'),
      P(11, 'RD/KP01-JP032', 'Over Rush Rare (Premium Black Version)')
    ]
    expect(rushSetPrices(items('KP01-JP031 UR Blue', [5, 5, 5]), more, 'KP01').size).toBe(0)
    expect(rushSetPrices(items('KP01-JP032 ORR Black', [5, 5, 5]), more, 'KP01').size).toBe(0)
    // No version printing on this code: the word names nothing, and the plain one is priced.
    expect(priced(rushSetPrices(items('KP01-JP030 UR Blue', [5, 6, 7]), more, 'KP01'))).toEqual({
      7: 6
    })
    // Blue-Eyes and Red-Eyes are card names, not versions.
    expect(
      priced(rushSetPrices(items('KP01-JP031 Blue-Eyes UR Japanese', [5, 6, 7]), more, 'KP01'))
    ).toEqual({ 8: 6 })
    expect(
      priced(rushSetPrices(items('KP01-JP023 Red-Eyes Rush Rare', [5, 6, 7]), printings, 'KP01'))
    ).toEqual({ 1: 6 })
  })

  it('N/A is not a Common', () => {
    const one = [P(20, 'RD/KP01-JP040', 'Common'), P(21, 'RD/KP01-JP040', 'Rush Rare')]
    expect(parseRushListing('KP01-JP040 N/A Japanese', 'KP01')).toEqual({
      code: 'RD/KP01-JP040',
      rarity: null
    })
    expect(rushSetPrices(items('KP01-JP040 Condition N/A', [1, 1, 1]), one, 'KP01').size).toBe(0)
  })

  it("a flagged sibling still counts: a rarity-less title can't price the other printing", () => {
    const two = [
      { id: 30, code: 'RD/KP01-JP050', rarity: 'Rush Rare' },
      { id: 31, code: 'RD/KP01-JP050', rarity: 'Over Rush Rare', eligible: false }
    ]
    expect(rushSetPrices(items('KP01-JP050 Japanese', [5, 6, 7]), two, 'KP01').size).toBe(0)
    // A rarity named still prices an eligible printing, never the ineligible one.
    expect(
      priced(rushSetPrices(items('KP01-JP050 Rush Rare Japanese', [5, 6, 7]), two, 'KP01'))
    ).toEqual({ 30: 6 })
    expect(
      rushSetPrices(items('KP01-JP050 Over Rush Rare Japanese', [5, 6, 7]), two, 'KP01').size
    ).toBe(0)
  })

  it('a code with several printings and no rarity words gets nothing', () => {
    expect(rushSetPrices(items('KP01-JP023 Japanese', [10, 11, 12]), printings, 'KP01').size).toBe(
      0
    )
  })

  it('a code with one printing may be priced without rarity words', () => {
    expect(
      priced(rushSetPrices(items('KP01-JP001 Japanese', [1, 1.2, 1.4]), printings, 'KP01'))
    ).toEqual({ 4: 1.2 })
  })

  it('a rarity the code lacks prices nothing, even when the code has one printing', () => {
    expect(
      rushSetPrices(items('KP01-JP001 Over Rush Rare Japanese', [1, 1.2, 1.4]), printings, 'KP01')
        .size
    ).toBe(0)
  })

  it('two printings with the same rarity cannot be told apart', () => {
    expect(
      rushSetPrices(items('KP01-JP002 Rush Rare Japanese', [5, 5, 5]), printings, 'KP01').size
    ).toBe(0)
  })

  it('needs three sellers, and counts a seller once', () => {
    expect(
      rushSetPrices(items('KP01-JP023 Over Rush Rare Japanese', [10, 11]), printings, 'KP01').size
    ).toBe(0)
    const one: PokemonListing[] = [10, 11, 12].map((price) => ({
      title: 'KP01-JP023 Over Rush Rare Japanese',
      price,
      seller: 'same'
    }))
    expect(rushSetPrices(one, printings, 'KP01').size).toBe(0)
  })

  it('thin listings whose sellers disagree are dropped', () => {
    expect(
      rushSetPrices(items('KP01-JP023 Over Rush Rare Japanese', [5, 6, 40]), printings, 'KP01').size
    ).toBe(0)
  })
})

describe('the Rush sweep', () => {
  let db: Database.Database
  const ids: Record<string, number> = {}
  const CARD = rushId(1234)

  function printing(
    tag: string,
    code: string,
    rarity: string,
    o: { lang?: string; set?: string; game?: string } = {}
  ): void {
    const r = db
      .prepare(
        `INSERT INTO card_printings (game, card_id, set_name, set_code, set_rarity, set_rarity_code, language) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(o.game ?? 'rush', CARD, o.set ?? 'Kaiser Pack', code, rarity, 'X', o.lang ?? 'ja')
    ids[tag] = Number(r.lastInsertRowid)
  }
  const row = (tag: string): { price: number; listing_count: number } | undefined =>
    db
      .prepare('SELECT price, listing_count FROM intl_prices WHERE printing_id = ?')
      .get(ids[tag]) as never
  const rushKeys = (): unknown =>
    db.prepare(`SELECT key, language FROM price_sweeps WHERE key LIKE 'rush:%' ORDER BY key`).all()
  function ygoPrefix(key: string, swept: string | null): void {
    db.prepare('INSERT INTO price_sweeps (key, language, swept_at) VALUES (?, ?, ?)').run(
      key,
      'ja',
      swept
    )
  }
  function rushSet(set: string, swept: string | null = null, released: string | null = null): void {
    db.prepare(
      'INSERT INTO price_sweeps (key, language, swept_at, owned, released) VALUES (?, ?, ?, 0, ?)'
    ).run(`rush:${set}`, 'ja', swept, released)
  }
  /** Sets swept yesterday: the queue is spread over days, and these let two run in a day. */
  function padQueue(): void {
    for (let i = 0; i < 10; i++) rushSet(`Z${String(i).padStart(3, '0')}`, ago(1))
  }
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the mocks, typed by vi.fn
  function fakeClient(
    remaining: number | null = 4000,
    impl?: (code: string, lang: string) => Promise<PokemonListings>
  ) {
    const rushListings = vi.fn(
      impl ?? (async () => ({ items: [], calls: 2, checkedAt: NOW.toISOString() }))
    )
    const empty = async (): Promise<PokemonListings> => ({
      items: [],
      calls: 1,
      checkedAt: NOW.toISOString()
    })
    const pokemonListings = vi.fn(empty)
    const onePieceListings = vi.fn(empty)
    const set = vi.fn(async () => ({ codes: {}, calls: 1, checkedAt: NOW.toISOString() }))
    const quota = vi.fn(async () => ({ remaining }))
    return {
      client: {
        set,
        quota,
        pokemonListings,
        onePieceListings,
        rushListings
      } as unknown as SweepClient,
      rushListings,
      onePieceListings,
      pokemonListings,
      set,
      quota
    }
  }

  /** A user with a live entry of the printing. */
  function own(printingId: number): void {
    const user = addUser(db, 'discord:rush', 'rusher')
    const image = rushId(1)
    db.prepare(
      "INSERT INTO card_images (image_id, game, card_id, sort_order) VALUES (?, 'rush', ?, 0)"
    ).run(image, CARD)
    db.prepare(
      `INSERT INTO collection_entries (user_id, uid, printing_id, image_id, quantity, created_at, updated_at, server_seq)
       VALUES (?, 'u1', ?, ?, 1, 'x', 'x', 1)`
    ).run(user, printingId, image)
  }

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    migrateServer(db)
    db.prepare(
      `INSERT INTO cards (id, game, name, type, frame_type, race, "desc", updated_at) VALUES (?, 'rush', 'Magician', 'Monster', 'normal', '', '', '')`
    ).run(CARD)
    printing('orr', 'RD/KP01-JP023', 'Over Rush Rare')
    printing('rr', 'RD/KP01-JP023', 'Rush Rare')
    printing('sd', 'RD/SD01-JP001', 'Common', { set: 'Starter Deck' })
    printing('enOther', 'RD/KP02-JP001', 'Common', { lang: 'en' })
  })

  describe('refreshRushQueue', () => {
    it('lists Japanese Rush sets at most once an hour under rush: keys', () => {
      expect(refreshRushQueue(db, NOW)).toBe(2)
      expect(refreshRushQueue(db, new Date(NOW.getTime() + 1000))).toBe(0)
      expect(rushKeys()).toEqual([
        { key: 'rush:KP01', language: 'ja' },
        { key: 'rush:SD01', language: 'ja' }
      ])
      expect(refreshRushQueue(db, new Date(NOW.getTime() + 3600 * 1000))).toBe(2)
    })

    it('marks a set owned within the hour of its first collection entry', () => {
      refreshRushQueue(db, NOW)
      own(ids.sd)
      refreshRushQueue(db, new Date(NOW.getTime() + 3600 * 1000))
      expect(
        db.prepare(`SELECT owned FROM price_sweeps WHERE key = 'rush:SD01'`).get()
      ).toEqual({ owned: 1 })
    })

    it('marks a set owned when a printing of it is in a collection', () => {
      own(ids.sd)
      refreshRushQueue(db, NOW)
      expect(
        db.prepare(`SELECT key, owned FROM price_sweeps WHERE key LIKE 'rush:%' ORDER BY key`).all()
      ).toEqual([
        { key: 'rush:KP01', owned: 0 },
        { key: 'rush:SD01', owned: 1 }
      ])
    })

    it("records each set's newest release date, and none for a set without one", () => {
      db.prepare(
        "INSERT INTO sets (game, language, set_name, set_code, tcg_date) VALUES ('rush', 'ja', 'Kaiser Pack', 'KP01', '2020-04-04')"
      ).run()
      db.prepare(
        "INSERT INTO sets (game, language, set_name, set_code, tcg_date) VALUES ('ygo', 'ja', 'Starter Deck', 'SD01', '2030-01-01')"
      ).run()
      refreshRushQueue(db, NOW)
      expect(
        db.prepare(`SELECT key, released FROM price_sweeps WHERE key LIKE 'rush:%' ORDER BY key`).all()
      ).toEqual([
        { key: 'rush:KP01', released: '2020-04-04' },
        { key: 'rush:SD01', released: null }
      ])
    })

    it('leaves other games and Yu-Gi-Oh! printings out', () => {
      db.prepare(
        `INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at) VALUES (7, 'Y', 'Monster', 'normal', 'W', '', '')`
      ).run()
      db.prepare(
        `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, language) VALUES (7, 'Y', 'RD/KP09-JP001', 'Rare', 'ja')`
      ).run()
      refreshRushQueue(db, NOW)
      expect(rushKeys()).toHaveLength(2)
    })
  })

  describe('yugiohDue', () => {
    it('is false with only Rush rows due', () => {
      rushSet('KP01', null)
      expect(yugiohDue(db, NOW)).toBe(false)
      expect(yugiohReserve(db, NOW)).toBe(0)
      ygoPrefix('CORI-JP', null)
      expect(yugiohDue(db, NOW)).toBe(true)
    })
  })

  describe('assignRushSweep', () => {
    const listings = (title: string, prices: number[]): PokemonListings => ({
      items: prices.map((price, i) => ({ title, price, seller: `s${i}` })),
      calls: 2,
      checkedAt: NOW.toISOString()
    })

    it('writes the price and stamps the set; never erases', () => {
      rushSet('KP01')
      expect(
        assignRushSweep(
          db,
          'KP01',
          'ja',
          listings('KP01-JP023 Over Rush Rare Japanese', [10, 11, 12]),
          NOW
        )
      ).toEqual({ priced: 1 })
      expect(row('orr')).toEqual({ price: 11, listing_count: 3 })
      expect(row('rr')).toBeUndefined()
      expect(
        db.prepare(`SELECT swept_at, calls FROM price_sweeps WHERE key = 'rush:KP01'`).get()
      ).toEqual({ swept_at: NOW.toISOString(), calls: 2 })
      assignRushSweep(db, 'KP01', 'ja', { items: [], calls: 1 }, NOW)
      expect(row('orr')).toEqual({ price: 11, listing_count: 3 })
    })

    it('never prices an English, other-game or other-set printing', () => {
      printing('enTwin', 'RD/KP01-JP023', 'Over Rush Rare', { lang: 'en' })
      db.prepare(
        `INSERT INTO cards (id, name, type, frame_type, race, "desc", updated_at) VALUES (7, 'Y', 'Monster', 'normal', 'W', '', '')`
      ).run()
      const y = db
        .prepare(
          `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, language) VALUES (7, 'Y', 'RD/KP01-JP023', 'Over Rush Rare', 'ja')`
        )
        .run()
      ids.ygo = Number(y.lastInsertRowid)
      rushSet('KP01')
      assignRushSweep(
        db,
        'KP01',
        'ja',
        listings('KP01-JP023 Over Rush Rare Japanese', [10, 11, 12]),
        NOW
      )
      expect(row('orr')).toBeDefined()
      for (const t of ['enTwin', 'ygo', 'sd']) expect(row(t)).toBeUndefined()
    })

    it('a sibling flagged missing or already market-priced still counts as a printing', () => {
      printing('gone', 'RD/KP01-JP060', 'Common')
      printing('alone', 'RD/KP01-JP061', 'Common')
      printing('marketed', 'RD/KP01-JP061', 'Rush Rare')
      db.prepare('UPDATE card_printings SET missing_from_api = 1 WHERE id = ?').run(ids.orr)
      db.prepare('UPDATE card_printings SET market_price = 2 WHERE id = ?').run(ids.marketed)
      rushSet('KP01')
      assignRushSweep(db, 'KP01', 'ja', listings('KP01-JP061 Japanese', [5, 6, 7]), NOW)
      assignRushSweep(db, 'KP01', 'ja', listings('KP01-JP060 Japanese', [5, 6, 7]), NOW)
      expect(row('alone')).toBeUndefined()
      expect(row('gone')).toBeDefined()
      // Missing printing: never priced, and its rarity-less sibling title prices nothing.
      assignRushSweep(db, 'KP01', 'ja', listings('KP01-JP023 Japanese', [5, 6, 7]), NOW)
      expect(row('rr')).toBeUndefined()
      expect(row('orr')).toBeUndefined()
    })

    it('plans on the set-code index without stats', () => {
      const plan = db.prepare(`EXPLAIN QUERY PLAN ${RUSH_PRINTINGS_SQL}`).all('RD/KP01-%') as {
        detail: string
      }[]
      expect(plan.map((r) => r.detail).join('\n')).toContain('idx_printings_set_code')
    })
  })

  describe('forceRushSweep', () => {
    it('sweeps the named sets now, past the daily caps, and counts the calls', async () => {
      const { client, rushListings } = fakeClient()
      setMeta(db, 'sweep_calls_day', '2026-12-09:7')
      setMeta(db, 'sweep_rush_day', '2026-12-09:40:14')
      expect(await forceRushSweep(db, client, ['KP01', 'SD01'], NOW)).toEqual([
        { set: 'KP01', priced: 0, calls: 2 },
        { set: 'SD01', priced: 0, calls: 2 }
      ])
      expect(rushListings.mock.calls).toEqual([
        ['KP01', 'ja'],
        ['SD01', 'ja']
      ])
      expect(getMeta(db, 'sweep_calls_day')).toBe('2026-12-09:11')
      expect(getMeta(db, 'sweep_rush_day')).toBe('2026-12-09:44:16')
      expect(
        db.prepare(`SELECT key, swept_at FROM price_sweeps WHERE key LIKE 'rush:%' ORDER BY key`).all()
      ).toEqual([
        { key: 'rush:KP01', swept_at: NOW.toISOString() },
        { key: 'rush:SD01', swept_at: NOW.toISOString() }
      ])
    })

    it('writes the prices it finds', async () => {
      const { client } = fakeClient(4000, async () => ({
        items: [10, 11, 12].map((price, i) => ({
          title: 'KP01-JP023 Over Rush Rare Japanese',
          price,
          seller: `s${i}`
        })),
        calls: 1
      }))
      expect(await forceRushSweep(db, client, ['KP01'], NOW)).toEqual([
        { set: 'KP01', priced: 1, calls: 1 }
      ])
      expect(row('orr')).toEqual({ price: 11, listing_count: 3 })
    })

    it('makes no call for a set with no Japanese Rush printings', async () => {
      const { client, rushListings } = fakeClient()
      expect(await forceRushSweep(db, client, ['KP02'], NOW)).toEqual([
        { set: 'KP02', error: 'no Japanese Rush printings' }
      ])
      expect(rushListings).not.toHaveBeenCalled()
    })

    it.each([[null], [SWEEP_RESERVE + 2 * RUSH_SET_CALLS]])(
      'makes no call when the eBay quota is %s',
      async (remaining) => {
        const { client, rushListings } = fakeClient(remaining)
        expect(await forceRushSweep(db, client, ['KP01', 'SD01'], NOW)).toEqual([
          { set: 'KP01', error: 'eBay quota too low' },
          { set: 'SD01', error: 'eBay quota too low' }
        ])
        expect(rushListings).not.toHaveBeenCalled()
      }
    )

    it('a rate limit stops the rest; a failing set still lets the next run', async () => {
      const { client } = fakeClient(4000, async (code) => {
        if (code === 'KP01') throw new Error('boom')
        throw new SweepRateLimited()
      })
      printing('third', 'RD/KP03-JP001', 'Common')
      expect(await forceRushSweep(db, client, ['KP01', 'SD01', 'KP03'], NOW)).toEqual([
        { set: 'KP01', error: 'boom' },
        { set: 'SD01', error: 'rate limited' },
        { set: 'KP03', error: 'rate limited' }
      ])
    })
  })

  describe('runRushSweep', () => {
    beforeEach(padQueue)

    it('is off by default and makes no call', async () => {
      const { client, quota, rushListings } = fakeClient()
      expect(await runRushSweep(db, client, NOW, 0, 0, 0)).toEqual({ swept: 0, calls: 0 })
      expect(quota).not.toHaveBeenCalled()
      expect(rushListings).not.toHaveBeenCalled()
    })

    it('sweeps sets and counts on the shared day', async () => {
      const { client, rushListings } = fakeClient()
      setMeta(db, 'sweep_calls_day', '2026-12-09:7')
      expect(await runRushSweep(db, client, NOW, 40, 0, 0)).toEqual({ swept: 2, calls: 4 })
      expect(rushListings.mock.calls.sort()).toEqual([
        ['KP01', 'ja'],
        ['SD01', 'ja']
      ])
      expect(getMeta(db, 'sweep_calls_day')).toBe('2026-12-09:11')
      expect(getMeta(db, 'sweep_rush_day')).toBe('2026-12-09:4:2')
    })

    it('sweeps owned sets first', async () => {
      own(ids.sd)
      const { client, rushListings } = fakeClient(4000, async () => ({ items: [], calls: 1 }))
      // One set a day: the owned one.
      for (let i = 0; i < 6; i++) rushSet(`Y${i}`, ago(1))
      await runRushSweep(db, client, NOW, RUSH_SET_CALLS, 0, 0)
      expect(rushListings.mock.calls[0]).toEqual(['SD01', 'ja'])
    })

    it('sweeps the newest never-swept set first, and an undated one last', async () => {
      const { client, rushListings } = fakeClient(4000, async () => ({ items: [], calls: 1 }))
      for (let i = 0; i < 6; i++) rushSet(`Y${i}`, ago(1))
      db.prepare("DELETE FROM card_printings WHERE game = 'rush'").run()
      rushSet('AAA1', null, null)
      rushSet('AP01', null, '2025-11-08')
      rushSet('5TH1', null, '2025-04-12')
      await runRushSweep(db, client, NOW, RUSH_SET_CALLS, 0, 0)
      expect(rushListings.mock.calls[0]).toEqual(['AP01', 'ja'])
    })

    it('waits while any Yu-Gi-Oh! prefix is due', async () => {
      ygoPrefix('CORI-JP', null)
      const { client, rushListings, quota } = fakeClient()
      expect(await runRushSweep(db, client, NOW, 40, 0, 0)).toEqual({ swept: 0, calls: 0 })
      expect(rushListings).not.toHaveBeenCalled()
      expect(quota).not.toHaveBeenCalled()
    })

    it('leaves what Pokémon and One Piece may still spend today', async () => {
      const { client, rushListings } = fakeClient(100_000)
      // Pokémon has 100 and spent 10 (90 left); One Piece has 60 and spent 20 (40 left).
      // 2000 - 1860 - 130 = 10: three sets' worth is 9, so three... only 2 sets exist to sweep.
      setMeta(db, 'sweep_pokemon_day', '2026-12-09:10:2')
      setMeta(db, 'sweep_onepiece_day', '2026-12-09:20:2')
      setMeta(db, 'sweep_calls_day', '2026-12-09:1860')
      expect((await runRushSweep(db, client, NOW, 40, 100, 60)).swept).toBe(2)
      rushListings.mockClear()
      setMeta(db, 'sweep_rush_day', '2026-12-09:0:0')
      setMeta(db, 'sweep_calls_day', '2026-12-09:1862')
      db.prepare(`UPDATE price_sweeps SET swept_at = NULL WHERE key LIKE 'rush:%'`).run()
      // 2000 - 1862 - 130 = 8: two sets' worth is 6.
      expect((await runRushSweep(db, client, NOW, 40, 100, 60)).swept).toBe(2)
      rushListings.mockClear()
      setMeta(db, 'sweep_rush_day', '2026-12-09:0:0')
      setMeta(db, 'sweep_calls_day', '2026-12-09:1869')
      db.prepare(`UPDATE price_sweeps SET swept_at = NULL WHERE key LIKE 'rush:%'`).run()
      // 1 left: not a set.
      expect((await runRushSweep(db, client, NOW, 40, 100, 60)).swept).toBe(0)
      expect(rushListings).not.toHaveBeenCalled()
    })

    it('respects its own daily calls and the shared cap', async () => {
      const { client, rushListings } = fakeClient(4000, async () => ({ items: [], calls: 3 }))
      expect((await runRushSweep(db, client, NOW, RUSH_SET_CALLS, 0, 0)).swept).toBe(1)
      rushListings.mockClear()
      await runRushSweep(db, client, NOW, RUSH_SET_CALLS, 0, 0)
      expect(rushListings).not.toHaveBeenCalled()
      setMeta(db, 'sweep_rush_day', '2026-12-09:0:0')
      setMeta(db, 'sweep_calls_day', `2026-12-09:${SWEEP_DAILY_CALLS - RUSH_SET_CALLS + 1}`)
      await runRushSweep(db, client, NOW, 40, 0, 0)
      expect(rushListings).not.toHaveBeenCalled()
    })

    it('a batch an alarm', async () => {
      for (let i = 10; i < 40; i++)
        printing(`x${i}`, `RD/KP${i}-JP001`.replace('KP', 'Q'), 'Common', { set: `S${i}` })
      const { client, rushListings } = fakeClient(4000, async () => ({ items: [], calls: 1 }))
      await runRushSweep(db, client, NOW, 200, 0, 0)
      expect(rushListings).toHaveBeenCalledTimes(RUSH_SWEEP_BATCH)
    })

    it('stands down at the reserve, or when the quota is unknown', async () => {
      const low = fakeClient(SWEEP_RESERVE + 2 * RUSH_SET_CALLS)
      expect((await runRushSweep(db, low.client, NOW, 40, 0, 0)).swept).toBe(0)
      const unknown = fakeClient(null)
      expect((await runRushSweep(db, unknown.client, NOW, 40, 0, 0)).swept).toBe(0)
      expect(low.rushListings).not.toHaveBeenCalled()
      expect(unknown.rushListings).not.toHaveBeenCalled()
    })

    it('a rate limit stops it for the day; a failing set backs off and the next still runs', async () => {
      const limited = fakeClient(4000, async () => {
        throw new SweepRateLimited()
      })
      await runRushSweep(db, limited.client, NOW, 40, 0, 0)
      expect(limited.rushListings).toHaveBeenCalledTimes(1)
      await runRushSweep(db, limited.client, new Date(NOW.getTime() + 1000), 40, 0, 0)
      expect(limited.rushListings).toHaveBeenCalledTimes(1)
      setMeta(db, 'sweep_rush_day', '')
      const failing = fakeClient(4000, async (code) => {
        if (code === 'KP01') throw new Error('502')
        return { items: [], calls: 1 }
      })
      expect(await runRushSweep(db, failing.client, NOW, 40, 0, 0)).toEqual({ swept: 1, calls: 4 })
      const sweptAt = (k: string): unknown =>
        (db.prepare('SELECT swept_at AS s FROM price_sweeps WHERE key = ?').get(k) as { s: string })
          .s
      expect(sweptAt('rush:KP01')).toBe(ago(6))
      expect(sweptAt('rush:SD01')).toBe(NOW.toISOString())
    })

    it("Yu-Gi-Oh!'s sweep neither sees nor is held up by rush rows", async () => {
      rushSet('KP01')
      ygoPrefix('CORI-JP', null)
      const { client, set, rushListings } = fakeClient()
      expect(await runSweep(db, client, NOW)).toEqual({ swept: 1, calls: 1, more: false })
      expect(set.mock.calls).toEqual([['CORI-JP', 'ja']])
      expect(rushListings).not.toHaveBeenCalled()
    })

    it("Pokémon's and One Piece's sweeps are not held up by rush rows", async () => {
      for (let i = 0; i < 400; i++) rushSet(`Q${i}`, ago(6.6))
      const { client, pokemonListings, onePieceListings } = fakeClient(100_000)
      expect((await runPokemonSweep(db, client, NOW, 100)).swept).toBe(0)
      expect((await runOnePieceSweep(db, client, NOW, 60, 0)).swept).toBe(0)
      expect(pokemonListings).not.toHaveBeenCalled()
      expect(onePieceListings).not.toHaveBeenCalled()
    })

    const storage = (): {
      getAlarm: () => Promise<number | null>
      setAlarm: (t: number) => Promise<void>
      at: () => number | null
    } => {
      let alarm: number | null = null
      return {
        getAlarm: async () => alarm,
        setAlarm: async (t: number) => void (alarm = t),
        at: () => alarm
      }
    }

    it('the alarm sweeps Rush only with its setting, at its idle pace', async () => {
      const off = fakeClient()
      await runPriceAlarm(db, null, storage(), () => NOW, off.client, { pokemonDailyCalls: 100 })
      expect(off.rushListings).not.toHaveBeenCalled()
      const on = fakeClient()
      const s = storage()
      await runPriceAlarm(db, null, s, () => NOW, on.client, { rushDailyCalls: 40 })
      expect(on.rushListings).toHaveBeenCalledTimes(2)
      expect(s.at()).toBe(NOW.getTime() + 21_600_000)
    })
  })

  describe('sweepClientFor', () => {
    it('asks the Worker by set and language, and reads a 429', async () => {
      const urls: string[] = []
      const binding = {
        fetch: async (url: RequestInfo | URL) => {
          urls.push(String(url))
          if (String(url).includes('RATE')) return new Response('{}', { status: 429 })
          if (String(url).includes('BAD')) return Response.json({ nope: 1 })
          return Response.json({ items: [{ title: 't', price: 1, seller: 's' }], calls: 1 })
        }
      }
      const c = sweepClientFor({ PRICE_WORKER_URL: 'https://p.test/', PRICES: binding })!
      expect((await c.rushListings('KP01', 'ja')).items).toHaveLength(1)
      expect(urls[0]).toBe('https://p.test/v1/rush-listings?code=KP01&lang=ja')
      await expect(c.rushListings('RATE', 'ja')).rejects.toBeInstanceOf(SweepRateLimited)
      await expect(c.rushListings('BAD', 'ja')).rejects.toThrow('unexpected')
    })
  })
})
