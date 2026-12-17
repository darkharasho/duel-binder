import { NEXT_SESSION_SEQ } from './scope'
import {
  MIGRATIONS,
  SCHEMA_V19_SERVER,
  SCHEMA_V20,
  SCHEMA_V27,
  SCHEMA_V28,
  SCHEMA_V42,
  SCHEMA_V43,
  SCHEMA_V45,
  SCHEMA_V36,
  SCHEMA_V51,
  SCHEMA_V52,
  type Migration
} from '../../../src/main/db/schema'
import type { SqlDb } from '../../../src/main/db/sql'

export interface ServerStep {
  name: string
  sql: string
}

interface FrozenTable {
  name: string
  key: string[]
  columns: string[]
  /** Extra columns whose change counts as a row change. */
  extra?: string[]
}

/**
 * Frozen copy of CATALOG_TABLES (src/shared/catalogTables.ts) as of server-6. Never read the live
 * list here: a shipped step must not change. Key order matters; tombstone keys list the key columns
 * in this order.
 */
const SERVER_6_TABLES: FrozenTable[] = [
  {
    name: 'cards',
    key: ['id'],
    columns: [
      'id',
      'name',
      'type',
      'frame_type',
      'race',
      'attribute',
      'level',
      'linkval',
      'atk',
      'def',
      'archetype',
      'desc',
      'tcgplayer_price',
      'updated_at'
    ]
  },
  {
    name: 'card_images',
    key: ['image_id'],
    columns: ['image_id', 'card_id', 'sort_order', 'missing_from_api']
  },
  {
    name: 'card_printings',
    key: ['pkey'],
    columns: [
      'card_id',
      'set_name',
      'set_code',
      'set_rarity',
      'set_rarity_code',
      'set_price',
      'missing_from_api',
      'language',
      'tcg_product_id',
      'variant',
      'market_price'
    ],
    extra: ['contributed']
  },
  {
    name: 'sets',
    key: ['language', 'set_name'],
    columns: [
      'language',
      'set_name',
      'set_code',
      'tcg_date',
      'image_url',
      'image_key',
      'list_rows',
      'unmatched_rows'
    ]
  },
  { name: 'pack_art', key: ['set_name'], columns: ['set_name', 'image_url', 'image_key'] },
  { name: 'set_logos', key: ['set_name'], columns: ['set_name', 'image_url', 'image_key'] },
  { name: 'konami_logos', key: ['set_name'], columns: ['set_name', 'image_url', 'image_key'] },
  { name: 'tcgplayer_groups', key: ['group_id'], columns: ['group_id', 'modified_on', 'name'] },
  {
    name: 'tcgplayer_products',
    key: ['product_id'],
    columns: ['product_id', 'group_id', 'number', 'rarity', 'image_url', 'name']
  }
]

const q = (c: string): string => `"${c}"`

/**
 * The insert, update and delete triggers that stamp a table's rows with a seq and tombstone deleted
 * (or re-keyed) rows. `game` is the SQL for a tombstone's game; without it the tombstone takes the
 * column default (the server-6 triggers, from before tombstones had a game). Shipped steps build
 * their SQL with this, so its output for a given table and game must never change.
 */
function seqTriggers(t: FrozenTable, game?: string): string[] {
  const stamp = `UPDATE catalog_clock SET seq = seq + 1; UPDATE ${t.name} SET catalog_seq = (SELECT seq FROM catalog_clock) WHERE rowid = NEW.rowid;`
  const watched = [...t.columns, ...(t.extra ?? [])]
  // card_printings.key is the generated pkey, which isn't in its column list.
  const changed = (t.name === 'card_printings' ? [...watched, 'pkey'] : watched)
    .map((c) => `NEW.${q(c)} IS NOT OLD.${q(c)}`)
    .join(' OR ')
  const key = t.key.map((c) => `OLD.${q(c)}`).join(', ')
  const rekeyed = t.key.map((c) => `NEW.${q(c)} IS NOT OLD.${q(c)}`).join(' OR ')
  const cols = game === undefined ? 'seq, tbl, key' : 'seq, tbl, key, game'
  const gameValue = game === undefined ? '' : `, ${game}`
  // A key changed in place: tombstone the old key first, so a client drops the row it holds
  // under that key before taking the row under its new one.
  const oldKeyTombstone =
    `UPDATE catalog_clock SET seq = seq + 1 WHERE ${rekeyed}; ` +
    `INSERT INTO catalog_tombstones (${cols}) SELECT (SELECT seq FROM catalog_clock), '${t.name}', json_array(${key})${gameValue} WHERE ${rekeyed};`
  return [
    `CREATE TRIGGER trg_${t.name}_seq_ins AFTER INSERT ON ${t.name} BEGIN ${stamp} END;`,
    `CREATE TRIGGER trg_${t.name}_seq_upd AFTER UPDATE ON ${t.name} WHEN ${changed} BEGIN ${oldKeyTombstone} ${stamp} END;`,
    `CREATE TRIGGER trg_${t.name}_seq_del AFTER DELETE ON ${t.name} BEGIN UPDATE catalog_clock SET seq = seq + 1; INSERT INTO catalog_tombstones (${cols}) VALUES ((SELECT seq FROM catalog_clock), '${t.name}', json_array(${key})${gameValue}); END;`
  ]
}

/**
 * Change-feed steps: a global clock, a `catalog_seq` per row (stamped by triggers on real changes),
 * and tombstones for deletes and for the old key of a row whose key changed in place.
 *
 * Split so each step commits on its own: the schema, then one backfill per table (every row gets a
 * seq and the table its index), then the triggers. On a full catalog the backfill is a lot of
 * work for one Durable Object startup; if a startup runs out of time, the finished steps stay done
 * and the next startup carries on. The triggers come last, so no backfill fires them.
 *
 * WARNING: a future desktop step that rebuilds a catalog table on the server (drop, recreate,
 * reinsert) would fire these triggers: it would tombstone and re-stamp every row.
 */
