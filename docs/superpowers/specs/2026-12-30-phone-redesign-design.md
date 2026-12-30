# Phone app redesign

Status: draft, waiting for the owner's approval. Mockup: `assets/2026-12-30-phone-redesign.png`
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
- Opened Duo and tablets feel like the desktop app.
- Folded Duo uses the strip under the clock.
- Sets, Collection and Scan are always one tap away on the Duo.

## Not goals

- No new features, colours or art style. The wash, type and card tiles stay.
- The desktop app's own look and behaviour don't change.
- The scanner's camera screen, Stream and sign-in keep their layouts.

It would be a failure if folding or unfolding lost your place, if cards got less room than today, or
if the phone and desktop needed separate copies of each page.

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
| Sidebar | usable width (window less side insets) at least 600 | Duo open, either way up; tablets |
| Rail | narrower, with a right inset of at least 60 | Duo folded |
| Bottom tabs | everything else | regular iPhones and Android phones |

The current page, its scroll position, filters, open card and anything half typed survive a change of
frame: the page stays mounted and only the frame around it changes.

### Sidebar

- The desktop's sidebar: logo, game switch, the same groups and order, Settings at the bottom, the dot
  and heavier type on the current page, and the friend request count.
- Rows at least 34 high. The list scrolls if it doesn't fit; Settings stays put.
- No Ctrl K hint. **Add card** stays, without it.
- Pages use their desktop layout: the header, search, Filters and sort on one row, and a card opens in
  the desktop's side panel, not a full-screen sheet.
- Nothing tappable goes in the right strip. The wash shows behind it.

### Rail

- A slim pill in the strip, starting below the clock and battery (never above y = 125) and ending above
  the home indicator.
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
was opened from (today it always goes Home).

## Constraints

- Web code only, no native changes, so it can reach App Store installs as a live update.
- It ships after the App Store launch; the review video shows today's layout.
- iOS must pass taps in the strip to the app. Being measured on the owner's Duo. If parts of the strip
  don't work, the rail moves just left of it and the wash fills the strip.
- Android's back button still closes what's open, then goes Home, then leaves.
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
