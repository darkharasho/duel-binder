# Rush Duel scanner, steps 3a and 3b: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Testers can photograph Rush cards in Contribute (a typed or guide-box-read `RD/` code, then the rarity), and the nightly catalog job builds and uploads a `fingerprints-rush` file cut to a measured Rush layout profile. Scanning stays off.

**Architecture:**
- **Code reader.** A new `src/shared/scan/rushCode.ts` normalises typed codes and finds codes in OCR text. Contribute uses it the way it uses `magicCode.ts` and `onePieceNumber.ts`.
- **Profile.** A `RUSH_PROFILE` joins `SCAN_PROFILES`. Its boxes are measured on Yugipedia scans with a throwaway drawing script.
- **Fingerprint stage.** A new `scripts/catalog/rushFingerprints.ts` hashes each Rush `card_images` image. URLs come from Yugipedia's `imageUrlsByPageId`, images are fetched one at a time with a nightly budget, and hashes are cached by URL. The stage is wired into `build.ts` and `catalog.yml` and uploads ungated, as Magic's does.

**Tech Stack:** TypeScript, Vitest (`--maxWorkers=2`), better-sqlite3, React (Contribute), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-12-rush-scanner-design.md` (steps 3a and 3b). Step 4 (resolver) and step 5 (gate) get their own plan once about 150 photos exist.

## Global Constraints

- Yu-Gi-Oh!, Pokémon, One Piece and Magic profiles, fingerprint files, resolvers and gates stay byte-identical. New code only ever runs for `rush`.
- `features.scan` stays `false` for Rush. `src/renderer/src/features/scan/resolve.ts` is not touched.
- Borrowed art is never fingerprinted. Only `card_images` rows with `game = 'rush'` get records. Printings with a bare `<ABBR>` `set_rarity_code` have no image and get no record.
- Rush ids are `2^37 + pageId`, so the file is format v2 (`encodeFingerprints` picks it by itself).
- Yugipedia is read one image at a time, at most `RUSH_FINGERPRINT_BUDGET` = 2000 new hashes a run, with User-Agent `DuelBinder/<version> (https://github.com/darkharasho/duel-binder)`.
- Expected file size is about 6.3k records, about 0.3 MB. If a full build is over 1 MB, stop and report.
- Thresholds: `RUSH_ART_MIN_MARGIN = 24`, `RUSH_SAME_ART = 24` (One Piece's values).
- Vitest runs with `--maxWorkers=2`. Never build 100k+ rows in a test; fingerprint tests use a handful of images.
- Run `npm run typecheck:web` and `npm run typecheck:phone` separately before pushing (`npm run typecheck` stops early).
- Work in the worktree `/var/tmp/rush-scan-design` (branch `docs/rush-scanner-design`). Other sessions commit in the main checkout.
- No portal change is needed: `scan/rush/fingerprints.bin` and hidden-game auth already exist in `workers/portal/src/scanFiles.ts`.

**Deviations from the spec (builder's calls, to tell the owner):**
- **The fixture gate moves to step 4.** One Piece and Magic upload their files ungated until an app reads them, and no app reads Rush's until step 4.
- **"Newest first" means highest image id first.** Yugipedia file page ids grow with upload time.
- **A cached hash is kept while its image URL is unchanged.** Re-hashing everything is a `RUSH_HASH_VERSION` bump.
- **The desktop whole-frame code reader (`useNumberReader`) stays One Piece-only,** because it needs the code band measured on photos. On both desktop and phone, Rush reads codes through the guide box (`readSnap`), which needs no profile.

## Review Focus

1. **OCR noise in the prefix.** `KPl6-JPO25` or `KP1G-JP025` with `RD/KP16` among the known prefixes should come back as `RD/KP16-JP025`. A prefix no known prefix explains should give nothing. (Task 1 test.)
2. **A typed code for a Yu-Gi-Oh! or One Piece card while on Rush** (`LOB-EN001`, `OP05-119`, `KP16-EN025`) gives no code and lists no versions. (Task 1 and Task 2 tests.)
3. **A code shared by several rarities** lists every rarity, with nothing picked until the tester taps one. (Task 2 test.)
4. **An image that fails or 404s** costs nothing next run. It's not cached, it's counted as failed, it's tried again, and the file still uploads with the rest. (Task 4 test.)
5. **Adding `rush` to `SCAN_PROFILES` must not switch anything on for Rush.** Anything that iterates `SCAN_PROFILES` (engine pools, profile tests, desktop/phone fingerprint refresh) must still gate on `features.scan`. (Task 3 test, plus a grep step.)

---

### Task 1: Rush code reader (`rushCode.ts`)

**Files:**
- Create: `src/shared/scan/rushCode.ts`
- Test: `tests/main/scan-rush-code.test.ts`

**Interfaces:**
- Consumes: nothing new. It may import `parseSetCode` from `src/shared/scan/setCode.ts` for the prefix/region/number split.
- Produces:
  - `normalizeRushCode(text: string): string | null`: a typed code in the catalog's `set_code` form, `RD/XXXX-JPnnn` or `RD/XXXX-JPAnn`, or null.
  - `findRushCodes(text: string, prefixes?: readonly string[]): string[]`: every Rush code in OCR text, unique and normalised. `prefixes` are `numberPrefixes()` output, in the form `RD/KP16`.

Catalog shapes (measured): the prefix is always 4 of `[A-Z0-9]` (`KP16`, `5TH1`, `P000`, `SD0A`). The number is 3 digits (6,712 printings) or a letter plus 2 digits (125, all `5THS-JPA03`-style). The region is always `JP`.

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, test } from 'vitest'
import { findRushCodes, normalizeRushCode } from '../../src/shared/scan/rushCode'

describe('normalizeRushCode', () => {
  test.each([
    ['RD/KP16-JP025', 'RD/KP16-JP025'],
    ['rd/kp16-jp025', 'RD/KP16-JP025'],
    ['KP16-JP025', 'RD/KP16-JP025'],
    ['kp16 jp025', 'RD/KP16-JP025'],
    ['kp16jp025', 'RD/KP16-JP025'],
    [' RD/5THS-JPA03 ', 'RD/5THS-JPA03'],
    ['5ths-jpa03', 'RD/5THS-JPA03']
  ])('%s → %s', (typed, code) => expect(normalizeRushCode(typed)).toBe(code))

  test.each(['', 'KP16', 'KP16-JP', 'KP16-EN025', 'KP16-025', 'LOB-EN001', 'OP05-119', 'KP16-JP0255', 'KP1-JP025'])(
    'rejects %s',
    (typed) => expect(normalizeRushCode(typed)).toBeNull()
  )
})

describe('findRushCodes', () => {
  const prefixes = ['RD/KP16', 'RD/5THS', 'RD/ORP4']
  test('a clean read', () => expect(findRushCodes('RD/KP16-JP025', prefixes)).toEqual(['RD/KP16-JP025']))
  test('no RD/ and no dash', () => expect(findRushCodes('KP16JP025')).toEqual(['RD/KP16-JP025']))
  test('letters for digits in the number', () => expect(findRushCodes('RD/KP16-JPO2S', prefixes)).toEqual(['RD/KP16-JP025']))
  test('a prefix misread, put right by a known prefix', () => {
    expect(findRushCodes('KPl6-JP025', prefixes)).toEqual(['RD/KP16-JP025'])
    expect(findRushCodes('0RP4-JP055', prefixes)).toEqual(['RD/ORP4-JP055'])
  })
  test('a prefix no known prefix explains gives nothing', () =>
    expect(findRushCodes('ZZ99-JP025', prefixes)).toEqual([]))
  test('a letter number keeps its letter', () => expect(findRushCodes('RD/5THS-JPA03', prefixes)).toEqual(['RD/5THS-JPA03']))
  test('noise around the code', () =>
    expect(findRushCodes('ATK 1500 RD/KP16-JP025 ©', prefixes)).toEqual(['RD/KP16-JP025']))
  test('a non-JP region is not Rush', () => expect(findRushCodes('LOB-EN001', prefixes)).toEqual([]))
  test('one code read twice is one', () =>
    expect(findRushCodes('KP16-JP025 KP16-JP025', prefixes)).toEqual(['RD/KP16-JP025']))
})
```

- [ ] **Step 2: Run the tests and check they fail**

Run: `npx vitest run --maxWorkers=2 tests/main/scan-rush-code.test.ts`
Expected: FAIL, because the module `rushCode` doesn't exist yet.

- [ ] **Step 3: Implement `normalizeRushCode` and `findRushCodes` in `src/shared/scan/rushCode.ts`**

Approach:
- **`normalizeRushCode`:** squash whitespace, uppercase, then match `^(?:RD/)?([A-Z0-9]{4})[-\s]?JP([0-9]{3}|[A-Z][0-9]{2})$`.
- **`findRushCodes`:**
  1. Scan tokens matching `(?:RD/)?([A-Z0-9]{4})\s*[-–]?\s*JP([A-Z0-9]{3})`.
  2. Fix the number with `O→0, I/L→1, S→5, B→8, Z→2`, keeping a leading letter only when the other two are digits after fixing. That's the `setCode.ts` `fixNumber` rule; reuse its table rather than copying it.
  3. Without `prefixes`, keep the read prefix as is.
  4. With `prefixes`, keep the code only if its prefix, or one variant from swapping the confusable pairs `0/O, 1/I/L, 5/S, 8/B, 6/G, 2/Z` position by position, is in `prefixes` with `RD/` stripped. Exactly one known match is required, otherwise drop the code.
  5. De-duplicate, keeping order.
- Add a doc comment in the house style: what each function accepts, with examples.

- [ ] **Step 4: Run the tests and check they pass**

Run: `npx vitest run --maxWorkers=2 tests/main/scan-rush-code.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/scan/rushCode.ts tests/main/scan-rush-code.test.ts
git commit -m "feat(rush): read RD/ set codes typed or in OCR text"
```

---

### Task 2: Contribute takes Rush codes (typed and guide box)

**Files:**
- Modify: `src/phone/training/ContributeScreen.tsx`. The code line is around `:331-338` (`const magic = game === 'mtg'` …). Change the guide-box gates `canSnap` (`:395`) and `guide` (`:772`), the desktop guide-box block (`:830`) and the `reading` gate (`:347`) as described below.
- Modify: `src/phone/training/numberSnap.ts`. `readSnap` (`:229`) gets a `find` dependency.
- Test: `tests/renderer/phone-contribute.test.tsx` (new `describe('Rush')` beside `describe('Magic')` at `:643`), and `tests/renderer/phone-number-snap.test.ts`.

**Interfaces:**
- Consumes: `normalizeRushCode` and `findRushCodes` from Task 1. Also `prefixSuggestions(typed, prefixes, max, sep)` from `src/shared/scan/onePieceNumber.ts`, and `api.scan.numberPrefixes()`, which returns `RD/KP16`-style prefixes for Rush (no change needed in `src/main/repo/scan.ts`).
- Produces: `readSnap(band, deps)`, where `deps` gains an optional `find?: (text: string, prefixes?: readonly string[]) => string[]` that defaults to `findOpNumbers`. No other caller changes.

Behaviour:
- **Typed codes:** on `game === 'rush'`, `number = normalizeRushCode(text)`.
- **Chips:** prefixes are offered without `RD/`. Pass `prefixes.map(p => p.replace(/^RD\//, ''))` and `text.replace(/^rd\//i, '')` to `prefixSuggestions`, with sep `'-'`. Tapping chip `KP16-` fills `KP16-`.
- **Versions:** `versionsOf(number)` is unchanged. It lists every rarity of the code, labelled by `setRarity`.
- **Guide box:** `canSnap`, `guide` and the desktop guide-box block become `game === 'op' || game === 'rush'`. The snap call passes `find: game === 'rush' ? findRushCodes : findOpNumbers`.
- **Desktop whole-frame reader:** the `reading` / `useNumberReader` path stays `game === 'op'` only (see Deviations). The phone's own read loop goes through the snap path, so it covers Rush with the existing two-agreeing-reads gate.

- [ ] **Step 1: Write the failing tests**

In `tests/renderer/phone-contribute.test.tsx`, add `describe('Rush')`, built like the Magic block's store: a fake store with one Rush card that has two printings of `RD/KP16-JP025`, `Super Rare` (id 701) and `Secret Rare` (id 702).
- `it('typing kp16 jp025 lists both rarities and picks neither')`: type `kp16 jp025` and expect both labels shown. Expect the shutter or Next to stay disabled, or no version selected, until one is tapped (use the same assertion the Magic finish test uses for "nothing picked").
- `it('offers KP16- for kp1, without RD/')`: the store's `numberPrefixes` returns `['RD/KP16', 'RD/KP17']`. Type `kp1` and expect chips `KP16-` and `KP17-`, with no chip text containing `RD/`.
- `it('a Yu-Gi-Oh! code lists nothing on Rush')`: type `LOB-EN001`, expect no versions, and expect `printingsByCode` not called with it.
- `it('shows Read number on Rush')`: with a camera stream, the Read number button is shown for `rush`, as for `op`.

In `tests/renderer/phone-number-snap.test.ts`:
- `it('reads a Rush code with find = findRushCodes')`: fake OCR returns `['RD/KP16-JPO25']`, `exists` is true for `RD/KP16-JP025`, prefixes `['RD/KP16']`. Expect `{ number: 'RD/KP16-JP025' }`.
- `it('still reads One Piece numbers without find')`: the existing default.

- [ ] **Step 2: Run the tests and check they fail**

Run: `npx vitest run --maxWorkers=2 tests/renderer/phone-contribute.test.tsx tests/renderer/phone-number-snap.test.ts`
Expected: the new Rush tests FAIL (no versions, an `RD/` chip, no Read number button, `find` ignored). Existing tests pass.

- [ ] **Step 3: Implement the changes in `numberSnap.ts` and `ContributeScreen.tsx`** as listed under Behaviour. Update the screen's doc comment, which mentions One Piece and Magic only, to name Rush.

- [ ] **Step 4: Run the tests and check they pass**

Run: `npx vitest run --maxWorkers=2 tests/renderer/phone-contribute.test.tsx tests/renderer/phone-number-snap.test.ts tests/renderer/desktop-contribute.test.tsx tests/renderer/contribute-game.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/phone/training/ContributeScreen.tsx src/phone/training/numberSnap.ts tests/renderer/phone-contribute.test.tsx tests/renderer/phone-number-snap.test.ts
git commit -m "feat(rush): Contribute takes RD/ codes, typed or read in the guide box"
```

---

### Task 3: Rush layout profile and thresholds

**Files:**
- Create: `scripts/scan/rush-regions.ts` (a measuring aid, not shipped; like `scripts/scan/mtg-regions.ts`)
- Modify: `src/shared/scan/profiles.ts` (add `RUSH_PROFILE` and `rush: RUSH_PROFILE` in `SCAN_PROFILES`)
- Modify: `src/shared/scan/thresholds.ts` (add `RUSH_ART_MIN_MARGIN = 24`, `RUSH_SAME_ART = 24` beside `MTG_*`, with a comment that they start at One Piece's values and are tuned in step 4)
- Test: `tests/main/scan-profiles.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  - `scanProfile('rush'): ScanProfile`
  - `RUSH_ART_MIN_MARGIN`, `RUSH_SAME_ART` (numbers) from `thresholds.ts`. Task 4 uses `RUSH_SAME_ART`; `RUSH_ART_MIN_MARGIN` waits for step 4's resolver.

**Measuring:**
- `node scripts/scan/rush-regions.ts <out-dir> [catalog.db]` picks one printing with its own scan from the catalog (default `~/.config/duel-binder/collection.db`) for each of: Normal Monster, Effect Monster, Fusion, Ritual, Spell, Trap, MAXIMUM piece, LEGEND, Over Rush Rare, Secret Rare, and a parallel rarity.
- It gets each image URL with Yugipedia's `action=query&prop=imageinfo&iiprop=url&pageids=<image_id − 2^37>`, with the User-Agent above, one at a time. It then draws the profile's boxes on each scan and writes one PNG per card.
- Measure:
  - `artBoxes[0]`: one box that is art on all of them.
  - `windows`: the art-window border per layout.
  - `innerFrames`: the windows plus the text box border.
  - `codeBands`: where `RD/XXXX-JPnnn` sits, with a little room, and `codeReach: 0.06`.
  - `nameBand` and `textBox`: as found. They're required fields but unused in step 4.
- Comment each box with the cards it was measured on, as `MTG_PROFILE` does.
- Fixed fields: `game: 'rush'`, `windowArt: true`, `windowShape: null`, `rarityLook: false`, `foil: null`, `holderSearch: false`, `keepOutline: true`. Leave `codeGray` out (decided on photos).

- [ ] **Step 1: Write the failing test**

Add to `tests/main/scan-profiles.test.ts`:

```ts
it('rush has its own profile, with no Yu-Gi-Oh! rarity look or foil', () => {
  const p = scanProfile('rush')
  expect(p.game).toBe('rush')
  expect(p).not.toBe(scanProfile('ygo'))
  expect(p.rarityLook).toBe(false)
  expect(p.foil).toBeNull()
  expect(p.holderSearch).toBe(false)
  expect(p.keepOutline).toBe(true)
  expect(p.windowArt).toBe(true)
  expect(p.codeBands.length).toBeGreaterThan(0)
  // The art box is inside the first window, so a reference crop is all art.
  const [a, w] = [p.artBoxes[0], p.windows[0]]
  expect(a[0] >= w[0] && a[1] >= w[1] && a[2] <= w[2] && a[3] <= w[3]).toBe(true)
})

it('adding rush leaves scanning off for Rush', () => {
  expect(GAMES.rush.features.scan).toBe(false)
})
```

The existing "every scanning game has a profile of boxes on the card" test then covers Rush's boxes, because it iterates `Object.keys(SCAN_PROFILES)`.

- [ ] **Step 2: Run the test and check it fails**

Run: `npx vitest run --maxWorkers=2 tests/main/scan-profiles.test.ts`
Expected: FAIL with `No scan profile for rush`.

- [ ] **Step 3: Write `scripts/scan/rush-regions.ts`, run it, and inspect the sheets.** Then add `RUSH_PROFILE` with the measured boxes, and the two thresholds.

- [ ] **Step 4: Check nothing switches on for Rush**

Run: `grep -rn "SCAN_PROFILES\|scanProfile(" src --include=*.ts --include=*.tsx | grep -v "^src/shared/scan/profiles.ts"`
Expected: every caller either takes a game the user is scanning (gated by `features.scan` upstream) or is the catalog script. If any caller iterates all profiles to start work, gate it on `GAMES[g].features.scan` and add a test.

- [ ] **Step 5: Run the tests and check they pass**

Run: `npx vitest run --maxWorkers=2 tests/main/scan-profiles.test.ts tests/main/scan-code-reach.test.ts`
Expected: PASS. The `ygo profile equals today's constants` test is unchanged and passes.

- [ ] **Step 6: Commit**

```bash
git add scripts/scan/rush-regions.ts src/shared/scan/profiles.ts src/shared/scan/thresholds.ts tests/main/scan-profiles.test.ts
git commit -m "feat(rush): scan profile measured on Yugipedia scans"
```

---

### Task 4: Rush fingerprint builder

**Files:**
- Create: `scripts/catalog/rushFingerprints.ts`
- Modify: `scripts/catalog/fingerprints.ts`. Export `hashImage` (`:107`), and in `buildFingerprints` (`:201`) send `game === 'rush'` to `buildRushFingerprints`. Add `rushArt?: Pick<YugipediaClient, 'imageUrlsByPageId'>` to `FingerprintOptions`. Update the `budget` doc to "Magic and Rush".
- Test: `tests/main/catalog-fingerprints-rush.test.ts`

**Interfaces:**
- Consumes: `scanProfile('rush')` and `RUSH_SAME_ART` from Task 3. `hashImage(fetchFn, url, frameType, profile)` (exported here), `encodeFingerprints`, `encodeFingerprintRefs([])` and `hamming`. `RUSH_ID_MIN` from `src/shared/games/ids.ts` (or `rushId`; use whatever `ids.ts` exports for `2^37`).
- Produces:
  - `RUSH_FINGERPRINT_BUDGET = 2000`, `RUSH_HASH_VERSION = '1'`.
  - `rushFingerprintTargets(work: Database.Database): number[]`: image ids from `card_images` where `game = 'rush' AND missing_from_api = 0`, joined to `rush_images`, highest id first.
  - `buildRushFingerprints(opts: FingerprintOptions, fetchFn: typeof fetch, log: (s: string) => void): Promise<FingerprintResult>`. `fetchFn` already carries the User-Agent header. `opts.rushArt` is required; throw `Rush fingerprints need rushArt` without it.
  - `rushSameArt(work: Database.Database, hashes: Map<number, Uint32Array>, within: number): { same: number; different: number; noScan: number }`. It counts card + set code groups with two or more rarities. **same:** every pair of the group's images is within `within`, or they share one image. **different:** some pair is farther apart. **noScan:** some rarity in the group has no hashed image.

Algorithm (in `buildRushFingerprints`):
1. Use cache file `opts.cachePath` with tables `fp(image_id, hash)`, `src(image_id, url)` and `meta`. On a `hash_version` mismatch, clear `fp` and `src`. Drop rows with a wrong-sized hash.
2. `cached` = targets with a row in both `fp` and `src`. `todo` = uncached targets in target order (highest id first), sliced to `opts.budget ?? RUSH_FINGERPRINT_BUDGET`.
3. Call `opts.rushArt.imageUrlsByPageId(todo.map(id => id - RUSH_ID_MIN))` once for `todo` only. An id with no URL counts as failed.
4. Hash each image **one at a time** with `hashImage(fetchFn, url, '', profile)`, storing the hash and the URL. Commit every 200. A failure is logged and counted, and nothing is stored.
5. Log `Rush fingerprints: N images left for the next runs` when uncached targets remain beyond the budget.
6. Entries are all cached hashes whose id is still a target. Log the `rushSameArt(..., RUSH_SAME_ART)` result as `Rush same-code rarities: X same art, Y different art, Z without a scan`.
7. Return `{ bytes: encodeFingerprints(entries), refs: encodeFingerprintRefs([]), fetched, failed, count, references: { count: 0, fetched: 0, failed: 0 } }`.

In `buildFingerprints`, the `rush` branch wraps `fetchFn` with `{ headers: { 'User-Agent': opts.userAgent ?? 'DuelBinder' } }`, exactly as the Magic branch does.

- [ ] **Step 1: Write the failing tests**

In `tests/main/catalog-fingerprints-rush.test.ts`, use a work DB built the way `tests/main/catalog-fingerprints.test.ts` builds one (reuse its helpers by import if exported, else copy the small `jpeg()` maker). Seed one Rush card with three images: page ids 100, 101 and 102, so ids are `RUSH_ID_MIN + 100…102`. Use these printings:
- `RD/KP16-JP025` Super Rare → `SR:100`
- `RD/KP16-JP025` Secret Rare → `ScR:101`
- `RD/KP17-JP001` Common → `C` (bare, borrowed art)
- `RD/KP18-JP002` Ultra Rare → `UR:102`, whose image row has `missing_from_api = 1`

The fake `rushArt.imageUrlsByPageId` records the page ids it's asked for and returns `https://ms.yugipedia.com/x/<pageId>.png`. The fake fetch records URLs and headers and serves a valid JPEG.

Tests:
- `it('hashes each Rush image once, in format 2, and leaves out borrowed and missing art')`: the file decodes to ids `[RUSH_ID_MIN+100, RUSH_ID_MIN+101]`, the version byte is `2`, and there's no record for 102.
- `it('asks Yugipedia only for images not yet cached')`: the second run asks for no page ids and `fetched` is `0`.
- `it('hashes at most the budget, highest id first')`: add images 103 and 104. With `budget: 2`, the first run hashes 104 and 103 and logs `2 images left`.
- `it('sends the User-Agent with each image request')`: via `buildFingerprints({ game: 'rush', userAgent: 'DuelBinder/test', ... })`.
- `it('does not cache a failed image and tries it again next run')`: URL 101 returns 404 once. Run 1 has `failed` 1 and 100 in the file. Run 2 fetches only 101.
- `it('fetches one image at a time')`: the fake fetch tracks concurrent calls, and the maximum is `1`.
- `it('throws without rushArt')`
- `it('counts same-code rarities with the same or different art')`: call `rushSameArt` with hashes 100 and 101 at hamming distance 10 and `within` 24, and expect `{ same: 1, different: 0, noScan: 0 }`. At distance 60, expect `different: 1`.

- [ ] **Step 2: Run the tests and check they fail**

Run: `npx vitest run --maxWorkers=2 tests/main/catalog-fingerprints-rush.test.ts`
Expected: FAIL, because `rushFingerprints` doesn't exist yet.

- [ ] **Step 3: Implement `scripts/catalog/rushFingerprints.ts`, the `hashImage` export and the `rush` branch in `buildFingerprints`.**

- [ ] **Step 4: Run the new and existing fingerprint tests**

Run: `npx vitest run --maxWorkers=2 tests/main/catalog-fingerprints-rush.test.ts tests/main/catalog-fingerprints.test.ts tests/main/catalog-references.test.ts`
Expected: PASS. The existing tests are unchanged.

- [ ] **Step 5: Commit**

```bash
git add scripts/catalog/rushFingerprints.ts scripts/catalog/fingerprints.ts tests/main/catalog-fingerprints-rush.test.ts
git commit -m "feat(rush): build fingerprints from each printing's own Yugipedia scan"
```

---

### Task 5: Nightly `fingerprints-rush` stage

**Files:**
- Modify: `scripts/catalog/build.ts`. Changes:
  - `STAGES` (`:257`): add `'fingerprints-rush'` after `'fingerprints-mtg'`.
  - Generalise `magicFingerprintBudget` (`:246`) to `fingerprintBudget(name: string, value: string | undefined, log?)`, and update its callers and tests.
  - In the `fingerprint()` helper (`:312`): add `what` = `'Rush fingerprints'`, pass `rushArt: yugipedia` and `budget: fingerprintBudget('RUSH_FINGERPRINT_BUDGET', process.env['RUSH_FINGERPRINT_BUDGET'], log)` for `rush`, and extend the ungated branch (`:351`) to `game === 'rush'`, logging `Rush accuracy: no shots yet; not gated`.
  - Add a `rushFingerprints(upload)` helper beside `magicFingerprints` (`:407`). It skips on `opts.skipRush` and logs `Rush fingerprints: no Rush cards yet` when there are no `card_images` with `game = 'rush'`.
  - Call it in the stage branch (`:565`), the dry run (`:596`) and the full run (`:637`).
  - Delete the stale comment `// rush: scanner step (no fingerprint stage; ...)` (`:307`). The ungated branch means Rush never reaches the Yu-Gi-Oh! shots.
- Modify: `.github/workflows/catalog.yml`:
  - Add a restore step for `catalog-work/fingerprints-rush.sqlite`, with key prefix `catalog-fprush-`, beside "Restore Magic fingerprints".
  - Add a step "Rush fingerprints" (`id: fingerprints-rush`, `timeout-minutes: 60`, `continue-on-error: true`, `run: npm run catalog:job -- --stage fingerprints-rush`) after Magic's, with a "Flag failed Rush fingerprints" step.
  - Add a save step with `if: always()`.
  - Copy the comment style of Magic's steps.
- Test: `tests/main/catalog-fingerprints.test.ts` (new `describe('Rush')` inside `describe('runJob')`, beside `describe('Magic')` at `:454`)

**Interfaces:**
- Consumes: `buildFingerprints({ game: 'rush', rushArt, budget, userAgent, … })` from Task 4.
- Produces: `fingerprintBudget(name, value, log)` (replacing `magicFingerprintBudget`), and the stage name `'fingerprints-rush'`.

- [ ] **Step 1: Write the failing tests**

In `describe('Rush')`, an `addRushImage()` helper inserts one Rush card, `rush_images` row and `card_images` row. The fake `yugipedia` in the job options returns a URL and `imageFetch` serves a JPEG.
- `it('uploads Rush fingerprints ungated with ?game=rush')`: with `stage: 'fingerprints-rush'`, the portal PUTs equal `['/admin/scan/fingerprints?game=rush']` and the log contains `Rush accuracy: no shots yet; not gated`.
- `it('skips Rush fingerprints with --no-rush')`: `skipRush: true`, no PUT.
- `it('skips Rush fingerprints when there are no Rush cards')`: no PUT, and the log contains `Rush fingerprints: no Rush cards yet`.
- Update the existing `magicFingerprintBudget` tests to `fingerprintBudget('MTG_FINGERPRINT_BUDGET', …)`, and add one asserting the warning names `RUSH_FINGERPRINT_BUDGET` for a bad value.

- [ ] **Step 2: Run the tests and check they fail**

Run: `npx vitest run --maxWorkers=2 tests/main/catalog-fingerprints.test.ts`
Expected: the Rush tests FAIL (`fingerprints-rush` is an unknown stage), and the budget tests fail on the renamed export.

- [ ] **Step 3: Implement the `build.ts` and `catalog.yml` changes.**

- [ ] **Step 4: Run the full test suite and both typechecks**

Run: `npm test -- --maxWorkers=2`, then `npm run typecheck:node`, `npm run typecheck:web` and `npm run typecheck:phone`, each on its own.
Expected: all pass.

- [ ] **Step 5: Do a dry run against a copy of the owner's catalog, to measure size and Yugipedia load**

Run a capped standalone check, not vitest. The job takes no `--dir`, and its stage path always uploads, so use a throwaway script:
- Copy `~/.config/duel-binder/collection.db` to `/var/tmp/rush-fp/work.sqlite`.
- In `/var/tmp/rush-fp/run.ts`, call `buildFingerprints({ work, game: 'rush', cachePath: '/var/tmp/rush-fp/fp.sqlite', rushArt: createYugipediaClient({ version }), budget: 50, userAgent, log: console.log })`.
- Run it with `npx tsx /var/tmp/rush-fp/run.ts`. Don't commit it.
Expected: 50 images hashed one at a time, and a log line with the same-art counts. Extrapolate the file size from the record size (44 bytes in v2): about 6.2k × 44 bytes ≈ 0.27 MB. Report the counts and the per-image time. Stop and report if the projection is over 1 MB.

- [ ] **Step 6: Commit**

```bash
git add scripts/catalog/build.ts .github/workflows/catalog.yml tests/main/catalog-fingerprints.test.ts
git commit -m "feat(rush): nightly fingerprints-rush stage, uploaded ungated"
```

---

## After the tasks (owner hand-off, not code)

- **Release:** testers see Rush in Contribute. No portal deploy is needed. Tag per the usual release flow when the owner says so.
- **The first nightly runs** fill the file over about three nights (2000 a night). Check the "Rush fingerprints" step's log for `images left` and the same-art line.
- **Photos:** testers shoot Rush cards in Contribute: a normal session's worth plus same-code rarity pairs, Over Rush Rares, parallels, sleeved and bare. Then pull them with `PORTAL_URL=… PORTAL_ADMIN_TOKEN=… npm run scan:pull-training -- --game rush` (already generic) into `~/scan-capture/shots-rush/` and `rush-truth.json`, and push to `rush/` in `duel-binder-scan-corpus`.
- **Step 4's plan** is written once about 150 photos exist.
