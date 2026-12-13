# Rush Duel scanner (Rush step 3)

Date: 2026-12-12. Status: draft, awaiting the owner's approval. This is the short design that the Rush
Duel design (`2026-12-08-rush-duel-design.md`, **Step 3**) promised for its scanner. Each call
below is marked as the owner's or the builder's (mine). Numbers marked *measured* come from the
owner's desktop catalog (`~/.config/duel-binder/collection.db`, read 2026-12-12).

## Intent

Rush Duel is the fifth game. It's in the app for testers only (v0.124.0–v0.126.x): the Japanese
catalog from Yugipedia, each printing's own scan, and eBay prices. Scanning is off
(`features.scan: false` in `src/shared/games/rush.ts`), and the Rush design opens the game to
everyone only once the scanner passes a 0-wrong gate on the owner's photos. The owner wants to
scan their Japanese Rush cards in a session the way Yu-Gi-Oh! cards scan today.

This follows the One Piece and Magic scanner path: a layout profile, nightly art fingerprints, a
Rush-only resolver, then a gate on real photos in CI (owner's call, 2026-12-12: "1 is fine", for a
resolver of its own over running Rush through the Yu-Gi-Oh! one).

## Anti-goals (failure even if it technically works)

- **A wrong card, wrong printing or wrong rarity anywhere the scanner names one.** When it isn't
  sure, the user picks, and the stream overlay shows nothing or "not sure".
- **A wrong price.** "No price beats a wrong price." A Secret Rare never shows its Super Rare
  twin's price. A rarity the scanner didn't settle shows the choices' price range, the existing
  unsure-version rule, never one of them as if it were known.
- **Yu-Gi-Oh!, Pokémon, One Piece and Magic don't regress.** Their profiles, fingerprint files,
  resolvers and gate results stay byte-identical. Every existing CI gate passes at its current
  floor.
- **Slow scanning.** Per the owner's standing rule, report the time each card adds, and keep slow
  steps skippable.
- **Rush leaking early.** Scanning is for the owner and testers until the gate passes and the
  owner says go.
- **Hammering Yugipedia.** The fingerprint stage reads art at the pace the Rush art stage already
  keeps, and after the first run hashes only new or changed scans.

## What makes Rush different (measured)

- **Good reference art.** 6,837 printings of 3,285 cards. 6,191 printings have their own Yugipedia
  scan (6,224 `rush_images`, 30 of them official proof images). The other 646 show the card's
  main image as borrowed art, which is a scan of some other printing.
- **One code, several rarities: the big one.** 1,487 card + code pairs come in more than one
  rarity, covering 3,149 printings (46%). The commonest: Secret + Super (347 pairs), Rare + Secret
  (159), Common + Super (130), Over Rush + Secret + Ultra (124), Secret + Ultra (119), Over Rush +
  Ultra (113). Most of these share the same art and differ only in foil. Over Rush Rares are
  believed to have their own art, to be confirmed by hash distance in step 3.
- **Reprints across sets.** 1,167 cards are printed under more than one set code, so the same art
  appears in several sets. Art names the card; the code or the session's set names the printing.
- **The code is printed.** Every printing has an `RD/XXXX-JPnnn` code (`RD/KP16-JP025`,
  `RD/ORP4-JP055`, `RD/5TH1-JP125`). The Yu-Gi-Oh! `parseSetCode` (`src/shared/scan/setCode.ts`)
  already reads the `KP16-JP025` part, but drops the `RD/`.
- **One language.** Every Rush printing in the catalog is Japanese (`defaultLanguage: 'ja'`), so
  the scanner doesn't guess a language.
- **Same card size as Yu-Gi-Oh!** (421 × 614 art aspect in `rush.ts`), so the outline
  finder and warp need no change. The layout inside the card differs (bigger art, different code
  position), so it gets its own profile.

## Goals and order

Each step ships on its own, testers only. **The first plan covers steps 3a and 3b in full**,
since neither needs photos. Step 4 is planned in outline: its boxes, thresholds and code-band
position depend on the photos, so it gets a full plan once there are about 150 (my call; Rush
sessions are smaller than Magic rips).

