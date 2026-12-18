# Rip battle — design

2026-12-17 · darkharasho

## Why

A bit for the owner's own stream: rip two (or more) sets against each other — Black Bolt vs White
Flare — and let viewers watch which set is paying out better, live, at the top of the scan window.
It's entertainment, so it should feel like a match: visible, a little loud, never wrong.

## Goals

- An optional **Rip battle** toggle for a live scan session, off by default.
- With it on and **two or more sets picked**, the stream (scan) window shows a scoreboard at the
  top that stays up the whole session, one competitor per picked set.
- The streamer picks what decides it: **Price** or **Rarity points**.
- Only **hits** score, in both modes.
- The summary screen announces the winner.

## Non-goals

- Fairness corrections. It's a running total; uneven pack counts skew it and that's the
  streamer's business (owner's words). No per-pack or per-card averages, no "next pack" button.
- Editable point values. The table is internal and fixed.
- Phone. The phone stream picks a single set; the battle is desktop scan window only.
- Saving battles, history, sharing results, or putting the battle in Rip Replay.
- Any sync or portal change.

## Anti-goals

- A score on stream that disagrees with the scan list. If a card is corrected or removed in the
  main window, the scoreboard follows. This is why the score is worked out in the main window.
- Getting in the way of scanning: no extra per-frame work, no slower adds.

## How it works today (what this builds on)

- The scan window (`src/renderer/src/features/scan/window/ScanWindowApp.tsx`) draws the camera,
  the per-pull pop-up (`PullOverlay.tsx`; hits show at the top for ~8 s) and the summary overlay.
  Nothing stays on screen.
- The main window's `ScanHub.tsx` holds the session's rows (`ScanRow`, `session.ts`) and already
  works out the summary from them (`window/summary.ts` `sessionSummary`) and sends it to the scan
  window as `{ kind: 'summary' }` (`ScanHub.tsx` ~346–359), re-sent with settings when the window
  (re)opens. Removing or correcting a row recomputes it.
- Picked sets: `ScanWindowSettings.sets: ScanSet[]` (`src/shared/scanWindow.ts`), saved per game.
  A row doesn't store which picked set it matched; it's found from the row's chosen printing
  (`options.find(o => o.printingId === row.printingId)` → `setName` + `language`, matched by
  `scanSetKey`).
- Rarity knowledge: `chaseTier(game, rarity, name)` in `src/shared/chaseRarity.ts` (0/1/2, every
  game); Pokémon reverse patterns come through as the rarity string (`Poke Ball Pattern`,
  `Master Ball Pattern`, …), see `src/shared/scan/gemPattern.ts`, `isReverseFinish`.
- Session toggles that are never saved (`assumeSlab`, `finishLock`) are the model for the battle
  switch.

## Approaches considered

1. **Main window keeps score (chosen).** ScanHub works out the battle from the session rows, like
   the summary, and sends it to the scan window. Corrections, removals and printing picks made in
   the main window show on stream; reopening the window keeps the score; the summary's winner uses
   the same numbers. Costs: touches both windows and the window message type.
2. Scan window counts its own pulls. Less code, one place, but blind to fixes made in the main
   window and starts from zero if the window is reopened mid-battle. Rejected: a wrong score on
   stream is the thing most likely to annoy.

Either way the hit rules and points live in one shared module.

## Design

### Switch and mode

- A **Rip battle** control in the Scan page's right-side cluster (beside `AssumeSlabToggle`):
  off / Price / Rarity. Stored as `battle?: 'price' | 'rarity'` on `ScanWindowSettings` (absent
  = off). Never saved; every session starts off, like `assumeSlab`.
- The control is disabled, with a short tooltip ("Pick two or more sets"), when fewer than two
  sets are picked. If the sets drop below two while on, the scoreboard hides (the mode stays).

### Who competes and what counts

- Competitors = the picked sets, in picked order.
- Rows counted = the current session's rows whose chosen printing's set (`setName` + `language`)
  is one of the picked sets. Rows from other sets, best guesses (`guess`), and rows still waiting
  on a printing pick (no printing) don't count until resolved. Quantity counts (2 copies = twice).
- Turning the battle on mid-session counts what's already in the session (it's computed from the
  rows), so "New session" is how a streamer starts a fresh battle.

### What's a hit (both modes)

A counted row is a hit when **either**:

- its rarity is above its game's plain tier, **or**
- its price (`priceOf(row)`, the list's own) is at or above the session's `hitPrice`.

Plain tier:

- **Pokémon:** Common, Uncommon, Rare, Holo Rare, plain Reverse Holo (and Promo/None/empty).
  Poké Ball and Master Ball pattern reverses, and every rarity above Holo Rare, are hits.
- **Yu-Gi-Oh!, Rush Duel, Magic:** below their battle table's first entry (below Super Rare;
  below Rare for Magic). Owner confirmed Super Rare and Ultra Rare are hits.
- **One Piece:** `chaseTier(...) === 0`.

### Scores

- **Price mode:** each set's score = sum of `price × quantity` over its hits. A hit with no price
  adds $0 but still counts as a hit.
- **Rarity mode:** each set's score = sum of `points × quantity` over its hits. A hit only by
  price (a $15 plain holo) counts as a hit and scores 0 points.
- Each competitor also shows its hit count.

Pokémon points (fixed, internal; matched on the rarity string, case-insensitive):

