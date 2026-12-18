# Rip Battle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An optional Rip battle mode that scores each picked set's hits (by price or rarity points) and shows a live versus scoreboard at the top of the desktop scan window, plus a winner banner on the summary screen.

**Architecture:** Scoring is a pure shared module (`src/shared/battle.ts`) over a neutral row shape. The main window's ScanHub adapts its session rows to that shape, computes a `Battle` whenever `settings.battle` is on with two or more sets picked, and sends it to the scan window as a `{ kind: 'battle' }` message (JSON-diffed, re-sent on (re)open, exactly like `summary`). The scan window renders `BattleBar`, derives hit/streak/lead-change animations by diffing consecutive `Battle`s, and passes the battle to the summary overlay for the winner banner.

**Tech Stack:** Electron, React 19 + TypeScript, Tailwind, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-17-rip-battle-design.md`

## Global Constraints

- Desktop scan window only; no phone, portal or sync changes; nothing persisted (the setting is never saved, like `assumeSlab`).
- Only hits score, in both modes. Hit = rarity above the game's plain tier **or** price ≥ `settings.hitPrice`.
- Point tables are fixed and internal, values exactly as in the spec.
- The pull pop-up and `sessionSummary`'s own `hits` keep their price-only rule.
- No extra per-frame work in the scan loop; the battle is computed in the main window from rows.
- Run vitest as `npx vitest run --maxWorkers=2 <files>`. Before pushing: `npm run typecheck:web`, `npm run typecheck:node` (or the repo's node typecheck script), `npx eslint` on touched files, `npx prettier --check`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A row whose printing changes set** (user re-picks a printing in another picked set, or one outside the picked sets): its score moves to the new set or drops out; no double count. → test in Task 2.
2. **Rows removed mid-battle** lower a set's score; the window must not animate a "+" or count a streak for a decrease, and must not flash LEAD CHANGE when the crown merely goes to a tie (no crown). → test in Task 4.
3. **Fewer than two picked sets while on** (user unpicks one): no `battle` message content (null), bar hides, nothing throws. → test in Task 3.
4. **Unpriced hit in price mode** (a Special Illustration Rare with `price: null`): counts as a hit, adds $0, shows "$0.00" not "NaN". → test in Task 1.
5. **Window reopened mid-battle:** the last battle is re-sent with settings, and the first battle a fresh window receives must not trigger hit/lead animations. → tests in Task 3 (resend) and Task 4 (first message is silent).

---

### Task 1: Scoring module

**Files:**
- Create: `src/shared/battle.ts`
- Test: `tests/shared/battle.test.ts`

**Interfaces:**
- Consumes: `chaseTier(game, rarity, name)` from `src/shared/chaseRarity.ts`; `GameId` from `src/shared/games`.
- Produces:
  ```ts
  export type BattleMode = 'price' | 'rarity'
  /** One session row, reduced to what scoring needs. */
  export interface BattleRow {
    setKey: string | null        // scanSetKey of the row's chosen printing's set; null = no printing yet
    game: GameId                 // 'ygo' when the row has none
    name: string
    rarity: string | null        // the row's rarity; for Pokémon this is the version ("Poke Ball Pattern")
    printedRarity: string | null // Pokémon printed rarity ("Special Illustration Rare"); null elsewhere/unknown
    price: number | null
    quantity: number
    guess: boolean
  }
  export interface BattleSide {
    key: string; setName: string; code: string | null
    score: number; hits: number
    best: { name: string; value: number } | null  // the hit with the highest per-copy value in the mode
  }
  export interface Battle { mode: BattleMode; sides: BattleSide[]; leader: string | null }
  export function battlePoints(row: Pick<BattleRow,'game'|'name'|'rarity'|'printedRarity'>): number
  export function isBattleHit(row: BattleRow, hitPrice: number): boolean
  export function battleScore(rows: BattleRow[], sets: { key: string; setName: string }[], mode: BattleMode, hitPrice: number): Battle
  ```

- [ ] **Step 1: Write the failing tests** in `tests/shared/battle.test.ts`:

```ts
const pkm = (printedRarity: string | null, rarity = 'Holofoil', name = 'Pikachu') =>
  ({ game: 'pkm' as const, name, rarity, printedRarity })

