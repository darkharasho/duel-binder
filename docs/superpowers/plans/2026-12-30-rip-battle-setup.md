# Rip Battle Setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rip battles between 2–6 named sides, sorted by set or by manual swap, with editable scoring rules and a score that survives adding cards to the collection.

**Architecture:** Shared pure modules hold the setup, rules and scoring. A pure card log in the renderer (`features/scan/battle/log.ts`) records which side each card is on; `useBattle` runs it inside ScanHub, saves it per game and sends a `BattleBoard` to the scan window. The scan window only draws the board and reports side keys.

**Tech Stack:** Electron, React 19 + TypeScript, Tailwind, radix/shadcn, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-30-rip-battle-setup-design.md`

## Global Constraints

- Desktop only: no phone, portal, sync or Rip Replay changes.
- 2–6 sides. Points are whole numbers 0–999. Default rules must score exactly as today.
- The main window owns all battle state. No work per camera frame.
- The pull pop-up and `sessionSummary`'s own `hits` keep using the scan page's `hitPrice`.
- Storage keys: `scan.battle.<game>` (battle), `scan.battle.setup.<game>` (last setup), `scan.battle.presets.<game>`. Reads and writes never throw.
- The scoreboard stays within about the top 12% of the window.
- The worktree has no `node_modules`: run `npm ci` once first. Tests: `npx vitest run --maxWorkers=2 <files>`; never without the worker limit.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Don't push.

## Review Focus

1. The app starts on `ygo` before it learns the real game, and games get switched: another game's battle must not lose its cards. (Task 3)
2. An Add where some rows fail, or only part of a row's quantity goes: nothing is lost or counted twice. (Tasks 2, 3)
3. Damaged or older saved setups and battles: fall back to defaults, never a blank Scan page. (Tasks 1, 3)
4. Typing `2` in a quantity, search or points box must not swap sides. (Task 4)
5. Blank, negative, decimal or huge numbers typed as points or hit price: revert to the last good value. (Task 4)

---

### Task 1: Rules and setup

**Files:**
- Create: `src/shared/battleSetup.ts`
- Modify: `src/shared/battle.ts`
- Test: `tests/shared/battleSetup.test.ts`; `tests/shared/battle.test.ts` must keep passing unchanged

**Interfaces — Produces:**

```ts
// battle.ts: the rarity rows a card falls in, never empty: ['plain'], ['double-rare'], ['plain','master-ball']
export function rarityKeys(row: Pick<BattleRow, 'game'|'name'|'rarity'|'printedRarity'> & Partial<Pick<BattleRow,'setKey'>>): string[]