1. **Step 3a: profile and fingerprints.** A `RUSH_PROFILE` measured on Yugipedia scans, plus a
   `fingerprints-rush` catalog stage that hashes reference art nightly and uploads its own file. No
   resolver yet, so scanning stays off.
2. **Step 3b: training photos.** Rush in Contribute on desktop and phone (typed or read `RD/` code,
   then the rarity), feeding a `rush/` folder in the private corpus repo
   (`duel-binder-scan-corpus`).
3. **Step 4: the resolver.** `resolveRush.ts` combines the art match, the code read and the set
   filter. Rarity is left to the user when one code has several (see **Rarity**). Turns
   `features.scan` on for testers.
4. **Step 5: the gate, then open.** `scan-rush-real.test.ts` runs in the CI `scan-photos` matrix
   with a floor and 0 wrong. When it passes and the owner says go, step 4 of the Rush design
   (`access: 'everyone'`) can follow.

## Non-goals

- **Reading the rarity from the foil, for now** (owner's call, 2026-12-12: option A). The Yu-Gi-Oh!
  rarity rules and look model (`rarity.ts`, `rarityCues`) stay off for Rush. Their tiers name
  Yu-Gi-Oh! rarities and have no Rush Rare, Over Rush Rare or Parallel. A later design can adapt
  them once the photos show which pairs actually come up.
- Telling Rush and Yu-Gi-Oh! cards apart automatically. The user scans in the game they've picked,
  as for every other game.
- Card backs, slabs, condition and misprints, beyond what the shared code already does for every
  game.
- Non-Japanese Rush cards (not in the catalog).

## Step 3a: profile and fingerprints

### Profile (my calls; boxes measured by the builder)

A `RUSH_PROFILE` in `src/shared/scan/profiles.ts`, added to `SCAN_PROFILES` as `rush`:

- **`artBoxes`:** the art window, measured on Yugipedia scans of a Normal Monster, an Effect
  Monster, a Fusion, a Spell, a Trap, a MAXIMUM piece and an Over Rush Rare. Pick one box that is
  art on all of them. The reference is cut to the same box.
- **`windows` / `windowArt` / `innerFrames`:** the printed art-window border, so a slightly-off
  outline still finds the art (Pokémon's rule). Each inner frame stays only if it finds one more
  card in the photos (One Piece's ablation rule).
- **`codeBands`:** where `RD/XXXX-JPnnn` is printed, with room for an outline a few percent off
  (`codeReach`, as One Piece). Whether `codeGray` helps is decided on photos.
- **`nameBand` / `textBox`:** the Japanese name and text aren't used to pick a printing in step 4.
  Leave them out unless the shared code needs them.
- **`rarityLook: false`, `foil: null`** (see **Non-goals**). **`holderSearch`:** off, as for Yu-Gi-Oh!
  (Pokémon's is on for toploaders). It's turned on if toploader or case photos miss. **`keepOutline: true`.**

### Fingerprints (my calls)

- **A `fingerprints-rush` stage** in `scripts/catalog/build.ts` (`STAGES`) and `catalog.yml`,
  next to `fingerprints-op` and `fingerprints-mtg`. It uploads to the portal key that already
  exists (`scan/rush/fingerprints.bin` in `workers/portal/src/scanFiles.ts`), with the existing
  hidden-game download auth (Bearer token, `gamesFor`) and the 90% shrink guard. Desktop and phone
  download it as they do One Piece's and Magic's. The portal route, R2 key and size cap need no
  change. Clients fetch fingerprints only for games with `features.scan` on
  (`src/main/index.ts`, `src/phone/refreshFingerprints.ts`), so in step 3a the builder checks the
  portal side with a tester's token. The full client download is checked when step 4 turns
  scanning on for testers.
- **One record per `rush_images` image** (each printing's own scan), with the printings that use
  it found through `set_rarity_code` (`rushPrintingImageId`).
- **Borrowed art is never fingerprinted** (the Rush design's rule). The 646 printings with no
  image id in `set_rarity_code` get no record and are found only by a code read. Their card's
  other printings still match by art, so in step 4 art can name the card while the code names the
  printing.
- **Proofs:** a proof is hashed for the printings that point at it. One proof file is often
  shared by every scan-less rarity of a code (`scripts/catalog/rush/rows.ts`), so a proof can
  name the card and code, never the rarity. The resolver treats rarities that share an image as
  same-art.
- **Ids** are `2^37 + pageId`, above 2^32, so the file uses format v2 (as Magic's does). Expect
  about 6.3k records, about 0.3 MB, against One Piece's 0.4 MB. If it comes out over 1 MB, stop and
  bring it back.
- **Same-art groups:** after hashing, the stage reports how many same-code rarity groups have
  reference images within `RUSH_SAME_ART` of each other (the same art) and how many don't (an
  Over Rush Rare, say). Step 4's rarity rule leans on this number, and the nightly report keeps it.
- **Reading (my call):** straight from Yugipedia through `YugipediaClient`
  (`imageUrlsByPageId`), one image at a time, the way Yu-Gi-Oh!'s printing-scan references and
  token art already are. Not through the portal's `/img`: a burst of misses there goes through the
  shared portal Worker, which has caused slowdowns before. A per-run budget (`RUSH_FINGERPRINT_BUDGET`,
  about 2,000 new hashes, newest sets first, like Magic's) and the per-game hash cache
  (`fingerprints-rush.sqlite`, in the catalog job's Actions cache) mean the first whole file takes
  about three nights, then each night hashes only new or changed scans. The file is uploaded as it
  grows; the shrink guard only refuses a smaller one. Scanning is off until step 4 anyway.
- **Fixture gate:** a small committed set (`tests/fixtures/scan-rush`, `make-fixtures.ts --game
  rush`) blocks the nightly upload if it fails, as for the other games.

## Step 3b: training photos (my calls)

- **Contribute** on desktop and phone learns Rush. The user types the code or lets the reader fill
  it in from the code band, needing two agreeing reads as One Piece does. Accepted forms:
  `RD/KP16-JP025`, `KP16-JP025` and `kp16 jp025`, normalised to `RD/KP16-JP025`, with set codes
  suggested as you type.
- **The code reader** is a new `src/shared/scan/rushCode.ts`. It runs `parseSetCode`'s
  prefix/region/number split and keeps only `JP` codes. It adds the `RD/` prefix and checks the
  code against the catalog's Rush codes. A read that names no printing is dropped, not guessed.
  Rush prefixes such as `KP16` and `ORP4` go through the same digit fixes, plus any Rush-only
  confusions the photos show.
- **The rarity** is picked in the version list, which already lists each rarity of a code as its
  own printing. Nothing is picked until the tester taps one, so each truth row names the exact
  printing.
- **Pulling:** `npm run scan:pull-training -- --game rush` writes `~/scan-capture/shots-rush/` and
  `~/scan-capture/rush-truth.json` in the `TruthRow` shape (`src/shared/training.ts`). The photos
  are then pushed to `rush/` in the corpus repo.
- **Which cards to shoot (ask the owner):** a normal session's worth, plus every same-code pair
  they own (e.g. a Super and a Secret of one code), Over Rush Rares, parallels, and some cards
  sleeved and some bare.

## Step 4: the resolver (my calls)

`src/renderer/src/features/scan/resolveRush.ts`, called from `resolveGame` in `resolve.ts`, where
the comment `// rush: scanner step` now stands (until then a Rush scan would fall into the
Yu-Gi-Oh! path, which is why scanning stays off). It follows `resolveOnePiece.ts`:

1. **Read the code** (`codeBands`, `rushCode.ts`). That gives a code, and from it the card and set.
2. **Match the art** against `fingerprints-rush`. That gives an image, and from it the card and
   every printing that uses that art.
3. **Settle the card and code:**
   - **Read and art agree** (the read code is a printing of the matched card): that code.
   - **Read only:** taken only if the art isn't confidently another card. If confident art
     disagrees, unsure. A read one character off a code of the confident art's card is a misread,
     and the art stands (One Piece's `oneDigitApart`).
   - **Art only:** if the card has one code, that code. If it has several (a reprint), the
     session's picked set narrows it. If that still leaves more than one, unsure, and the user
     picks the printing.
4. **Settle the rarity** (see **Rarity**).
5. **Thresholds:** `RUSH_ART_MIN_MARGIN` and `RUSH_SAME_ART` go in `thresholds.ts`, starting at One
   Piece's values and tuned on the corpus. They're never loosened to raise the score if that adds a
   wrong one.

**Code mode:** add `'rush'` to `CODE_MODE_GAMES` only if the photos show the code band reading
reliably. Magic's band didn't, and stayed out. Stream mode and the desktop scan window need nothing
Rush-specific beyond the resolver.

### Rarity (owner's call, 2026-12-12: "A", the user picks)

- **One rarity for the code:** recognized as that printing, with its price.
- **Several rarities, same art:** the card and code are recognized, and the row shows the code's
  rarities to pick from, with their price range. This is the existing unsure-version picker
  (`PrintingPicker`, `pickerOptions.ts`). The stream overlay shows "not sure" with no price until a
  rarity is picked.
- **Several rarities, different art** (an Over Rush Rare beside a Super Rare of the same code):
  the art match may settle the rarity, but only when the matched image is clearly closer than
  every other rarity's image of that code (`RUSH_ART_MIN_MARGIN`) and those are farther than
  `RUSH_SAME_ART` (a different artwork). This is my call. It counts in the gate like any other
  claim, and it's switched off if it adds a single wrong. The owner can veto it and keep the
  picker for every shared code.
- **No rarity guessed from foil or price**, and no "most likely" default. A wrong rarity is a
  wrong price.

## Step 5: the gate, then open

- **`tests/main/scan-rush-real.test.ts`** replays the corpus `rush/` at the app's crop, against a
  slim Rush-only `catalog.sqlite` plus `fingerprints-rush.bin` (Magic's `scripts/scan/mtg-corpus-work.ts`
  shows how). It's added to the `scan-photos` matrix in `.github/workflows/ci.yml` with `game:
  rush`. Magic's gate isn't in that matrix today; that's a separate fix, not part of this one.
- **Scoring:** right means the right card and code, with either the right rarity or a rarity
  pick whose choices include the right one. Rarity picks are counted on their own line, as Magic
  counts its foil defaults. **Wrong** is any wrong card, code or claimed rarity. **Unsure** (no
  code settled, such as a reprint across sets with no session set picked and no code read) is not
  right and not wrong. It doesn't count toward the floor and is reported with how many offered the
  right printing, as Magic's gate does.
- **The bar:** 0 wrong. The recognized floor is set from the first run (the Rush design's rule) and
  never lowered to pass.
- **Speed:** report median and p90 per card against One Piece's (~486 ms median). With about 6k
  records, the art match should add little. If the picker shows up on most cards, that's reported
  too, so the owner can decide when to start the foil follow-up.
- **Open:** on the owner's go, `features.scan: true` for everyone, then Rush step 4. Deploy the
  portal before any `v*` tag that needs it (standing order).

## Constraints

- **Deploy order:** portal before tag. The R2 key and route exist; any portal change ships first.
- **No heavy test data:** fingerprint and resolver tests use a few hundred records. Size and speed
  are measured in a capped standalone script.
- **Typecheck:** run `typecheck:web` and `typecheck:phone` separately before pushing.
- **Worktree:** other sessions commit in the main checkout, so build in a worktree.
- **Other games byte-identical:** the new profile, stage and resolver only ever run for `rush`.

## Left to the builder

- Exact boxes for the profile and code band, measured on scans and then on photos.
- Rush-only OCR confusions in `rushCode.ts`.
- Threshold values, within the 0-wrong rule.
- Whether `holderSearch` and each inner frame earn their place, by the ablation rule.
- How Contribute's picker lays out a code's rarities on the phone, following One Piece's and Magic's.
- The task order inside each step.

## Owner decisions

- 2026-12-12, approach: Rush gets its own resolver, profile and fingerprint file (option 1).
- 2026-12-12, rarity: when one code has several rarities, the user picks (option A). Reading it
  from the foil is a later design.
- 2026-12-13, order: step 4 built before tester photos; thresholds start at One Piece's values and
  are tuned in step 5's gate.
