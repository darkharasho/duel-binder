# Rush Duel Step 2: Japanese Catalog, Art and Prices — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fill the hidden Rush Duel game with every Japanese Rush printing from Yugipedia, each
with its own scan where one exists, filterable and searchable, and priced weekly from eBay.

**Architecture:**
- A `rush` stage in the nightly catalog job (`scripts/catalog/rush/`) lists
  `Category:Rush Duel cards`, re-reads only card and gallery pages whose revision changed (ids kept
  in `catalog-work/rush-src.sqlite`), parses them with a Rush parser beside `parseTokenPage`, and
  writes `cards`, `card_images`, `card_printings`, `sets`, `rush_cards` and `rush_images` into the
  work database in one transaction. The existing upload stage sends the diff to the portal.
- A printing names its own image the way Magic's does: `set_rarity_code` is the gallery
  abbreviation, plus `:<file page id>` when the printing has its own scan or official proof
  (`RR:812345`). `rushPrintingImageId` reads it; no suffix means no own art.
- The portal serves Rush art from Yugipedia by file page id, the token path generalised.
- A Rush eBay sweep (`workers/portal/src/rushSweep.ts`) copies `onePieceSweep.ts`: keys
  `rush:<set>` in `price_sweeps`, a `/v1/rush-listings` endpoint on the eBay Worker, prices in
  `intl_prices`, shown through `SWEPT_BY_GAME`.

**Templates:** Magic step 2, PR #244 (`89e8f4df`): `git show 89e8f4df -- <path>` for the stage,
`build.ts`/`catalog.yml` wiring, `mtgFilters.ts`, card facts and tests. Token sync
(`src/main/sync/tokens.ts`) for reading Yugipedia card pages. `onePieceSweep.ts` for the sweep.

