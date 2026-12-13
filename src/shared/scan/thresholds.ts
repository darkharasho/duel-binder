// Every scan confidence threshold lives here so they can be retuned against real photos.
// Distances are Hamming distances out of 256 bits.

/** Largest art distance still accepted as a match. */
export const ART_MAX_DISTANCE = 80
/** Largest art distance accepted when the lookup is restricted to the picked set. */
export const ART_MAX_DISTANCE_IN_SET = 80
/**
 * Pokémon with no set picked: largest art distance accepted. Over every Pokémon artwork a desk, a
 * card back or another game's card finds one within 80 by chance (76-80 on background frames);
 * 74 dropped 4/4 background and 34/36 other-game false hits for 1 net real photo on the gate.
 */
export const PKM_ART_MAX_DISTANCE_ANY_SET = 74
/**
 * Distance of the closest artwork of a different card minus the best distance, needed to trust
 * the best.
 */
export const ART_MIN_MARGIN = 10
/**
 * How far behind the closest a Pokémon artwork may be and still be in its art group, which the
 * language or number then decides: reprints' and twins' reference scans of one artwork differ by
 * 20 bits and more, where Yu-Gi-Oh's ART_MIN_MARGIN is 10.
 */
export const PKM_ART_MIN_MARGIN = 24
/**
 * One Piece: how far ahead of the closest artwork of another number the best must be to trust it,
 * and how close two printings' artworks of one number must be to count as the same art (an
 * English card and its Japanese twin, a reprint in a premium booster), which the number read or
 * the user then decides. The art box is cut above Bandai's SAMPLE stamp; on TCGplayer's
 * stamp-free OP-01 scans the right card was a median 6 bits away and the nearest other card 90
 * further, but there are no phone photos yet, so both start where Pokémon's group margin is.
 */
export const OP_ART_MIN_MARGIN = 24
export const OP_SAME_ART = 24
/**
 * Magic (resolveMagic.ts): the lead a look needs over the closest look of another card, and how
 * close another look of the same card must be to be taken along as a choice. 16 (One Piece's 24
 * left two near Reality Fracture photos unsure; 16 named them, 0 wrong across the 435).
 */
export const MTG_ART_MIN_MARGIN = 16
export const MTG_SAME_ART = 24
/**
 * Rush Duel (resolveRush.ts): the lead the closest art needs over another card's, and how close two
 * printings' arts must be to count as the same (a Secret Rare and its Super Rare twin, a reprint).
 * At One Piece's values, untuned until step 5's photo gate. RUSH_SAME_ART also tells the
 * fingerprint stage's report which rarities of one code share their art.
 */
export const RUSH_ART_MIN_MARGIN = 24
export const RUSH_SAME_ART = 24
/**
 * A Japanese card's printed name is evidence of its language (readsJapaneseName) with this many
 * kana and kanji or more, and may be read one letter off with JA_NAME_FUZZY_LENGTH.
 */
export const JA_NAME_MIN_LENGTH = 3
export const JA_NAME_FUZZY_LENGTH = 5
/** The same for an English card's name (readsEnglishName), in letters and digits. */
export const EN_NAME_MIN_LENGTH = 4
export const EN_NAME_FUZZY_LENGTH = 7
export const EN_NAME_FUZZIER_LENGTH = 12
/**
 * How much closer than its card art a reference scan of an art variant (an overframe, say) must
 * match a photo for the photo to be taken for that variant's printings (see artFamily in
 * resolve.ts). On the owner's photos, overframe and manga-art printings beat their card art by
 * 46-96; plain printings were beaten by another art's scan by at most 28 (alternate QCAC arts at
 * 12-16).
 */
export const ART_REF_MIN_MARGIN = 32
/**
 * How much closer one tone's scans (a Manga-Style card's Color or Monochrome) must match a photo
 * than the other tone's for the photo to be taken for that tone (see artFamily in resolve.ts);
 * nearer than that, both are left to pick from. The art hash is luminance only, but a colour
 * painting and its monochrome inks differ in it: on the owner's 11 YAC1 photos the right tone
 * was closer every time, by 4 to 42 bits (4, 8 and 8 the least). Colour itself is no help there:
 * foil glare and the camera's blue cast make monochrome foils read as saturated as colour ones.
 */