function catalogFeedSteps(tables: FrozenTable[]): ServerStep[] {
  const steps: ServerStep[] = []
  steps.push({
    name: 'server-6',
    sql: [
      'CREATE TABLE catalog_clock (id INTEGER PRIMARY KEY CHECK (id = 1), seq INTEGER NOT NULL);',
      'INSERT INTO catalog_clock (id, seq) VALUES (1, 0);',
      ...tables.map(
        (t) => `ALTER TABLE ${t.name} ADD COLUMN catalog_seq INTEGER NOT NULL DEFAULT 0;`
      ),
      'CREATE TABLE catalog_tombstones (seq INTEGER PRIMARY KEY, tbl TEXT NOT NULL, key TEXT NOT NULL);',
      `CREATE TABLE printing_contributions (printing_id INTEGER PRIMARY KEY REFERENCES card_printings(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT NOT NULL);`,
      'CREATE INDEX ix_contributions_user ON printing_contributions(user_id, created_at);'
    ].join('\n')
  })
  for (const t of tables) {
    steps.push({
      name: `server-6-backfill-${t.name}`,
      sql: [
        `UPDATE ${t.name} SET catalog_seq = c.base + x.rn FROM (SELECT rowid AS r, row_number() OVER (ORDER BY rowid) AS rn FROM ${t.name}) AS x, (SELECT seq AS base FROM catalog_clock) AS c WHERE ${t.name}.rowid = x.r;`,
        `UPDATE catalog_clock SET seq = seq + (SELECT count(*) FROM ${t.name});`,
        `CREATE INDEX ix_${t.name}_catalog_seq ON ${t.name}(catalog_seq);`
      ].join('\n')
    })
  }
  const triggers = tables.flatMap((t) => seqTriggers(t))
  steps.push({ name: 'server-6-triggers', sql: triggers.join('\n') })
  return steps
}

/**
 * Frozen copy, as of server-12, of the catalog tables that belong to more than one game or to
 * Pokémon only. Like SERVER_6_TABLES, never read the live list here.
 */
const SERVER_12_TABLES: (FrozenTable & { game: string })[] = [
  ...['cards', 'card_images', 'card_printings'].map((name) => {
    const t = SERVER_6_TABLES.find((x) => x.name === name)!
    return { ...t, columns: [...t.columns, 'game'], game: 'OLD."game"' }
  }),
  {
    name: 'sets',
    key: ['game', 'language', 'set_name'],
    columns: [
      'game',
      'language',
      'set_name',
      'set_code',
      'tcg_date',
      'image_url',
      'image_key',
      'list_rows',
      'unmatched_rows'
    ],
    game: 'OLD."game"'
  },
  {
    name: 'pokemon_cards',
    key: ['card_id'],
    columns: ['card_id', 'category', 'hp', 'types', 'stage', 'rarity', 'illustrator', 'source_id'],
    game: "'pkm'"
  }
]

/**
 * Multi-game: the server's V19 (SCHEMA_V19_SERVER), tombstones that carry a game, a
 * `(game, catalog_seq)` index per game-bearing table for per-game feeds, and the seq triggers
 * recreated so tombstones record the game (`sets` tombstones its three-part key). Nothing is
 * re-stamped: the rebuilt `sets` keeps its seqs, and no trigger exists while it is rebuilt.
 */
function multiGameStep(): ServerStep {
  const shared = SERVER_12_TABLES.filter((t) => t.columns.includes('game'))
  return {
    name: 'server-12',
    sql: [
      "ALTER TABLE catalog_tombstones ADD COLUMN game TEXT NOT NULL DEFAULT 'ygo';",
      SCHEMA_V19_SERVER.trim(),
      ...shared.map((t) => `CREATE INDEX ix_${t.name}_game_seq ON ${t.name}(game, catalog_seq);`),
      ...SERVER_12_TABLES.flatMap((t) =>
        ['ins', 'upd', 'del'].map((op) => `DROP TRIGGER IF EXISTS trg_${t.name}_seq_${op};`)
      ),
      ...SERVER_12_TABLES.flatMap((t) => seqTriggers(t, t.game))
    ].join('\n')
  }
}

/** Frozen, as of server-13: server-12's `pokemon_cards` entry plus `image_url` and `local_name`. */
const SERVER_13_POKEMON_CARDS: FrozenTable = {
  name: 'pokemon_cards',
  key: ['card_id'],
  columns: [
    'card_id',
    'category',
    'hp',
    'types',
    'stage',
    'rarity',
    'illustrator',
    'source_id',
    'image_url',
    'local_name'
  ]
}

/**
 * The two new `pokemon_cards` columns (the server's V20), and the seq triggers recreated over them:
 * without that, a change to only one of the two would never bump `catalog_seq`.
 */
function pokemonColumnsStep(): ServerStep {
  return {
    name: 'server-13',
    sql: [
      SCHEMA_V20.trim(),
      ...['ins', 'upd', 'del'].map((op) => `DROP TRIGGER IF EXISTS trg_pokemon_cards_seq_${op};`),
      ...seqTriggers(SERVER_13_POKEMON_CARDS, "'pkm'")
    ].join('\n')
  }
}

/** Frozen, as of server-14: the Pokémon set art table desktop step 23 creates. */
const SERVER_14_POKEMON_SET_ART: FrozenTable = {
  name: 'pokemon_set_art',
  key: ['language', 'set_name', 'kind', 'sort_order'],
  columns: ['language', 'set_name', 'kind', 'sort_order', 'image_url', 'image_key']
}

/**
 * `pokemon_set_art` (desktop step 23) joins the change feed: its `catalog_seq`, the index the feed
 * reads, and the seq triggers, whose tombstones are Pokémon ones. Desktop step 23 always runs
 * first (on a fresh server with every desktop step, on an upgraded one before the server steps it
 * lacks) and the table starts empty, so there is nothing to backfill.
 */
function pokemonSetArtStep(): ServerStep {
  const t = SERVER_14_POKEMON_SET_ART
  return {
    name: 'server-14',
    sql: [
      `ALTER TABLE ${t.name} ADD COLUMN catalog_seq INTEGER NOT NULL DEFAULT 0;`,
      `CREATE INDEX ix_${t.name}_catalog_seq ON ${t.name}(catalog_seq);`,
      ...seqTriggers(t, "'pkm'")
    ].join('\n')
  }
}

/** Frozen, as of server-35: the One Piece tables desktop step 40 creates. */
const SERVER_35_ONEPIECE_CARDS: FrozenTable = {
  name: 'onepiece_cards',
  key: ['card_id'],
  columns: [
    'card_id',
    'number',
    'colors',
    'card_type',
    'cost',
    'power',
    'counter',
    'life',
    'attribute',
    'traits',
    'effect',
    'trigger',
    'block_icon'
  ]
}
const SERVER_35_ONEPIECE_IMAGES: FrozenTable = {
  name: 'onepiece_images',
  key: ['image_id'],
  columns: ['image_id', 'bandai_id']
}

/**
 * The One Piece tables join the change feed: `catalog_seq`, its index and the seq triggers, whose
 * tombstones are One Piece ones. Desktop step 40 runs first and the tables start empty, so there is
 * nothing to backfill.
 */