**Tech Stack:** TypeScript, better-sqlite3, the existing `YugipediaClient`
(`src/main/yugipedia/client.ts`), Cloudflare Workers (portal + `workers/ebay-prices`), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-rush-duel-design.md`, sections "Source", "Identity"
and "Step 2". Step 1's plan (`2026-12-08-rush-step1-hidden-game.md`) must be merged first; this
plan uses its `rushId`, `RUSH_RARITIES`, `rush_cards`, `rush_images` and `seedRush`.

## Global Constraints

- Everything in step 1's Global Constraints still holds (2 vitest workers, no heavy fixtures, one
  query per table in the Worker, other games byte-identical, Rush hidden, no real name, owner's go
  before deploy/tag/merge).
- The Yu-Gi-Oh! catalog keeps skipping Rush exactly as today: `parseTokenPage`'s `rush`,
  `parseGalleryCodes` and `intl.ts` `isRushDuel` are not changed.
- Yugipedia only through `YugipediaClient` (its User-Agent, chunks of 50, back-off). A night with
  nothing changed costs the category listing plus one revisions call per 50 titles.
- Ids are permanent once uploaded: a card is `rushId(<card page id>)`, an image
  `rushId(<file page id>)`.
- A printing is one `jp_sets` line × one rarity: `set_code` `RD/KP01-JP023`, `set_name` from the
  line, `language 'ja'`, `set_rarity` as written including any bracketed version,
  `set_rarity_code` `<ABBR>` or `<ABBR>:<file page id>`.
- No price beats a wrong price: a Rush printing gets an eBay price only when the listing's code and
  rarity words point at exactly that printing.
- `RUSH_SWEEP_DAILY_CALLS` off unless set; at most 200 (`RUSH_MAX_DAILY_CALLS`).

## Review Focus

- **A card or gallery page edited between nights.** Only that page is re-read, and a printing
  removed from it is removed (or flagged `missing_from_api` if owned, as other games) — Task 3 test.
- **A Yugipedia outage or an empty category listing.** The stage fails as a problem and keeps last
  night's rows; it never reads "every card vanished" (Task 3 test, as `refreshTokens` throws).
- **Two printings of one code and abbreviation** (a reprint with the same code, or a rarity the
  abbreviation table doesn't know). Neither gets a guessed scan; both name no own art (Task 2 test).
- **An eBay title with `KP01-JP023` and no `RD/`, or "Rush Rare" in an Over Rush Rare listing.**
  The code matches without `RD/`; "Over Rush Rare" never prices the Rush Rare (Task 6 test).
- **The Yu-Gi-Oh! sweep counting `rush:` rows as its own.** `YUGIOH_KEYS` must exclude them, or
  `yugiohDue` would hold every other sweep back (Task 6 test).

---

### Task 1: Rush page and gallery parser

**Files:**
- Create: `src/main/yugipedia/rush.ts`, `tests/main/rush-parse.test.ts`,
  `tests/fixtures/yugipedia/rush/*.wikitext`
- Modify: `src/main/yugipedia/parse.ts` (export `cardTable` and `splitRarities`; no behaviour change)
- Modify: `src/shared/games/rush.ts` (`RUSH_RARITY_ABBR`, `rushPrintingImageId`)

**Interfaces — Produces:**
```ts
export interface RushPage {
  jaName: string | null
  cardType: 'Monster' | 'Spell' | 'Trap'
  property: string | null          // Spell/Trap property
  attribute: string | null
  types: string[]                  // ["Spellcaster", "Effect"]
  level: number | null; atk: number | null; def: number | null; maximumAtk: number | null
  legend: boolean
  requirement: string | null; effect: string | null
  archseries: string[]
  image: string | null             // the page's first scan file name
  printings: { code: string; setName: string; rarity: string }[] // jp_sets only, one per rarity
}
export function parseRushPage(wikitext: string): RushPage | null   // null: no CardTable2 or no jp_sets
export interface RushGalleryLine { code: string; abbr: string; proof: boolean }
export function parseRushGallery(wikitext: string): RushGalleryLine[] // region=JP blocks only
/** The gallery file for a printing among a gallery's files: own scan first, else its -OP proof; null if none or several. */
export function rushPrintingFile(files: string[], code: string, abbr: string): { file: string; proof: boolean } | null
```
In `rush.ts` (shared): `RUSH_RARITY_ABBR: Record<string, string>` (rarity words → gallery
abbreviation: Common C, Rare R, Super Rare SR, Ultra Rare UR, Secret Rare ScR, Rush Rare RR,
Over Rush Rare ORR, Gold Rush Rare GRR, Normal Parallel Rare NPR, Ultra Parallel Rare UPR, Super
Parallel Rare SPR, plus each bracketed version found in the fixtures and the gallery template
source, e.g. `Rush Rare (Special Red Version)` → `RRRed`); `rushRarityAbbr(rarity): string | null`;
`rushPrintingImageId(setRarityCode: string): number | null` (`'RR:812345'` → `rushId(812345)`,
`'RR'` → null).

**File matching:** the file name has the set code without its slash and card number:
`<Name>-RDKP01-JP-RR.png`, proof `<Name>-RDKP01-JP-RR-OP.png`. Match on
`-<code prefix without "/">-JP-<ABBR>(-OP)?\.(png|jpe?g)$`, case-sensitive on the abbreviation
(`SR` ≠ `ScR`). More than one candidate → null.

**Fixtures:** save the real wikitext (via the API, `action=query&prop=revisions&rvprop=content`)
of `Sevens Road Magician` and its `Card Gallery:` page, one Spell, one Trap, one MAXIMUM monster
(three pages), one LEGEND card, one card with `Rare, Secret Rare` on one line, one with a
bracketed version, and one "no printed counterpart" page with no `jp_sets`. Find the LEGEND
marker on the real page and parse that.

- [ ] **Step 1: Write the failing tests:** `parseRushPage` on each fixture (Sevens Road Magician:
  `cardType 'Monster'`, attribute, `types` includes `'Spellcaster'`, its level/ATK/DEF, an
  `RD/KP01-JP023` printing); `Rare, Secret Rare` → two printings; the bracketed version kept whole;
  MAXIMUM → `maximumAtk` set; LEGEND → `legend: true`; Spell → `property`; no `jp_sets` → null.
  `parseRushGallery` keeps JP lines and marks `:: OP` lines as proofs. `rushPrintingFile`: own scan
  beats proof; proof when no scan; null for no match and for two matches; `SR` never matches a
  `ScR` file. `rushPrintingImageId('RR:812345') === rushId(812345)`, `('RR')` null.
  `parseTokenPage` and `parseGalleryCodes` existing tests pass unchanged.
- [ ] **Step 2: Run** `npm test -- tests/main/rush-parse.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it and `npm test -- tests/main/yugipedia-parse.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(rush): Yugipedia Rush card and gallery parser`

### Task 2: Rows from pages, and the write

**Files:**
- Create: `scripts/catalog/rush/rows.ts`, `scripts/catalog/rush/write.ts`,
  `tests/main/rush-rows.test.ts`, `tests/main/rush-write.test.ts`