describe('battlePoints', () => {
  it('scores Pokémon printed rarities from the table', () => {
    expect(battlePoints(pkm('Double Rare'))).toBe(5)
    expect(battlePoints(pkm('ACE SPEC Rare'))).toBe(6)
    expect(battlePoints(pkm('Shiny Rare'))).toBe(8)
    expect(battlePoints(pkm('Ultra Rare'))).toBe(10)
    expect(battlePoints(pkm('Illustration Rare'))).toBe(12)
    expect(battlePoints(pkm('Shiny Ultra Rare'))).toBe(15)
    expect(battlePoints(pkm('Hyper Rare'))).toBe(25)
    expect(battlePoints(pkm('Special Illustration Rare'))).toBe(30)
    expect(battlePoints(pkm('Black White Rare'))).toBe(40)
    expect(battlePoints(pkm('Mega Hyper Rare'))).toBe(40)
    expect(battlePoints(pkm('Super Rare'))).toBe(10)          // Chinese Ultra Rare slot
    expect(battlePoints(pkm('Some New Rare'))).toBe(5)        // unlisted non-plain
  })
  it('gives plain Pokémon nothing, patterns their own points on top', () => {
    for (const r of ['Common', 'Uncommon', 'Rare', 'Holo Rare', 'Promo', ''])
      expect(battlePoints(pkm(r))).toBe(0)
    expect(battlePoints(pkm('Common', 'Reverse Holofoil'))).toBe(0)
    expect(battlePoints(pkm('Common', 'Cosmos Holo'))).toBe(0)
    expect(battlePoints(pkm('Common', 'Set Logo Reverse Holofoil'))).toBe(0)
    expect(battlePoints(pkm('Common', 'Poke Ball Pattern'))).toBe(5)
    expect(battlePoints(pkm('Uncommon', 'Master Ball Pattern'))).toBe(15)
    expect(battlePoints(pkm('Common', 'Dusk Ball Pattern'))).toBe(5)
    expect(battlePoints(pkm('Common', 'Energy Symbol Pattern'))).toBe(5)
    expect(battlePoints(pkm('Double Rare', 'Master Ball Pattern'))).toBe(20)
  })
  it('falls back to the chase tier with no printed rarity', () => {
    expect(battlePoints(pkm(null, 'Holofoil', 'Pikachu ex'))).toBe(5)
    expect(battlePoints(pkm(null, 'Holofoil', 'Pikachu'))).toBe(0)
  })
  it('scores Yu-Gi-Oh!, Rush, Magic and One Piece', () => {
    const g = (game: GameId, rarity: string) => battlePoints({ game, name: 'X', rarity, printedRarity: null })
    expect(g('ygo', 'Rare')).toBe(0)
    expect(g('ygo', 'Super Rare')).toBe(3)
    expect(g('ygo', 'Ultra Rare')).toBe(5)
    expect(g('ygo', 'Secret Rare')).toBe(10)
    expect(g('ygo', 'Starlight Rare')).toBe(30)
    expect(g('ygo', 'Ultra Rare (Overframe)')).toBe(30)
    expect(g('rush', 'Super Rare')).toBe(3)
    expect(g('rush', 'Over Rush Rare (Special Red Version)')).toBe(30)
    expect(g('mtg', 'Uncommon (Foil)')).toBe(0)
    expect(g('mtg', 'Rare')).toBe(2)
    expect(g('mtg', 'Rare (Foil)')).toBe(4)
    expect(g('mtg', 'Mythic')).toBe(8)
    expect(g('mtg', 'Special (Foil)')).toBe(27)
    expect(g('op', 'SR')).toBe(5)
    expect(g('op', 'SEC')).toBe(20)
    expect(g('op', 'C')).toBe(0)
  })
})

describe('isBattleHit', () => {
  const row = (o: Partial<BattleRow>): BattleRow => ({ setKey: 'en|A', game: 'pkm', name: 'P', rarity: 'Holofoil',
    printedRarity: 'Holo Rare', price: 1, quantity: 1, guess: false, ...o })
  it('is a hit by rarity or by price, never a plain cheap card', () => {
    expect(isBattleHit(row({ printedRarity: 'Double Rare' }), 10)).toBe(true)
    expect(isBattleHit(row({ price: 15 }), 10)).toBe(true)
    expect(isBattleHit(row({}), 10)).toBe(false)
    expect(isBattleHit(row({ printedRarity: 'Special Illustration Rare', price: null }), 10)).toBe(true)
  })
})