export const ART_TONE_MIN_LEAD = 8
/**
 * A card-shaped thing in view whose closest artwork is further off than this, and that reads as
 * no card by code or name, is taken for something else (a book, the deck on the desk): nothing in
 * view, rather than a card it couldn't recognize.
 */
export const ART_FAR_DISTANCE = 100
/**
 * A card outline whose art comes this close to one of the game's card backs (cardBacks.ts), and
 * that overlaps the card the art was matched on, is a card back: nothing is named unless the
 * card's art matches closer still. On the owner's frames (each back's own reference left out),
 * card-back outlines came 16-36 from the others, and no real card's outline closer than 102.
 */
export const CARD_BACK_MAX_DISTANCE = 64
/** Closest artworks fetched per frame, so a different card shows up past a card's alternate arts. */
export const ART_MATCH_DEPTH = 20
/**
 * Without fingerprints, a card-shaped outline around the likeliest one replaces it only when it
 * is at least this many times its area: a card is about 1.44-1.5x its art-and-text frame, while
 * a sleeve is only about 1.18x the card in it.
 */
export const NEST_MIN_GROWTH = 1.3
/**
 * ...or when the likeliest one starts at least this share of the outer one's length in from one
 * of its ends: a frame inside the card starts below the name bar, while a sleeve's end is only a
 * few percent past the card's.
 */
export const NEST_MIN_END_INSET = 0.1
/**
 * Share of its size by which the straightened card's art box is also tried grown, shrunk and moved
 * (see jittered), for the card the outline finder settled on: an outline a few percent off, as a
 * case's or sleeve's edge makes, moves the art box as far and costs the hash dozens of bits.
 */
export const ART_BOX_JITTER = 0.03
/**
 * A card-shaped outline round another counts as a case or toploader holding it (and goes after
 * it among the candidates) when the border between them is at least this many card widths on
 * every side (a sleeve's or the card's own printed edge is thinner)...
 */
export const HOLDER_MIN_BORDER = 0.02
/** ...at most this many... */
export const HOLDER_MAX_BORDER = 0.35
/**
 * ...and its widest side at most this many times its narrowest: a case's border is the same all
 * round, while a card's art-and-text frame sits about four times deeper below its top than above
 * its bottom.
 */
export const HOLDER_EVENNESS = 2.5
/**
 * ...and the border is see-through: on at least HOLDER_CLEAR_SIDES sides it differs from what
 * lies just outside by at most this much (mean absolute difference per channel, 0-255).
 */
export const HOLDER_MAX_CONTRAST = 45
export const HOLDER_CLEAR_SIDES = 2
/** Lowest name similarity (1 - levenshtein / maxLen) accepted. */
export const NAME_MIN_SCORE = 0.8
/** Best name score minus second-best score needed to trust the best. */
export const NAME_MIN_MARGIN = 0.05
/** Consecutive frames that must agree before a card counts. */
export const STABLE_FRAMES = 2
/** How long a card must be gone before the same card can count again. */
export const ABSENT_MS = 600
/**
 * How many of the cards counted lately don't count again until the view clears (tracker.ts): the
 * cards a pile of scanned ones in view shows on top as each new card is lowered onto it.
 */
export const RECENT_CARDS = 3
/**
 * Frames in a row the card shown must read as its other finish (a Normal's Reverse Holofoil, or
 * back) to count again: its twin swapped in, not a held card's finish read wavering.
 */
export const FINISH_SWAP_FRAMES = 4

