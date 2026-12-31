# Rip battle setup: sides, manual swap and rules — design

2026-12-30 · darkharasho · builds on `2026-12-17-rip-battle-design.md`, and replaces it where they differ

## Why

The owner loves the rip battle on their stream and wants to run more kinds of them. The main one:
**one half of a booster box against the other**, ripping one whole half and then the other. Today
that's impossible: a side is a picked set, and both halves are the same set. They also want proper
X vs Y vs Z, sides made of several sets (30th + Classic Collection vs another), and their own rules
for what counts and what it's worth.

## Goals

- A battle has 2–6 named sides. A side can be a group of sets, or just a name ("Left half").
- **Manual swap**: the streamer says which side is ripping, and each new card goes to it.
- Settings for the score (price or points), what counts (hits only or every card), what a hit is,
  and how many points each rarity gives.
- A versus look for three or more sides.
- The score survives adding cards to the collection.

## Non-goals

- Auto-swap after N cards, and pack counting. The owner rips a whole half at a time and swaps once.
- Evening out unequal pack counts.
- Phone, battle history, sharing, Rip Replay, sync or portal changes.

## Anti-goals

- A wrong score on stream. Corrections and removals on the scan list still reach the scoreboard,
  and a card on the wrong side can always be moved.
- Slowing the scanner: no per-frame work, no slower adds.

## Approaches

1. **Tag rows on the scan list.** Smallest, but the score is worked out from unsaved rows, so
   pressing Add mid-battle clears it (true today).
2. **The battle keeps its own card log (chosen).** Rows still on the list stay live; cards added to
   the collection stay in the log. More work, but it suits a long stream.
3. **Record swap times** and work each side out from when a card was added. Easy to fix a late
   swap, awkward to move one card. Rejected.

The owner chose manual swap (over sets deciding, with fix-ups), and gave the box-halves case after
seeing these; the assistant said it would go with 2 and they didn't object.

## Today

- `src/shared/battle.ts`: hit rules, fixed points, `battleScore(rows, sets, mode, hitPrice)`.
- `src/renderer/src/features/scan/window/battle.ts`: turns session rows into battle rows.
- `ScanHub.tsx`: recomputes on every change and sends `{ kind: 'battle' }` to the scan window.
- `BattleToggle.tsx`: the Off / Price / Rarity menu. `window/BattleBar.tsx`: the scoreboard, two
  mirrored bars or one split bar for 3+. `window/SummaryScreen.tsx`: the winner banner.
- `session.ts`: the list, saved in localStorage. `commit()` removes rows as they are added and
  reports each through `onSaved(key, quantity)`; `takeOne` removes a copy added as graded.

## Design

### Setup window

The toolbar menu becomes a **Rip battle** button that opens a setup dialog. It's always enabled.

```
Preset  [Split a box v]                       [Save preset]
Sides   [Left half]  vs  [Right half]  [+ side]
Assign  ( ) By set   (•) Manual swap
Score   (•) Price    ( ) Points
Count   (•) Hits only   ( ) Every card
Hits    [x] $10 or more   [x] By rarity
Rarity              Hit   Points
  Double Rare       [x]   [ 5]
  Illustration Rare [x]   [12]   ...        [Reset]
                                      [Start battle]
```

- **By set**: each side holds one or more of the scan page's picked sets, and a set is on one side
  at most. The default is one side per picked set, named after it. A side with no sets blocks Start,
  with a line saying why. A picked set on no side doesn't score.
- **Manual swap**: sides are only names. Picked sets don't matter; one or none is fine.
- **Built-in preset "Split a box"**: Left half, Right half, manual, price, hits only.
- The last setup used is remembered per game, so the dialog opens with your rules and points.
- Saved presets hold the whole setup, per game. Loading one that uses sets also picks those sets on
  the scan page. Presets can be deleted.
- Rules can be edited during a battle and re-score everything, without celebration. Side names can
  be edited too. Assign and the number of sides are fixed once started.

### Rules

