import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { openRushCache, RUSH_READER } from '../../scripts/catalog/rush/cache'
import { logRush, runRushStep, type RushStepOpts } from '../../scripts/catalog/rush'
import { openDatabase } from '../../src/main/db/database'
import { rushId } from '../../src/shared/games'

const fx = (name: string): string =>
  readFileSync(join(__dirname, '../fixtures/yugipedia/rush', `${name}.wikitext`), 'utf8')

const FILES = [
  'SevensRoadMagician-RDKP01-JP-RR.png',
  'SevensRoadMagician-RDMRP1-JP-OP.png',
  'SevensRoadMagician-RDSD0E-JP-C.png'
]
const NOW = new Date('2026-12-09T03:00:00Z')
const SEVENS = { pageId: 707848, title: 'Sevens Road Magician' }
const HOLE = { pageId: 714460, title: 'Dark Hole (Rush Duel)' }

/** A stand-in Yugipedia: the fixtures, with revisions to edit and a log of what was asked. */
function wiki() {
  const state = {
    category: [SEVENS, HOLE],
    revs: new Map<string, number>([
      [SEVENS.title, 10],
      [`Card Gallery:${SEVENS.title}`, 11],
      [HOLE.title, 20]
    ]),
    texts: new Map<string, string>([
      [SEVENS.title, fx('Sevens Road Magician')],
      [HOLE.title, fx('Dark Hole (Rush Duel)')]
    ]),
    galleries: new Map<string, string[]>([[`Card Gallery:${SEVENS.title}`, FILES]]),
    fail: null as Error | null,
    /** Set name -> Japanese release date, as Yugipedia's set pages give them. */
    setDates: new Map<string, string>(),
    datesFail: null as Error | null,
    fileIds: new Map<string, number>(),
    calls: [] as string[],
    fetched: [] as string[][]
  }
  const client: RushStepOpts['client'] = {
    async rushSetDates() {
      state.calls.push('rushSetDates')
      if (state.datesFail) throw state.datesFail
      return state.setDates
    },
    async listCategoryPages() {
      state.calls.push('listCategoryPages')
      if (state.fail) throw state.fail
      return state.category
    },
    async pageRevisions(titles) {
      state.calls.push('pageRevisions')
      return new Map(titles.filter((t) => state.revs.has(t)).map((t) => [t, state.revs.get(t)!]))
    },
    async fetchPages(titles) {
      state.calls.push('fetchPages')
      state.fetched.push(titles)
      return new Map(titles.filter((t) => state.texts.has(t)).map((t) => [t, state.texts.get(t)!]))
    },
    async listPageImages(titles) {
      state.calls.push('listPageImages')
      return new Map(
        titles.filter((t) => state.galleries.has(t)).map((t) => [t, state.galleries.get(t)!])
      )
    },
    async filePageIds(files) {
      state.calls.push('filePageIds')
      // FILES keep their ids; any other file gets the next free one, the same each time.
      return new Map(
        files.map((f) => {
          if (FILES.includes(f)) return [f, 900_000 + FILES.indexOf(f) + 1]
          if (!state.fileIds.has(f)) state.fileIds.set(f, 910_000 + state.fileIds.size)
          return [f, state.fileIds.get(f)!]
        })
      )
    }
  }
  return { state, client }
}

let dir: string
let work: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rush-step-'))
  work = openDatabase(join(dir, 'work.sqlite'))
})
afterEach(() => {
  work.close()
  rmSync(dir, { recursive: true, force: true })
})

const run = (client: RushStepOpts['client'], log: string[] = []) =>
  runRushStep(work, {
    cachePath: join(dir, 'rush-src.sqlite'),
    log: (l) => log.push(l),
    client,
    now: () => NOW
  })
const count = (sql: string): number => work.prepare(sql).pluck().get() as number
const revs = (): Map<string, number> => {
  const c = openRushCache(join(dir, 'rush-src.sqlite'))
  const out = c.allRevs()
  c.close()
  return out
}