**Interfaces:**
- Consumes: Task 1's `RushPage`, `RushGalleryLine`, `rushPrintingFile`, `rushRarityAbbr`.
- Produces:
```ts
export interface RushSource { pageId: number; title: string; page: RushPage; galleryFiles: string[]; filePageIds: Map<string, number> }
export interface RushRows { cards: …; images: …; printings: …; sets: … } // row shapes of the six tables
export function rushRows(sources: RushSource[]): RushRows
export interface RushReport { cards: number; printings: number; ownArt: number; proofArt: number; noArt: number; perSet: SetStat[] }
/** Upserts the given cards' rows and drops (or flags, if owned) the printings and images those cards no longer have. One transaction. */
export function writeRush(work: Database.Database, rows: RushRows, changedCardIds: Set<number>, o: { nowIso: string }): RushReport
```
- `cards`: `name` = page title, `type` YGO-shaped (`Effect Monster`, `Spell Card`; reuse
  `cardKind` logic from `tokens.ts` by exporting it, with `page.rush` ignored), `frame_type`,
  `race`, `attribute`, `level`, `atk`, `def`, `desc` = requirement + effect, `game 'rush'`.
- `card_images`: the card's own scans and proofs, `sort_order` 0 for the page's `image` if it is
  among them, then by file name. Card with no image file at all: no image rows.
- `sets`: one row per `(set_name, set_code prefix)`, `game 'rush'`, `language 'ja'`; Japanese sets
  have no dates (as One Piece Japanese).
- Write only through `changedCardIds`, so an unchanged card's rows are never touched.

- [ ] **Step 1: Write the failing tests:** `rushRows` from fixture sources: Sevens Road Magician
  gives one card id `rushId(pageId)`, printings with `set_rarity_code` `RR:<file page id>` for the
  scanned one and bare `ORR` when no file matches; a proof-only printing points at the proof
  image and its `rush_images.proof` is 1. `writeRush` on a DB seeded by `seedRush`: a second write
  with one printing removed deletes it; if a collection entry holds it, it is flagged
  `missing_from_api = 1` instead; an unchanged card's `updated_at` stays; YGO rows untouched.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit.** `feat(rush): catalog rows and write`

### Task 3: The `rush` catalog stage

**Files:**
- Create: `scripts/catalog/rush/index.ts` (`runRushStep`), `scripts/catalog/rush/cache.ts`,
  `tests/main/rush-step.test.ts`
- Modify: `src/main/yugipedia/client.ts` — add `pageRevisions(titles: string[]): Promise<Map<string, number>>`
  (`prop=info`, `lastrevid` by requested title, redirects followed, chunks of 50); test in
  `tests/main/yugipedia-client.test.ts` with a stubbed fetch.
- Modify: `scripts/catalog/build.ts` (`STAGES` gains `'rush'` after `'magic'`; `--no-rush`;
  `JobOptions.rush` stub like `magic`), `.github/workflows/catalog.yml` (a "Rush" step after
  Magic, `continue-on-error` and failure note as Magic's; its own cache for
  `catalog-work/rush-src.sqlite` with key prefix `catalog-rush-`, restored and saved like
  `catalog-mtg-`), `tests/main/catalog-job.test.ts`.

**Interfaces — Produces:**
```ts
export interface RushStepOpts { cachePath: string; log: (l: string) => void; client: Pick<YugipediaClient, 'listCategoryPages' | 'fetchPages' | 'listPageImages' | 'filePageIds' | 'pageRevisions'>; now?: () => Date }
export interface RushStepResult { report: RushReport | null; error: string | null; problems: string[] }
export async function runRushStep(work: Database.Database, o: RushStepOpts): Promise<RushStepResult>
```
`rush-src.sqlite`: `page_revs(title TEXT PRIMARY KEY, rev INTEGER)` for card and gallery pages, and
`set_stats` as Magic's cache. Flow: list the category (empty → error); `pageRevisions` for every
card title and `Card Gallery:<title>`; re-read pages whose rev differs (card text with
`fetchPages`, gallery files with `listPageImages`, file ids with `filePageIds`); a card in the
work DB whose page left the category is removed as a changed card with no rows; write; then store
the new revs (after the write commits, so a failed night re-reads). The first run reads all ~3,300.

- [ ] **Step 1: Write the failing tests** with a fake client over the fixtures: first run writes
  every card; second run with no rev changes calls `fetchPages` zero times and writes nothing;
  one changed gallery rev re-reads only that card; an empty category listing returns `error` and
  leaves the rows; a thrown client error returns `error`, rows kept, revs not advanced.
  `catalog-job.test.ts`: `--stage rush` runs only the Rush step; `--no-rush` skips it; a test
  without a `rush` stub rejects rather than reaching Yugipedia.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS); `npm run lint` clean on the workflow edit.