- **Hits only**: a card counts if its price is at or above the battle's hit price (when that's on)
  or its rarity is ticked (when that's on). At least one must be on. The battle's hit price starts
  at the scan page's and is then its own; the pull pop-up keeps using the scan page's.
- **Every card**: every resolved card counts. In price mode this is "all prices".
- **Score**: price × quantity, or points × quantity. A price-only hit in points mode scores its
  rarity's points, often 0, as today.
- The rarity table is per game, with today's groupings as rows (for Yu-Gi-Oh!, Super Rare, Ultra
  Rare, Secret-type and Starlight-type), plus one "Common and other plain rarities" row at 0 points
  and unticked. Defaults are today's points, and any rarity with points today is ticked. Points are
  whole numbers from 0 to 999.
- Everything that can score is a row, so everything can be turned off. Pokémon also gets Master Ball
  pattern, Other ball and energy patterns, Classic Collection, and, for cards with no printed rarity,
  "ex and similar" (5), which goes by the name as today. Magic gets a Foil
  bonus row with points only. A pattern's points add to its card's rarity, and a card is a hit if
  either row is ticked.
- One special case stays fixed: a set with a pattern in every pack gives no pattern points or hit.
- Best guesses and cards with no printing don't count until resolved. A guess added to the
  collection unresolved stays out of the score, listed in Battle cards as "Not counted"; moving it
  to a side counts it. With hits only, the scoreboard
  says "hits"; with every card, it says "cards".

### Sides and the card log

- Manual: a card goes to the side active when it reaches the main window's list, hand-added cards
  included. By set: the side follows its chosen printing's set, so a correction can move it.
- **By set** counts cards already on the list at Start, as today, except those an earlier battle
  already had. So New battle really is zero. **Manual** starts from zero; older
  rows can be moved in by hand.
- During a battle each list row shows its side, with a menu: **Move to <side>**, **Move this and
  everything after it to <side>** (manual only), and **Leave out of battle**. "Everything after" goes by time added, includes cards
  already added to the collection, and makes that side active, since it's the fix for a late swap. A move
  by hand wins over the set.
- While a row is on the list its entry follows it: printing, price, quantity, removal. Clear removes
  its cards from the score.
- Adding to the collection, or as a graded copy, keeps those copies in the log with the price and
  rarity they had. A partly added row keeps both parts.
- A **Battle cards** list in the dialog shows the battle's cards by side, with the same menu, so
  cards already added can still be moved or left out.
- The log and the active side are saved, like the scan list, so a restart keeps the battle. A battle
  belongs to its game: it hides while another game is shown and carries on when you come back.

### Swapping

- Manual battles show a button per side on the scan page, the active one lit. Side 1 starts.
- Keys `1`–`6` pick a side in both the main window (Scan page showing) and the scan window, ignored
  while typing or with a dialog open. The scan window sends the key to the main window, which owns
  the active side.

### Scoreboard

- Two sides keep today's mirrored bars.
- Three to six sides get a bar each in a row with a VS badge between, replacing the split bar. Each
  fills against the leader's score. Names shorten with an ellipsis as space runs out.
- Manual: the active side glows and says "RIPPING NOW". A swap flashes that side's name.
- **Chase line** (manual): when the active side trails, "RIGHT HALF NEEDS $81.01 TO WIN", the amount
  that beats the leader (a cent or a point past it). It hides once the side leads.
- Crown, shimmer, shake, floating gain, streak and LEAD CHANGE stay. Moves and removals update the
  numbers without celebration. In every-card mode a card worth nothing doesn't shake or count to a
  streak, and streaks read "N IN A ROW".

### Ending

- **End battle** takes the scoreboard down and keeps the result for the summary screen's winner
  banner until the next battle starts. **New battle** starts the same setup from zero. Both are on
  the scan page; New battle asks first if there's a score.
- An ended battle shows **Resume**, for one ended by mistake, and **Dismiss**, which takes its result
  off the summary; its cards still aren't counted again by a later battle.
- An ended battle takes no new cards. Corrections, single removals and moves still reach its result;
  clearing the list doesn't.
- The summary banner works as today, with side names, during or after a battle. The rest of the
  summary still covers only cards on the scan list. With the list empty after an Add, the banner
  shows alone, without "No cards yet".

## Left to the builder

- Module layout, storage keys, message shapes, colours and timings. Keep the scoreboard readable at
  stream resolution and within about the top 12% of the window.
- Scoring stays pure and shared in `src/shared/battle.ts`, with unit tests: every rule combination,
  defaults matching today's scores, moves, Add mid-battle, partial adds, and restart. Render tests
  for 2, 3 and 6 sides, the chase line, and the setup dialog.
