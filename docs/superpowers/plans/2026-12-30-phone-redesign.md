# Phone App Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the phone app's tab bar and More sheet with navigation that fits the space: the desktop sidebar on an open Duo or tablet, a slim icon rail under the clock on a folded Duo, and five bottom tabs elsewhere.

**Architecture:** One page list feeds the desktop sidebar and all three phone frames. `PhoneShell` picks a frame from the window and its insets and swaps only the navigation around a `<main>` that stays mounted. Page layout follows the width of the page area through a CSS container, not the window, and layout uses of `isPhone()` become a frame question.

**Tech Stack:** React 19.3, Tailwind CSS 4.3 (container queries, `@custom-variant`), Radix UI, lucide-react, Vitest with Testing Library (jsdom).

**Spec:** `docs/superpowers/specs/2026-12-30-phone-redesign-design.md` (mockup beside it in `assets/`)

## Global Constraints

- Web code only: no change under `ios/`, `android/`, or to native plugins.
- The desktop and web apps' look and behaviour don't change. The scanner's camera screen, Stream and sign-in keep their layouts.
- Sidebar: usable width (window less side insets) ≥ 600 **and** height ≥ 560. Rail: otherwise, when the right inset ≥ 60 and the left inset < 60. Bottom tabs: everything else. Never decided from the device model.
- Nothing tappable in the right strip above y = 178. Sidebar rows ≥ 34 px high; rail rows ≥ 40; tap targets elsewhere ≥ 44.
- Pages stay mounted when the frame changes: page, scroll, filters, open card and half-typed text survive.
- Table view, the S/M/L card sizes and the Ctrl K hint are desktop-only.
- Merge only after the App Store launch. The review video shows today's layout.
- Comments and copy in plain, short sentences, like the code around them. No real names in commits.
- Tests: `npx vitest run --project renderer --maxWorkers=2 <files>`. Before each commit: `npm run typecheck:web && npm run typecheck:phone && npx eslint <changed files>`.
- Every commit message ends with the attribution line this session uses.

## Review Focus

1. Folding the phone while typing (a search, a quantity in an open card): the text and the open card are still there. → Task 4, Task 7
2. Switching game while on a page the new game lacks (Pokédex, Scan), or with it remembered as a group's last page: no blank page, and the group opens on a page the game has. → Task 6
3. Closing Scan after the game was changed, or when Scan was the first thing opened: lands on a real page, never back on Scan. → Task 8
4. Large text or a short window where the rail's icons don't fit: the icons scroll and Scan stays visible. → Task 5
5. An account with one game, or with no picture: no empty game pill, and Settings still reachable behind the initial. → Task 6

## Files

| File | Job |
|---|---|
| `src/renderer/src/components/navPages.ts` (new) | The page list: groups, labels, icons, and which show |
| `src/renderer/src/components/Sidebar.tsx` (new) | The desktop sidebar, out of `AppShell.tsx`, used by both apps |
| `src/renderer/src/lib/phoneFrame.ts` (new) | Frame type, context, `useCompactLayout()` |
| `src/phone/usePhoneFrame.ts` (new) | Measures the window and insets, picks the frame |
| `src/phone/nav/Rail.tsx`, `BottomTabs.tsx`, `GroupTabs.tsx` (new) | The other two frames' navigation |
| `src/phone/PhoneShell.tsx` | Holds the frame, the page and scroll memory |
| `src/renderer/src/index.css` | The `page` container variants |

---

### Task 1: One page list and a shared sidebar

**Files:**
- Create: `src/renderer/src/components/navPages.ts`, `src/renderer/src/components/Sidebar.tsx`
- Modify: `src/renderer/src/components/AppShell.tsx`
- Test: `tests/renderer/nav-pages.test.ts`; existing `tests/renderer/{shell,web-shell}.test.tsx` unchanged

**Interfaces:**
- Produces:
  - `type NavPage = { page: Page; label: string; icon: LucideIcon }`
  - `type NavGroup = { id: 'home' | 'cards' | 'catalog' | 'scanner' | 'social'; heading?: string; pages: readonly NavPage[] }`
  - `NAV_GROUPS: readonly NavGroup[]`, in the desktop's order
  - `SETTINGS_PAGE: NavPage`
  - `navGroups(o: { def: GameDef; friends: boolean; scan: boolean }): NavGroup[]`: drops pages the game lacks, Friends without `friends`, Scan and Sessions without `scan`, and empty groups
  - `Sidebar(props: { page: Page; onNavigate: NavigateFn; onAddCard: () => void; touch?: boolean }): React.JSX.Element`
