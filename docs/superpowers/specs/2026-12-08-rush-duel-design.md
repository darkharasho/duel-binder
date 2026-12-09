# Yu-Gi-Oh! Rush Duel in Duel Binder

Date: 2026-12-08. Status: draft for the owner's approval. Decisions marked **(owner)** were made by
the owner in conversation; everything else is the builder's call, made to match how One Piece and
Magic went in (`2026-11-04-one-piece-design.md`, `2026-11-09-magic-design.md`).

## Intent

The owner collects Japanese Rush Duel cards and wants them in Duel Binder the way their other cards
are: in the catalog, in their collection with set, rarity and price, and recognised by the scanner.

- **Rush Duel is its own game (owner)**, a fifth entry in the game switch beside Yu-Gi-Oh!,
  Pokémon, One Piece and Magic, not a filter inside the Yu-Gi-Oh! tab. Rush cards have their own
  codes (`RD/KP01-JP023`), rarities (Rush Rare, Over Rush Rare, Gold Rush Rare…), card layout and
  rules fields (Requirement, MAXIMUM ATK, LEGEND), so they would be noise in Yu-Gi-Oh! searches,
  stats and the scanner's shortlist.
- **Japanese printings first (owner).** That is what the owner collects.
- **Catalog source: Yugipedia (owner picked option A).** Card pages, Japanese set lists and a scan
  per printing. Konami's official Rush database (db.yugioh-card.com/rushdb) was rejected as the
  main source: one image per card (the scanner can't tell rarities apart), thinner set/rarity data,
  and scraping Konami's own site. It stays a possible fallback later.
- **Prices: eBay only, for now (owner).** The same sold/asking-listing sweep that prices Japanese
  One Piece. Japanese shop prices (Yuyu-tei, Cardrush…) are a possible later step if the gaps
  bother the owner; not in this design.
- **Rollout like One Piece (owner agreed):** hidden owner-only game → catalog + prices → scanner
  gated on the owner's own photos → open to everyone.

Success: the owner can switch to Rush Duel, find and add any Japanese Rush printing they own with
the right rarity and picture, see eBay prices where they exist, and scan their cards at a session
with the same confidence as Yu-Gi-Oh!.

## Goals, non-goals, anti-goals

Goals: steps 1–4 below.

Non-goals (this design):

- Korean (`RD/…-KR`) printings. Card pages carry `kr_sets`, so this is a later, small step.
- Japanese shop prices, Konami's database, TCGplayer/TCGCSV (they have no Rush products).
- Anime/manga-only Rush cards with no printed card (Yugipedia's "…with no printed Rush Duel
  counterpart" categories): not collectable.
- Decks for Rush Duel. The decks feature is per game; Rush can follow later.
- A Rush Pokédex-style page, rush-specific stats.

Anti-goals (the standing ones, plus Rush's):

- **A wrong card where the scanner names one, and a wrong price.** No price beats a wrong price.
  An Over Rush Rare never shows the Rush Rare price, and the other way round.
- **Yu-Gi-Oh!, Pokémon, One Piece and Magic don't regress.** Their ids, keys, wire formats, sync,
  prices, scan and fingerprint files stay byte-identical. In particular the Yu-Gi-Oh! catalog keeps
  skipping Rush pages and `RD/` set-list rows (`src/main/yugipedia/parse.ts` `rush`,
  `src/main/sync/intl.ts` `isRushDuel`) exactly as today.
- **Rush doesn't leak early.** Until it opens, only the owner and accounts on its tester list see
  it, enforced by the server (`access: 'testers'`).
- **Hammering Yugipedia.** The nightly run reads only pages changed since the last run, through
  the existing `YugipediaClient` (its User-Agent, batching and back-off).

## Source: Yugipedia (checked 2026-12-08)

- **Card list:** `Category:Rush Duel cards`, 3,316 pages (7 subcategories, which are not
  followed; the "no printed counterpart" ones are excluded by having no `jp_sets`, below).
- **Card page `{{CardTable2}}`** (example: `Sevens Road Magician`):
  - names: page title (English), `ja_name`, `romaji_name`, `ko_name`.
  - `attribute`, `types` (`Spellcaster / Effect`), `level`, `atk`, `def`, `maximum_atk` (MAXIMUM
    monsters), `requirement` + `text` (Rush effects have both), `card_type` and `property` for
    Spells/Traps, `archseries`, and the Japanese `ja_requirement`/`ja_text` where present. LEGEND
    cards are marked on the page (builder: find the field, likely `legend = yes` or a category).
  - `jp_sets`: one line per printing, `code; set name; rarities`, e.g.
    `RD/MRP1-JP009; Megaroad Pack; Rare, Secret Rare` (comma-separated rarities = one printing
    each) and `RD/D001-JP001; …; Rush Rare (Special Red Version)` (bracketed text = a version).
  - `image`: the main scans, named `<Name>-<SETCODE>-JP-<RARITY>.png`
    (`SevensRoadMagician-RDKP01-JP-RR.png`).
- **`Card Gallery:<Name>`** pages use `{{Card gallery|region=JP|type=rush| <code>; <set>; <abbr>`
  lines, one per printing × rarity (abbr `C`, `R`, `SR`, `UR`, `ScR`, `RR`, `ORR`, `GRR`, `NPR`,
  `UPR`, `SPR`, `RRRed`…), with `:: OP` lines for the official proof images. The template builds
  each file name from the page name, the set code (slash removed) and the abbreviation, so a
  printing's own scan is found by reading the gallery's image list (`listPageImages`, already used
  for Yu-Gi-Oh! galleries) and matching `-RD<SET>-JP-<ABBR>.`. `-OP` official proofs are a
  fallback when no scan exists.
- **New sets** appear when wiki editors add them, usually within days of release.
- **Terms:** Yugipedia text is CC BY-SA; card images are Konami's, the same stance the app already
  takes for Yu-Gi-Oh! art (cache and serve). Credit Yugipedia where Yu-Gi-Oh! already does.

Size: about 3,300 cards and, at ~4–8 printings a card, an estimated 15–25k printings and images:
well inside what the app holds today (Magic is ~900k printings).

## Identity (fixed in step 1, permanent once shipped)

- **Game id `'rush'`, display name "Rush Duel"**, colour `#e11d48` (a rose red, apart from the
  other four; the owner may change it).
- **Id range [2^37, 2^38)**, below Magic's. `gameOfId` becomes `≥ 2^40 → pkm`, `≥ 2^39 → op`,
  `≥ 2^38 → mtg`, `≥ 2^37 → rush`, otherwise `ygo`. Yu-Gi-Oh!'s largest ids (tokens) are below
  2^31, so nothing moves.
- **Ids from Yugipedia page ids**, the scheme tokens already use (`src/shared/games/ids.ts`
  `tokenId`): a page keeps its id through renames, and card pages and file pages share one
  numbering, so `rushId(pageId) = 2^37 + pageId` is stable and collision-free.
  - **A card** is one Rush card page: `rushId(<card page id>)`.
  - **An image** is one scan file: `rushId(<file page id>)`.
- **A printing** is one `jp_sets` line × one rarity, in `card_printings`:
  - `set_code` `RD/KP01-JP023`; `set_name` from the line; `language` `'ja'`.
  - `set_rarity` the rarity as written, with any bracketed version kept (`Rush Rare (Special Red
    Version)`), so `pkey` keeps versions apart and the version filter reads the brackets, as One
    Piece and Magic do.
  - `set_rarity_code` the gallery abbreviation (`RR`, `ORR`), used for the image match and the
    eBay rarity words.
- **Names:** cards are shown by their English page name, as Japanese Yu-Gi-Oh! printings are, with
  `ja_name` stored and searchable.
- **Tables:** `rush_cards` (game text and facts) and `rush_images` (`image_id → file name`, plus
  which printing and whether it is an official proof) on desktop, phone and server, as
  `onepiece_cards`/`onepiece_images`.

## Step 1: the empty, hidden game

- `'rush'` in `GameId`/`GAME_IDS`, a `RUSH: GameDef` in `src/shared/games/rush.ts`:
  `features: { scan: false, pokedex: false }`, `cardAspect` matching Yugipedia's Rush scans
  (Rush cards are the standard Yu-Gi-Oh! size: 421 × 614, the builder confirms against real scans),
  `crossLanguagePriceFallback: false`, `priceRule: 'marketOnly'`, `access: 'testers'`.
- Vocabulary: card id "Card", printing code "Set code", rarity "Rarity"; `printingNoun` →
  `'printing'`.
- Filters: `rushCardTypes` (Card type), `rushAttributes` (Attribute), `rushTypes` (Type),
  `rushRarities` (Rarity), `rushSets`; ranges `level` (Level), `atk` (ATK), `def` (DEF);
  a "LEGEND" and "MAXIMUM" toggle as card-type values.
- Details: card type, attribute, type, level, ATK/DEF, MAXIMUM ATK, requirement, effect,
  Japanese name, archetype, set code.
- Ids, `gameOfId`, tables (next desktop migration and server step, with catalog seq triggers),
  `CATALOG_TABLES`, `PHONE_TABLES`, catalog cursors, apply-delete rules, snapshots.
- Every string branch on game reviewed so `'rush'` never falls into a Yu-Gi-Oh! default
  (`byGame` makes most of them compile errors; One Piece's plan Task 7 lists the hand-checked ones).
- The game switch holds five games on desktop, web and phone; check it still fits on the phone.
- **Release order:** deploy the portal before the `v*` tag (new `PHONE_TABLES` 400 on an old portal).

## Step 2: Japanese catalog, art and prices

- **A `rush` stage in the nightly catalog build** (`scripts/catalog/build.ts`, `catalog.yml`):
  - First run: list `Category:Rush Duel cards`, read every page's wikitext in batches of 50.
    Later runs: only pages whose revision changed since the stored cursor (recent changes, or
    `prop=info` touched timestamps; builder's call).
  - Parse with a Rush parser beside `parseTokenPage` (reuse `cardTable`). A page with no `jp_sets`
    is skipped.
  - For each card, read its gallery's image list and match each printing to its scan by set code
    and abbreviation; no scan → the `-OP` proof; neither → the card's main `image` marked as
    borrowed art (the scanner never fingerprints borrowed art for that printing).
  - Write cards, printings and images; a printing removed from the page is removed from the
    catalog (as other games' apply-delete rules).
- **Art:** the portal's `/img` serves Rush images from Yugipedia via the existing Yugipedia image
  path (R2 + edge cache), like Yu-Gi-Oh! gallery scans.
- **Set logos/pack shots:** Yugipedia set pages' images where present; otherwise none
  (builder's call, low priority).
- **Prices: a Rush eBay sweep** modelled on `workers/portal/src/onePieceSweep.ts`:
  - Keys `rush:<set prefix>` (`rush:RD/KP01`) in `price_sweeps`, swept weekly per set, newest sets
    first; shares `SWEEP_DAILY_CALLS` after Yu-Gi-Oh! and the other sweeps, off unless
    `RUSH_SWEEP_DAILY_CALLS` is set.
  - A listing counts only if its title is one raw Japanese single with exactly one `RD/…-JP…`
    code (titles often drop the `RD/`: match `KP01-JP023` as well), not a slab, lot or proxy, and
    its rarity words point at exactly one printing of that code. Rush rarity aliases (RR, ORR,
    GRR, SPR, UPR, NPR, SE/ScR, UR, SR, R, N/C, "Over Rush", "Rush Rare", "Gold Rush", "Red
    Version"…) live beside `RARITY_ALIASES` in `workers/ebay-prices/src/set.js`.
  - Each seller counts once; `MIN_SELLERS` and the spread checks as for One Piece. A code with one
    printing may be priced from listings with no rarity words; a code with several may not.
  - Expect many commons and rares to stay unpriced. That is accepted (owner).

## Step 3: the scanner

Gets its own short design once the catalog is in and photos exist, as Magic's did. What's known now:

- **Training/test photos:** the owner photographs their Rush cards with the existing Contribute
  flow (phone or desktop), which reads the printed code. The Contribute code reader learns the
  `RD/XXXX-JPnnn` form.
- **Fingerprints** from each printing's own Yugipedia scan, in a `fingerprints-rush` file built in
  the catalog job, with a Rush card profile (art box and inner frames measured on Rush scans; the
  layout differs from Yu-Gi-Oh!).
- **Resolver:** art match + printed-code OCR + set filter, like One Piece's; rarity versions with
  identical art are told apart by code and by the existing rarity look checks where they apply,
  else left to the picker.
- **Gate:** a `scan-rush-real` test in the CI scan-photos matrix from the private corpus repo's
  `rush/`, floor set from the first run; 0 wrong is the bar for opening.

## Step 4: open to everyone

`access: 'everyone'` once the scanner passes its gate and the owner says so; the marketing site
lists Rush Duel.

## Left to the builder

The exact Rush parser fields (LEGEND marker), incremental-sync mechanism, filter value lists,
set art, the card aspect (confirm on scans), how many sweep calls Rush gets, and the order of
tasks inside each step.
