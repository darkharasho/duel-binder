# Rush scanner step 4 (the resolver) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let testers scan Rush Duel cards: a Rush-only resolver turns the code read and the art match into a card, code and rarity (or a pick), and `features.scan` goes on for Rush.

**Architecture:** `resolveRush.ts` follows `resolveOnePiece.ts`. It reads `RD/` codes with `findRushCodes`, finds the card by art with a card-level margin, and settles the code, then the rarity. When the rarity or printing is unsettled, the row becomes a "version to pick" (`versionToPick`), as Pokémon's are: it shows only its options' price range and can't be added until picked. `resolve.ts` sends `game: 'rush'` to it, and `rush.ts` flips `features.scan` to `true`. The game stays testers-only through `access`.

**Tech Stack:** TypeScript, React renderer, vitest (`--maxWorkers=2`).

**Spec:** `docs/superpowers/specs/2026-12-12-rush-scanner-design.md` (sections **Step 4** and **Rarity**). The spec expected about 150 tester photos before this step. The owner's call on 2026-12-13 was to build it now ("yes start step 4"), after the fingerprint catch-up run 49096910027 hashed all 6,224 scans. So thresholds start at One Piece's values, untuned, and step 5 (the photo gate) tunes them.

## Global Constraints

- A wrong card, printing or rarity is never named. When unsure, the user picks, and the stream overlay shows no single price.
- "No price beats a wrong price." A Secret Rare never shows its Super Rare twin's price. An unsettled rarity shows the choices' price range, never one of them as if known.
- Yu-Gi-Oh!, Pokémon, One Piece and Magic don't change: the new code runs only for `game: 'rush'`. Every existing test still passes unchanged.
- There's no rarity guessed from foil or price, and no "most likely" default. The Yu-Gi-Oh! rarity look and tilt stay off for Rush (`RUSH_PROFILE.rarityLook: false`, no `TILT_READ_PAIRS.rush`).
- `RUSH_ART_MIN_MARGIN` and `RUSH_SAME_ART` live in `src/shared/scan/thresholds.ts` and start at One Piece's values (24 and 24).
- Rush isn't added to `CODE_MODE_GAMES`: no photos show the band reads reliably yet.
- Tests use a few printings each, never heavy data.
- Before pushing, run `npm run typecheck:web` and `npm run typecheck:phone` separately, then vitest with `--maxWorkers=2`.
- Work in `/var/tmp/rush-resolver-wt` on branch `feat/rush-resolver`.

## Review Focus

1. **Printings without a scan of their own.** 646 Rush printings borrow the card's images, so their `imageIds` list every image of the card. Art must never settle a rarity or a reprint against such a sibling. The expected result is a pick (Task 2 test "never settles a rarity by art when a sibling borrows art").
2. **A code read with OCR confusions giving two real codes.** For example `KP16-JP025` and `KP16-JPS25`, both in the catalog. Expected: neither is taken, and the art decides (Task 1 test "takes no code when the read names two printed codes").
3. **A reprint across sets with a session set picked that holds none of the card.** Expected: a pick across the card's codes, flagged as a version to pick, never `other-set` with a single price (Task 1 test "asks for the printing when the picked set has none of the card's codes").
4. **A rarity picked in the scan settings (defaultRarity) that isn't one of the code's rarities.** Expected: ignored, so the row still asks (Task 2 test "ignores a default rarity the code doesn't come in").
5. **The overlay and summary for a Rush row still to pick.** Expected: no single price, no hit, and the row can't be added before a pick (Task 3 tests in `scan-overlay.test.ts` and `scan-look-rush.test.ts`).

---

### Task 1: resolveRush: card and code

**Files:**
- Create: `src/renderer/src/features/scan/resolveRush.ts`
- Modify: `src/shared/scan/thresholds.ts` (next to `OP_ART_MIN_MARGIN`)
- Modify: `src/renderer/src/features/scan/resolve.ts:374` (replace the `// rush: scanner step` comment with the dispatch)
- Test: `tests/renderer/scan-resolve-rush.test.ts`

