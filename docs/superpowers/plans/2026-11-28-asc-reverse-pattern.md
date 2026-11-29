# Ascended Heroes Reverse Patterns Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an Ascended Heroes (ASC) common or uncommon is scanned, the scanner names which reverse it is: Energy Symbol Pattern, or the card's ball pattern or Team Rocket R. It does this on desktop and phone.

**Architecture:** This works like the Gem Pack check (`gemPattern.ts`). New ASC templates (energy, ball, rocket) are averaged from Grimmeister's upright crops. They are scored in the vision worker beside the gem scores and turned into a version pick in `resolvePokemon`. The pick only ever chooses among the card's own options. ASC's leftover "Reverse Holofoil" row is dropped from those options.

**Tech Stack:** TypeScript, vitest (`--maxWorkers=2`), the vision worker (OpenCV wasm), and pngjs for scripts.

**Spec:** `docs/superpowers/specs/2026-11-28-asc-reverse-pattern-design.md`

## Global Constraints

- **Privacy.** Grimmeister's clips, frames and crops stay in `~/scan-capture/ah-rh-grimm`. Never commit them, never put them in public text, and don't push them to the private corpus repo without the owner's say. The truth file stays private too.
- **Name the version only when sure.** A frame left for the owner to pick is fine; a wrong version is not. The Grimmeister gate allows 0 wrong.
- **The pick only chooses among the card's own options.** It never decides which ball a card has.
- Run vitest with `--maxWorkers=2`. Run `npm run typecheck:web` and `npm run typecheck:phone` separately (the plain `typecheck` stops at resvg).
- The existing Pokémon photo gate (`tests/main/scan-pkm-real.test.ts` on the owner's truth) must stay at or above its current right count, with no new wrong.
- Work in `/var/tmp/asc-pattern-wt` on `feat/asc-reverse-pattern`.

## Review Focus

1. **A plain Normal ASC card scanned on the phone** (no body cue) must name no pattern version. A test in Task 3 runs the ASC Normal catalog art through the pick.
2. **The energy reverse then the ball reverse of the same card, back to back,** must count as two cards, the way Normal-then-Reverse does. Test: Task 4 tracker test.
3. **An ASC Team Rocket card** must offer its R version ("Reverse Holofoil" with a product) and pick it on an R match. It has no ball option, so its Reverse Holofoil is real. Test: Task 3, the Rocket case.
4. **An ASC holo rare, a Trainer or a Cosmos Holo card** must not be pushed into a pattern version. The step must not run unless the options hold Energy Symbol Pattern plus exactly one other pattern. Test: Task 3, the no-pair case.
5. **A slabbed ASC card, or one found only by the holder search,** must be left alone, the way `applyReverseCheck` leaves it. Test: Task 3.

---

### Task 1: Upright crops, truth file and baseline

This is data work. The scripts live outside the repo, except a small hook in the photo test.

**Files:**
- Modify: `tests/main/scan-pkm-real.test.ts`. When `SCAN_PKM_UPRIGHT=<dir>` is set, write each photo's upright card (pass `wantUpright` to `analyze`) as `<dir>/<photo basename>.png`.
- Create (private, not in the repo): `~/scan-capture/ah-rh-grimm/make-truth.mjs`, which writes `~/scan-capture/ah-rh-grimm/pkm-truth.json`.

**Interfaces:**
- Produces: `~/scan-capture/ah-rh-grimm/upright/IMG_xxxx_nn.png` (842x1228) for every frame the scanner straightened.
- Produces: `pkm-truth.json`, with one `Truth` row per `use: true` frame: `file: frames/IMG_xxxx_nn.jpg`, `language: 'en'`, `cardId` from the catalog for its ASC number, and `version` set to the catalog rarity. That rarity is `Energy Symbol Pattern`, `<Ball> Ball Pattern` (Poke, Friend, Love, Quick or Dusk), or `Reverse Holofoil` for the Rocket R.

- [ ] **Step 1:** Write `make-truth.mjs`. It reads `frames.jsonl`, looks up each card's id in `~/scan-capture/pkm-work/catalog.sqlite` by `set_code = 'ASC nnn/217'`, and writes `pkm-truth.json`. Check that every one of the 33 cards resolves to exactly one card id.
- [ ] **Step 2:** Add the `SCAN_PKM_UPRIGHT` hook to the photo test.
- [ ] **Step 3: Baseline run.** Run `SCAN_PKM_DIR=~/scan-capture/ah-rh-grimm SCAN_PKM_TRUTH=~/scan-capture/ah-rh-grimm/pkm-truth.json SCAN_PKM_UPRIGHT=~/scan-capture/ah-rh-grimm/upright npx vitest run --maxWorkers=2 --silent=false tests/main/scan-pkm-real.test.ts`. The `pkm-work` dir must be readable from there; symlink `~/scan-capture/ah-rh-grimm/pkm-work` to `../pkm-work`.
  - Record how many frames got the right card, how many versions were named, and how many are wrong.
  - Expected: the version is almost never named. Note the per-frame time.
- [ ] **Step 4:** Look at a dozen upright PNGs to find where the symbol sits on an ASC card, as a box on the 84x123 shrunk card. Write the box into the `ASC_SYMBOL` constant in Task 2.
- [ ] **Step 5:** Commit the test hook only: `test(scan): SCAN_PKM_UPRIGHT writes each photo's upright card`.

### Task 2: ASC templates and scores

**Files:**
- Create: `src/shared/scan/ascPattern.ts` and `src/shared/scan/ascPatterns.json`.
- Create: `scripts/scan/asc-patterns.ts`, plus an entry `'asc-patterns'` in `scripts/catalog/vite.config.ts`.
- Modify: `src/shared/scan/thresholds.ts`.
- Test: `tests/main/scan-asc-pattern.test.ts`.

**Interfaces:**
- Consumes: from `gemPattern.ts`, `shrink`, `window`, `symbolChannel` and the module's `match` (export it if needed).
- Produces:
  - `export interface AscScores { energy: number; ball: number; rocket: number }`
  - `export type AscPattern = keyof AscScores`
  - `export function ascScores(img: RgbaImage, t?: AscTemplates): AscScores` (rounded to 3 places)
  - `export function ascPattern(s: AscScores | null | undefined): AscPattern | null`
  - `export function ascWindow(img: RgbaImage): Float32Array` (for the script)
  - Thresholds `ASC_PATTERN_MIN` and `ASC_PATTERN_MARGIN` in `thresholds.ts`.

- [ ] **Step 1: Write the failing tests.**
  - On a synthetic card whose symbol window is the `energy` template itself, `ascPattern(ascScores(img))` returns `'energy'`. Do the same for `ball` and `rocket`.
  - A flat grey card returns `null`.
  - `ascPattern({ energy: 0.7, ball: 0.68, rocket: 0.1 })` returns `null`, because the margin is too small.
- [ ] **Step 2:** Run `npx vitest run --maxWorkers=2 tests/main/scan-asc-pattern.test.ts` and expect FAIL (module missing).
- [ ] **Step 3:** Implement `ascPattern.ts`. Use the same NCC with a slide as `gemScores`, with the window from Task 1 Step 4 and a slide of ±4 px.
  - `ascPattern` names the top score when it is at least `ASC_PATTERN_MIN` and beats the second by at least `ASC_PATTERN_MARGIN`; otherwise `null`.
- [ ] **Step 4:** Write `asc-patterns.ts`, modelled on `gem-patterns.ts`.
  - **Input:** `upright/*.png` plus `frames.jsonl` labels. Group the five balls as `ball`, `rocket` as `rocket` and `energy` as `energy`.
  - **Output:** a leave-one-card-out table (each card scored against templates made without its own frames), with right, wrong and none per pattern.
  - **Normals check:** score the ASC Normal catalog art too. Every Normal image of the 33 cards from the catalog's art cache must come out `null`; fetch it via `imageUrl`, like `prep-real.ts`.
  - **Writing:** `--write` writes `ascPatterns.json`.
- [ ] **Step 5:** Run the script. Pick `ASC_PATTERN_MIN` and `ASC_PATTERN_MARGIN` so the held-out frames give 0 wrong and 0 Normal art is named, with as many right as possible. The target is 90% or more of the usable frames.
  - If 0 wrong isn't reachable, try moving the window or the slide before loosening the thresholds.
  - If it still fails, stop and report the table to the owner.
- [ ] **Step 6:** Run with `--write`, then run the tests again and expect PASS.
- [ ] **Step 7:** Commit: `feat(scan): Ascended Heroes reverse pattern templates`.

### Task 3: Cues and the version pick

**Files:**
- Modify: `src/renderer/src/features/scan/vision/pokemonVersion.ts`. `VersionCues` gets `asc?: AscScores`, set by `ascScores(card)`.
  - The cost is one more NCC on a shrink already done. Reuse `gemPattern`'s shrink, so that one `shrink(card)` feeds both.
- Create: `src/renderer/src/features/scan/ascVersion.ts`.
- Modify: `src/renderer/src/features/scan/resolvePokemon.ts`, around line 535: apply `applyAscPattern` after `applyReverseCheck`, and only when not `guess`.
- Test: `tests/renderer/scan-asc-version.test.ts`.

**Interfaces:**
- Consumes: `ascPattern` from Task 2, and `reverseVersion`/`reverseChecked` from `@shared/scan/reverseHolo`.
- Produces:
  - `export function dropAscLeftover(options: ScanPrinting[]): ScanPrinting[]`. In an English ASC card's options, a `Reverse Holofoil` of a card that also has a `* Ball Pattern` is removed.
  - `export function applyAscPattern(item: ScanDraft, raw: Pick<RawSignals, 'slab' | 'artVia'> & { version?: VersionCues | null }, refs: ResolveContext['reverseRefs']): ScanDraft`

`applyAscPattern` rules, in order:
1. Return `item` unchanged when any of these hold:
   - `raw.slab` is set, or `raw.artVia === 'holder'`.
   - The item isn't English ASC.
   - After `dropAscLeftover`, the item's own card has no `Energy Symbol Pattern`, or has anything other than exactly one other pattern. The other pattern is a `* Ball Pattern` or, with no ball, `Reverse Holofoil`.
2. Its options are always replaced by the dropped list.
3. If `ascPattern(raw.version?.asc)` is `energy`, name the `Energy Symbol Pattern` row. If it is `ball` and the other pattern is a ball, or `rocket` and the other is `Reverse Holofoil`, name the other. Either way set `flag: null`. A ball or rocket score that doesn't fit the card's other pattern names nothing.
4. Otherwise, if `refs` exists, has a ref for `item.imageId`, and `reverseVersion(body, ref)` is `'Normal'`, name the `Normal` row with `flag: null`.
5. Otherwise leave the draft flagged as it was.

- [ ] **Step 1: Write the failing tests.** Use drafts built from ASC-like options; copy `tests/renderer/scan-reverse-check.test.ts`'s helpers.
  - 001 Oddish with an energy score names Energy Symbol Pattern. With a ball score it names Poke Ball Pattern. The leftover Reverse Holofoil is gone from the options.
  - 018 Tarountula (Normal, Energy, a Reverse Holofoil with a product, no ball) with a rocket score names Reverse Holofoil. With a ball score it names nothing.
  - Scores below the minimum, with no refs (phone), name nothing and stay flagged.
  - Scores below the minimum, with refs whose body reads Normal, name Normal.
  - A slab or a holder-search draft is unchanged.
  - A card with Holofoil and Cosmos Holo but no Energy Symbol Pattern is unchanged.
  - A non-ASC card (DLR) with energy-like scores is unchanged.
  - Review Focus 1: a draft whose `asc` scores come from `ascScores` on the 001 Normal art (fixture PNG checked in at 84x123, made from the public catalog art) names nothing.
- [ ] **Step 2:** Run `npx vitest run --maxWorkers=2 tests/renderer/scan-asc-version.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement `ascVersion.ts`, add the `asc` cue, and wire the step into `resolvePokemon`.
- [ ] **Step 4:** Run the new tests plus `scan-reverse-check`, `scan-gem-pattern` and `scan-gem-version-read`, and expect PASS.
- [ ] **Step 5:** Commit: `feat(scan): name an Ascended Heroes reverse by its pattern`.

### Task 4: Counting two reverses of one card

**Files:**
- Modify: `src/renderer/src/features/scan/tracker.ts`, `finishOf` (line 67).
- Test: `tests/renderer/scan-tracker.test.ts`.

**Interfaces:**
- Produces: `finishOf(item: ScanDraft): string | null`.
  - `'plain'` for Normal or Holofoil.
  - For Reverse Holofoil or any `* Pattern` rarity, the rarity itself.
  - Null under the existing conditions: a game other than pkm, a flag, a guess, or a card with no reverse or pattern option.
  - The `finishesCounted` key already takes a string.

- [ ] **Step 1: Write the failing test.** Show ASC 001 as Energy Symbol Pattern for `stableFrames`, then as Poke Ball Pattern for `finishFrames`. Expect two counts. The existing Normal-then-Reverse test must still give two.
- [ ] **Step 2:** Run `npx vitest run --maxWorkers=2 tests/renderer/scan-tracker.test.ts` and expect FAIL (one count).
- [ ] **Step 3:** Change `finishOf` as above.
- [ ] **Step 4:** Run the tracker tests and expect PASS.
- [ ] **Step 5:** Commit: `fix(scan): an Ascended Heroes card's two reverses count apart`.

### Task 5: Gates

- [ ] **Step 1: Grimmeister gate.** Rerun the Task 1 Step 3 command on the branch. Expect at least 90% of usable frames with the right version named, 0 wrong versions, and the right card no lower than the baseline.
  - Note: the templates are no longer held out here, so this run is the upper bound. The held-out figure comes from the Task 2 table. Report both.
- [ ] **Step 2: Owner gate.** Run the existing Pokémon photo gate on the owner's truth (`SCAN_PKM_DIR=~/scan-capture`, the same as CI's owner run, with `SCAN_PKM_LIVE=1 SCAN_PKM_CROP=1`). Expect the right count at or above `main`'s and no new wrong. Run `main` first in the main checkout to get its numbers.
- [ ] **Step 3:** Run the full `npx vitest run --maxWorkers=2`, `npm run typecheck:web`, `npm run typecheck:phone` and `npm run lint`. All must pass.
- [ ] **Step 4:** Note the per-card time the `asc` cue adds (the time on the Task 1 run against the Task 5 run).
- [ ] **Step 5:** Open the PR. Grep the PR text for the owner's real name first. The PR says the Grimmeister frames are private and gives the gate numbers.