- [ ] **Step 5: Commit.** `feat(catalog): nightly Rush Duel stage from Yugipedia`

### Task 4: Rush art at `/img`, and the printing's own image

**Files:**
- Modify: `workers/portal/src/images.ts` — Rush branch in `resolve()`: the image must be in
  `rush_images`; source = the Yugipedia URL for file page `n - RUSH_ID_MIN`, with the same
  timeout, `meterFirst` and `YUGIPEDIA_IMAGE_PREFIX` check as tokens; key `card/full/<n>`.
- Modify: `workers/portal/src/app.ts`, `workers/portal/src/index.ts` — rename the dep
  `tokenArt(imageId)` to `yugipediaArt(filePageId: number): Promise<string | null>`; tokens pass
  `n - TOKEN_ID_MIN`, Rush `n - RUSH_ID_MIN`.
- Modify: `src/main/repo/cards.ts` `printingArtImageId` (Rush → `rushPrintingImageId`),
  `src/main/repo/scan.ts` (the same call site as op's), `src/shared/imageSources.ts` and
  `src/main/dev/directSources.ts` if they need a Rush source for dev builds (follow tokens).
- Modify: `src/shared/games/rush.ts` `cardAspect` if the fixture scans aren't 421 × 614 (measure
  three real scans; record the numbers in the commit message).

- [ ] **Step 1: Failing tests** in `tests/portal/images.test.ts`: `/img/small/<rush image id>` with a
  `rush_images` row fetches the stubbed Yugipedia URL once and stores `card/full/<id>`; an id with
  no row is 404 with no fetch; a token image still works (existing tests). `printingArtImageId`
  for a Rush printing `RR:812345` is `rushId(812345)` and for `ORR` null.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS) incl. `npm --prefix workers/portal test`.
- [ ] **Step 5: Commit.** `feat(portal): Rush art from Yugipedia`

### Task 5: Filters, details and search

**Files:**
- Create: `src/main/repo/rushFilters.ts` (modelled on `src/main/repo/mtgFilters.ts`),
  `tests/main/rush-filters.test.ts`
- Modify: `src/main/repo/collection.ts`, `src/main/repo/browse.ts`, `src/main/repo/cards.ts`
  (`rushFacts(row)` beside `magicFacts`, joined from `rush_cards`), `src/main/repo/stats.ts` if
  Magic's step 2 touched it, `src/renderer/src/lib/filters.ts`, `src/renderer/src/lib/rangeFilters.ts`,
  `src/shared/types.ts` (filter fields), and the same portal/web paths Magic's step 2 touched
  (`git show 89e8f4df --stat`).
- Modify: `src/shared/games/rush.ts` — `rushCardTypes` values `Monster`, `Spell`, `Trap`,
  `MAXIMUM`, `LEGEND` (MAXIMUM = `maximum_atk IS NOT NULL`, LEGEND = `legend = 1`).

Filters: `rushCardTypes`, `rushAttributes`, `rushTypes` (any of `types`), `rushRarities` (word
before ` (`), `rushSets`; ranges `level`, `atk`, `def` on `rush_cards`. Facets list values present
in the scope. Name search also matches `rush_cards.ja_name` (a plain `LIKE '%…%'`).

- [ ] **Step 1: Failing tests** on `seedRush` plus a Spell and a MAXIMUM card: each filter narrows to
  the right card; MAXIMUM and LEGEND card types; ATK range; searching the Japanese name finds the
  card; facets list only present values; details panel facts for Sevens Road Magician list
  Requirement, Effect and Japanese name; the same filters on another game are ignored.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS) + typecheck.
- [ ] **Step 5: Commit.** `feat(rush): filters, details and Japanese-name search`

### Task 6: The Rush eBay sweep

**Files:**
- Modify: `workers/ebay-prices/src/index.js` — `RUSH_MAX_PAGES = 3`, `RUSH_LANGS = new Set(['ja'])`,
  `RUSH_CODE = /^[A-Z0-9]{3,5}$/` (set prefix without `RD/`), `/v1/rush-listings?code=&lang=` →
  `rawListings(env, \`${code} rush duel\`, CCG_SINGLES_CATEGORY, RUSH_MAX_PAGES)`; same 400/429/502
  handling as `/v1/onepiece-listings`. Tests in `workers/ebay-prices/test/index.test.js` and `set.test.js`.