describe('runRushStep', () => {
  test('the first run reads and writes every card, then stores their revisions', async () => {
    const { client } = wiki()
    const out = await run(client)
    expect(out.error).toBeNull()
    expect(out.problems).toEqual([])
    expect(out.report!.cards).toBe(2)
    expect(count("SELECT COUNT(*) FROM cards WHERE game = 'rush'")).toBe(2)
    expect(count('SELECT COUNT(*) FROM rush_cards')).toBe(2)
    expect(count("SELECT COUNT(*) FROM card_printings WHERE game = 'rush'")).toBe(
      out.report!.printings
    )
    expect(revs().get(SEVENS.title)).toBe(10)
    // A gallery page that doesn't exist counts as revision 0.
    expect(revs().get(`Card Gallery:${HOLE.title}`)).toBe(0)
    const lines: string[] = []
    logRush(out.report!, (l) => lines.push(l))
    expect(lines[0]).toMatch(/^Rush: 2 cards read/)
  })

  test('a "List of" page in the category is counted as not a card, not a problem', async () => {
    const { client, state } = wiki()
    const LIST = { pageId: 5, title: 'List of Rush Duel cards by Konami index number' }
    state.category = [LIST, SEVENS, HOLE]
    state.revs.set(LIST.title, 1)
    state.texts.set(LIST.title, '* a list, not a card')
    const log: string[] = []
    const out = await run(client, log)
    expect(out.problems).toEqual([])
    expect(out.notCards).toBe(1)
    expect(out.report!.cards).toBe(2)
    expect(state.fetched.flat()).not.toContain(LIST.title)
    expect(revs().has(LIST.title)).toBe(false)
    expect(log.some((l) => /1 .*not (a )?card/i.test(l))).toBe(true)
  })

  test('RUSH_LIMIT caps the pages read and leaves the rest for an uncapped run', async () => {
    const { client } = wiki()
    vi.stubEnv('RUSH_LIMIT', '1')
    try {
      const out = await run(client)
      expect(out.report!.cards).toBe(1)
      expect(revs().has(HOLE.title)).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
    const rest = await run(client)
    expect(rest.report!.cards).toBe(1)
    expect(count('SELECT COUNT(*) FROM rush_cards')).toBe(2)
  })

  test('a second run with no revision changes reads no page and writes nothing', async () => {
    const { client, state } = wiki()
    await run(client)
    const before = work.prepare('SELECT * FROM card_printings ORDER BY id').all()
    state.calls.length = 0
    const out = await run(client)
    expect(out.error).toBeNull()
    expect(out.report!.cards).toBe(0)
    expect(state.calls).toEqual(['listCategoryPages', 'pageRevisions', 'rushSetDates'])
    expect(work.prepare('SELECT * FROM card_printings ORDER BY id').all()).toEqual(before)
  })

  test('one changed gallery revision re-reads only that card', async () => {
    const { client, state } = wiki()
    await run(client)
    state.fetched.length = 0
    state.revs.set(`Card Gallery:${SEVENS.title}`, 12)
    const out = await run(client)
    expect(state.fetched).toEqual([[SEVENS.title]])
    expect(out.report!.cards).toBe(1)
    expect(revs().get(`Card Gallery:${SEVENS.title}`)).toBe(12)
  })

  test('a card the work database lost is read again even though its revisions match', async () => {
    const { client, state } = wiki()
    await run(client)
    work.exec(`DELETE FROM card_printings WHERE game = 'rush'; DELETE FROM rush_images;
      DELETE FROM card_images WHERE game = 'rush'; DELETE FROM rush_cards; DELETE FROM cards WHERE game = 'rush'`)
    state.fetched.length = 0
    await run(client)
    expect(state.fetched[0].sort()).toEqual([HOLE.title, SEVENS.title].sort())
    expect(count("SELECT COUNT(*) FROM cards WHERE game = 'rush'")).toBe(2)
  })

  test('a card whose page left the category is removed, and its revisions forgotten', async () => {
    const { client, state } = wiki()
    await run(client)
    state.category = [SEVENS]
    const out = await run(client)
    expect(out.error).toBeNull()
    expect(count(`SELECT COUNT(*) FROM cards WHERE id = ${rushId(HOLE.pageId)}`)).toBe(0)
    expect(
      count(`SELECT COUNT(*) FROM card_printings WHERE card_id = ${rushId(HOLE.pageId)}`)
    ).toBe(0)
    expect(count(`SELECT COUNT(*) FROM cards WHERE id = ${rushId(SEVENS.pageId)}`)).toBe(1)
    expect(revs().has(HOLE.title)).toBe(false)
  })

  test('an empty category listing is an error and leaves the rows', async () => {
    const { client, state } = wiki()
    await run(client)
    state.category = []
    const out = await run(client)
    expect(out.report).toBeNull()
    expect(out.error).toMatch(/listed no pages/)
    expect(count("SELECT COUNT(*) FROM cards WHERE game = 'rush'")).toBe(2)
  })

  test('a thrown client error is an error; the rows stay and no revision advances', async () => {
    const { client, state } = wiki()
    await run(client)
    state.revs.set(SEVENS.title, 99)
    state.fail = new Error('Yugipedia is down')
    const down = await run(client)
    expect(down.error).toBe('Yugipedia is down')
    expect(count("SELECT COUNT(*) FROM cards WHERE game = 'rush'")).toBe(2)
    state.fail = null
    // A throw after the category listing, mid-read.
    client.fetchPages = async () => {
      throw new Error('half way')
    }
    const half = await run(client)
    expect(half.error).toBe('half way')
    expect(revs().get(SEVENS.title)).toBe(10)
  })

  test('a page that is not a Rush card is a problem and is read again tomorrow', async () => {
    const { client, state } = wiki()
    state.texts.set(HOLE.title, 'not a card')
    const out = await run(client)
    expect(out.problems).toEqual([`Rush page "${HOLE.title}" is not a readable Rush Duel card`])
    expect(out.report!.cards).toBe(1)
    expect(revs().has(HOLE.title)).toBe(false)
    expect(revs().get(SEVENS.title)).toBe(10)
  })

  test('a card page the catalog leaves out is counted and logged, not a problem', async () => {
    const { client, state } = wiki()
    state.texts.set(HOLE.title, fx('Mokey Mokey King (Rush Duel)'))
    const logs: string[] = []
    const out = await run(client, logs)
    expect(out.problems).toEqual([])
    expect(out.skipped).toEqual({ 'no Japanese printing': 1 })
    expect(out.report!.cards).toBe(1)
    expect(revs().get(HOLE.title)).toBe(20)
    expect(logs.some((l) => l.includes(HOLE.title) && l.includes('no Japanese printing'))).toBe(
      true
    )
  })

  const rarityCode = (code: string, rarity: string): string =>
    work
      .prepare('SELECT set_rarity_code FROM card_printings WHERE set_code = ? AND set_rarity = ?')
      .pluck()
      .get(code, rarity) as string

  test("a (Rush Duel) card with no gallery of its own reads the original card's gallery", async () => {
    const { client, state } = wiki()
    state.revs.set('Card Gallery:Dark Hole', 21)
    state.galleries.set('Card Gallery:Dark Hole', ['DarkHole-RDORP1-JP-SR.png'])
    const out = await run(client)
    expect(out.problems).toEqual([])
    expect(rarityCode('RD/ORP1-JP069', 'Super Rare')).toMatch(/^SR:\d+$/)
    expect(revs().get('Card Gallery:Dark Hole')).toBe(21)
    expect(revs().has(`Card Gallery:${HOLE.title}`)).toBe(false)
  })

  test('its own gallery wins when both exist', async () => {
    const { client, state } = wiki()
    state.revs.set('Card Gallery:Dark Hole', 21)
    state.galleries.set('Card Gallery:Dark Hole', ['DarkHole-RDORP1-JP-SR.png'])
    state.revs.set(`Card Gallery:${HOLE.title}`, 22)
    state.galleries.set(`Card Gallery:${HOLE.title}`, ['DarkHole-RDORP1-JP-ScR.png'])
    await run(client)
    expect(rarityCode('RD/ORP1-JP069', 'Secret Rare')).toMatch(/^ScR:\d+$/)
    expect(rarityCode('RD/ORP1-JP069', 'Super Rare')).toBe('SR')
    expect(revs().get(`Card Gallery:${HOLE.title}`)).toBe(22)
    expect(revs().has('Card Gallery:Dark Hole')).toBe(false)
  })

  test("the card page's own image gives its printing art when no gallery has it", async () => {
    const { client, state } = wiki()
    state.texts.set(
      HOLE.title,
      fx('Dark Hole (Rush Duel)').replace('DarkHole-RDORP3-JP-ORR.png', 'DarkHole-RDLGP2-JP-C.png')
    )
    await run(client)
    expect(rarityCode('RD/LGP2-JP076', 'Common')).toMatch(/^C:\d+$/)
    expect(
      count(`SELECT COUNT(*) FROM rush_images r JOIN card_images i ON i.image_id = r.image_id
             WHERE i.card_id = ${rushId(HOLE.pageId)}`)
    ).toBe(1)
  })

  test('a cache from an older reader forgets its page revisions once, so every page is read again', async () => {
    const { client, state } = wiki()
    await run(client)
    const old = new Database(join(dir, 'rush-src.sqlite'))
    old.pragma('user_version = 0')
    old.close()
    state.fetched = []
    await run(client)
    expect(state.fetched[0].sort()).toEqual([HOLE.title, SEVENS.title].sort())
    // Kept by the reread; the night after reads nothing.
    state.fetched = []
    await run(client)
    expect(state.fetched).toEqual([])
    const c = new Database(join(dir, 'rush-src.sqlite'))
    expect(c.pragma('user_version', { simple: true })).toBe(RUSH_READER)
    c.close()
  })

  test('a corrupt cache file is an error, not a throw', async () => {
    const { client } = wiki()
    const { writeFileSync } = await import('node:fs')
    writeFileSync(join(dir, 'rush-src.sqlite'), 'garbage '.repeat(64))
    const out = await run(client)
    expect(out.error).toMatch(/not a database/i)
  })

  test('fills each Rush set\'s release date from Yugipedia; a set with none keeps no date', async () => {
    const { client, state } = wiki()
    await run(client)
    const names = work
      .prepare("SELECT set_name FROM sets WHERE game = 'rush' ORDER BY set_name")
      .pluck()
      .all() as string[]
    expect(names.length).toBeGreaterThan(1)
    state.setDates = new Map([[names[0], '2020-04-04']])
    const out = await run(client)
    expect(out.problems).toEqual([])
    const dates = new Map(
      (
        work.prepare("SELECT set_name, tcg_date FROM sets WHERE game = 'rush'").all() as {
          set_name: string
          tcg_date: string | null
        }[]
      ).map((r) => [r.set_name, r.tcg_date])
    )
    expect(dates.get(names[0])).toBe('2020-04-04')
    expect(dates.get(names[1])).toBeNull()
  })

  test('a failed release-date read is a problem, not a failed night, and keeps the dates it had', async () => {
    const { client, state } = wiki()
    await run(client)
    const name = work.prepare("SELECT set_name FROM sets WHERE game = 'rush' LIMIT 1").pluck().get() as string
    state.setDates = new Map([[name, '2021-01-01']])
    await run(client)
    state.datesFail = new Error('maxlag')
    const out = await run(client)
    expect(out.error).toBeNull()
    expect(out.problems.some((p) => p.includes('release dates'))).toBe(true)
    expect(work.prepare('SELECT tcg_date FROM sets WHERE set_name = ?').pluck().get(name)).toBe('2021-01-01')
  })
})