describe('battleScore', () => {
  const sets = [{ key: 'en|BLK', setName: 'Black Bolt' }, { key: 'en|WHT', setName: 'White Flare' }]
  const r = (setKey: string | null, o: Partial<BattleRow> = {}): BattleRow => ({ setKey, game: 'pkm', name: 'P',
    rarity: 'Holofoil', printedRarity: 'Double Rare', price: 2, quantity: 1, guess: false, ...o })
  it('sums hits per picked set in price mode, quantity counted, others ignored', () => {
    const b = battleScore([
      r('en|BLK', { price: 3, quantity: 2 }),
      r('en|WHT', { price: 10, name: 'Big' }),
      r('en|WHT', { printedRarity: 'Common', price: 0.1 }),   // not a hit
      r('en|OTHER', { price: 99 }),                            // not a picked set
      r(null, { price: 99 }),                                  // no printing yet
      r('en|BLK', { price: 50, guess: true }),                 // best guess
      r('en|WHT', { printedRarity: 'Special Illustration Rare', price: null })
    ], sets, 'price', 10)
    expect(b.sides.map((s) => [s.key, s.score, s.hits])).toEqual([['en|BLK', 6, 2], ['en|WHT', 10, 2]])
    expect(b.leader).toBe('en|WHT')
    expect(b.sides[1].best).toEqual({ name: 'Big', value: 10 })
  })
  it('sums points in rarity mode; a price-only hit scores 0 but counts', () => {
    const b = battleScore([r('en|BLK', { printedRarity: 'Holo Rare', price: 20 }), r('en|WHT')], sets, 'rarity', 10)
    expect(b.sides.map((s) => [s.score, s.hits])).toEqual([[0, 1], [5, 1]])
  })
  it('has no leader on a tie or before any score', () => {
    expect(battleScore([], sets, 'price', 10).leader).toBeNull()
    expect(battleScore([r('en|BLK'), r('en|WHT')], sets, 'rarity', 10).leader).toBeNull()
  })
})
```

(`battleScore` sets every side's `code: null`; Task 2's adapter fills it.)

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run --maxWorkers=2 tests/shared/battle.test.ts` — Expected: FAIL, cannot resolve `@shared/battle`.

- [ ] **Step 3: Implement `src/shared/battle.ts`**