- Modify: `workers/ebay-prices/src/set.js` — `RUSH_RARITY_ALIASES` beside `RARITY_ALIASES` (not
  merged into it): RR/"Rush Rare", ORR/"Over Rush", GRR/"Gold Rush", SPR, UPR, NPR, SE/ScR/"Secret",
  UR, SR, R, N/C, "Red Version"/RRRed and the other bracketed versions from `RUSH_RARITY_ABBR`.
- Create: `workers/portal/src/rushSweep.ts`, `tests/portal/rush-sweep.test.ts`
- Modify: `workers/portal/src/sweep.ts` (`RUSH_KEY_PREFIX = 'rush:'`; `YUGIOH_KEYS` also excludes
  it; `SweepClient.rushListings(code, lang)`), `workers/portal/src/prices.ts` (run after One Piece,
  with One Piece's unspent allowance reserved too), `workers/portal/src/index.ts`
  (`RUSH_SWEEP_DAILY_CALLS`), `workers/portal/src/onePieceSweep.ts` (export
  `onePieceCallsLeft(db, now, dailyCalls)` as `pokemonCallsLeft`), `workers/portal/wrangler.toml`
  (`RUSH_SWEEP_DAILY_CALLS = "40"`), `src/main/repo/priceRule.ts` (`SWEPT_BY_GAME.rush = ['ja']`).

**Interfaces — Produces** (mirroring `onePieceSweep.ts`):
`rushDailyCalls(raw)`, `rushSetOf(code): string | null` (`'RD/KP01-JP023'` → `'KP01'`),
`parseRushListing(title, set): { code: string; rarity: string | null } | null`,
`rushSetPrices(items, printings, set): Map<number, { price; listingCount }>`,
`refreshRushQueue(db, now)`, `assignRushSweep(db, set, language, result, now)`,
`runRushSweep(db, client, now, dailyCalls, pokemonDailyCalls, onePieceDailyCalls)`.

Listing rules: Japanese, raw single (`isSingleCard`, not SLAB/SEVERAL/FAKE/BAD_CONDITION, not
Korean/English), exactly one Rush code (`(RD/)?<SET>-JP\d{3}`, normalised to `RD/<SET>-JPnnn`) in
the swept set. Rarity: the longest alias found wins ("Over Rush Rare" before "Rush Rare"); two
different rarities → skip. A code with one printing may be priced with no rarity words; a code
with several needs a rarity that names exactly one. Each seller once, `MIN_SELLERS`,
`SPREAD_SELLERS`/`MAX_SPREAD` as One Piece. Never erases a price.

- [ ] **Step 1: Write the failing tests:** `parseRushListing` — `"KP01-JP023 Over Rush Rare
  Japanese"` → `RD/KP01-JP023` ORR; `"RD/KP01-JP023 Rush Rare JP"` → RR; two codes → null; PSA →
  null; English → null. `rushSetPrices` — three sellers of ORR price the ORR printing only; RR
  listings never price ORR; a code with two printings and no rarity words → nothing. `YUGIOH_KEYS`
  excludes a `rush:KP01` row (`yugiohDue` false with only Rush rows due). `runRushSweep` with
  `dailyCalls` 0 makes no call; with calls left after Yu-Gi-Oh!, Pokémon and One Piece reserves
  it sweeps owned sets first and records `sweep_calls_day`. `priceRule` — a Rush `ja` printing
  shows its `intl_prices` price; a Rush printing never enters the per-card candidates.
  eBay Worker: `/v1/rush-listings` 400 on a bad code, passes `"KP01 rush duel"` to Browse.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS): `npm test`, `npm --prefix workers/portal test`,
  `npm test -- workers/ebay-prices` (the root config runs the eBay Worker's `test/*.test.js`;
  `workers/ebay-prices` has no test script of its own).
- [ ] **Step 5: Commit.** `feat(prices): weekly eBay sweep for Japanese Rush Duel`

### Task 7: Release check and first run

- [ ] Full suite: all typechecks, lint, `npm test`, `npm --prefix workers/portal test`.
- [ ] Set art: none in this step (spec: builder's call, low priority); sets show their code.
- [ ] Dry run against live Yugipedia on 20 cards (a `--stage rush` run with a temporary
  `RUSH_LIMIT=20` env read only by `runRushStep`): report cards, printings, own/proof/no-art
  counts; spot-check three printings' images open on Yugipedia.
- [ ] Open the PR (README credits Yugipedia for Rush where it does for Yu-Gi-Oh!).
- [ ] **Deploy order (owner's go):** eBay Worker, then portal (`npm run deploy` from a fresh
  worktree), then dispatch the catalog workflow once by hand and check the Rush stage's counts,
  then the `v*` tag. Report the run's counts and the share of printings with own art.