// Rarity from the card's look, tuned on real webcam photos. A reading of the name's ink counts
// only when it is a line of text where a name starts.
/** The name's text line must start within this share of the name band's width. */
export const NAME_INK_MAX_LEFT = 0.1
/** ...be at least this share of the band's height tall... */
export const NAME_INK_MIN_HEIGHT = 0.45
/** ...hold at least this many letters and marks... */
export const NAME_INK_MIN_BLOBS = 5
/**
 * ...and this many times the blobs the other ink finds: a blurred frame reads as much light
 * texture as dark.
 */
export const NAME_INK_MIN_DOMINANCE = 1.25
/** Gold ink: its hue in this range of degrees... */
export const NAME_GOLD_HUES = [30, 70] as const
/** ...at least this saturated (0–1)... */
export const NAME_GOLD_MIN_SATURATION = 0.25
/** ...and this many degrees from the bar's hue, so a gold-tinted bar's own colour doesn't count. */
export const NAME_GOLD_MIN_HUE_GAP = 20
/** Silver ink: lighter than the bar and at most this share of its saturation... */
export const NAME_SILVER_MAX_SATURATION_RATIO = 0.65
/** ...or at most this saturated outright (for a grey bar)... */
export const NAME_SILVER_MAX_SATURATION = 0.1
/** ...or its coloured pixels spread over hues this much (1 - mean resultant length). */
export const NAME_SILVER_MIN_HUE_SPREAD = 0.35
/**
 * A dark name rules prismatic out (off pale bars) only when its ink is at least this much darker
 * than the bar, in luma 0-1. Of 30 prismatic names that read dark on dark-name frames over the
 * eBay photos, TCGplayer and Yugipedia scans and their degraded copies, none reached it (the
 * darkest 0.207); 182 of 335 plain names there did.
 */
export const NAME_PRISMATIC_MAX_DARK_CONTRAST = 0.21
/** Frames of one showing that must read the name's ink before it decides the rarity. */
export const RARITY_MIN_READINGS = 2
/** Share of those readings that must agree. */
export const RARITY_MIN_AGREEMENT = 0.8
/** Latest readings of the card in view that are kept. */
export const RARITY_MAX_READINGS = 10
/** Common words of one language a read of a card's text needs before its language counts. */
export const LANGUAGE_MIN_WORDS = 3
/** Lowest OCR confidence (0-100) at which a read of a card's text names its script. */
export const LANGUAGE_MIN_CONFIDENCE = 28
/** OCR confidence the best script's read needs over every other script's. */
export const LANGUAGE_MIN_MARGIN = 5
/** Characters of its own script a non-Latin read needs, so garbage in it doesn't count. */
export const LANGUAGE_MIN_SCRIPT_CHARS = 5
/** Latin letters a read of a Pokémon card's text needs before it counts as English. */
export const LANGUAGE_MIN_LATIN_CHARS = 8
/**
 * Japanese Pokémon card words (ポケモン, ダメージ, ...) a read needs before it counts as Japanese:
 * the Japanese model makes kana of noise, but not these words.
 */
export const LANGUAGE_MIN_JA_WORDS = 2
/** Frames a card's text is read on to tell its language before it's taken in its first one. */
export const LANGUAGE_MAX_READS = 3
/** Past LANGUAGE_MAX_READS, frames between further reads of a Pokémon card held in view. */
export const LANGUAGE_RETRY_FRAMES = 8
/**
 * Where a Pokémon card that can't be named for certain may be named as a best guess (ScanDraft.guess),
 * by what stood in the way of certainty:
 * - language: its text told no language, but its name band nearly reads a card's name
 *   (PKM_GUESS_NAME_LIKENESS).
 * - language-default: its text told no language and nothing else did either; English.
 * - reprint: several cards of one name in the language; the closest art.
 * - misread: a number naming nothing in the art group; taken as a misread and ignored.
 * - twin: a reprint with no artwork to match (ScanPrinting.unseenTwin).
 * - twin-maybe: such a reprint whose product photo may be other art (PKM_TWIN_MAYBE_ART).
 * - behind: a reprint past the art group's margin (reprintBehind).
 * - holder: art found by the holder search, with another name close (clearOfOtherNames).
 */