// battleSetup.ts
export interface RarityRow { key: string; label: string; points: number; hit: boolean; bonus?: true } // bonus: points only, no tick
export const RARITY_ROWS: Record<GameId, RarityRow[]>
export type RarityRules = Record<string, { hit: boolean; points: number }>
export interface BattleRules {
  score: 'price' | 'points'; count: 'hits' | 'all'
  byPrice: boolean; hitPrice: number; byRarity: boolean; rarities: RarityRules
}
export interface SideSetup { id: string; name: string; sets: ScanSet[] }
export interface BattleSetup { assign: 'set' | 'manual'; sides: SideSetup[]; rules: BattleRules }
export const MAX_SIDES = 6
export function defaultRules(game: GameId, hitPrice: number): BattleRules      // price, hits, both hit rules on
export function sidesFromSets(sets: ScanSet[]): SideSetup[]                    // first six, name ''
export function splitABox(game: GameId, hitPrice: number): BattleSetup
export function fitToSets(setup: BattleSetup, picked: ScanSet[]): BattleSetup
export function sideName(side: SideSetup, index: number): string
export function setupError(setup: BattleSetup): string | null
export function parseSetup(v: unknown, game: GameId): BattleSetup | null
export function rowPoints(row: BattleRow, rules: BattleRules): number          // sum over rarityKeys
export function countsInBattle(row: BattleRow, rules: BattleRules): boolean
```

Rows, as key / label / default points. All are ticked except `plain`, which is 0 and unticked, labelled "Common and other plain rarities", and first in every game.

| Game | Rows |
|---|---|
| pkm | `double-rare` Double Rare 5 · `ace-spec` ACE SPEC Rare 6 · `shiny-rare` Shiny Rare 8 · `ultra-rare` Ultra Rare 10 (also Chinese Super Rare) · `illustration-rare` Illustration Rare 12 · `shiny-ultra` Shiny Ultra Rare 15 · `hyper-rare` Hyper Rare 25 · `sir` Special Illustration Rare 30 · `black-white` Black White Rare 40 · `mega-hyper` Mega Hyper Rare 40 · `classic` Classic Collection 5 · `other` Any other rarity 5 · `named-ex` ex and similar (no rarity printed) 5 · `master-ball` Master Ball pattern 15 · `other-pattern` Other ball and energy patterns 5 |
| ygo | `super` Super Rare 3 · `ultra` Ultra Rare 5 · `tier-1` Secret, Ultimate and similar 10 · `tier-2` Starlight, Quarter Century, overframe and similar 30 |
| rush | `super` Super Rare 3 · `ultra` Ultra Rare 5 · `tier-1` Secret Rare 10 · `tier-2` Over Rush and Gold Rush 30 |
| mtg | `rare` Rare 2 · `mythic` Mythic 8 · `special` Special and Bonus 25 · `foil` Foil bonus 2 (bonus row) |
| op | `tier-1` SR and parallels 5 · `tier-2` SEC, SP and manga 20 |

- [ ] **Step 1: Write the failing tests**
  - `rarityKeys`: Common + Master Ball Pattern → `['plain','master-ball']`; Double Rare + Master Ball Pattern → `['double-rare','master-ball']`; Ascended Heroes Poke Ball Pattern → `['plain']`; null printed rarity named "Pikachu ex" → `['named-ex']`; null printed in "30th Classic Collection" → `['classic']`; Magic `Rare (Foil)` → `['rare','foil']`; Magic `Uncommon (Foil)` → `['plain']`.
  - Defaults match today: for every case already in `battle.test.ts`, `rowPoints(row, defaultRules(game, 10)) === battlePoints(row)`, and `countsInBattle` equals `isBattleHit(row, 10)`.
  - Only `sir` ticked and `byPrice: false`: a Master Ball common doesn't count, an SIR does.
  - `count: 'all'`: a $0.10 Common counts; a guess, or `setKey: null`, never does.
  - `byPrice` alone: $10.00 counts at a $10 hit price, $9.99 doesn't, a null price doesn't.
  - `sideName`: typed name wins; blank with two sets → `'30th Celebration + Classic Collection'`; blank with none → `'Side 2'` at index 1.
  - `fitToSets`: a by-set setup drops sets no longer picked and sides that empties; with fewer than two sides left it returns `sidesFromSets(picked)`. A manual setup is returned unchanged.
  - `setupError`: under two sides → `'A battle needs at least two sides.'`; by set with an empty side → `'Give every side at least one set.'`; hits only with both hit rules off → `'Pick at least one way to score a hit.'`; otherwise null (a manual setup needs no sets).
  - `parseSetup`: round-trips through JSON; `null`, `'x'`, `{}` and a setup with 7 sides → null; a missing rarity row gets its default and an unknown one is dropped; points of `-1`, `2.5`, `1000` or `'5'` get the row's default; a set listed on two sides stays on the first.
- [ ] **Step 2:** Run `npx vitest run --maxWorkers=2 tests/shared/battleSetup.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Refactor `battlePoints` to sum default points over `rarityKeys`, so there is one classifier. Type-only imports between `battleSetup.ts` and `scanWindow.ts`. `splitABox` is manual, price, hits only, sides "Left half" and "Right half". Side ids are `'s1'`…`'s6'`, a new side taking the lowest free one.
- [ ] **Step 4:** Run both shared battle tests. Expected: PASS.
- [ ] **Step 5:** Commit `feat(scan): rip battle rules and setup`.

