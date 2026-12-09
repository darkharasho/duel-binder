# Rush Duel Step 1: the Empty, Hidden Game — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Rush Duel's permanent identity (game id `'rush'`, id range, tables, keys), hidden
behind the existing tester list, with no data and no visible change for anyone but the owner.

**Architecture:** A fifth game joins the registry exactly as Magic did in PR #243 (`bd6152b8`).
For any file below, `git show bd6152b8 -- <path>` shows how Magic was wired there, and Magic's plan
`docs/superpowers/plans/2026-11-09-magic-step1-hidden-game.md` explains each site. Copy the shape,
not the Magic specifics. The tester list, `/admin` Testers panel, `gamesFor` and `allowedGames` are
game-generic; Rush only joins them.

**Tech Stack:** TypeScript, Electron + better-sqlite3 (desktop), Capacitor (phone), Cloudflare
Worker + Durable Object SQLite (portal), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-rush-duel-design.md`, sections "Identity" and "Step 1".

**Test commands:**
- One file: `npm test -- tests/main/games.test.ts` (the root script already passes `--maxWorkers=2`).
- Everything: `npm test`. Real DO SQLite: `npm --prefix workers/portal test`.
- Types and lint: `npm run typecheck:web && npm run typecheck:phone && npm --prefix workers/portal run typecheck && npm run lint`
  (plain `npm run typecheck` stops at a known resvg error in `typecheck:node`; also run
  `npm run typecheck:node` and check it shows no error besides that one).

## Global Constraints

- Vitest at most 2 workers (already in the scripts; don't add another flag). Fixtures are a handful
  of rows, never 100k+.
- DO SQLite rejects ~10-term compound UNIONs: one query per table in the Worker. Hot portal queries
  use `+game = ?` (`tests/portal/game-index-plans.test.ts`).
- Migrations are append-only; never edit a shipped step. The next desktop step is **54**; the next
  server step is **`server-57`**.
- Yu-Gi-Oh!, Pokémon, One Piece and Magic don't regress: ids, keys, wire formats, sync, prices,
  scan and fingerprint files byte-identical; the existing golden-id tests pass unchanged. The
  Yu-Gi-Oh! catalog keeps skipping Rush (`parse.ts` `rush`, `intl.ts` `isRushDuel`) untouched.
- Rush doesn't leak early: only the owner and accounts on its tester list see it, enforced by the
  server. Card art at `/img` is not hidden (as for One Piece and Magic).
- `src/shared/games/` stays free of Node and Electron imports.
- Rush values, fixed here:
  - `id: 'rush'`, `name: 'Rush Duel'`, `color: '#e11d48'`
  - `features: { scan: false, pokedex: false }`
  - `cardAspect: { width: 421, height: 614 }` (step 2 confirms on real scans; change it there if wrong)
  - `crossLanguagePriceFallback: false`, `priceRule: 'marketOnly'`, `access: 'testers'`
  - `RUSH_ID_MIN = 2 ** 37`; `rushId(pageId) = RUSH_ID_MIN + pageId`
- Deploy the portal before any client release. Don't deploy, push a tag or merge without the owner's go.
- Never put the owner's real name in commits, PR text or code.

## Review Focus

- **An id below 2^38 that isn't Rush.** Yu-Gi-Oh! ids (passcodes, YGOPRODeck ids, token ids up to
  2^31) must stay `'ygo'`. Pinned in Task 1: `gameOfId(2 ** 31)` and `gameOfId(2 ** 37 - 1)` are
  `'ygo'`; `gameOfId(2 ** 37)` and `gameOfId(2 ** 38 - 1)` are `'rush'`; `gameOfId(2 ** 38)` is `'mtg'`.
- **A token id mistaken for Rush, or the reverse.** `isTokenId(rushId(5))` is false and
  `gameOfId(tokenId(5))` is `'ygo'` (Task 1).
- **Rush falling into a Yu-Gi-Oh! default.** Rush cards look like Yu-Gi-Oh! cards, so `else`-YGO
  branches (banlist, pack art, YGOPRODeck image URLs, YGO frame stats, the per-card eBay lookup)
  are where it bites. Task 5 lists them; its tests assert none of them runs for a Rush row.
- **The image proxy fetching YGOPRODeck for a Rush id.** Until step 2, a Rush image id answers 404
  at `/img` with no upstream fetch (Task 3).
- **The catalog feed dropping Rush.** `catalogTables.ts` `ALL` gates which games each table's rows
  go to; Task 2's feed test sends a `seedRush` row to a tester and applies it on a client.
- **Five names in the phone game switch at 320 px** (Task 6).

---

### Task 1: Rush in the registry, ids and the access rule

**Files:**
- Create: `src/shared/games/rush.ts`
- Modify: `src/shared/games/types.ts` (`GameId`, `GAME_IDS` with `'rush'` last),
  `src/shared/games/ids.ts` (`RUSH_ID_MIN`, `rushId`, `isRushId`, `gameOfId`),
  `src/shared/games/index.ts` (`GAMES`, `printingNoun`), and every `Record<GameId, …>` / `byGame`
  site the compiler flags (the list in `git show bd6152b8 --stat`; each gets a neutral Rush value:
  empty list, plain label, the game colour, the plain placeholder at 421 × 614 with
  `data-game="rush"`, `scan/rush/fingerprints.bin` in `scanFiles.ts` KEYS).
- Test: `tests/main/games.test.ts`, `tests/main/cloud-sync-games.test.ts`

**Interfaces — Produces:**
- `RUSH_ID_MIN: number`, `rushId(pageId: number): number`, `isRushId(id: number): boolean`
- `gameOfId(id)`: `≥ PKM_ID_MIN → 'pkm'`, `≥ ONEPIECE_ID_MIN → 'op'`, `≥ MTG_ID_MIN → 'mtg'`,
  `≥ RUSH_ID_MIN → 'rush'`, else `'ygo'`
- `RUSH: GameDef`, `RUSH_RARITIES` (ordered low→high: `Common`, `Rare`, `Super Rare`, `Ultra Rare`,
  `Secret Rare`, `Rush Rare`, `Gold Rush Rare`, `Over Rush Rare`), `RUSH_CARD_TYPES`
  (`Monster`, `Spell`, `Trap`), `RUSH_ATTRIBUTES` (`LIGHT DARK EARTH WATER FIRE WIND DIVINE`)

**`rush.ts`:** modelled on `onePiece.ts`.
- `vocab`: cardId "Card", printingCode "Set code", rarity "Rarity", `regionLabel` as Magic's.
- `filters`: `rushCardTypes` (Card type), `rushAttributes` (Attribute), `rushTypes` (Type),
  `rushRarities` (Rarity), `rushSets` (Set) multi; `level` (Level), `atk` (ATK), `def` (DEF) range.
  Declared and ignored until step 2 (comment). "LEGEND" and "MAXIMUM" are `rushCardTypes` values
  added in step 2.
- `details` (keys are `rush_cards` columns from Task 2, camelCased): `cardType` Card type,
  `attribute` Attribute, `types` Type, `level` Level, `atk` ATK, `def` DEF, `maximumAtk` MAXIMUM ATK,
  `requirement` Requirement, `effect` Effect, `jaName` Japanese name, `archseries` Archetype.
- `printingNoun('rush')` → `'printing'`.

- [ ] **Step 1: Write the failing tests** in `tests/main/games.test.ts`:
  - `rushId(0) === 2 ** 37`, `rushId(123456) === 2 ** 37 + 123456`, `isRushId(rushId(1))` true,
    `isRushId(2 ** 38)` false.
  - The `gameOfId` boundaries and the token cases in Review Focus.
  - Existing golden values (`pokemonId('en/me05-068') = 2449488009539745`, One Piece's, Magic's)
    unchanged.
  - `GAMES.rush` has the fixed values from Global Constraints; `GAME_IDS` ends with `'rush'`.
  - `allowedGames`: a non-owner without tester rows gets `['ygo','pkm','op','mtg']`; the owner gets
    all five; a viewer with `testerGames: ['rush']` gets all five.
  - `cloud-sync-games.test.ts`: `gamesOf({ games: ['ygo','rush','xyz'] })` is `['ygo','rush']`.
- [ ] **Step 2: Run** `npm test -- tests/main/games.test.ts tests/main/cloud-sync-games.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement,** then fix every typecheck error with the neutral Rush value.
- [ ] **Step 4: Run** the typecheck commands and the two test files. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(games): Rush Duel game id, id range and tester access`

### Task 2: The `rush_cards` and `rush_images` tables everywhere

**Files** (`git show bd6152b8 -- <path>` for each Magic version):
- Modify: `src/main/db/schema.ts` (`RUSH_TABLES`, `SCHEMA_V54`, `SCHEMA_V54_SERVER`, `MIGRATIONS`)
- Modify: `workers/portal/src/migrate.ts` (`server-57`: frozen copies of the CREATE TABLEs,
  `catalog_seq`, its index, `seqTriggers(t, "'rush'")`, as Magic's `server-42`)
- Modify: `src/shared/catalogTables.ts` (`ALL` gets `'rush'`; entries for the two tables with
  `games: ['rush']`). `LEGACY_CATALOG_TABLES` untouched.
- Modify: `src/main/db/meta.ts` (`catalog_cursor:rush`, `catalog_staging_cursor:rush`),
  `src/main/catalog/apply.ts`, `src/phone/data/store.ts`, and every place `mtg_images` appears
  (`grep -rn mtg_images src workers scripts tests`) that lists per-game tables.
- Create: `tests/fixtures/rush.ts` with `seedRush(db)`: one card (`rushId(1001)`, "Sevens Road
  Magician"), two images (`rushId(2001)`, `rushId(2002)`), three printings
  (`RD/KP01-JP023` `Rush Rare`, `RD/KP01-JP023` `Over Rush Rare`, `RD/MRP1-JP009` `Secret Rare`,
  all `language 'ja'`), one set per code prefix.
- Modify: tests that pin `user_version` 53 → 54 and `server-56` → `server-57`; create
  `tests/main/migration-v54.test.ts` modelled on `migration-v44.test.ts`.

**SQL (`RUSH_TABLES`):**
```sql
CREATE TABLE rush_cards (card_id INTEGER PRIMARY KEY REFERENCES cards(id),
  page_id INTEGER NOT NULL, ja_name TEXT, card_type TEXT NOT NULL,
  property TEXT, attribute TEXT, types TEXT NOT NULL DEFAULT '[]',
  level INTEGER, atk INTEGER, def INTEGER, maximum_atk INTEGER,
  legend INTEGER NOT NULL DEFAULT 0, requirement TEXT, effect TEXT,
  archseries TEXT NOT NULL DEFAULT '[]');