**Interfaces:**
- Consumes:
  - `findRushCodes(text: string, prefixes?: readonly string[]): string[]` from `@shared/scan/rushCode`.
  - `ResolveContext`, `ScanOutcome` from `./resolve`.
  - `RawSignals` from `./engine`.
  - `oneDigitApart(a, b)` from `./resolveOnePiece`. It splits on `-`, so call it on the part after `RD/` (`KP16-JP025`).
- Produces:
  - `resolveRushSignals(raw: RawSignals, ctx: ResolveContext): Promise<ScanOutcome>`.
  - `RUSH_ART_MIN_MARGIN = 24` and `RUSH_SAME_ART = 24` in thresholds.ts, each with a doc comment saying they start at One Piece's values, untuned until the step 5 photo gate.
  - A draft with `game: 'rush'`. Task 2 replaces this task's interim rarity choice (Step 3 below) with `settleRarity`.

**Fixture for the test file.** Cards 1 to 3, all `language: 'ja'` and `frameType: 'rush'`. Each `P(...)` has one own image unless noted.
- Card 1 "ブルーアイズ" in `RD/KP16-JP025` as Super Rare (image 111) and Secret Rare (image 112, same art). It's reprinted in `RD/ORP4-JP055` as Super Rare (image 113, same art) and Over Rush Rare (image 114, different art).
- Card 2 "セブンスロード" in `RD/KP16-JP026` as Rare only (image 121). It's also in `RD/KP16-JPS25` as Secret Rare (image 122, own art), which exists to pin Review Focus 2.
- Card 3 "ボーンバッファロー" in `RD/SD0A-JP001` as Common (image 131) and Super Rare. The Super Rare has no scan, so its `imageIds` are `[131]`, borrowed.

`lookups` is shaped as in `scan-resolve-onepiece.test.ts`, with `printingsByCode` matched case-insensitively. Distances: same art is within 10 of each other, different art is more than 60 away.

- [ ] **Step 1: Write the failing tests** in `describe('resolveRushSignals')`, each through `resolveSignals(raw, { game: 'rush', ... })`:
  - `takes a read code that the art agrees with`: codeTexts `['RD/KP16-JP026']`, art `[[121,5],[111,80]]` → recognized `{ game:'rush', cardId:2, setCode:'RD/KP16-JP026', rarity:'Rare', flag:null, via:'code' }`.
  - `is unsure when a read code and confident art name different cards`: codeTexts `['RD/KP16-JP026']`, art `[[111,5],[121,90]]` → `{ kind:'unsure' }`.
  - `takes the art over a read one digit off the art's code`: codeTexts `['RD/KP16-JP026']`, art `[[111,4],[112,6],[121,95]]` → cardId 1, setCode `'RD/KP16-JP025'`, via `'art'`. This is One Piece's `oneDigitApart` rule.
  - `takes no code when the read names two printed codes`: codeTexts `['KP16-JPS25 KP16-JP026']`, no art → `{ kind:'unsure' }`.
  - `takes a lone read code when no art is confident`: codeTexts `['rd/kp16-jp026']`, art `[]` → cardId 2, via `'code'`.
  - `takes the card's only code from art alone`: art `[[121,5],[111,90]]`, no read → setCode `'RD/KP16-JP026'`, via `'art'`.
  - `narrows a reprint to the picked set's code`: art `[[111,5],[113,6],[112,7],[121,95]]`, setPrintings = card 1's `RD/ORP4-JP055` printings → setCode `'RD/ORP4-JP055'`.
  - `asks for the printing of a reprint with no set picked`: same art, setPrintings null → flag `'pick-printing'`, and options = card 1's printings in both codes, sorted printing ids `[the four of card 1]`.
  - `asks for the printing when the picked set has none of the card's codes`: same art, setPrintings = card 2's printings → flag `'pick-printing'`, never `'other-set'`.
  - `takes a reprint's code by different art`: art `[[114,4],[111,70],[113,71],[112,72]]` → setCode `'RD/ORP4-JP055'`. The Over Rush Rare's art leads every other code's by more than `RUSH_SAME_ART`.
  - `is none when the art is far and nothing reads`: art `[[111, ART_FAR_DISTANCE + 1]]` → `{ kind:'none', far:true }`.
  - `leaves One Piece to its own resolver`: the One Piece test file still passes untouched. That's the command in Step 4, not a new test.