---

### Task 2: The card log and scoring

**Files:**
- Create: `src/renderer/src/features/scan/battle/log.ts`
- Modify: `src/shared/battle.ts` (add the board types)
- Test: `tests/renderer/scan-battle-log.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:

```ts
// shared/battle.ts: what the scan window draws. Replaces Battle in Task 3.
export interface BoardSide { key: string; name: string; score: number; hits: number; best: { name: string; value: number } | null }
export interface BattleBoard {
  score: 'price' | 'points'; count: 'hits' | 'all'
  sides: BoardSide[]
  leader: string | null
  active: string | null                          // manual only
  chase: { key: string; need: number } | null    // manual only, while the active side trails
  over: boolean
  rev: number                                    // changes when the streamer, not a pull, changed the score
}

// log.ts
export interface LogRow { key: string; at: number; row: BattleRow }
export interface BattleEntry extends LogRow {
  id: string              // the row's key; saved copies get `${key}+${n}`
  side: string | null     // given side; null = by its set
  out: boolean
  saved: boolean          // no longer follows the list
  accepted: boolean       // a saved guess the streamer counted
}
export interface BattleState {
  game: GameId; setup: BattleSetup; over: boolean; active: string
  entries: BattleEntry[]; past: string[]; rev: number
}
export function startBattle(game: GameId, setup: BattleSetup, rows: LogRow[], prev: BattleState | null, fresh: boolean): BattleState
export function pullCard(s: BattleState, row: LogRow): BattleState
export function syncRows(s: BattleState, rows: LogRow[]): BattleState      // returns s itself when nothing changed
export function bankCopies(s: BattleState, key: string, copies: number): BattleState
export function bankAll(s: BattleState): BattleState
export function moveCard(s: BattleState, card: LogRow, id: string, to: string | null): BattleState          // null = leave out
export function moveFrom(s: BattleState, card: LogRow, id: string, to: string, rows: LogRow[]): BattleState
export function swapTo(s: BattleState, side: string): BattleState
export function editBattle(s: BattleState, rules: BattleRules, names: Record<string, string>): BattleState
export function endBattle(s: BattleState): BattleState
export function sideOf(s: BattleState, e: BattleEntry): string | null
export function isCounted(s: BattleState, e: BattleEntry): boolean
export function boardOf(s: BattleState): BattleBoard
export function parseBattle(v: unknown, game: GameId): BattleState | null
```

- [ ] **Step 1: Write the failing tests**, one per line:
  - Manual: pulls go to the active side; after `swapTo('s2')` new pulls go to s2 and old ones stay. Two copies of the same set land on different sides.
  - Manual start with rows on the list scores 0. By-set start counts them; a second by-set start with `prev` skips rows `prev` had; `fresh: true` skips every row.
  - By set: `syncRows` with a row's set changed moves its score; a set on no side scores nowhere; two sets on one side add up.
  - `syncRows` follows price and quantity, drops missing live rows, keeps saved ones, and returns the same object when nothing changed.
  - `bankCopies(s, key, 1)` on a row of 3, then `syncRows` with quantity 2: score unchanged. Banking all copies, then syncing without the row: score unchanged.
  - A guess scores nothing live or banked; `moveCard` on the banked one makes it count.
  - `moveCard` to a side beats the set; to null leaves the card out; on a row with no entry it adds one. Each bumps `rev`; `pullCard`, `syncRows`, `bankCopies` and `swapTo` don't.
  - `moveFrom` moves that card and every later one by `at` (ties by log order), saved ones and list rows with no entry included, cards left out by hand excluded, and makes `to` active.
  - `editBattle` re-scores saved and live cards; unknown side ids are ignored.
  - Over: `pullCard` and `swapTo` do nothing; moves, `syncRows` and `bankCopies` still work; `bankAll` then `syncRows(s, [])` keeps the result.
  - `boardOf`: 0.1 + 0.2 against 0.3 is a tie (`leader: null`), scores rounded to cents; quantity multiplies; `best` is per copy.
  - Chase: 142 v 61 with s2 active → `{ key: 's2', need: 81.01 }`; points 30 v 12 → need 19; null when tied, leading, by set, over, or nobody has scored.
  - `parseBattle` round-trips; damaged input or another game's state → null.
- [ ] **Step 2:** Run it. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** as pure functions. `past` holds the row keys earlier battles had. `active` starts as the first side.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit `feat(scan): rip battle card log`.

---

### Task 3: Run it in the hub

**Files:**
- Create: `src/renderer/src/features/scan/battle/useBattle.ts`, `src/renderer/src/features/scan/battle/store.ts`
- Modify: `ScanHub.tsx`, `ScanPage.tsx` (drop the toggle), `window/battle.ts` (keep only `battleRowOf`), `window/battleEvents.ts`, `window/BattleBar.tsx`, `window/SummaryScreen.tsx`, `window/ScanWindowApp.tsx` (all under `src/renderer/src/features/scan/`); `src/shared/scanWindow.ts`; `src/shared/battle.ts`
- Delete: `src/renderer/src/features/scan/BattleToggle.tsx`
- Test: rewrite `tests/renderer/scan-battle-hub.test.tsx`; update `scan-battle.test.ts`, `scan-battle-bar.test.tsx`, `scan-summary.test.tsx`, `scan-window.test.tsx`

**Interfaces:**
- Consumes: Tasks 1–2; `session.onSaved`, `session.clear`, `session.takeOne`.
- Produces:

```ts
// store.ts
export interface BattlePreset { name: string; setup: BattleSetup }
export function readBattle(game: GameId): BattleState | null
export function writeBattle(game: GameId, s: BattleState | null): void
export function readSetup(game: GameId): BattleSetup | null
export function writeSetup(game: GameId, s: BattleSetup): void
export function readPresets(game: GameId): BattlePreset[]
export function writePresets(game: GameId, p: BattlePreset[]): void