CREATE TABLE rush_images (image_id INTEGER PRIMARY KEY REFERENCES card_images(image_id),
  file TEXT NOT NULL, proof INTEGER NOT NULL DEFAULT 0);
```
`card_type` is `Monster`/`Spell`/`Trap`; `types` the JSON list from `types` (`["Spellcaster","Effect"]`);
`file` the Yugipedia file name without `File:`; `proof` an official-proof (`-OP`) image. There is
no "borrowed" row: a printing with no scan or proof of its own names no image (step 2), shows the
card's first image like any printing without art, and is never fingerprinted.

`SCHEMA_V54` = `RUSH_TABLES` + `rollupTriggers('rush_cards', ['card_id','card_type','attribute','types','level'])`;
`SCHEMA_V54_SERVER = RUSH_TABLES`.

- [ ] **Step 1: Write the failing tests:** migrate fresh desktop and phone DBs to 54 and the server
  to `server-57`; both tables exist; the seq triggers stamp `catalog_seq` and write tombstones with
  game `'rush'`; `seedRush` rows flow through the catalog feed for a tester (`?game=rush`) and
  apply on a client into `rush_cards`/`rush_images`; `catalog_cursor:rush` is stored; a
  `rush_cards` write drops a rollup.
- [ ] **Step 2: Run** `npm test -- tests/main/migration-v54.test.ts tests/portal/migrate.test.ts tests/portal/catalog-feed.test.ts tests/main/catalog-apply.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** typecheck, `npm test`, `npm --prefix workers/portal test`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(db): rush_cards and rush_images on desktop, phone and server (V54, server-57)`

### Task 3: Images, catalog load and dev sources treat Rush as its own game

**Files:**
- `workers/portal/src/images.ts`: `cardArtKey` gives Rush `card/full/<id>` for every size (one
  Yugipedia original, as tokens). In `resolve()`, a Rush id with no R2 object answers 404 with no
  upstream fetch (`// rush: Yugipedia source in step 2`); it must never reach `imageUrl()`
  (YGOPRODeck). Printing photos (`printing?.game === 'op' || … 'mtg'`): Rush has none either.