export type PkmGuessRule =
  | 'language'
  | 'language-default'
  | 'reprint'
  | 'misread'
  | 'twin'
  | 'twin-maybe'
  | 'behind'
  | 'holder'
/**
 * The rules on, the most right answers with wrong at most PKM_MAX_WRONG_SHARE on the owner's photos
 * and overall (tests/main/scan-pkm-guess-curve.test.ts replays the others). Language-default costs
 * 12 Chinese photos; twin is right less often than wrong.
 */
/**
 * With a set picked and no art matched, two cards of the set whose name the name band reads are
 * told apart by the art when the closest is this far ahead of the other (resolvePokemon's
 * nameInSet). On the owner's 30th Celebration Lapras 131 photos (art 108–114, nothing within
 * ART_MAX_DISTANCE), it led Lapras 017 by 12 and 16 on the two whose name read.
 */
export const PKM_NAME_ART_LEAD = 10
/**
 * With a set picked and no art matched, how nearly the name band must read a name of the set
 * (englishNameLikeness), and how far behind every other name of the set must come: the set's few
 * names are far apart, so a read as garbled as "LaAprase" (0.83 to Lapras, at most 0.33 to any
 * other 30th Celebration name) still says which.
 */
export const PKM_NAME_IN_SET_LIKENESS = 0.8
export const PKM_NAME_IN_SET_CLEAR = 0.3
export const PKM_GUESS_RULES: readonly PkmGuessRule[] = [
  'language',
  'reprint',
  'misread',
  'twin-maybe',
  'holder'
]
/**
 * How nearly a name band must read a card's name (englishNameLikeness, japaneseNameLikeness) for
 * the language rule. On the 200 photos whose art matched and whose text told no language, 0.5
 * reached 40 English and 16 Japanese photos and 1 in the wrong language; no Chinese one reached
 * even 0.4.
 */
export const PKM_GUESS_NAME_LIKENESS = 0.5
/**
 * How far an unseen twin's product photo must be from a card's art to be other art of the same
 * name and illustrator. Over the 1,058 English pairs, reprints sit mostly under 100 (poor product
 * photos reach about 104) and other art gathers at 120 to 130.
 */
export const PKM_TWIN_OTHER_ART = 120
/**
 * Below PKM_TWIN_OTHER_ART, how far a product photo must be for the card to be named as a best
 * guess, not left unnamed. From here up the pairs are a mix: 30th Celebration's 031 and its
 * same-artist Trainer Gallery Pikachu at 110 are other art, Energy Search's reprint at 110 isn't.
 */
export const PKM_TWIN_MAYBE_ART = 100
/**
 * How much closer the closest reprint's art must be than the next's for the reprint rule to name
 * it. Art hardly tells reprints apart: of 35 guesses, 15 were right with no lead asked, 12 of 30
 * at 2, 9 of 16 at 4. None is asked: a sleeved card's art often ties its reprints exactly, its
 * number can't be read, and a flagged guess beats it never counting.
 */
export const PKM_GUESS_REPRINT_LEAD = 0
/**
 * The same lead for a photo. It's taken to be sure, with time to read the number instead, and with
 * no lead it named the right Pokémon's wrong printing three times as often (21 wrong to 7 of 719).
 */
export const PKM_PHOTO_REPRINT_LEAD = 1
/**
 * Consecutive frames a best guess must hold before it counts: past every frame that may still
 * read the language, so a certain answer gets its chance first.
 */
export const GUESS_STABLE_FRAMES = LANGUAGE_MAX_READS + 1

/**
 * Consecutive frames a best guess of another card must hold while a counted card hasn't cleared. A
 * hand swapping toploaders rarely leaves the view empty, and those cards are mostly guesses.
 */
export const GUESS_SWAP_FRAMES = GUESS_STABLE_FRAMES * 2