// useBattle.ts, exposed as hub.battle
export interface HubBattle {
  state: BattleState | null
  board: BattleBoard | null
  start(setup: BattleSetup): void           // also writeSetup
  restart(): void                           // same setup, from zero
  end(): void
  swap(side: string): void
  edit(rules: BattleRules, names: Record<string, string>): void   // also writeSetup
  move(key: string, id: string, to: string | null): void
  moveFrom(key: string, id: string, to: string): void
}

// scanWindow.ts
// ToScanWindow:   { kind: 'battle'; battle: BattleBoard | null }
// FromScanWindow: { kind: 'side'; index: number }   // 0-based; add 'side' to FROM
```

- [ ] **Step 1: Write the failing hub tests** (reuse the file's `renderHub`; send drafts through its message listener):
  - Starting a manual battle sends a board; a draft scores on side 1; after `{ kind: 'side', index: 1 }` the next draft scores on side 2. An index with no side is ignored, and a `side` message is never taken as a draft.
  - A pull and a swap in the same tick keep their order.
  - Correcting a row's printing, and removing a row, change the sent score.
  - Add to collection leaves the score unchanged. With one of two adds failing, the score is still unchanged, and removing the failed row takes off only its part.
  - `takeOne` (added as graded) leaves the score unchanged.
  - Clear zeroes a running battle and leaves an ended one's result.
  - The board is sent again on `ready`, and is null while another game shows; switching back restores the same score.
  - Unmounting and remounting with a Pokémon battle saved, while `api.games.active()` is still pending (hub on `ygo`), keeps every entry.
  - A damaged `scan.battle.pkm` value: the hub mounts with no battle.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Battle state sits in a ref plus state, updated synchronously, one per game, and `syncRows` only ever sees rows of its own game.
  - `count()` calls `pullCard` straight after `add`. The `onSaved` listener calls `bankCopies`. The hub wraps `takeOne` (bank 1 first) and `clear` (`bankAll` first when over).
  - Remove `settings.battle`, `BattleMode`, `Battle`, `battleScore`, `isBattleHit` and `sessionBattle`; port their still-relevant tests to the new functions.
  - `battleEvent` celebrates only when `rev` is unchanged, exactly one side's hits rose and none fell; with `count: 'all'` the gain must also be above 0. A changed `rev` keeps the streak.
  - The bar and summary read `name` in place of `setName`/`code`. `ScanWindowApp` gives the bar and `belowBattle` null when `over`, and the summary the board either way.
- [ ] **Step 4:** Run `npx vitest run --maxWorkers=2 tests/renderer/scan-*.test.ts*  tests/shared/battle*.test.ts`, `npm run typecheck:web` and `npm run typecheck:phone`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(scan): rip battle keeps its score through Add`.

