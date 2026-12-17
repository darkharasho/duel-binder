# Folders (sub-collections) — design

2026-12-17 · darkharasho

## Why

A user is scanning their mom's and their dad's collections into one account and needs to keep the two apart. A folder is a named slice of the collection (for example "Mom" or "Dad"). It holds actual copies, so 3 copies of a card can be split 2 in "Dad" and 1 in "Mom". When you scan, you can pick a folder, and every card the scan adds goes into it.

## Goals

- Folders are per game, created, renamed and deleted by the user.
- A folder holds **copies with quantities** of collection entries (printing + art), and slabs.
- Cards in no folder are **Unfiled**. Existing collections start fully unfiled, and nothing changes for users who never make a folder.
- **Scan into a folder:** a "File into" picker on the desktop scan window and the phone scanner. Every add from that scan is filed into the chosen folder.
- **File by hand:** the card panel shows the split ("2 in Dad, 1 in Mom") with **Move to…**. Adding a card by hand can pick a folder.
- **Collection filter:** a folder picker on the Collection page ("All", "Unfiled", each folder). With a folder picked, the list shows only that folder's cards at that folder's quantities.
- **Folder summary header** when a folder is picked: card count, unique cards and estimated value, in the dashboard's terms. Sketch:
  ```
  📁 Dad · 412 cards · 268 unique · $1,284.50        [Rename] [⋯]
  ```
- Syncs across devices: desktop, phone and web app.

## Non-goals

- Per-folder dashboards, binders, decks or value history. Those keep covering the whole collection (owner chose "a filter on one collection").
- Folders inside folders, or sharing a single folder with friends. Friends see the whole collection as today, with no folder information.
- Separate accounts or owners. A folder is just a label on copies.

## Anti-goals (a failure even if it works)

- Filing, moving or deleting a folder changes collection totals, value, binder completion or decks.
- Older app versions lose cards, duplicate cards, or break sync because of folders.
- Scanning gets slower. Scan speed is a stated priority, so filing must add no noticeable per-card time.

## Approaches

- **A. Separate folder-share table (chosen).** `collection_entries` stays one row per printing + art with the total quantity. A new synced table records how many of each entry each folder holds; whatever isn't assigned is Unfiled. Nothing existing changes. The cost is keeping the shares within the total when quantities drop.
- **B. One entry row per card per folder.** This is the cleanest model, but it breaks the live unique index `ux_entries_live (owner_id, printing_id, image_id)`. 46 files across desktop, phone and portal query `collection_entries` assuming one live row per printing + art. Older apps would see duplicate rows. Rejected as too big and too risky.
- **C. Reuse binders.** Binders are rule or goal views and hold no copy counts. Rejected.

The owner picked A, on the understanding that, to the user, a folder is still part of the one collection.

## Design

### Data

- `folders`: `owner_id, uid, game, name, sort_order, created_at, updated_at, deleted_at, dirty`. Same shape as `binders`, with tombstones for sync.
- `folder_items`: `owner_id, folder_uid, pkey, image_id, game, quantity, updated_at, deleted_at, dirty`, keyed by `(owner_id, folder_uid, pkey, image_id)`. This uses the printing **pkey**, as slabs and the wishlist do, so shares survive a catalog reset and an entry being deleted and re-added on another device.
- `graded_copies` gets a `folder_uid TEXT` column (NULL = Unfiled). One slab sits in one folder.
- Desktop gets a new SCHEMA_V step. The portal gets a matching server-N migration. The portal also needs routes in the `decks.ts`/`graded.ts` style: pull and push per game, last write wins per row on `updated_at`.

### The invariant: shares never exceed what you own

Stored shares can drift: an old app removes copies, two devices edit at once, or a sync merges. So **reads clamp**:
- For each entry, a folder's effective quantity is filled in folder `sort_order` from the stored shares until the owned quantity runs out.
- Unfiled = owned − sum(effective shares).

**Writes keep things tidy** too. Removing copies takes them from Unfiled first. Only after that does it reduce shares, starting with the folder picked in the current view if there is one, then from the last folder in sort order. A share of 0 is tombstoned.