- `Page` and `NavigateFn` stay exported from `AppShell.tsx`.

- [ ] **Step 1: Write the failing test** in `tests/renderer/nav-pages.test.ts`

```ts
const names = (o: Partial<Parameters<typeof navGroups>[0]> = {}): string[] =>
  navGroups({ def: GAMES.ygo, friends: true, scan: true, ...o }).flatMap((g) => g.pages.map((p) => p.label))

it('lists every page in the desktop order', () => {
  expect(names({ def: GAMES.pkm })).toEqual([
    'Dashboard', 'Collection', 'Graded', 'Binders', 'Decks', 'Pokédex', 'Wishlist',
    'Sets', 'Browse', 'Scan', 'Sessions', 'Friends'
  ])
})
it('leaves out what the game or build lacks', () => {
  expect(names()).not.toContain('Pokédex')
  expect(names({ friends: false })).not.toContain('Friends')
  expect(navGroups({ def: GAMES.ygo, friends: true, scan: false }).map((g) => g.id)).not.toContain('scanner')
})
```

- [ ] **Step 2: Run it.** Expected: FAIL, `navPages` not found.
- [ ] **Step 3: Implement `navPages.ts`**, moving `NAV_GROUPS` from `AppShell.tsx` and the icons from `PhoneShell.tsx` (`TABS`, `MORE`), with `pageInGame` for the game rule.
- [ ] **Step 4: Move the `<aside>`, `NavItem`, `ITEM` and `GROUP_HEADING` into `Sidebar.tsx`**, markup and classes unchanged. The desktop passes `scan: !isWeb()`. With `touch`: rows are `min-h-[34px]`, the `<kbd>` hint is left out, `scan` is true, and the logo shrinks to fit 200 px. The Admin row keeps its rule, but never shows with `touch`.
- [ ] **Step 5: Run** `nav-pages shell web-shell game-switch`. Expected: PASS with no edits to the existing tests.
- [ ] **Step 6: Commit** `refactor(nav): one page list and a sidebar both apps can use`

---

### Task 2: Pages lay out by the page area's width

**Files:**
- Modify: `src/renderer/src/index.css`, `AppShell.tsx`, `src/phone/PhoneShell.tsx`, `features/binders/binderLook.css`, `lib/useFilterPanel.ts`, `features/binders/BinderGrid.tsx`, `features/decks/DeckPage.tsx`, and every page file using `max-md:`, `lg:` or `xl:` outside a dialog or sheet (find them with the Step 5 command)
- Create: `src/renderer/src/lib/usePageWide.ts`
- Test: `tests/renderer/page-width.test.tsx`

**Interfaces:**
- Produces:
  - A CSS container named `page` on the box around `<main>` in both shells. Not on `<main>` itself: its scrollbar would change the measure.
  - Variants `page-sm:` (page area < 568 px), `page-lg:` (≥ 824 px), `page-xl:` (≥ 1080 px)
  - `PageAreaContext: React.Context<HTMLElement | null>` and `usePageWide(windowPx: number): boolean`, true when the page area is at least `windowPx - 200`; without a provider it falls back to `matchMedia('(min-width: <windowPx>px)')`

The desktop sidebar is always 200 px, so 768, 1024 and 1280 px windows are exactly 568, 824 and 1080 px page areas. That's what keeps the desktop unchanged.

```css
@custom-variant page-sm (@container page (width < 568px));
@custom-variant page-lg (@container page (width >= 824px));
@custom-variant page-xl (@container page (width >= 1080px));
```

- [ ] **Step 1: Write the failing tests** with a fake `ResizeObserver`:

```tsx
it('is wide from the window width less the sidebar', () => {
  expect(wideAt({ area: 824, asked: 1024 })).toBe(true)
  expect(wideAt({ area: 823, asked: 1024 })).toBe(false)
})
it('an open Duo (667 px page) shows two binder pages but filters in a sheet', () => {
  expect(wideAt({ area: 667, asked: 768 })).toBe(true)
  expect(wideAt({ area: 667, asked: 1024 })).toBe(false)
})
```