| Rarity | Pts |
|---|---|
| Poké Ball pattern | 5 |
| Double Rare | 5 |
| ACE SPEC Rare | 6 |
| Shiny Rare | 8 |
| Ultra Rare | 10 |
| Illustration Rare | 12 |
| Master Ball pattern | 15 |
| Shiny Ultra Rare | 15 |
| Hyper Rare | 25 |
| Special Illustration Rare | 30 |
| Black White Rare | 40 |
| Mega Hyper Rare | 40 |
| any other non-plain rarity | 5 |

Other games (fixed, internal; matched on the base rarity before any "(… Version)" / "(Foil)"):

| Game | Rarity | Pts |
|---|---|---|
| Yu-Gi-Oh! | Super Rare | 3 |
| Yu-Gi-Oh! | Ultra Rare | 5 |
| Yu-Gi-Oh! | chase tier 1 (Secret, Ultimate, …) | 10 |
| Yu-Gi-Oh! | chase tier 2 (Starlight, QCSR, overframe, …) | 30 |
| Rush Duel | Super Rare | 3 |
| Rush Duel | Ultra Rare | 5 |
| Rush Duel | chase tier 1 / 2 | 10 / 30 |
| Magic | Rare | 2 |
| Magic | Mythic (chase tier 1) | 8 |
| Magic | Special / Bonus (chase tier 2) | 25 |
| Magic | a foil adds | +2 |
| One Piece | chase tier 1 / 2 | 5 / 20 |

Builder may nudge individual values; keep the order.

Pokémon details (builder's calls, made in design):

- A Pokémon row has two rarity fields: `printedRarity` (Double Rare, SIR, …) and `rarity`, which
  holds the version (Normal, Holofoil, Reverse Holofoil, Poke Ball Pattern, …); see
  `replay/pulls.ts` `rarityOf`. Score the printed rarity from the table; add the pattern's points
  when the version is a named pattern. A row is a hit if either is.
- Patterns: Master Ball = 15; every other named ball pattern (Poké, Dusk, Quick, Friend, Love, …)
  and Energy Symbol Pattern = 5. Cosmos Holo, Set Logo (reverse) holo and stamped promo versions
  are plain.
- Japanese sets list ball-pattern reverses only as "Reverse Holofoil", so a Japanese Master Ball
  reverse scores as plain (it can still be a hit by price). Accepted; no workaround.
- No printed rarity (many Japanese / Simplified Chinese printings): fall back to `chaseTier` on the
  version and name (tier 1 = 5, tier 2 = 20), so an ex or an SAR-like card still scores.
- Chinese "Super Rare" is treated as Ultra Rare (10).

Streak: counts consecutive hits from the same set; non-hit pulls in between don't break it, a hit
from another set does.

The pull pop-up and the summary's own hit count keep their price-only rule; only the scoreboard
and the summary's winner banner use the battle's hit rule.

### Scoreboard look (approved in mockups)

Fighting-game "versus" style over the top of the stream window.

- **Two sets:** mirrored, slanted bars either side of a round **VS** badge. Each bar fills against
  the leader's score (leader full). Each side: set name, score ($ or pts), hit count. The leader's
  bar shimmers and wears a 👑.
- **Three or more sets:** one shared slanted bar split into each set's share of the total, names
  above their slices (no VS badge). Before any score, slices are equal. Leader's slice shimmers and
  wears the 👑. From five sets, names shorten to set codes.
- **On a hit:** that set's side/slice shakes and flashes, and a "+$38" / "+30" floats up.
- **Streak:** back-to-back hits from the same set show "N HIT STREAK" (from 2).
- **Lead change:** "LEAD CHANGE!" flashes when the crown moves to another set (not on the first
  score).
- A tie has no crown.
- Each set gets a fixed colour from a small palette, by picked order.
- The scoreboard sits above the hit pop-up, which moves down to make room while the battle shows.

### Summary screen

With the battle on, the summary overlay opens with a winner banner: "👑 WHITE FLARE WINS 👑", then
each set's score and hits, then each set's best pull (top price in price mode, top points in
rarity mode). A tie says "DRAW".

### Data flow

- New shared module `src/shared/battle.ts`: `isBattleHit(row, hitPrice)`, `battlePoints(game,
  rarity)`, and `battleScore(rows, sets, mode, hitPrice) → Battle`.
- `Battle` = `{ mode, sets: { key, setName, setCode?, score, hits, best? }[], leader: key | null,
  last?: { key, gain, streak } }`. `last` describes the most recent counted hit (by `addedAt`) so
  the window can animate it; the window compares against the previous `Battle` to detect a lead
  change.
- ScanHub computes it from `session.rows` when `settings.battle` is on and ≥2 sets are picked,
  and sends `{ kind: 'battle', battle: Battle | null }` the same way as the summary (JSON-diffed,
  re-sent with settings when the window reopens). The summary carries the battle result for the
  winner banner.
- Scan window: a `BattleBar` component under `window/` renders it; animations are CSS.

## Left to the builder

- Exact palette, animation timings, and sizes (keep it readable at stream resolution, and within
  the top ~12% of the window).
- Whether the summary's winner data rides on `ScanSummary` or on the `Battle` message.
- Test coverage: unit tests for hit rules, points (incl. ball patterns) and scoring; render tests
  for the 2-set and 3+-set bars and the winner banner.