---

### Task 4: Setup dialog and controls

**Files:**
- Create in `src/renderer/src/features/scan/battle/`: `BattleSetupDialog.tsx`, `RarityTable.tsx`, `BattleControls.tsx`, `sideColors.ts` (the palette, moved from `BattleBar.tsx`), `useSideKeys.ts`
- Modify: `src/renderer/src/features/scan/ScanPage.tsx`
- Test: `tests/renderer/scan-battle-setup.test.tsx`

**Interfaces:**
- Consumes: `hub.battle`, `hub.settings`, `hub.setSettings`, `store.ts`, Task 1.
- Produces: `BattleControls(): JSX.Element` (toolbar button, side buttons, End, New); `BattleSetupDialog({ open, onOpenChange })`; `useSideKeys(count: number, onPick: (index: number) => void): void`; `SIDE_COLORS: string[]`.

- [ ] **Step 1: Write the failing tests**
  - "Rip battle" is enabled with no sets picked. Choosing the "Split a box" preset and Start gives a running manual battle with Left half and Right half.
  - By set opens with one side per picked set. Assigning a set to another side moves it. A side left empty shows `Give every side at least one set.` and disables Start. "+ side" disappears at six, and sides can be removed down to two.
  - Points `''`, `-1`, `2.5` and `1000` revert on blur to the last good value; so does a blank or negative hit price. Reset restores the game's default points and ticks.
  - Saving, loading and deleting a preset works; saving under an existing name replaces it; loading a by-set preset sets `settings.sets` to its sets. "Split a box" can't be deleted.
  - Reopening after a battle shows the last setup, passed through `fitToSets`.
  - While running: Assign and add/remove side are disabled, and the button reads "Save changes", which applies rules and names only when pressed.
  - Side buttons show only for a running manual battle, with `aria-pressed` on the active one. Keys `1`/`2` swap; they do nothing in an input, with a dialog or menu open, with Ctrl/Alt/Meta held, on repeat, or past the last side.
  - End battle hides the side buttons. New battle asks "Start again from zero?" only when a side has a score.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement** with the existing `ui/` components, laid out as the spec's sketch. The rarity table sits in a scroll area so Start is always visible. A `bonus` row has no tick. The hit price starts at `settings.hitPrice`. `BattleControls` goes where `BattleToggle` was, with the side buttons on their own line under the toolbar.
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5:** Commit `feat(scan): rip battle setup dialog and side buttons`.

---

### Task 5: Moving cards

**Files:**
- Create in `src/renderer/src/features/scan/battle/`: `BattleCardMenu.tsx`, `BattleCards.tsx`
- Modify: `ScanRowItem.tsx`, `SessionList.tsx`, `battle/BattleSetupDialog.tsx`
- Test: `tests/renderer/scan-battle-cards.test.tsx`

**Interfaces:**
- Consumes: `hub.battle.state/move/moveFrom`, `sideOf`, `isCounted`, `sideName`, `SIDE_COLORS`.
- Produces: `BattleCardMenu({ cardName, side, sides, manual, onMove, onMoveFrom })`, where `side: string | null` and `sides: { id: string; name: string }[]`; `BattleCards(): JSX.Element | null`.