- [ ] **Step 2: Run them.** Expected: FAIL, `usePageWide` not found.
- [ ] **Step 3: Implement** the hook, the context in both shells, the container and the variants. Move the three `WIDE` media queries (`useFilterPanel`, `BinderGrid`, `DeckPage`) onto `usePageWide(1024 | 768 | 1024)`.
- [ ] **Step 4: Convert the classes:** `max-md:` → `page-sm:`, `max-lg:` → `not-page-lg:`, `lg:` → `page-lg:`, `xl:` → `page-xl:`, and `binderLook.css`'s `max-width: 767px` block → `@container page (width < 568px)`. Leave anything inside a dialog, sheet, popover or the scanner: those are portalled, so the container isn't around them.
- [ ] **Step 5: Check none are left.** Run: `grep -rnE '(max-md|max-lg|[^-]lg|[^-]xl):' src/renderer/src --include=*.tsx | grep -vE 'admin|/scan/|/ui/|ialog'`. Expected: only lines inside sheets, each looked at.
- [ ] **Step 6: Compare the desktop before and after.** Screenshot Dashboard, Collection, Sets, a set, Binders, a binder, Decks, a deck and Friends at window widths 767, 768, 1023, 1024, 1279, 1280 and 1600, on `main` and on this branch. Expected: identical pixels apart from loading art.
- [ ] **Step 7: Run the whole renderer project.** Expected: PASS. **Commit** `refactor(ui): pages lay out by the page area, not the window`

---

### Task 3: Choosing the frame

**Files:**
- Create: `src/renderer/src/lib/phoneFrame.ts`, `src/phone/usePhoneFrame.ts`
- Modify: `src/phone/ScreenDetails.tsx` (show the frame, and use the shared inset probe)
- Test: `tests/renderer/phone-frame.test.tsx`