Deleting a folder makes its copies Unfiled. It never removes cards from the collection.

### Scanning

- The "File into" picker sits on the desktop scan window and the phone scanner. It holds folders for the active game plus "Unfiled" (the default). It is remembered per game on that device.
- After the normal add succeeds, the same add raises the folder's share by the added quantity, in the same local transaction. There is no extra round trip, so scan latency is unchanged.
- Scan adds go one row at a time through `collection:add`, which takes a `requestId` so a retried add isn't counted twice. The folder rides on that same call (a new optional `folderUid`), and the duplicate-add check covers the share too.
- Slabs found by a scan are saved through the graded-copy form (`graded:save`). The scan passes its folder into that form, so a folder scan files its slabs too. *(Builder-check call.)*
- Removing a stray card from a scan session doesn't touch folders. Session remove only edits history and leaves the collection unchanged today, so it leaves folders unchanged too. Sessions don't record folders. *(Builder-check call.)*

### Manual filing

- Card panel: an "In folders" line per entry and slab, with **Move to…** to pick a folder and a count.
- The add-card flow gets an optional folder picker.
- If the Collection page already has multi-select, add "Move to folder" there; otherwise leave it out.

### Collection filter and header

- The folder picker sits next to the game switcher on the Collection page. "All" shows today's view unchanged.
- With a folder picked, rows and quantities come from effective shares, and the summary header shows cards (sum of quantities, slabs counted as 1 each), unique cards and estimated value, priced as the dashboard prices entries and slabs.
- Header actions: Rename, Delete (with a confirmation saying the cards become Unfiled), and New folder.
- The picked folder is remembered per game on that device.

### Slabs in a folder view

The Collection page doesn't list slabs today, so it won't start. The folder header counts them, and the Graded page gets the same folder picker so you can see a folder's slabs. *(Builder-check call.)*

### Surfaces

The phone has a Collection page, and the web app's `collection:list` runs on the portal (`workers/portal/src/rpc.ts`) against Durable Object SQLite. So:
- The filter, header and clamping are built in shared code, or once for desktop/phone SQLite and once for the portal, one table per query.
- The scan picker goes on the desktop scan window and the phone scanner.
- Folder management, the card-panel filing and the filter go on every surface. *(Builder-check call: the user doing the scanning may be on the phone.)*

### Shares for cards no longer owned

When an entry no longer exists (every copy removed, including by an old client or another device), its folder shares are tombstoned during the next sync on a new client. A card bought again later starts Unfiled instead of silently landing back in an old folder. *(Builder-check call.)*

### Old clients

Old clients ignore the new tables and routes. When an old client lowers a quantity, read-time clamping keeps every view consistent, and the next new-client write tidies the stored shares. The new column on `graded_copies` has to pass through the server untouched when an old client pushes a slab without it. Last write wins must not null out `folder_uid` from an old client's push: the server keeps the existing value when the field is absent, as `applyGradedPush` in `workers/portal/src/graded.ts` already does for `subgrades`. Known gap, accepted: if one device moves a slab to another folder while an old client edits the same slab, both edits replace the whole slab row, so one of them is lost (same as any slab edit today).

## Constraints

- Release order: deploy the portal (migration + routes) **before** tagging the client, as for decks, binders and slabs.
- DO SQLite: no large compound SELECTs. Query one table at a time in the Worker.
- Reads must stay fast on collections of tens of thousands of entries. Index `folder_items` by `(owner_id, game, folder_uid)` and `(owner_id, pkey, image_id)`.
- Copy wording follows the app's plain style ("Unfiled", "File into", "Move to…").

## Left to the builder

- Exact placement and styling of the pickers and the header within each surface (desktop, phone, web), following existing components.
- A cap on folders per game (suggest 50, like `MAX_BINDERS`).
- Collection page multi-select doesn't exist, so "Move to folder" for many cards at once is out of scope.
- Whether the folder filter also applies to Browse/Sets "owned" badges. Default: no, keep it on the Collection page only.
- Test approach. Follow `tests/` conventions; no heavy synthetic data (≤50k rows in a standalone script for any benchmark).