function onePieceStep(): ServerStep {
  return {
    name: 'server-35',
    sql: [SERVER_35_ONEPIECE_CARDS, SERVER_35_ONEPIECE_IMAGES]
      .flatMap((t) => [
        `ALTER TABLE ${t.name} ADD COLUMN catalog_seq INTEGER NOT NULL DEFAULT 0;`,
        `CREATE INDEX ix_${t.name}_catalog_seq ON ${t.name}(catalog_seq);`,
        ...seqTriggers(t, "'op'")
      ])
      .join('\n')
  }
}

/** Frozen, as of server-42: the Magic tables desktop step 44 creates. */
const SERVER_42_MTG_CARDS: FrozenTable = {
  name: 'mtg_cards',
  key: ['card_id'],
  columns: [
    'card_id',
    'oracle_id',
    'layout',
    'type_line',
    'types',
    'mana_cost',
    'mana_value',
    'colors',
    'color_identity',
    'oracle_text',
    'power',
    'toughness',
    'loyalty',
    'defense',
    'keywords',
    'faces'
  ]
}
const SERVER_42_MTG_IMAGES: FrozenTable = {
  name: 'mtg_images',
  key: ['image_id'],
  columns: [
    'image_id',
    'scryfall_id',
    'illustration_id',
    'artist',
    'frame',
    'border_color',
    'full_art',
    'promo_types'
  ]
}

/**
 * The Magic tables join the change feed: `catalog_seq`, its index and the seq triggers, whose
 * tombstones are Magic ones. Desktop step 44 runs first and the tables start empty, so there is
 * nothing to backfill.
 */
function magicStep(): ServerStep {
  return {
    name: 'server-42',
    sql: [SERVER_42_MTG_CARDS, SERVER_42_MTG_IMAGES]
      .flatMap((t) => [
        `ALTER TABLE ${t.name} ADD COLUMN catalog_seq INTEGER NOT NULL DEFAULT 0;`,
        `CREATE INDEX ix_${t.name}_catalog_seq ON ${t.name}(catalog_seq);`,
        ...seqTriggers(t, "'mtg'")
      ])
      .join('\n')
  }
}

/** Frozen, as of server-57: the Rush Duel tables desktop step 54 creates. */
const SERVER_57_RUSH_CARDS: FrozenTable = {
  name: 'rush_cards',
  key: ['card_id'],
  columns: [
    'card_id',
    'page_id',
    'ja_name',
    'card_type',
    'property',
    'attribute',
    'types',
    'level',
    'atk',
    'def',
    'maximum_atk',
    'legend',
    'requirement',
    'effect',
    'archseries'
  ]
}
const SERVER_57_RUSH_IMAGES: FrozenTable = {
  name: 'rush_images',
  key: ['image_id'],
  columns: ['image_id', 'file', 'proof']
}

/**
 * The Rush Duel tables join the change feed: `catalog_seq`, its index and the seq triggers, whose
 * tombstones are Rush Duel ones, and the game's rollup triggers (as server-44 has for Magic).
 * Desktop step 54 runs first and the tables start empty, so there is nothing to backfill.
 */
function rushStep(): ServerStep {
  return {
    name: 'server-57',
    sql: [SERVER_57_RUSH_CARDS, SERVER_57_RUSH_IMAGES]
      .flatMap((t) => [
        `ALTER TABLE ${t.name} ADD COLUMN catalog_seq INTEGER NOT NULL DEFAULT 0;`,
        `CREATE INDEX ix_${t.name}_catalog_seq ON ${t.name}(catalog_seq);`,
        ...seqTriggers(t, "'rush'")
      ])
      .concat(
        rollupTriggers44(
          'rush_cards',
          ['card_id', 'card_type', 'attribute', 'types', 'level', 'legend', 'maximum_atk'],
          () => "'rush'"
        )
      )
      .join('\n')
  }
}

/** Frozen, as of server-43: server-42's `mtg_cards` entry plus `lang`, `local_name` and `local_name_search`. */
const SERVER_43_MTG_CARDS: FrozenTable = {
  name: 'mtg_cards',
  key: ['card_id'],
  columns: [...SERVER_42_MTG_CARDS.columns, 'lang', 'local_name', 'local_name_search']
}
/** Frozen, as of server-43: server-42's `mtg_images` entry plus `back_image_id` and `art_from`. */
const SERVER_43_MTG_IMAGES: FrozenTable = {
  name: 'mtg_images',
  key: ['image_id'],
  columns: [...SERVER_42_MTG_IMAGES.columns, 'back_image_id', 'art_from']
}

/** The Magic language and face columns (the server's V45), and both tables' seq triggers recreated over them, as in server-40. */
function magicLanguagesStep(): ServerStep {
  return {
    name: 'server-43',
    sql: [
      SCHEMA_V45.trim(),
      ...['mtg_cards', 'mtg_images'].flatMap((t) =>
        ['ins', 'upd', 'del'].map((op) => `DROP TRIGGER IF EXISTS trg_${t}_seq_${op};`)
      ),
      ...seqTriggers(SERVER_43_MTG_CARDS, "'mtg'"),
      ...seqTriggers(SERVER_43_MTG_IMAGES, "'mtg'")
    ].join('\n')
  }
}

/**
 * Frozen, as of server-44: a trigger per write to `table` that notes when the row's game's catalog
 * last changed (catalog_rollup_changes; see workers/portal/src/rollups.ts). `cols` limits an update to changes of those columns (null: any change);
 * `game` is the SQL for the row's game; `when` an extra condition on the row (OLD/NEW as the
 * operation has them).
 */