- `workers/portal/src/catalogLoad.ts`: Rush printings are sticky like op/mtg (`missing_from_api`
  instead of delete).
- `src/main/dev/directSources.ts`: Rush yields no URL.

- [ ] **Step 1: Failing tests** in `tests/portal/images.test.ts`: `/img/small/<rushId(2001)>`
  answers 404 and a stubbed `fetch` is never called; an R2 object at `card/full/<id>` is served for
  `small` and `full`. `tests/main/directSources.test.ts`: a Rush id yields null.
  `tests/portal/catalog-load.test.ts`: a Rush printing missing from a reload is flagged, not deleted.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit.** `feat(portal): Rush images and catalog load never fall into another game`

### Task 4: Hidden on every route, the admin panel, the fingerprint token

**Files:**
- Create: `tests/portal/rush-hidden.test.ts`, a copy of `tests/portal/mtg-hidden.test.ts` with
  `seedRush`.
- Modify: `tests/portal/testers.test.ts`, `tests/portal/admin-page.test.ts`,
  `tests/renderer/admin-desktop.test.tsx` (Rush in the Testers panel).
- Modify wherever Magic's step 1 had to: `workers/portal/src/adminPage.ts`, `ListTabs.tsx`
  tester-game lists (derive from `access === 'testers'` if still literal), the desktop and phone
  fingerprint fetch token rule, `src/phone/demo.ts` (demo account lists `'rush'`).

