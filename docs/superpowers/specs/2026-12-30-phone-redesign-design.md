# Phone app redesign

Status: approved by the owner 2026-12-30. Mockup: `assets/2026-12-30-phone-redesign.png`
(stand-in prices; layout and spacing are what it decides).

## Why

The owner mostly opens the phone app to browse sets, browse their collection and scan. Three things
get in the way:

- Nine pages hide behind a **More** sheet, which they never liked.
- On an iPhone Duo the layout looks cut off: folded, the strip beside the clock is wasted; open, the
  phone layout is just stretched.
- It feels like a different app from the desktop, which they like.

## Goals

- Every page is one tap away on a Duo and at most two on a regular iPhone. No More menu.
- An opened Duo (and Android tablets) feels like the desktop app.
- Folded Duo uses the strip under the clock.
- Sets, Collection and Scan are always one tap away on the Duo.

## Not goals

- iPad. The app is iPhone-only in the App Store; a real iPad version needs a native change, so it's a
  later project. The sidebar will be ready for it.
- No new features, colours or art style. The wash, type and card tiles stay.
- The desktop app's own look and behaviour don't change.
- The scanner's camera screen, Stream and sign-in keep their layouts.

It would be a failure if folding or unfolding lost your place, if the folded Duo showed fewer cards
at once than today, or if the phone and desktop needed separate copies of each page.

## Approaches considered

1. **Reuse the desktop's pages and sidebar, with three navigation frames (picked).** One set of
   pages, one page list, and the frame chosen by the space available. Least code to keep in step.
2. **A separate phone app layout.** Free to differ, but every page change is then made twice, and it
   drifts from the desktop again.
3. **Split screen, list and detail either side of the fold.** The owner found it too different from
   the desktop.

## The three frames

Chosen from the window and its safe areas, never from the device model, and re-chosen live on folding,
unfolding or resizing.

| Frame | When | Used on |
|---|---|---|
| Sidebar | usable width (window less side insets) at least 600 **and** height at least 560 | Duo open, either way up; Android tablets |
| Rail | otherwise, with a right inset of at least 60 and a left inset under 60 | Duo folded |
| Bottom tabs | everything else | regular iPhones and Android phones |

Measured on the owner's iPhone Duo (iOS 27.2.1), in points:

| | Window | Insets (top, right, bottom, left) |
|---|---|---|
| Folded | 466 × 678 | 0, 84, 34, 0 |
| Open | 951 × 669 | 0, 84, 34, 0 |
| Open, turned tall | 669 × 951 | 82, 0, 34, 0 |

Turned tall, the open phone has no side insets, so 669 is usable and it keeps the sidebar.

The clock and battery take about x 22–69 from the right edge and y 20–108, but iOS keeps taps in the
strip further down: on the open phone a button at y 128–172 got none, and one at 138–182 and every one
below it did. Starting at 178 leaves a margin. Folded is still to be measured. The height rule keeps a
regular phone on its side out of the sidebar. If the rail doesn't fit between the clock and the home
indicator, its list scrolls and Scan stays put.

The current page, its scroll position, filters, open card and anything half typed survive a change of
frame: the page stays mounted and only the frame around it changes.

### Sidebar

- The desktop's sidebar: logo, game switch, the same groups and order, Settings at the bottom, the dot
  and heavier type on the current page, and the friend request count.
- Rows at least 34 high. The list scrolls if it doesn't fit; Settings stays put.
- No Ctrl K hint. **Add card** stays, without it.
- Pages look like the mockup: the desktop's header, with search, Filters and sort on one row. Table
  view and the S/M/L card sizes stay desktop-only. (My call.)
- The page area is about 660 wide, so layout follows the width of that area, not the window: about
  five cards a row in Collection and six in a set. This is a pass over every page's CSS, not only its
  `isPhone()` checks, and the largest part of the work.
- An open card goes by the window's shape, measured without the keyboard. Wider than tall, it's like the
  desktop: the card floats large over the dimmed page, as big as the space allows, and its details are in
  a panel about 380 wide on the right, clear of the strip. Taller than wide, it's like a larger phone:
  full screen, the card (or slab) at the top, at most 60% of the height below the status bar, and the
  details on the drawer below, 36rem wide at most. On the open Duo that's a card about 521 high, with
  about 270 of the details showing. Swiping between cards (from the card or its details) and swiping to close work in both, and
  turning or folding keeps the open card, what's typed and the place in it. (The owner's call.)
- Nothing tappable goes in the right strip. The wash shows behind it.

### Rail

- A slim pill in the strip, starting at y = 178 and ending above the home indicator: about 466 tall.
- Icons only, about 26, in rows at least 40 high: Home, Collection, Binders, Decks, Wishlist; Sets,
  Browse; Friends, Settings; then Scan as a white round button at the bottom.
- The current page has a dot and a bolder icon. Friends shows the request count. Every icon has its
  name for VoiceOver, and holding one shows the name.
- No bottom bar, so pages run to the bottom edge, with enough padding to scroll the last row clear of
  the home indicator.
- Page titles sit left of the clock. The game switch is a pill under the title.

### Bottom tabs

- Dashboard, My cards, Scan (raised), Catalog, Friends.
- My cards: Collection, Graded, Binders, Decks, Wishlist as text tabs across the top, scrolling
  sideways. Catalog: Sets, Browse.
- A group reopens on the page last used in it. The game switch is a pill beside the title.
- Settings is behind the account picture on the Dashboard.

## Where the other pages go

| Page | Sidebar | Rail | Bottom tabs |
|---|---|---|---|
| Graded | its own row | a Cards / Graded switch on Collection | tab in My cards |
| Pokédex (Pokémon only) | its own row | a Sets / Pokédex switch on Sets | tab in Catalog |
| Sessions | its own row | a button on the scanner | a button on the scanner |

Sessions is also linked from the Dashboard, so it can be reached without starting the camera.

## Scanning

Scan stays full screen in every frame, with no navigation showing. Closing it returns to the page it
was opened from, with its scroll and filters restored rather than kept running behind the camera
(today it always goes Home). Android's back does the same.

## Constraints

- Web code only, no native changes, so it can reach App Store installs as a live update.
- It ships after the App Store launch; the review video shows today's layout.
- iOS passes the strip's taps to the app from y = 178 down (measured open; to be confirmed folded before
  the rail is built). Nothing tappable goes above that.
- Android's back button still closes what's open, then goes Home, then leaves, except on Scan (above).
- Taps in sheets rely on `src/phone/tapMoves.ts` (PR #418).

## How it's built

- One page list with groups, labels and icons, shared by the desktop sidebar and all three phone
  frames. Today `AppShell.tsx` and `PhoneShell.tsx` each keep their own.
- The desktop sidebar comes out of `AppShell.tsx` as its own component, used by both.
- A `usePhoneFrame()` hook picks the frame. Page code that asks `isPhone()` for **layout** asks the
  frame instead; code that asks it for **behaviour** (storage, scanning, images) is left alone.
- Order: shared list and sidebar; the sidebar frame; the rail; the bottom tabs, removing More; then the
  page details (card panel, Graded and Pokédex switches, Sessions links). Each step is releasable.

## Checks

- Tests for the frame choice at each size, for keeping the page and filters across a change, and that
  every page of every game can be reached in every frame.
- Screenshots of each main page in each frame, with nothing under the clock.
- On the owner's Duo: folding and unfolding on each main page, every rail icon, and scrolling a large
  collection.

## Left to the builder

Exact icons, spacing, animation when the frame changes, and how a held icon shows its name.