function rollupTriggers44(
  table: string,
  cols: string[] | null,
  game: (row: 'OLD' | 'NEW') => string,
  when?: (row: 'OLD' | 'NEW') => string
): string[] {
  const changed = cols ? cols.map((c) => `OLD.${q(c)} IS NOT NEW.${q(c)}`).join(' OR ') : null
  const guards = {
    INSERT: [when?.('NEW')],
    DELETE: [when?.('OLD')],
    UPDATE: [
      when ? `(${when('OLD')} OR ${when('NEW')})` : undefined,
      changed ? `(${changed})` : undefined
    ]
  }
  const games = { INSERT: [game('NEW')], DELETE: [game('OLD')], UPDATE: [game('OLD'), game('NEW')] }
  return (['INSERT', 'DELETE', 'UPDATE'] as const).map((op) => {
    const guard = guards[op].filter((g): g is string => g !== undefined)
    return `CREATE TRIGGER rollup_${table}_${op.toLowerCase()} AFTER ${op} ON ${table}${
      guard.length ? ` WHEN ${guard.join(' AND ')}` : ''
    } BEGIN ${games[op]
      .map(
        (g) =>
          `INSERT INTO catalog_rollup_changes (game, changed_at) VALUES (${g}, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ON CONFLICT (game) DO UPDATE SET changed_at = excluded.changed_at;`
      )
      .join(' ')} END;`
  })
}

/**
 * Catalog rollups on the server (desktop V24 and V47, which the server skips): each game's Sets
 * list, Browse filters and set names, so the web app no longer scans the whole catalog per request
 * (Magic's Sets list took 13 s of CPU). Unlike the desktop's, the triggers drop nothing: a catalog
 * upload is hours of small batches, and dropping the rollups per batch would rebuild them between
 * batches again and again. They only note the game's last catalog change in catalog_rollup_changes
 * (one tiny upsert per changed row); the old rollups are served until /admin/catalog/finish drops
 * them, or until the game's catalog has been quiet a while (rollups.ts). Contributed printings are in no
 * rollup, so adding or removing one leaves them be. The update guards list what the rollups read
 * (src/main/repo/sets.ts, browse.ts and the per-game facets), not prices, which change daily.
 * A later step that rebuilds one of these tables must recreate its triggers.
 */
function rollupStep(): ServerStep {
  const own = (r: 'OLD' | 'NEW'): string => `${r}.game`
  return {
    name: 'server-44',
    sql: [
      'CREATE TABLE catalog_rollups (key TEXT PRIMARY KEY, game TEXT, value TEXT NOT NULL);',
      'CREATE TABLE catalog_rollup_changes (game TEXT PRIMARY KEY, changed_at TEXT NOT NULL);',
      'CREATE INDEX ix_catalog_rollups_game ON catalog_rollups(game);',
      ...rollupTriggers44(
        'card_printings',
        [
          'language',
          'set_name',
          'set_code',
          'set_rarity',
          'variant',
          'card_id',
          'game',
          'contributed',
          'missing_from_api'
        ],
        own,
        (r) => `${r}.contributed = 0`
      ),
      ...rollupTriggers44('card_images', ['image_id', 'card_id', 'sort_order', 'game'], own),
      ...rollupTriggers44('cards', ['type', 'attribute', 'race', 'archetype', 'game'], own),
      ...rollupTriggers44(
        'pokemon_cards',
        [
          'card_id',
          'category',
          'types',
          'stage',
          'rarity',
          'image_url',
          'art_twin_id',
          'traditional_twin_id'
        ],
        () => "'pkm'"
      ),
      ...rollupTriggers44(
        'onepiece_cards',
        ['card_id', 'colors', 'card_type', 'attribute', 'traits', 'block_icon'],
        () => "'op'"
      ),
      ...rollupTriggers44('mtg_cards', ['card_id', 'types', 'colors', 'mana_value'], () => "'mtg'"),
      ...rollupTriggers44('sets', null, own),
      ...rollupTriggers44('pack_art', null, () => "'ygo'"),
      ...rollupTriggers44('set_logos', null, () => "'ygo'"),
      ...rollupTriggers44('konami_logos', null, () => "'ygo'"),
      ...rollupTriggers44('pokemon_set_art', null, () => "'pkm'")
    ].join('\n')
  }
}

/** Frozen, as of server-16: server-13's `pokemon_cards` entry plus `art_twin_id`. */
const SERVER_16_POKEMON_CARDS: FrozenTable = {
  name: 'pokemon_cards',
  key: ['card_id'],
  columns: [...SERVER_13_POKEMON_CARDS.columns, 'art_twin_id']
}

/** `art_twin_id` (the server's V27), and the seq triggers recreated over it, as in server-13. */
function artTwinStep(): ServerStep {
  return {
    name: 'server-16',
    sql: [
      SCHEMA_V27.trim(),
      ...['ins', 'upd', 'del'].map((op) => `DROP TRIGGER IF EXISTS trg_pokemon_cards_seq_${op};`),
      ...seqTriggers(SERVER_16_POKEMON_CARDS, "'pkm'")
    ].join('\n')
  }
}

/** Frozen, as of server-18: server-16's `pokemon_cards` entry plus `traditional_twin_id`. */
const SERVER_18_POKEMON_CARDS: FrozenTable = {
  name: 'pokemon_cards',
  key: ['card_id'],
  columns: [...SERVER_16_POKEMON_CARDS.columns, 'traditional_twin_id']
}

/** `traditional_twin_id` (the server's V28), and the seq triggers recreated over it, as in server-16. */
function traditionalTwinStep(): ServerStep {
  return {
    name: 'server-18',
    sql: [
      SCHEMA_V28.trim(),
      ...['ins', 'upd', 'del'].map((op) => `DROP TRIGGER IF EXISTS trg_pokemon_cards_seq_${op};`),
      ...seqTriggers(SERVER_18_POKEMON_CARDS, "'pkm'")
    ].join('\n')
  }
}

/** Frozen, as of server-28: server-12's `sets` entry plus `series`. */
const SERVER_28_SETS: FrozenTable & { game: string } = (() => {
  const t = SERVER_12_TABLES.find((x) => x.name === 'sets')!
  return { ...t, columns: [...t.columns, 'series'] }
})()

/**
 * `series` (the server's V36), and the `sets` seq triggers recreated over it, as in server-16: the
 * night that first fills it re-stamps every Pokémon set, so installed apps pull their series.
 */
function setSeriesStep(): ServerStep {
  return {
    name: 'server-28',
    sql: [
      SCHEMA_V36.trim(),
      ...['ins', 'upd', 'del'].map((op) => `DROP TRIGGER IF EXISTS trg_sets_seq_${op};`),
      ...seqTriggers(SERVER_28_SETS, SERVER_28_SETS.game)
    ].join('\n')
  }
}

/** Frozen, as of server-40: server-18's `pokemon_cards` entry plus `dex_no` and `dex_extra`. */
const SERVER_40_POKEMON_CARDS: FrozenTable = {
  name: 'pokemon_cards',
  key: ['card_id'],
  columns: [...SERVER_18_POKEMON_CARDS.columns, 'dex_no', 'dex_extra']
}

/** `dex_no` / `dex_extra` (the server's V42), and the seq triggers recreated over them, as in server-18. */
function dexNumberStep(): ServerStep {
  return {
    name: 'server-40',
    sql: [
      SCHEMA_V42.trim(),
      ...['ins', 'upd', 'del'].map((op) => `DROP TRIGGER IF EXISTS trg_pokemon_cards_seq_${op};`),
      ...seqTriggers(SERVER_40_POKEMON_CARDS, "'pkm'")
    ].join('\n')
  }
}

/**
 * Server-only steps, run after every desktop step. Append only; never edit a shipped step.
 *
 * Ordering rule: an upgraded server runs new desktop steps after the server steps it already has,
 * while a fresh server runs every desktop step first. So any desktop step from 12 on that touches
 * `collection_entries` or `value_snapshots` (whose server shape server-1 replaced) must set
 * `server: false` and put the server's version of the change in a new entry here.
 */
export const SERVER_STEPS: ServerStep[] = [
  {
    name: 'server-1',
    sql: `
CREATE TABLE users (id INTEGER PRIMARY KEY, discord_id TEXT NOT NULL UNIQUE, username TEXT NOT NULL,
  display_name TEXT, avatar TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX ux_users_username ON users(username COLLATE NOCASE);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'web', created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
-- collection_entries rebuilt per user, tombstone-ready
DROP TABLE collection_entries;
CREATE TABLE collection_entries (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  uid TEXT NOT NULL UNIQUE, printing_id INTEGER NOT NULL REFERENCES card_printings(id),
  image_id INTEGER NOT NULL REFERENCES card_images(image_id), quantity INTEGER NOT NULL CHECK (quantity >= 1),
  notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE UNIQUE INDEX ux_entries_live ON collection_entries(user_id, printing_id, image_id) WHERE deleted_at IS NULL;
DROP TABLE value_snapshots;
CREATE TABLE value_snapshots (user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL,
  total_value REAL NOT NULL, total_cards INTEGER NOT NULL, PRIMARY KEY (user_id, date));
`
  },
  {
    name: 'server-2',
    sql: `
ALTER TABLE collection_entries ADD COLUMN server_seq INTEGER NOT NULL DEFAULT 0;
UPDATE collection_entries SET server_seq = id;
CREATE UNIQUE INDEX ux_entries_seq ON collection_entries(server_seq);
CREATE INDEX ix_entries_user_seq ON collection_entries(user_id, server_seq);
CREATE INDEX ix_entries_printing_live ON collection_entries(printing_id) WHERE deleted_at IS NULL;
CREATE TABLE desktop_codes (code_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE INDEX ix_sessions_expires ON sessions(expires_at);
`
  },
  {
    name: 'server-3',
    sql: `
CREATE TABLE friendships (
  requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (requester_id, addressee_id),
  CHECK (requester_id <> addressee_id));
CREATE INDEX ix_friendships_addressee ON friendships(addressee_id, status);
`
  },
  {
    name: 'server-4',
    sql: `
CREATE TABLE friend_request_log (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL);
CREATE INDEX ix_friend_request_log ON friend_request_log(user_id, created_at);
`
  },
  {
    name: 'server-5',
    sql: `
CREATE TABLE friend_blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id));
CREATE INDEX ix_friend_blocks_blocked ON friend_blocks(blocked_id);
`
  },
  ...catalogFeedSteps(SERVER_6_TABLES),
  {
    // Apple refresh tokens, kept only so deleting an account can revoke its Sign in with Apple.
    name: 'server-7',
    sql: `
CREATE TABLE apple_tokens (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  refresh_token TEXT NOT NULL,
  updated_at TEXT NOT NULL);
`
  },
  {
    // How many printings each user asked to have priced each (UTC) day; see priceRequests.ts.
    name: 'server-8',
    sql: `
CREATE TABLE price_request_log (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (user_id, day));
CREATE INDEX ix_price_request_log_day ON price_request_log(day);
`
  },
  {
    // When each user last made a signed-in request, to the hour; feeds /admin/stats active counts.
    name: 'server-9',
    sql: 'ALTER TABLE users ADD COLUMN last_seen_at TEXT;'
  },
  {
    // Anonymous usage: per-day event totals by platform, with nothing that names a user or device.
    name: 'server-10',
    sql: `CREATE TABLE usage_daily (
      day TEXT NOT NULL,
      platform TEXT NOT NULL,
      event TEXT NOT NULL,
      count INTEGER NOT NULL,
      PRIMARY KEY (day, platform, event)
    ) WITHOUT ROWID;`
  },
  {
    // Weekly eBay set sweep: the prefix queue, and a change clock on intl_prices so a client pulls only
    // rows whose price or listing count moved (a checked_at-only refresh stamps nothing).
    name: 'server-11',
    sql: `CREATE TABLE price_sweeps (key TEXT NOT NULL, language TEXT NOT NULL, owned INTEGER NOT NULL DEFAULT 0,
  released TEXT, swept_at TEXT, calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (key, language)) WITHOUT ROWID;
CREATE INDEX ix_price_sweeps_due ON price_sweeps(owned DESC, swept_at, released DESC);
ALTER TABLE intl_prices ADD COLUMN price_seq INTEGER NOT NULL DEFAULT 0;
UPDATE intl_prices SET price_seq = c.base + x.rn FROM (SELECT rowid AS r, row_number() OVER (ORDER BY rowid) AS rn FROM intl_prices) AS x, (SELECT seq AS base FROM catalog_clock) AS c WHERE intl_prices.rowid = x.r;
UPDATE catalog_clock SET seq = seq + (SELECT count(*) FROM intl_prices);
CREATE INDEX ix_intl_prices_seq ON intl_prices(price_seq);
CREATE TRIGGER trg_intl_prices_seq_ins AFTER INSERT ON intl_prices BEGIN UPDATE catalog_clock SET seq = seq + 1; UPDATE intl_prices SET price_seq = (SELECT seq FROM catalog_clock) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER trg_intl_prices_seq_upd AFTER UPDATE ON intl_prices WHEN NEW.price IS NOT OLD.price BEGIN UPDATE catalog_clock SET seq = seq + 1; UPDATE intl_prices SET price_seq = (SELECT seq FROM catalog_clock) WHERE rowid = NEW.rowid; END;`
  },
  multiGameStep(),
  pokemonColumnsStep(),
  pokemonSetArtStep(),
  {
    // Wishlists, numbered by their own clock (`seq`), and whether a user hides theirs from friends.
    name: 'server-15',
    sql: `
CREATE TABLE wishlist_entries (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, pkey TEXT NOT NULL,
  game TEXT NOT NULL DEFAULT 'ygo', quantity INTEGER CHECK (quantity >= 1), created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL, deleted_at TEXT, seq INTEGER NOT NULL, PRIMARY KEY (user_id, pkey));
CREATE UNIQUE INDEX ux_wishlist_seq ON wishlist_entries(seq);
CREATE INDEX ix_wishlist_user_seq ON wishlist_entries(user_id, seq);
ALTER TABLE users ADD COLUMN wishlist_hidden INTEGER NOT NULL DEFAULT 0;
`
  },
  artTwinStep(),
  {
    // Anonymous error reports: the day, not the moment, and nothing that names a user or device.
    name: 'server-17',
    sql: `CREATE TABLE error_reports (
      id INTEGER PRIMARY KEY,
      day TEXT NOT NULL,
      platform TEXT NOT NULL,
      app_version TEXT NOT NULL,
      message TEXT NOT NULL,
      stack TEXT
    );
    CREATE INDEX ix_error_reports_day ON error_reports(day);`
  },
  traditionalTwinStep(),
  {
    // Binders and their edits, numbered by their own clocks (`seq`), as wishlist_entries is in server-15.
    name: 'server-19',
    sql: `
CREATE TABLE binders (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, uid TEXT NOT NULL,
  game TEXT NOT NULL, name TEXT NOT NULL, rules TEXT NOT NULL, goal TEXT NOT NULL, languages TEXT NOT NULL,
  friends_visible INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
  seq INTEGER NOT NULL, PRIMARY KEY (user_id, uid));
CREATE UNIQUE INDEX ux_binders_seq ON binders(seq);
CREATE INDEX ix_binders_user_seq ON binders(user_id, seq);
CREATE TABLE binder_edits (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, binder_uid TEXT NOT NULL,
  level TEXT NOT NULL, target TEXT NOT NULL, game TEXT NOT NULL, action TEXT NOT NULL, created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL, deleted_at TEXT, seq INTEGER NOT NULL,
  PRIMARY KEY (user_id, binder_uid, level, target));
CREATE UNIQUE INDEX ux_binder_edits_seq ON binder_edits(seq);
CREATE INDEX ix_binder_edits_user_seq ON binder_edits(user_id, seq);
`
  },
  // Its own step so a slow build commits alone.
  { name: 'server-20', sql: 'CREATE INDEX ix_printings_card ON card_printings(card_id);' },
  {
    name: 'server-21',
    sql: 'CREATE INDEX ix_pokemon_cards_illustrator ON pokemon_cards(illustrator);'
  },
  { name: 'server-22', sql: 'CREATE INDEX ix_cards_name ON cards(name COLLATE NOCASE);' },
  {
    name: 'server-23',
    sql: 'CREATE INDEX ix_pokemon_cards_local_name ON pokemon_cards(local_name COLLATE NOCASE);'
  },
  { name: 'server-24', sql: 'CREATE INDEX ix_printings_set_name ON card_printings(set_name);' },
  { name: 'server-25', sql: 'CREATE INDEX ix_cards_archetype ON cards(archetype);' },
  {
    name: 'server-26',
    sql: 'CREATE INDEX ix_printings_rarity ON card_printings(set_rarity, game);'
  },
  {
    name: 'server-27',
    sql: 'CREATE INDEX ix_printings_language_card ON card_printings(language, contributed, card_id, game);'
  },
  setSeriesStep(),
  {
    // Favourite cards, numbered by their own clock (`seq`), as wishlist_entries is in server-15.
    name: 'server-29',
    sql: `
CREATE TABLE favourites (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, card_id INTEGER NOT NULL,
  game TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
  seq INTEGER NOT NULL, PRIMARY KEY (user_id, card_id));
CREATE UNIQUE INDEX ux_favourites_seq ON favourites(seq);
CREATE INDEX ix_favourites_user_seq ON favourites(user_id, seq);
`
  },
  {
    // Sign-in methods, one per provider per account, backfilled from discord_id ('apple:' + sub
    // for Apple). discord_id stays as a legacy id (signIns.ts keeps it filled). Generated
    // `duelist-` usernames count as not chosen; every other existing name was the user's own.
    name: 'server-30',
    sql: `
CREATE TABLE sign_ins (
  provider TEXT NOT NULL CHECK (provider IN ('discord','apple','email','google')),
  subject TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (provider, subject));
CREATE UNIQUE INDEX ux_sign_ins_user_provider ON sign_ins(user_id, provider);
INSERT INTO sign_ins (provider, subject, user_id, created_at)
  SELECT CASE WHEN discord_id LIKE 'apple:%' THEN 'apple' ELSE 'discord' END,
         CASE WHEN discord_id LIKE 'apple:%' THEN substr(discord_id, 7) ELSE discord_id END,
         id, created_at FROM users;
ALTER TABLE users ADD COLUMN username_chosen INTEGER NOT NULL DEFAULT 1;
UPDATE users SET username_chosen = 0 WHERE username LIKE 'duelist-%';
ALTER TABLE users ADD COLUMN link_hint INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN closed_at TEXT;
`
  },
  {
    // Account changes counted against a daily limit (accountRpc.ts): kind 'username' or 'link'.
    name: 'server-31',
    sql: `
CREATE TABLE account_change_log (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX ix_account_change_log ON account_change_log(user_id, kind, created_at);
`
  },
  {
    // Linking a sign-in (link.ts): one-time codes from a Discord link flow, and tickets for a
    // merge the signed-in account (user_id) may then make with the sign-in's owner (other_id).
    name: 'server-32',
    sql: `
CREATE TABLE link_codes (code_hash TEXT PRIMARY KEY, challenge TEXT NOT NULL, provider TEXT NOT NULL,
  subject TEXT NOT NULL, profile TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE merge_tickets (ticket_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  other_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, subject TEXT NOT NULL, apple_refresh_token TEXT, expires_at TEXT NOT NULL);
`
  },
  {
    // Merged accounts (merge.ts): the closed account is held 30 days, then its data is purged.
    // No foreign keys: rows outlive the purged user so clients can still map ids.
    name: 'server-33',
    sql: `
CREATE TABLE account_merges (closed_id INTEGER PRIMARY KEY, survivor_id INTEGER NOT NULL, merged_at TEXT NOT NULL,
  purge_after TEXT NOT NULL, purged_at TEXT, cards TEXT NOT NULL, closed_username TEXT NOT NULL,
  moved_sign_ins TEXT NOT NULL, moved_apple_token INTEGER NOT NULL);
CREATE INDEX ix_account_merges_survivor ON account_merges(survivor_id);
`
  },
  {
    // Email + password sign-in: the email sign-in's address and hash, pending code flows, provider
    // claims on an email account, and sliding-window attempt limits.
    name: 'server-34',
    sql: `
ALTER TABLE sign_ins ADD COLUMN email TEXT;
ALTER TABLE sign_ins ADD COLUMN password_hash TEXT;
CREATE INDEX ix_sign_ins_email ON sign_ins(email);
CREATE TABLE email_flows (ticket_hash TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('signup','reset','add','change')),
  email TEXT NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  password_hash TEXT, code_hash TEXT, code_expires_at TEXT, tries INTEGER NOT NULL DEFAULT 0,
  confirmed INTEGER NOT NULL DEFAULT 0, expires_at TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX ix_email_flows_email ON email_flows(email);
CREATE TABLE provider_claims (ticket_hash TEXT PRIMARY KEY, provider TEXT NOT NULL,
  subject TEXT NOT NULL, profile TEXT NOT NULL, email TEXT NOT NULL, apple_refresh_token TEXT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge TEXT, kind TEXT NOT NULL CHECK (kind IN ('web','desktop')), expires_at TEXT NOT NULL);
CREATE TABLE auth_limits (kind TEXT NOT NULL, key TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX ix_auth_limits ON auth_limits(kind, key, created_at);
`
  },
  onePieceStep(),
  {
    // The game tester list: who sees a 'testers' game besides the owner. A row is pending until
    // its Discord username signs in (or is linked) and binds it to that account.
    name: 'server-36',
    sql: `
CREATE TABLE game_testers (id INTEGER PRIMARY KEY, game TEXT NOT NULL,
  discord_username TEXT, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  CHECK (discord_username IS NOT NULL OR user_id IS NOT NULL));
CREATE UNIQUE INDEX ux_game_testers_user ON game_testers(game, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX ux_game_testers_pending ON game_testers(game, discord_username COLLATE NOCASE) WHERE user_id IS NULL;
CREATE INDEX ix_game_testers_user_id ON game_testers(user_id);
INSERT INTO game_testers (game, discord_username, user_id) VALUES ('op', 'dubgrumble', NULL);
`
  },
  {
    // Testers' labelled phone photos for scanner training (training.ts); the JPEG is in R2 at r2_key.
    name: 'server-37',
    sql: `
CREATE TABLE training_photos (id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL, game TEXT NOT NULL, card_id INTEGER NOT NULL, printing_id INTEGER NOT NULL,
  holder TEXT NOT NULL, device TEXT NOT NULL, app_version TEXT NOT NULL, taken_at TEXT NOT NULL,
  created_at TEXT NOT NULL, bytes INTEGER NOT NULL, r2_key TEXT NOT NULL);
CREATE UNIQUE INDEX ux_training_photos_client ON training_photos(user_id, client_id);
CREATE INDEX ix_training_photos_user_created ON training_photos(user_id, created_at);
CREATE INDEX ix_training_photos_game ON training_photos(game, id);
`
  },
  {
    // Scan sessions: what one scanner Add put in the collection, synced like binders.
    name: 'server-38',
    sql: `
CREATE TABLE scan_sessions (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, uid TEXT NOT NULL,
  game TEXT NOT NULL, cards TEXT NOT NULL, friends_visible INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
  seq INTEGER NOT NULL, PRIMARY KEY (user_id, uid));
CREATE UNIQUE INDEX ux_scan_sessions_seq ON scan_sessions(seq);
CREATE INDEX ix_scan_sessions_user_seq ON scan_sessions(user_id, seq);
`
  },
  {
    // The accounts that may open /admin (admins.ts; the first is seeded from ADMIN_DISCORD_ID), and
    // the one-time links that open the dashboard from the apps (adminHandoff.ts).
    name: 'server-39',
    sql: `
CREATE TABLE admins (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  added_at TEXT NOT NULL);
CREATE TABLE admin_handoffs (code_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
`
  },
  dexNumberStep(),
  // V43's cleanup, run here because on a fresh server card_printings.game comes from a server step.
  { name: 'server-41', sql: SCHEMA_V43 },
  magicStep(),
  magicLanguagesStep(),
  rollupStep(),
  // Synced account preferences (JSON text; NULL means the defaults).
  { name: 'server-45', sql: 'ALTER TABLE users ADD COLUMN prefs TEXT;' },
  // What each day's requests cost, per user (0 = none signed in) and area (meter.ts, costs.ts).
  {
    name: 'server-46',
    sql: `
CREATE TABLE request_costs (day TEXT NOT NULL, user_id INTEGER NOT NULL, area TEXT NOT NULL,
  requests INTEGER NOT NULL, rows_read INTEGER NOT NULL, rows_written INTEGER NOT NULL,
  ms INTEGER NOT NULL, PRIMARY KEY (day, user_id, area));
`
  },
  // Requests to join the phone app betas, from the site's /beta form (beta.ts).
  {
    name: 'server-47',
    sql: `
CREATE TABLE beta_requests (id INTEGER PRIMARY KEY, email TEXT NOT NULL, platform TEXT NOT NULL,
  name TEXT NOT NULL, referred_by TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL, decided_at TEXT, UNIQUE (email, platform));
`
  },
  // Supporter subscriptions (supporters.ts): one row per account that has a Stripe customer.
  {
    name: 'server-48',
    sql: `
CREATE TABLE supporters (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  stripe_customer_id TEXT NOT NULL UNIQUE, stripe_subscription_id TEXT, plan TEXT,
  status TEXT NOT NULL DEFAULT 'none', amount_cents INTEGER, current_period_end TEXT,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0, since TEXT,
  show_on_site INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
`
  },
  // Graded copies (slabs), numbered by their own clock (`seq`), as favourites are in server-29.
  {
    name: 'server-49',
    sql: `
CREATE TABLE graded_copies (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, uid TEXT NOT NULL,
  game TEXT NOT NULL, pkey TEXT NOT NULL, image_id INTEGER NOT NULL, company TEXT NOT NULL, grade TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '', cert TEXT NOT NULL DEFAULT '', value REAL, paid REAL,
  notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
  seq INTEGER NOT NULL, PRIMARY KEY (user_id, uid));
CREATE UNIQUE INDEX ux_graded_seq ON graded_copies(seq);
CREATE INDEX ix_graded_user_seq ON graded_copies(user_id, seq);
CREATE INDEX ix_graded_pkey ON graded_copies(pkey);
`
  },
  // Subgrades on graded copies, as desktop 51.
  { name: 'server-50', sql: SCHEMA_V51 },
  // Community search terms and the vocab table, as desktop 52.
  { name: 'server-51', sql: SCHEMA_V52 },
  // Seat cap, waitlist and invite links (portal only; no desktop twin).
  {
    name: 'server-52',
    sql: `
CREATE TABLE seat_settings (id INTEGER PRIMARY KEY CHECK (id = 1), cap INTEGER NOT NULL, updated_at TEXT NOT NULL);
INSERT INTO seat_settings (id, cap, updated_at) VALUES (1, 100, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
CREATE TABLE waitlist (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, queued_at TEXT NOT NULL, invited_at TEXT);
CREATE TABLE seat_invites (token_hash TEXT PRIMARY KEY, waitlist_id INTEGER, email TEXT NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, used_by INTEGER);
CREATE INDEX ix_seat_invites_waitlist ON seat_invites(waitlist_id);
CREATE INDEX ix_seat_invites_email ON seat_invites(email);
`
  },
  // Decks, numbered by their own clock (`seq`), as graded copies are in server-49.
  {
    name: 'server-53',
    sql: `
CREATE TABLE decks (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, uid TEXT NOT NULL,
  game TEXT NOT NULL, format TEXT NOT NULL, name TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', cover INTEGER,
  private INTEGER NOT NULL DEFAULT 0, cards TEXT NOT NULL DEFAULT '[]', last_verdict TEXT, last_pack_version TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, seq INTEGER NOT NULL,
  PRIMARY KEY (user_id, uid));
CREATE UNIQUE INDEX ux_decks_seq ON decks(seq);
CREATE INDEX ix_decks_user_seq ON decks(user_id, seq);
`
  },
  // Reports about other users (App Review guideline 1.2). Names are kept as they were reported;
  // a deleted reporter leaves the report, a deleted reported account takes its reports with it.
  {
    name: 'server-54',
    sql: `
CREATE TABLE user_reports (id INTEGER PRIMARY KEY,
  reporter_id INTEGER REFERENCES users(id) ON DELETE SET NULL, reporter_name TEXT NOT NULL,
  reported_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, reported_name TEXT NOT NULL,
  reason TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, handled_at TEXT);
CREATE INDEX ix_user_reports_reporter ON user_reports(reporter_id, created_at);
CREATE INDEX ix_user_reports_reported ON user_reports(reported_id);
`
  },
  // Trace testers and the scan traces they send (portal only; the files are in R2 under traces/).
  // AUTOINCREMENT so a deleted trace's id, which an upload token still names, is never reused.
  {
    name: 'server-55',
    sql: `
CREATE TABLE trace_testers (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  added_at TEXT NOT NULL);
CREATE TABLE scan_traces (id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, game TEXT NOT NULL, session TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', app_version TEXT NOT NULL DEFAULT '',
  files INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, done_at TEXT);
CREATE INDEX ix_scan_traces_user ON scan_traces(user_id, created_at);
`
  },
  // Grand Master Rares were priced from the wrong eBay listings until the eBay Worker learned the
  // "Grandmaster" and "GMR" spellings (#392). Their eBay prices are marked out of date, so the price
  // refresh looks them up again; a lookup that finds nothing keeps the old price. One session card
  // scanned before the fix is given its corrected price, as owners' sessions keep their first price.
  {
    name: 'server-56',
    sql: `
UPDATE intl_prices SET checked_at = '1970-01-01T00:00:00.000Z' WHERE printing_id IN (
  SELECT id FROM card_printings WHERE language <> 'en' AND set_rarity = 'Grand Master Rare');
UPDATE scan_sessions SET cards = (
    SELECT json_group_array(CASE
      WHEN json_extract(j.value, '$.pkey') = 'ja|91461780|Original Artwork Collection|YAC1-JP004|Grand Master Rare'
        AND json_extract(j.value, '$.price') = 14.75
      THEN json_set(j.value, '$.price', 21451.86) ELSE json(j.value) END)
    FROM json_each(scan_sessions.cards) j),
  seq = ${NEXT_SESSION_SEQ}
  WHERE uid = 'ef8c7efa-4173-4bb0-8dc8-938c3cd28f2a';
`
  },
  rushStep(),
  // server-56's re-price never reached Grand Master Rares: the catalog keeps them as overframes, so
  // they were looked up as "Grand Master Rare (Overframe)", whose cached pre-fix answer came back.
  // They are now priced as plain Grand Master Rares, so their eBay prices are marked out of date
  // again. Owned ones re-price at once; the rest wait for the set sweep, as before.
  {
    name: 'server-58',
    sql: `
UPDATE intl_prices SET checked_at = '1970-01-01T00:00:00.000Z' WHERE printing_id IN (
  SELECT id FROM card_printings WHERE language <> 'en' AND set_rarity = 'Grand Master Rare');
`
  },
  // Folders (per-game sub-collections of copies), numbered by their own clock (`seq`), as graded
  // copies are in server-49. Slabs name their folder in `folder_uid`.
  {
    name: 'server-59',
    sql: `
CREATE TABLE folders (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, uid TEXT NOT NULL,
  game TEXT NOT NULL, name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL, deleted_at TEXT, seq INTEGER NOT NULL, PRIMARY KEY (user_id, uid));
CREATE UNIQUE INDEX ux_folders_seq ON folders(seq);
CREATE INDEX ix_folders_user_seq ON folders(user_id, seq);
CREATE TABLE folder_items (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  folder_uid TEXT NOT NULL, pkey TEXT NOT NULL, image_id INTEGER NOT NULL, game TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 0), updated_at TEXT NOT NULL, deleted_at TEXT,
  seq INTEGER NOT NULL, PRIMARY KEY (user_id, folder_uid, pkey, image_id));
CREATE UNIQUE INDEX ux_folder_items_seq ON folder_items(seq);
CREATE INDEX ix_folder_items_user_seq ON folder_items(user_id, seq);
ALTER TABLE graded_copies ADD COLUMN folder_uid TEXT;
`
  }
]

/**
 * Desktop versions with `foreignKeysOff` and no `server` override that only ever run on a fresh
 * server: every desktop step runs at creation, before any catalog or user data exists, so their
 * table rebuilds cannot hit a foreign key. Never add a version that could run on a populated server.
 */
const FRESH_ONLY_FK_OFF = new Set([3])

/** Run each not-yet-recorded step in its own transaction; never issues PRAGMA. */
/** Runs the steps not yet recorded; returns how many ran. */
export function runSteps(db: SqlDb, steps: (Migration | ServerStep)[]): number {
  db.exec('CREATE TABLE IF NOT EXISTS server_migrations (name TEXT PRIMARY KEY)')
  let ran = 0
  const isDone = db.prepare('SELECT 1 FROM server_migrations WHERE name = ?')
  const record = db.prepare('INSERT INTO server_migrations (name) VALUES (?)')
  for (const step of steps) {
    const name = 'name' in step ? step.name : `desktop-${step.version}`
    if (isDone.get(name)) continue
    // Foreign keys are always on in a Durable Object (PRAGMA foreign_keys can't be changed), so a
    // step that rebuilds a referenced table would fail once rows exist. Such a step needs a
    // server-specific version.
    if (
      !('name' in step) &&
      step.foreignKeysOff &&
      step.server === undefined &&
      !FRESH_ONLY_FK_OFF.has(step.version)
    ) {
      throw new Error(
        `${name} needs foreignKeysOff, which the server can't do; give it a server override`
      )
    }
    const sql = 'name' in step ? step.sql : step.server === undefined ? step.sql : step.server
    db.transaction(() => {
      if (sql !== false) db.exec(sql)
      record.run(name)
    })()
    ran++
  }
  return ran
}

/** Brings the server database up to date; returns how many steps ran (0 on a normal start). */
export function migrateServer(db: SqlDb): number {
  return runSteps(db, [...MIGRATIONS, ...SERVER_STEPS])
}