// A Pokémon card's version from its foil. Texture is the median fine texture of a region of the
// straightened card, in luma levels (vision/foil.ts). On real photos the frame's doesn't tell a
// reverse holo from a normal card, so only Holofoil is ever named (pokemonVersion).
/** A frame texture at least this reads as foil on the frame (reverse holo), naming nothing... */
export const VERSION_FRAME_FOIL_MIN = 2
/** ...and at most this as a plain frame. */
export const VERSION_FRAME_PLAIN_MAX = 0.6
/** An art-window texture at least this reads as foil on the art (holo). */
export const VERSION_ART_FOIL_MIN = 6
/** The foiled region must be this many times as textured as the other (frame against art). */
export const VERSION_OTHER_RATIO = 2
/** ...and this many times as textured as the card's text box, which noise and detail hit too. */
export const VERSION_REFERENCE_RATIO = 1.5

// A graded slab's label block, tuned on 144 eBay and owner slab photos, 78 live Yu-Gi-Oh! slab frames
// on a light wooden desk, and ~3,000 bare, sleeved and toploader photos and frames (3 taken as slabs). Boxes are in card widths and
// heights from the card's top-left corner (u across, v down), so they hold at any distance.
/** The label block sits above the card: v from here... */
export const SLAB_LABEL_V = [-0.26, -0.06] as const
/** ...and u from here (a label is about as wide as the card). */
export const SLAB_LABEL_U = [0.08, 0.92] as const
/**
 * How far up the label window is also tried, in the card's heights: a Pokémon card fills its
 * case's well, a smaller Yu-Gi-Oh! card sits lower in the same case, its label further above it.
 */
export const SLAB_LABEL_LIFTS = [0, 0.03, 0.06, 0.09, 0.12, 0.15, 0.18, 0.21, 0.24] as const
/** A label sample at least this bright (luma 0-255) counts as the label's paper... */
export const SLAB_LABEL_MIN_BRIGHT = 170
/** ...and this share of the label box must be paper. */
export const SLAB_LABEL_MIN_PAPER_SHARE = 0.6
/**
 * Text is where a row of the label box flips between paper and a sample this much darker, at
 * least this many times over the whole box (a plain strip, or a margin, flips none).
 */
export const SLAB_INK_DARKER_BY = 80
export const SLAB_TEXT_MIN_FLIPS = 36
/**
 * The label's paper must be this much brighter (luma) than the holder beside it and the strip
 * above it, which is plastic over the desk: a bright desk or a card sleeve's glare isn't a label.
 */
export const SLAB_MIN_CONTRAST = 30
/** ...on at least this many of its three sides (left, right, above)... */
export const SLAB_MIN_CONTRAST_SIDES = 2
/** ...and at least this much brighter on every side: a card's own white border is barely so. */
export const SLAB_MIN_CONTRAST_ALL = 20
/**
 * PCG's "Metal Tags" slab has an engraved silver or gold plate below the card in a black holder,
 * its text cut into a hieroglyph pattern: only part of it is paper-bright (a quarter to a half),
 * but it is busy. Looked for only below a card whose art says which way up it is (holder.ts
 * plateBelow), in SLAB_LABEL_V's window turned below the card, at SLAB_LABEL_LIFTS. Tuned on two
 * PCG photos (silver, gold) against ~880 bare, toploader and slab photos of all games whose art
 * matched (one, an outline round a card's art with its text box below, passed all but the gap).
 * This share of the window paper-bright (SLAB_LABEL_MIN_BRIGHT)...
 */
export const SLAB_PLATE_MIN_PAPER_SHARE = 0.2
/** ...flipping to ink (as SLAB_TEXT_MIN_FLIPS) at least this often... */
export const SLAB_PLATE_MIN_FLIPS = 50
/** ...its paper this much brighter (luma) than left, right and beyond it (as SLAB_MIN_CONTRAST)... */
export const SLAB_PLATE_MIN_CONTRAST = 40
/**
 * ...and the holder's strip between the card's edge and the plate, at v from here (as the window's
 * v: negative, toward the plate), at most this share of the window's mean luma (PCG's 0.44 silver,
 * 0.53 gold; the text box under an art outline 0.73).
 */