- [ ] **Step 1: Write the tests:** every mtg-hidden case with Rush (403 on RPC/sync/catalog feed for
  a non-tester, pushes not stored, fingerprints 404, friend views by the viewer's games, art not
  403, removed tester, old client on a tester account); the Testers panel lists "Rush Duel" and
  adding a Rush tester works.
- [ ] **Step 2: Run them;** anything failing is a leak or a literal list. Fix it there.
- [ ] **Step 3–4:** implement, run `npm test && npm --prefix workers/portal test`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(portal): Rush hidden on every data route, and in the Testers panel`

### Task 5: Audit every string branch on game

**Files:** the sites found by `git show bd6152b8` (Magic's audit) plus
`grep -rnE "game\s*(===|!==|==)\s*'(ygo|pkm|op|mtg)'|game = '(ygo|pkm|op|mtg)'|game <> '|game IN \(" src workers/portal/src scripts`.
Tests: `tests/main/game-branches.test.ts` (extend), create `tests/renderer/rush-branches.test.tsx`.

**Rules:** Magic's plan's Kind A–F table, unchanged. Rush-specific decisions:
- Kind C chains (`collection.ts`, `browse.ts` filters and facets, `stats.ts`, `binderSort.ts`,
  `CardPanel.tsx`, `CardTypeList.tsx`, `SetsPage.tsx`, `SetChecklist.tsx`): Rush gets its own
  branch with the generic filters only, empty game facets, name sort for unknown sorts.
- `src/main/repo/sets.ts` rarity rank: Rush ranks by `RUSH_RARITIES` index on the word before ` (`;
  SET_ART/SET_JOINS: no pack key for Rush.
- `browse.ts`/`shownPrinting.ts` `missing_from_api` stickiness: Rush as op/mtg.
- `src/shared/chaseRarity.ts`: Rush chase = Over Rush Rare, Gold Rush Rare, Secret Rare, and any
  bracketed version of them.
- `src/renderer/src/lib/rarityColors.ts`: `RUSH_COLORS` — Common grey, Rare silver, Super Rare
  blue, Ultra Rare gold, Secret Rare rainbow-pink, Rush Rare `#e11d48`, Gold Rush Rare gold,
  Over Rush Rare violet; matched on the word before ` (`.
- `src/main/repo/priceRule.ts`: unchanged in step 1 (Rush has no `SWEPT_BY_GAME` entry until step 2).
- `src/main/prices/candidates.ts` (`+p.game = 'ygo'`): Kind A, unchanged — pin it in the test.
- `scripts/catalog/parity.ts` `GAMES`: add `'rush'`. Fingerprint/accuracy scripts: Kind E,
  comment where Rush would fall into YGO.
- `src/main/sync/intl.ts`, `src/main/sync/tokens.ts`, `src/main/yugipedia/parse.ts`: they keep
  skipping Rush pages; no change.

- [ ] **Step 1: Write the failing tests:**
  - `game-branches.test.ts`, DB with `seedRush`, one Rush entry, `active_game = 'rush'`:
    `getStats().byFrameType` is `[]`; `getFacets()` has empty YGO facets; a YGO filter (attribute)
    doesn't throw or filter; `browseCards({ sort: 'atk' })` sorts by name; set rarity ranks Over
    Rush Rare above Rush Rare above Rare; nothing returns another game's row; the price candidate
    query returns no Rush printing.
  - `rush-branches.test.tsx`: `rarityColor('Over Rush Rare', 'rush')` and
    `rarityColor('Rush Rare (Special Red Version)', 'rush')` aren't the grey fallback;
    `CardPlaceholder game="rush"` renders the Rush placeholder; `CardArt` for a Rush image id asks
    for no printing photo; `chaseRarity` true for Gold Rush Rare, false for Rare.
- [ ] **Step 2–4:** run (FAIL), change the sites, run typecheck and `npm test` (PASS; other games'
  tests unchanged).
- [ ] **Step 5: Commit.** `refactor(games): every string branch on game decides Rush explicitly`

### Task 6: Five games in the switch on desktop, web and phone

**Files:** `src/renderer/src/components/GameSwitch.tsx` only if the checks show a problem.
Test: `tests/renderer/game-switch.test.tsx`.

- [ ] **Step 1: Tests:** with all five available, the sidebar menu shows "Rush Duel" and choosing it
  calls `setActive('rush')`; `GameSegments` renders five radios with one checked; Rush hides Scan
  and Pokédex nav items.
- [ ] **Step 2: Check the phone segments fit** at 320 and 390 px with the demo account
  (`npm run dev:phone`), and the desktop sidebar menu; screenshot each. If five names don't fit in
  one row, show the dot over a short name ("Rush") or let the row scroll; pick whichever keeps
  every name readable at 320 px.
- [ ] **Step 3–4:** fix only what's broken; tests, typecheck, lint pass.
- [ ] **Step 5: Commit.** `feat(ui): the game switch holds a fifth game`

### Task 7: Release check

- [ ] Full suite: typecheck commands, `npm run lint`, `npm test`, `npm --prefix workers/portal test`.
- [ ] `git diff origin/main -- src/shared/catalogTables.ts` leaves `LEGACY_CATALOG_TABLES` untouched;
  golden-id tests for all four existing games pass unchanged.
- [ ] Open the PR. **Deploy order (owner's go):** portal first (`server-57` runs on deploy, one-way;
  from a fresh worktree, `npm ci` then `npm run deploy`), then the `v*` tag.