- [ ] **Step 2: Run the tests to verify they fail**

  Run: `npx vitest run --maxWorkers=2 tests/renderer/scan-resolve-rush.test.ts`
  Expected: FAIL. With no dispatch, Rush falls into the Yu-Gi-Oh! path, so cases like `pick-printing`, `via` and the unsure cases mismatch.

- [ ] **Step 3: Implement `resolveRushSignals` and the thresholds**

  Add `if (ctx.game === 'rush') return resolveRushSignals(raw, ctx)` in `resolveGame` where the comment stands, after the card-back check.

  The algorithm:
  1. `if (!raw.found) return { kind: 'none' }`.
  2. **Read.** Collect `findRushCodes(t)` over every `raw.codeTexts` entry, deduplicated. Look each up with `printingsByCode`. Keep the codes that have printings. The read is that code when exactly one code has printings; otherwise there's no read.
  3. **Confident card.** This is One Piece's `confidentNumber`, keyed by card (via `cardsForImages`) instead of number, with `RUSH_ART_MIN_MARGIN`, `ART_MAX_DISTANCE` / `ART_MAX_DISTANCE_IN_SET` and the same `ART_MATCH_DEPTH` rule for an unopposed top. Leave out `readHints`.
  4. **Misread.** If there's a read and a confident card, and the read isn't a code of that card, check whether `oneDigitApart(read sans 'RD/', c sans 'RD/')` holds for some code `c` of the card. If it does, drop the read (the art stands). If it doesn't, return `unsure`.
  5. **The code.**
     - With a read: that code's printings.
     - With art only: group the card's printings (`printingsForCards`) by code.
       - Pick the single code if there's one.
       - Otherwise keep the codes that have printings in `ctx.setPrintings`, if any.
       - If still more than one, keep the code whose closest own image leads every other code's closest image by more than `RUSH_SAME_ART`. An image counts as "own" when a printing's `imageIds` has exactly one id that no other printing of the card lists. An image not in `raw.art` counts as farther than the last match.
       - If still more than one, the draft is flagged `'pick-printing'`, with `options` = all of the card's printings among the remaining codes. The drafted printing is the first by `setCode` and then the lowest-priced rarity, but it's never shown as known, because Task 3 makes this a version to pick.
  6. **Rarity (interim, until Task 2).** One rarity → `flag: null`; several → `'check-rarity'`. In both cases `options` is the code's printings. `imageId` is the drafted printing's image in `raw.art` if any, else its first image, else `raw.art[0]`.
  7. `other-set`: set when a set is picked and a read code's printings aren't in it, as Yu-Gi-Oh!'s `byCode` does. The art-only path never sets it (see step 5's pick).
  8. With nothing recognized: `none` with `far` when `raw.art[0].distance > ART_FAR_DISTANCE`, else `unsure`.

- [ ] **Step 4: Run the tests to verify they pass**

  Run: `npx vitest run --maxWorkers=2 tests/renderer/scan-resolve-rush.test.ts tests/renderer/scan-resolve-onepiece.test.ts tests/renderer/scan-resolve.test.ts tests/renderer/scan-resolve-magic.test.ts tests/renderer/scan-resolve-pokemon.test.ts`
  Expected: PASS, every file.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/features/scan/resolveRush.ts src/renderer/src/features/scan/resolve.ts src/shared/scan/thresholds.ts tests/renderer/scan-resolve-rush.test.ts