export const SLAB_PLATE_GAP_V = [-0.05, -0.015] as const
export const SLAB_PLATE_MAX_GAP_SHARE = 0.62

/** Frames a photo looks at, this far apart, stopping at the first that names a card for certain. */
export const PHOTO_FRAMES = 3
export const PHOTO_GAP_MS = 150
/** How long a card stays in view undecided before the loop takes a photo of it unasked. */
export const AUTO_PHOTO_MS = 2500
/** Photos taken unasked of one card in view: it may be held better for the second. */
export const AUTO_PHOTO_TRIES = 2
/** After a photo, the live scan counts nothing until the view clears, or this long at most. */
export const PHOTO_SETTLE_MS = 4000

/** The window of kept frames a tilt reads. */
export const TILT_MS = 2000
/**
 * A background read with no usable reading this long after its card counted ends; it keeps no
 * more frames and asks for no more readings.
 */
export const TILT_READ_MS = 6000
/**
 * The spacing of the frames a reading reads: the live loop's FRAME_MS (useScanLoop.ts), since the
 * read uses the live loop's own frames. The model's fit samples clips on the same grid.
 */
export const TILT_FRAME_MS = 200
/** How often the kept frames are read again after the first window. */
export const TILT_RETRY_MS = 500
/**
 * A reading needs at least this many frames. A TILT_MS window on the TILT_FRAME_MS grid holds at
 * most 10, and a frame is lost now and then (a Yu-Gi-Oh! card's held outline slips and the card
 * is searched for again), so the floor leaves room for a couple.
 */
export const TILT_MIN_FRAMES = 8
/** Frames kept at most (about 31 MB of RGB at 421x614). */
export const TILT_MAX_FRAMES = 40
/**
 * A reading needs at least this much motion in the art (0-255 luminance): the 10th percentile
 * of motion over the tilt fit's webcam windows on the TILT_FRAME_MS grid, which fit-tilt.ts
 * prints.
 */
export const TILT_MIN_MOTION = 24.8
/**
 * Largest art distance at which a frame is kept for a tilt. Looser than ART_MAX_DISTANCE: a
 * tilted foil's glare moves its art's hash, and those frames carry the most of its finish. Still
 * tight enough that a hand or a bad outline over the held card's art isn't kept.
 */
export const TILT_MAX_ART_DISTANCE = ART_MAX_DISTANCE * 1.5

/** Reverse holo check: a body this much darker than the Normal reference (ratio) is Reverse. */
export const REVERSE_BODY_LUM_MAX = 0.69
/** Reverse holo check: body brightness spread this far above the reference's is Reverse. */
export const REVERSE_SPREAD_MIN = 0.2

/**
 * Gem Pack patterns (gemPattern.ts), as template correlations. Tuned on 66 of the owner's Gem Pack
 * Vol. 7 photos, each card's own photos left out of its templates: 17/17 Poké Ball, 13/14 Master
 * Ball, 13/18 energy and 3/4 stamped named, none wrong. The glitter versions match no template
 * past 0.56, the stamp past 0.48.
 */
export const GEM_BALL_MIN = 0.65
export const GEM_MASTER_MIN = 0.65
export const GEM_ENERGY_MIN = 0.55
export const GEM_STAMP_MIN = 0.55
/** How far a symbol's template must beat the others': the near one, and the far one(s). */
export const GEM_MARGIN_NEAR = 0.05
export const GEM_MARGIN_WIDE = 0.12

/**
 * Ascended Heroes' reverse patterns (ascPattern.ts): the floor on how well a symbol shows at all
 * (Normal art reads well under it), and how far the lean between energy and the card's other
 * pattern must go either way. Set by scripts/scan/asc-patterns.ts on Grimmeister's frames, held out
 * by card, for no wrong pattern and no Normal art named.
 */
export const ASC_SYMBOL_MIN = 0.55
export const ASC_LEAN_MIN = 0.2