- Pokémon printed table: a `Record<string, number>` keyed lowercase (the spec's table plus `'super rare': 10`); plain set = `common, uncommon, rare, holo rare, promo, none, ''`; any other printed rarity = 5.
- Pokémon patterns from `rarity`: `/master ball pattern/i` → 15; `/\b(ball|energy symbol) pattern/i` → 5; else 0. Points = printed points + pattern points. With `printedRarity` null: `chaseTier('pkm', '', name)` (name only — `chaseTier` treats any version string like "Holofoil" as non-plain, so don't pass the version) 1 → 5, 2 → 20, plus pattern points.
- YGO/Rush: `chaseTier` 2 → 30, 1 → 10, else base rarity (text before ` (`) `super rare` → 3, `ultra rare` → 5, else 0.
- Magic: base word before ` (`: `special|bonus` → 25, `mythic` → 8, `rare` → 2, else 0; `+2` when the rarity contains `foil` and base points > 0.
- One Piece: `chaseTier` 1 → 5, 2 → 20.
- `isBattleHit`: `!guess && setKey !== null && (battlePoints(row) > 0 || (price ?? -1) >= hitPrice)`.
- `battleScore`: one side per set in given order; per counted hit add `(mode === 'price' ? price ?? 0 : points) * quantity` and `quantity` hits; `best` = hit with max per-copy value (ties: first). `leader` = unique max score > 0, else null.

- [ ] **Step 4: Run tests** — same command, Expected: PASS.

- [ ] **Step 5: Commit** — `git add src/shared/battle.ts tests/shared/battle.test.ts && git commit -m "feat(scan): rip battle scoring"`

---

### Task 2: Settings field, message type and row adapter

**Files:**
- Modify: `src/shared/scanWindow.ts` (add `battle?: BattleMode` to `ScanWindowSettings` with a doc comment "never saved"; add `| { kind: 'battle'; battle: Battle | null }` to `ToScanWindow`; add `'battle'` to `TO`)
- Create: `src/renderer/src/features/scan/window/battle.ts`
- Test: `tests/renderer/scan-battle.test.ts`

**Interfaces:**
- Consumes: Task 1's `BattleRow`, `battleScore`, `Battle`, `BattleMode`; `ScanRow` (`features/scan/session.ts`); `printingOf`, `priceOf` (`features/scan/scanLook.ts`); `scanSetKey`, `ScanSet` (`@shared/scanWindow`).
- Produces:
  ```ts
  export function battleRowOf(row: ScanRow): BattleRow
  /** null unless mode is set and at least two sets are picked. */
  export function sessionBattle(rows: ScanRow[], sets: ScanSet[], mode: BattleMode | undefined, hitPrice: number): Battle | null
  ```

- [ ] **Step 1: Write the failing tests** (`tests/renderer/scan-battle.test.ts`), building `ScanRow`s with `options` holding `{ printingId, setName, language, price, rarity, printedRarity }`:
  - `battleRowOf` takes `setKey` from the option whose `printingId === printingOf(row)` → `'en|Black Bolt'`; `null` with no printing; `printedRarity` from that option; `price` via `priceOf`; `game` defaults to `'ygo'`.
  - **Review Focus 1:** a row whose `printingId` is switched to an option in the other picked set scores for that set only; switched to an option in an unpicked set → neither.
  - `sessionBattle(rows, [oneSet], 'price', 10)` → `null`; `sessionBattle(rows, twoSets, undefined, 10)` → `null`.
  - side `code` = the set-code prefix (text before the first `-`) of the first counted row's `setCode` in that set, else `null`.

- [ ] **Step 2: Run** `npx vitest run --maxWorkers=2 tests/renderer/scan-battle.test.ts` — Expected: FAIL.

- [ ] **Step 3: Implement** the settings/message types and `window/battle.ts` (`sessionBattle` maps rows with `battleRowOf`, calls `battleScore` with `sets.map(s => ({ key: scanSetKey(s), setName: s.setName }))`, then fills each side's `code`).

- [ ] **Step 4: Run** the new test plus `tests/renderer/scan-window.test.tsx` — Expected: PASS.

- [ ] **Step 5: Commit** — `feat(scan): battle setting, message and session adapter`

---

### Task 3: Hub sends the battle; Rip battle control

**Files:**
- Modify: `src/renderer/src/features/scan/ScanHub.tsx` (~346–359: alongside `summary`)
- Create: `src/renderer/src/features/scan/BattleToggle.tsx`
- Modify: `src/renderer/src/features/scan/ScanPage.tsx:299-305` (render `<BattleToggle />` after `<AssumeSlabToggle />`)
- Test: `tests/renderer/scan-battle-hub.test.tsx` (model on `tests/renderer/scan-assume-slab.test.tsx`)

**Interfaces:**
- Consumes: `sessionBattle` (Task 2); `useScanHub().settings / setSettings`.
- Produces: the hub sends `{ kind: 'battle', battle }` whenever the JSON of `sessionBattle(session.rows, settings.sets, settings.battle, settings.hitPrice)` changes (including to `null`), and re-sends the last non-null battle inside `sendSettings` (as it does `summaryRef`). The summary message is unchanged.

- [ ] **Step 1: Write failing tests:**
  - With two sets picked, choosing **Price** in the control sends a `battle` message whose `mode` is `'price'` and `sides.length === 2`; choosing **Off** sends `battle: null`.
  - **Review Focus 3:** with battle on, unpicking a set (one set left) sends `battle: null` and nothing throws.
  - **Review Focus 5:** after a battle was sent, a `ready` from the window (which triggers `sendSettings`) re-sends the same battle.
  - The control is disabled with title `Pick two or more sets` when fewer than two sets are picked.
  - `settings.battle` is never written to localStorage (assert no storage key contains `battle`).
- [ ] **Step 2: Run** `npx vitest run --maxWorkers=2 tests/renderer/scan-battle-hub.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement.** `BattleToggle`: a `DropdownMenu` (`components/ui/dropdown-menu.tsx`) on an outline `Button` labelled `Rip battle` (`Swords` icon from lucide-react), `variant="default"` when on and showing the mode (`Rip battle: Price` / `Rip battle: Rarity`); items Off / Price / Rarity call `setSettings({ battle })`. Make sure the hub's settings persistence skips `battle` (like `assumeSlab`).
- [ ] **Step 4: Run** the new test, `tests/renderer/scan-assume-slab.test.tsx` and `tests/renderer/scan-page.test.tsx` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(scan): rip battle control and hub message`

---

### Task 4: Scoreboard in the scan window

**Files:**
- Create: `src/renderer/src/features/scan/window/BattleBar.tsx`, `src/renderer/src/features/scan/window/battleEvents.ts`
- Modify: `src/renderer/src/features/scan/window/ScanWindowApp.tsx` (hold `battle` state from the `battle` message; render `<BattleBar battle={battle} />` inside `Scanner`'s root above `PullOverlay`; pass `belowBattle={battle !== null}` to `PullOverlay`)
- Modify: `src/renderer/src/features/scan/window/PullOverlay.tsx` (`belowBattle?: boolean` shifts the desktop `Hit` down by the bar's height, e.g. `top-[9vw]` instead of `top-0`)
- Modify: `src/renderer/src/features/scan/window/` CSS or Tailwind keyframes for shake, shimmer and float (put keyframes in the window's existing stylesheet)
- Test: `tests/renderer/scan-battle-bar.test.tsx`

**Interfaces:**
- Consumes: `Battle`, `BattleSide` (Task 1).
- Produces:
  ```ts
  export interface BattleEvent { gainer: string | null; gain: number; streak: number; leadChange: boolean }
  /** prev null = first battle seen: always { gainer: null, gain: 0, streak: 0, leadChange: false }. */
  export function battleEvent(prev: Battle | null, next: Battle, prevStreak: { key: string | null; n: number }): BattleEvent
  export function BattleBar({ battle }: { battle: Battle | null }): React.JSX.Element | null
  ```
  `gainer` = the one side whose `score` or `hits` rose (null if none or more than one); `gain` = its score rise; `streak` = `prevStreak.n + 1` when `gainer === prevStreak.key`, `1` for a new gainer, unchanged when `gainer` is null; `leadChange` = `prev.leader !== null && next.leader !== null && next.leader !== prev.leader`.

- [ ] **Step 1: Write failing tests:**
  - `battleEvent`: first battle is silent (**Review Focus 5**); a rise on one side gives that gainer and gain; two rises in a row from the same side → streak 2; a different side → 1; a score **decrease** → gainer null, streak unchanged (**Review Focus 2**); leader A → null (tie) → `leadChange: false`; leader A → B → `true`.
  - `BattleBar` with 2 sides renders a `role="status"` `aria-label="Rip battle"` with a `VS` badge, both set names, `$84.20` / `$121.55` style scores in price mode (`formatUsd`), `30 pts` in rarity mode, `N hits`, and `👑` only next to the leader; `$0.00` for a zero side (**Review Focus 4**).
  - With 3 sides: no `VS` text, each slice's `style.width` is its share of the total (equal shares when total is 0).
  - With 5 sides: labels show `code` instead of `setName` when `code` is set.
  - `BattleBar` renders a `+$38.00` / `+30` float and `N HIT STREAK` (from 2) after a rerender with a gain, and `LEAD CHANGE!` on a lead change.
  - `null` battle renders nothing.
- [ ] **Step 2: Run** `npx vitest run --maxWorkers=2 tests/renderer/scan-battle-bar.test.tsx` — Expected: FAIL.
- [ ] **Step 3: Implement** per the spec's look: 2 sides = mirrored slanted bars (`skewX(-18deg)`), left bar fills right-to-left, each filled to `score / leaderScore` (full for the leader; 0 when all zero), round red VS badge between. 3+ = one slanted bar split by share, names above slices. Leader's bar/slice shimmers; the gainer's side shakes ~400 ms; float fades up over ~1.8 s; streak and LEAD CHANGE! show ~2.5 s. Fixed palette by picked order: indigo, gold, emerald, pink, cyan, orange. Stay within the top ~12% of the window; sizes in `vw` like the rest of the overlay. `motion-reduce` disables animation.
- [ ] **Step 4: Run** the new test and `tests/renderer/scan-window.test.tsx`, `tests/renderer/scan-overlay.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** — `feat(scan): rip battle scoreboard in the scan window`

---

### Task 5: Winner banner on the summary screen

**Files:**
- Modify: `src/renderer/src/features/scan/window/SummaryScreen.tsx` (`SummaryScreen` and `SummaryOverlay` take `battle?: Battle | null`)
- Modify: `src/renderer/src/features/scan/window/ScanWindowApp.tsx` (pass `battle` to `SummaryOverlay`)
- Test: `tests/renderer/scan-summary.test.tsx` (add cases)

**Interfaces:**
- Consumes: `Battle` (Task 1); the `battle` state from Task 4.

- [ ] **Step 1: Write failing tests:**
  - With a battle whose leader is White Flare, the summary shows `👑 WHITE FLARE WINS 👑` above the stats, each side's score and hits (`$312.40 · 6 hits`), and each side's best pull name with its value (`$` in price mode, `pts` in rarity mode).
  - A tie with scores > 0 shows `DRAW`; all-zero shows no banner.
  - Without a battle the summary is unchanged (existing tests still pass).
- [ ] **Step 2: Run** `npx vitest run --maxWorkers=2 tests/renderer/scan-summary.test.tsx` — Expected: FAIL on the new cases.
- [ ] **Step 3: Implement** the banner in the versus look (gold crown text, side scores either side of a small VS) between "Session summary" and the stat row.
- [ ] **Step 4: Run** the summary test and the full renderer suite `npx vitest run --maxWorkers=2 tests/renderer tests/shared` — Expected: PASS. Then `npm run typecheck:web`, the node typecheck, eslint and prettier on touched files — clean.
- [ ] **Step 5: Commit** — `feat(scan): rip battle winner on the summary screen`