**Interfaces:**
- Produces:
  - `type PhoneFrame = 'sidebar' | 'rail' | 'tabs'`
  - `type Insets = { top: number; right: number; bottom: number; left: number }`
  - `pickFrame(width: number, height: number, insets: Insets): PhoneFrame`
  - `PhoneFrameContext: React.Context<PhoneFrame | null>`, default `null`
  - `useCompactLayout(): boolean` = `isPhone() && frame !== 'sidebar'` (so a phone page with no provider is compact, as today's tests expect)
  - `usePhoneFrame(): PhoneFrame` in `src/phone`

- [ ] **Step 1: Write the failing tests**

```ts
const at = (w: number, h: number, right = 0, left = 0) =>
  pickFrame(w, h, { top: 0, right, bottom: 34, left })

it.each([
  ['Duo open', at(951, 669, 84), 'sidebar'],
  ['Duo open, turned, inset still on the right', at(669, 951, 84), 'rail'],
  ['Duo open, turned, no side inset', at(669, 951), 'sidebar'],
  ['Duo folded', at(466, 678, 84), 'rail'],
  ['iPhone', at(393, 852), 'tabs'],
  ['iPhone on its side', at(852, 393, 59, 59), 'tabs'],
  ['Android tablet', at(800, 1280), 'sidebar']
])('%s', (_name, got, want) => expect(got).toBe(want))
```

  The turned Duo's insets aren't measured yet. The spec expects the sidebar either way up, but with the
  inset still on the right only 585 is usable, which is under 600. Task 9 measures it and settles it.

  Also: `it('follows a fold without remounting')` renders a probe component, changes `window.innerWidth/innerHeight` and the probe's insets, fires `resize`, and expects the new frame with the component's mount count still 1.

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Insets come from one hidden fixed element with `env()` padding (as `ScreenDetails.tsx` does), read again on `resize` and whenever a `ResizeObserver` on it fires, since insets can land after the resize. Keyboard rule: ignore a height drop while an input has focus and the width hasn't changed, so Android's keyboard doesn't swap the sidebar out mid-search. Test that rule too: `it('keeps the frame when the keyboard opens')`.
- [ ] **Step 4: Run them.** Expected: PASS. **Commit** `feat(phone): pick a navigation frame from the space available`

---

### Task 4: The sidebar frame

**Files:**
- Modify: `src/phone/PhoneShell.tsx`, `components/{CardSheet,CardDrawer,PanelCardArt,PageHeader,FilterBar}.tsx`, `features/card/CardPanel.tsx`, `features/collection/CollectionPage.tsx`, `features/sets/{SetsPage,SetChecklist}.tsx`, `features/friends/{FriendsPage,FriendSets}.tsx`, `features/decks/DeckPage.tsx`, `features/add-card/AddCardDialog.tsx`, `components/CardSizePicker.tsx`
- Test: `tests/renderer/phone-sidebar.test.tsx`, helper `tests/renderer/phoneFrameFakes.ts`

**Interfaces:**
- Consumes: `Sidebar` (Task 1), `page` variants (Task 2), `PhoneFrameContext`, `useCompactLayout`, `usePhoneFrame` (Task 3)
- Produces: `setPhoneFrame(frame: PhoneFrame): void` in `phoneFrameFakes.ts`, which sizes jsdom to 951×669 (sidebar), 466×678 (rail) or 393×852 (tabs) with that frame's insets and fires `resize`

What each layout check becomes:

| File | In the sidebar frame |
|---|---|
| `PageHeader`, `FilterBar` | the desktop's: stats beside the title, search on one row, pinned |
| `CardSheet` | a right panel 380 wide plus the right inset as padding, Back button and swipes kept, page visible beside it |
| `CardDrawer`, `CardPanel` | the desktop's order, no drawer |
| `PanelCardArt` | the small card in the panel. Never the large one over the page, at any window width |
| `CollectionPage`, `SetsPage` | still the grid and the list: table and grid toggles stay desktop-only, so these keep `isPhone()` |
| `CardSizePicker` | hidden on every phone frame |
| `SetChecklist`, `FriendsPage`, `FriendSets`, `DeckPage`, `AddCardDialog` | the desktop's |
| `ArtWash` | keeps `isPhone()`: it's about iOS compositing, not layout |

- [ ] **Step 1: Write the failing tests**

```tsx
it('an open Duo gets the desktop sidebar and no tab bar', …)
  // navigation 'Main' present; navigation 'Tabs' absent; no 'More'; 'Add card' present; text 'Ctrl K' absent
it('every page of every game is one tap away', …)
  // for each game, click each navGroups() label and Settings; its heading shows and has aria-current="page"
it('a card opens in a side panel that keeps clear of the strip', …)
  // dialog has data-layout="side-panel", not "full-screen"; Back closes it
it('folding keeps the page, its search and an open card with a half-typed quantity', …)
  // sidebar: search "Dark", open Dark Magician, type 7 in Quantity without saving;
  // setPhoneFrame('rail') → same search value, dialog open, Quantity still 7; back to 'sidebar' → same
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the shell.** Keep `<main>` and everything in it at the same place in the tree for all frames; the frame's navigation goes in siblings that come and go around it. Set `--card-scale: 0.71` on the shell in the sidebar frame: a 667 px page then fits 5 Collection cards (106 px) and 6 in a set (85 px) across.
- [ ] **Step 4: Implement the table above** with `useCompactLayout()`. `CardSheet` and `CardDrawer` must render the same element tree in both layouts and differ only by class and `data-layout`; two branches would remount the card and lose what was typed.
- [ ] **Step 5: Run** `phone-sidebar phone-layout phone-app phone-gestures shell card`. Expected: PASS; `phone-layout` unedited.
- [ ] **Step 6: Look at it.** `npm run dev:phone`, `/scan/?demo`, 951×669 with an 84 px right inset: each main page and an open card. Expected: matches the mockup, nothing in the right 84 px but the wash.
- [ ] **Step 7: Commit** `feat(phone): the desktop sidebar on an open Duo and on tablets`

---

### Task 5: The rail

**Files:**
- Create: `src/phone/nav/Rail.tsx`
- Modify: `src/phone/PhoneShell.tsx`, `src/phone/App.tsx` (toast offset), `components/PageHeader.tsx`, `components/GameSwitch.tsx`
- Test: `tests/renderer/phone-rail.test.tsx`

**Interfaces:**
- Consumes: `navGroups`, `SETTINGS_PAGE`, `setPhoneFrame`
- Produces:
  - `Rail(props: { page: Page; onNavigate: (page: Page) => void; requests: number }): React.JSX.Element`, a `navigation` named "Main"
  - `GamePill(): React.JSX.Element | null` in `GameSwitch.tsx` (null with one game), 44 px tap height, roomy menu
  - `PageHeader` shows `GamePill` under the title in the rail frame

Order: Dashboard, Collection, Binders, Decks, Wishlist · Sets, Browse · Friends, Settings · Scan. Graded marks Collection as current, Pokédex marks Sets, Sessions marks nothing.

- [ ] **Step 1: Write the failing tests**

```tsx
it('has every icon by name, in order, with Scan last', …)
  // button names equal: Dashboard, Collection, Binders, Decks, Wishlist, Sets, Browse, Friends, Settings, Scan
it('marks the current page, and Collection while on Graded', …)        // aria-current="page"
it('says how many friend requests wait', …)                            // name 'Friends, 2 requests'
it('holding an icon shows its name and does not open the page', …)     // 500 ms pointer hold → role="tooltip"
it('starts at 178 and scrolls its icons, not Scan', …)
  // rail style top is '178px'; the icon list is overflow-y-auto; Scan is outside that list
it('shows no game pill with one game', …)
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Fixed in the right inset, centred in it, `top: 178px`, `bottom: max(12px, env(safe-area-inset-bottom))`; icons 26 px in 40 px rows; the current one has a dot and a heavier stroke; Scan is a white 48 px circle. No bottom bar; `<main>` gets bottom padding of the inset plus 16 px. The status line and toasts sit at the page's bottom, clear of the rail.
- [ ] **Step 4: Run** `phone-rail phone-sidebar phone-app`. Expected: PASS. Then look at 466×678 with the 84 px inset. Expected: 3 cards a row, as today, and more rows than today.
- [ ] **Step 5: Commit** `feat(phone): an icon rail under the clock on a folded Duo`

---

### Task 6: Five bottom tabs, and no More

**Files:**
- Create: `src/phone/nav/BottomTabs.tsx`, `src/phone/nav/GroupTabs.tsx`
- Modify: `src/phone/PhoneShell.tsx` (remove `TABS`, `MORE`, the More sheet), `components/{PageHeader,GameSwitch}.tsx` (remove `GameSegments`), `features/dashboard/DashboardPage.tsx`, `src/phone/ScreenDetails.tsx`
- Test: `tests/renderer/phone-tabs.test.tsx`; update `phone-app`, `phone-back-button`, `phone-linking` and `game-switch` tests that go through More

**Interfaces:**
- Consumes: `navGroups`, `GamePill`
- Produces:
  - `type TabGroup = 'cards' | 'catalog'`
  - `groupPages(group: TabGroup, def: GameDef): NavPage[]`: cards = Collection, Graded, Binders, Decks, Wishlist; catalog = Sets, Browse, and Pokédex where the game has it
  - `groupPage(group: TabGroup, last: Partial<Record<TabGroup, Page>>, def: GameDef): Page`: the last page if the game has it, else the group's first
  - `BottomTabs(props: { page: Page; onNavigate: (page: Page) => void; last: Partial<Record<TabGroup, Page>>; requests: number })`
  - `GroupTabs(props: { group: TabGroup; page: Page; onNavigate: (page: Page) => void })`
  - `DashboardPage` gains `account?: React.ReactNode`, shown at the right of its title, and `onOpenSessions?: () => void`, a "Scan sessions" link, passed on the phone only and only where the game has Scan

- [ ] **Step 1: Write the failing tests**

```tsx
it('has Dashboard, My cards, Scan, Catalog and Friends, and no More', …)
it('every page of every game is at most two taps away', …)
  // for each game: tab, then group tab; Settings through the button 'Account and settings'; Sessions through 'Scan sessions' on the Dashboard
it('a group opens on the page last used in it', …)     // Binders → Friends → My cards ⇒ Binders heading
it('falls back when the game lacks the last page', () =>
  expect(groupPage('catalog', { catalog: 'pokedex' }, GAMES.ygo)).toBe('sets'))
it('switching game on the Pokédex goes to a page the game has', …)
it('reaches Settings by the initial when there is no picture', …)
it('one game: no game pill', …)
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Keep today's bar: height, raised Scan, badge on Friends. Group tabs are 44 px high text buttons under the title, sideways-scrolling, the current one scrolled into view, with `aria-current="page"`. The game pill sits beside the title. The account button reuses `FriendAvatar` at 32 px inside a 44 px target. For a game without Scan the bar has four columns.
- [ ] **Step 4: Update the older tests** to the new routes; don't drop any assertion about the pages themselves.
- [ ] **Step 5: Run every `phone-*` test and `game-switch`.** Expected: PASS. **Commit** `feat(phone): five tabs in place of More`

---

### Task 7: Graded and Pokédex switches

**Files:**
- Create: `src/phone/nav/PageToggle.tsx`
- Modify: `components/PageHeader.tsx`, `src/phone/PhoneShell.tsx`
- Test: `tests/renderer/phone-rail.test.tsx`

**Interfaces:**
- Produces: `PageToggle(props: { page: Page; onNavigate: (page: Page) => void; def: GameDef }): React.JSX.Element | null`: Cards / Graded on `collection` and `graded`; Sets / Pokédex on `sets` and `pokedex` where the game has it; otherwise null. Rail frame only.

- [ ] **Step 1: Write the failing tests**

```tsx
it('the folded Duo reaches Graded from Collection and back', …)
it('offers the Pokédex on Sets for Pokémon only', …)
it('unfolding on Graded keeps it open and marks its own sidebar row', …)
it('folding while typing in the Graded search keeps the text', …)
```

- [ ] **Step 2: Run them (FAIL), implement** as a two-part control, 44 px high, beside the game pill, using the existing `ToggleGroup`.
- [ ] **Step 3: Run them.** Expected: PASS. **Commit** `feat(phone): Graded and Pokédex switches on the folded Duo`

---

### Task 8: Scan returns where you were, and Sessions links

**Files:**
- Modify: `src/phone/PhoneShell.tsx`, `src/phone/ScannerScreen.tsx`, `components/pageSwitch.tsx`
- Test: `tests/renderer/phone-scan-return.test.tsx`; update the two "goes Home" tests in `phone-app` and `phone-back-button`

**Interfaces:**
- `PageSwitch` gains `behind?: Page`: the page to keep, hidden, while Scan is open.
- `ScannerScreen` gains `onOpenSessions: () => void`. Its existing `SessionsSheet` button stays for resuming scans; check its wording so the two aren't confused.
- The Dashboard's "Scan sessions" link already exists (Task 6).

- [ ] **Step 1: Write the failing tests**

```tsx
it('closing Scan returns to Collection with its search and scroll', …)
  // search "Dark", scrollTop 400, Scan, Close → Collection, value "Dark", scrollTop 400
it("Android's back from Scan does the same, then Home, then leaves", …)
it('nothing behind the camera keeps running', …)      // an effect in the hidden page is cleaned up while Scan is open
it('a game switched on the scanner returns to a page that game has', …)
it('Settings opened from the scanner does not return to Scan', …)
it('Sessions opens from the scanner and from the Dashboard', …)
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** with React's `<Activity mode="hidden">` around the page behind: it keeps state and drops effects, which is the spec's "restored rather than kept running". Save the scroll offset on opening Scan and set it again after the page shows. If an open card sheet was up when Scan opened, it's closed first (it's portalled, so `Activity` wouldn't hide it).
- [ ] **Step 4: Run every `phone-*` test.** Expected: PASS. **Commit** `feat(phone): Scan goes back to where you were`

---

### Task 9: Check it on screens and on the phone

**Files:**
- Create: `scripts/phone-frames.mjs` (screenshots of the demo build)
- Modify: the spec, with the measured results

- [ ] **Step 1: Screenshots.** Drive `/scan/?demo` at 951×669, 669×951, 466×678 (insets 0/84/34/0), 393×852 and 800×1280, for each main page, an open card, Filters and Add card. The script fails if any button overlaps the right strip above y = 178, or any page scrolls sideways.
- [ ] **Step 2: The whole test suite**, `--maxWorkers=2`, both typechecks and lint. Expected: PASS.
- [ ] **Step 3: On the owner's Duo**, through the Mac: fold and unfold on each main page with text in the search; every rail icon by a real tap; scroll a large collection and compare its frame rate with the released build. Measure the insets with the open phone turned, and settle the 669×951 case from Task 3.
- [ ] **Step 4: Show the owner** the screenshots and the phone, then open the pull request. Don't merge before the App Store launch.