git commit -m "feat(rush): resolver settles card and code from the RD/ code read and the art"
```

### Task 2: resolveRush: rarity

**Files:**
- Modify: `src/renderer/src/features/scan/resolveRush.ts`
- Test: `tests/renderer/scan-resolve-rush.test.ts`

**Interfaces:**
- Consumes:
  - `pickRarity(available, preferred)` from `@shared/scan/rarity`, used only for its `preferred` matching (exact, or the base of a variant label). Its `certain: false` fallback rarity is ignored.
  - Task 1's code printings.
- Produces: `settleRarity(printings: ScanPrinting[], raw: RawSignals, ctx: Pick<ResolveContext, 'defaultRarity' | 'artDistance'>): Promise<{ printing: ScanPrinting; certain: boolean }>`, exported for tests. The draft's `flag` is `null` when `certain`, else `'check-rarity'`.

The rules, in order:
1. One distinct rarity → certain.
2. `defaultRarity` is one of the code's rarities (by `pickRarity`'s preferred match) → that rarity, certain. This is what the user said, as in Yu-Gi-Oh!.
3. **Art settles it** only when all of these hold:
   - every printing of the code has exactly one image id, and those ids are distinct (none borrowed);
   - the closest of them is in `raw.art`;
   - it leads every other rarity's image by at least `RUSH_ART_MIN_MARGIN`;
   - each of those is more than `RUSH_SAME_ART` from it. Check that with `ctx.artDistance(a, b)` when given; when it isn't given or returns null, art doesn't settle it.

   Then that printing, certain.
4. Otherwise not certain. The drafted printing is the code's lowest-priced one, with nulls last. It's never priced as known (Task 3).

- [ ] **Step 1: Write the failing tests**:
  - `names the only rarity of a code`: `RD/KP16-JP026` read → rarity `'Rare'`, flag null.
  - `asks for the rarity when a code's rarities share art`: `RD/KP16-JP025` read, art `[[111,5],[112,7]]` → flag `'check-rarity'`, options printing ids = card 1's two `KP16-JP025` printings.
  - `takes a default rarity the code comes in`: same, `defaultRarity: 'Secret Rare'` → rarity `'Secret Rare'`, flag null.
  - `ignores a default rarity the code doesn't come in`: same, `defaultRarity: 'Over Rush Rare'` → flag `'check-rarity'`.
  - `settles a rarity by clearly different art`: `RD/ORP4-JP055` read, art `[[114,4],[113,70]]`, `artDistance: async () => 66` → rarity `'Over Rush Rare'`, flag null.
  - `keeps the pick when the other rarity's art is close`: same read and art, `artDistance: async () => 10` → flag `'check-rarity'`.
  - `keeps the pick without artDistance`: same read and art, no `artDistance` → flag `'check-rarity'`.
  - `never settles a rarity by art when a sibling borrows art`: `RD/SD0A-JP001` read, art `[[131,3]]` → flag `'check-rarity'`.