- [ ] **Step 1: Write the failing tests**
  - With a battle on, or ended with its result kept, each list row has a button named `Battle side for <card>` showing its side, or "No side". With no battle there is none.
  - The menu offers `Move to <side>` for the other sides, `Move this and everything after it to <side>` in manual battles only, and `Leave out of battle`. Each changes the board as Task 2 defines.
  - Battle cards groups cards by side with each one's score, includes cards already added, and puts an added guess under "Not counted"; moving that guess to a side counts it. Left-out cards are listed under "Left out".
  - The Clear dialog adds `They also leave the rip battle's score.` while a battle is running, and not otherwise.
  - A pull re-renders only its own row: keep the `ScanRowItem` memo working by passing stable callbacks and plain values.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement.** Battle cards is a second tab in the dialog, shown once a battle exists.
- [ ] **Step 4:** Run it with the existing `tests/renderer/scan-*.test.tsx`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(scan): move cards between rip battle sides`.

---

### Task 6: Scoreboard and summary

**Files:**
- Modify in `src/renderer/src/features/scan/window/`: `BattleBar.tsx`, `ScanWindowApp.tsx`, `PullOverlay.tsx`, `SummaryScreen.tsx`; `src/renderer/src/index.css`
- Test: `tests/renderer/scan-battle-bar.test.tsx`, `scan-summary.test.tsx`, `scan-window.test.tsx`

**Interfaces:**
- Consumes: `BattleBoard`, `useSideKeys`, `SIDE_COLORS`, the `side` message.

- [ ] **Step 1: Write the failing tests**
  - Three sides: three bars and two "VS"; widths against the leader (10/30/0 → about 33%, 100%, 0%); all empty before any score. Six sides: six names and five "VS". The split-bar tests go.
  - The active side shows "RIPPING NOW"; a by-set board shows it nowhere. A changed `active` flashes that side's name (`data-testid="swap-flash"`); the first board seen doesn't.
  - Chase: `RIGHT HALF NEEDS $81.01 TO WIN`, and `RIGHT HALF NEEDS 19 PTS TO WIN` with points; gone when `chase` is null.
  - With `count: 'all'`: "7 cards" and "2 IN A ROW" instead of "7 hits" and "2 HIT STREAK".
  - A changed `rev` shows no float, shake or lead change.
  - Pressing `2` in the scan window sends `{ kind: 'side', index: 1 }` in a manual battle and nothing in a by-set, ended or missing one.
  - Summary: an ended battle's banner shows by side name. With no cards on the list and a scored battle, the banner shows and "No cards yet" doesn't; with nothing scored, "No cards yet" shows.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.** One bar component serves all side counts. Two sides stay mirrored. Animations respect `motion-reduce`. The chase line takes the lead-change badge's place, which wins while both would show. Move `PullOverlay`'s `belowBattle` offset down if the chase line would touch it.
- [ ] **Step 4:** Run them. Expected: PASS.
- [ ] **Step 5:** Commit `feat(scan): rip battle versus board for up to six sides`.

---

### Task 7: Check it in the app

- [ ] **Step 1:** Run `npm run typecheck:web`, `npm run typecheck:phone`, `npx eslint` and `npx prettier --check` on the changed files, and every `tests/renderer/scan-*` and `tests/shared/battle*` test. Expected: clean. (`typecheck:node` can stop at resvg locally; report it, don't work around it.)
- [ ] **Step 2:** Run the app with a throwaway profile. With hand-added cards, play the box battle: Split a box, two hits, press `2`, one hit, Add to collection, one more hit, End, Show summary. Screenshot the scan window at 1920×1080 with 2, 3 and 6 sides and long set names. Expected: scores match the list, the scoreboard is within the top 12%, nothing overlaps, and the pull pop-up clears the chase line.
- [ ] **Step 3:** Fix what that shows, re-run Step 1, and commit.