- [ ] **Step 2: Run to verify they fail**

  Run: `npx vitest run --maxWorkers=2 tests/renderer/scan-resolve-rush.test.ts`
  Expected: FAIL on the default-rarity and art-settles cases (Task 1's interim rule flags every multi-rarity code).

- [ ] **Step 3: Implement `settleRarity`** and use it in place of Task 1's interim rule.

- [ ] **Step 4: Run to verify they pass**

  Run: `npx vitest run --maxWorkers=2 tests/renderer/scan-resolve-rush.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/features/scan/resolveRush.ts tests/renderer/scan-resolve-rush.test.ts
git commit -m "feat(rush): settle a code's rarity only when it has one, the user said it, or the art clearly differs"
```

### Task 3: an unsettled Rush row is a version to pick

**Files:**
- Modify: `src/renderer/src/features/scan/scanLook.ts:11-12` (`versionToPick`)
- Modify: `src/renderer/src/features/scan/window/overlay.ts` (doc comment on `pullOf` only, to mention Rush)
- Test: `tests/renderer/scan-overlay.test.ts` (add cases), `tests/renderer/scan-look-rush.test.ts` (new)

**Interfaces:**
- Consumes: drafts with `game: 'rush'` and flag `'check-rarity'` or `'pick-printing'` (Tasks 1 and 2).
- Produces: `versionToPick(d)` is true for `game === 'pkm' && flag === 'pick-printing'` (unchanged) **or** `game === 'rush' && (flag === 'pick-printing' || flag === 'check-rarity')`. Everything that already keys on it (row price range, `printingOf` null so the row can't be added before a pick, the overlay's null price and no hit, the hidden rarity chip) then applies to Rush with no further change.

- [ ] **Step 1: Write the failing tests**:
  - In `scan-look-rush.test.ts`:
    - `a Rush row still to pick has no printing and shows its options' range`: a Rush draft flagged `check-rarity` with two options priced 3 and 40 → `versionToPick` true, `printingOf` null, `priceRange` `{ low:3, high:40 }`.
    - `a settled Rush row is priced as its printing`: flag null → `versionToPick` false, `printingOf` = its printingId.
    - `Yu-Gi-Oh! check-rarity rows are unchanged`: game undefined, flag `check-rarity` → `versionToPick` false.
  - In `scan-overlay.test.ts`:
    - `a Rush pull whose rarity is still to pick has no price and is never a hit`: `pullOf(rushCheckRarityDraft, 10, 1)` → `price: null`, `range: { low:3, high:40 }`, `hit: false`.

- [ ] **Step 2: Run to verify they fail**

  Run: `npx vitest run --maxWorkers=2 tests/renderer/scan-look-rush.test.ts tests/renderer/scan-overlay.test.ts`
  Expected: FAIL (`versionToPick` false for Rush).

- [ ] **Step 3: Extend `versionToPick`** as in Interfaces, and update its doc comment and `pullOf`'s to say a Rush card whose rarity or printing is unsettled is treated the same way.

- [ ] **Step 4: Run to verify they pass**, plus the row and session suites that read `versionToPick`.

  Run: `npx vitest run --maxWorkers=2 tests/renderer/scan-look-rush.test.ts tests/renderer/scan-overlay.test.ts tests/renderer/scan-session.test.ts`
  Expected: PASS. If `scan-session.test.ts` doesn't exist, run `npx vitest run --maxWorkers=2 tests/renderer -t "session"` instead.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/src/features/scan/scanLook.ts src/renderer/src/features/scan/window/overlay.ts tests/renderer/scan-look-rush.test.ts tests/renderer/scan-overlay.test.ts
git commit -m "feat(rush): a Rush row with its rarity or printing unsettled shows only its range and waits for a pick"
```

### Task 4: turn Rush scanning on for testers

**Files:**
- Modify: `src/shared/games/rush.ts:81` (`scan: true`)
- Modify: `tests/renderer/scan-loop-profile.test.ts:15` and `tests/renderer/game-switch.test.tsx:239` (they pin Rush's scan off today)
- Modify: `docs/superpowers/specs/2026-12-12-rush-scanner-design.md` (an **Owner decisions** line)

**Interfaces:**
- Consumes: Tasks 1 to 3.
- Produces: `loopProfile('rush') === SCAN_PROFILES.rush` and `pageInGame('scan', GAMES.rush) === true`. Rush's fingerprint store (`src/main/index.ts`) and the phone's `refreshFingerprints` then download `fingerprints-rush` for accounts that can see Rush. That's testers only, through `access`, which stays as it is.

- [ ] **Step 1: Change the two tests to the new expectation**: `expect(loopProfile('rush')).toBe(SCAN_PROFILES.rush)` and `expect(pageInGame('scan', GAMES.rush)).toBe(true)`.

- [ ] **Step 2: Run to verify they fail**

  Run: `npx vitest run --maxWorkers=2 tests/renderer/scan-loop-profile.test.ts tests/renderer/game-switch.test.tsx`
  Expected: FAIL on those two lines.

- [ ] **Step 3: Set `features: { scan: true, pokedex: false }`** in `rush.ts`.

  Add to the spec's **Owner decisions**: "2026-12-13, order: step 4 built before tester photos; thresholds start at One Piece's values and are tuned in step 5's gate."

  Edit the comment in `resolve.ts` if any of it still says scanning is off.

- [ ] **Step 4: Run the whole suite and both typechecks**

  Run:
  - `npx vitest run --maxWorkers=2 tests/renderer/scan-loop-profile.test.ts tests/renderer/game-switch.test.tsx`
  - then `npm run typecheck:web && npm run typecheck:phone`
  - then `npx vitest run --maxWorkers=2`

  Expected: all PASS, and no other game's test changed.

- [ ] **Step 5: Commit**

```bash
git add src/shared/games/rush.ts tests/renderer/scan-loop-profile.test.ts tests/renderer/game-switch.test.tsx docs/superpowers/specs/2026-12-12-rush-scanner-design.md src/renderer/src/features/scan/resolve.ts
git commit -m "feat(rush): turn scanning on for Rush testers"
```

## Not in this plan

- **Step 5's photo gate** (`scan-rush-real.test.ts`), threshold tuning, the recognized floor and per-card speed: there are no photos yet. Per-card time is measured there, against One Piece's ~486 ms median.
- **Code mode** for Rush.
- **The portal:** it needs no change (the fingerprint route and R2 key exist since 3a), so there's no deploy before the tag.
