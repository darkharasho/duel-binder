import {
  ABSENT_MS,
  GUESS_STABLE_FRAMES,
  GUESS_SWAP_FRAMES,
  FINISH_SWAP_FRAMES,
  PHOTO_SETTLE_MS,
  RECENT_CARDS,
  STABLE_FRAMES
} from '@shared/scan/thresholds'
import type { ScanDraft, ScanOutcome } from './resolve'

export interface ShowingTracker {
  /** The draft to count, once per showing of a card, else null. */
  push(now: number, outcome: ScanOutcome): ScanDraft | null
  /**
   * Nothing counts until the view clears, or settleMs pass (a hand swapping cards may never clear
   * it): a card just counted some other way, which live frames may take for its twin. `item`,
   * the card that counted, if any, is shown from then on, so it never counts again while held.
   */
  settle(now: number, item?: ScanDraft | null): void
  /**
   * The card last held back as counted lately (on a pile of scanned cards in view, say), until
   * a card counts or the view clears; else null.
   */
  heldBack(): ScanDraft | null
  reset(): void
}

/**
 * The cards, lowest id first, that are versions of the one Pokémon card a draft names, when its
 * options are several cards of one set: a Gem Pack numbers each version as a card of its own
 * (CBB7C 0801-0807), and every frame of the card offers them all. Else null.
 */
function versionCards(item: ScanDraft): number[] | null {
  const cards = [...new Set(item.options.map((o) => o.cardId))].sort((a, b) => a - b)
  if (cards.length < 2 || !cards.includes(item.cardId)) return null
  const set = item.options[0].setName
  return item.options.every((o) => o.setName === set) ? cards : null
}

/**
 * What makes two frames' cards one card to count. Mostly the card, but a One Piece card is its
 * printed number: its English and Japanese printings are separate cards, and a frame whose
 * language read fails (English) between ones that read Japanese would count it twice. Every
 * DON!! card shares one number, so a DON!! is its number and its leader, its Gold printing (a
 * separate card too, whose art hashes within a few points of the plain one's) included. A Gem Pack
 * card is its versions (versionCards): it reads as a stand-in version until its foil's pattern
 * names its own, which is the same card in view, not another.
 */
export function showingKey(item: ScanDraft): string {
  if (item.game === 'pkm') {
    const versions = versionCards(item)
    return versions ? `pkm:versions:${versions[0]}` : String(item.cardId)
  }
  if (item.game !== 'op' || !item.setCode) return String(item.cardId)
  const number = item.setCode.toUpperCase()
  return number === 'DON!!'
    ? `op:${number}:${item.name.replace(/\s*\(Gold\)\s*$/i, '')}`
    : `op:${number}`
}

/** A reverse holo's version: Reverse Holofoil, or a pattern one (Ascended Heroes' energy symbol and balls). */
const isReverse = (rarity: string): boolean =>
  rarity === 'Reverse Holofoil' || rarity.endsWith(' Pattern')

/**
 * A Pokémon draft's finish when it has settled which of a card's Normal (or Holofoil) and reverse
 * holo printings it is (the reverse check, applyReverseCheck, or the pattern read, applyAscPattern):
 * 'plain', or the reverse's own version, so a card's two pattern reverses are two finishes. Null
 * when it hasn't (still flagged) or the card has no reverse.
 */
export function finishOf(item: ScanDraft): string | null {
  if (item.game !== 'pkm' || item.flag !== null || item.guess) return null
  const mine = item.options.filter((o) => o.cardId === item.cardId)
  // A card with one printing has no other finish: a Gem Pack's ball versions are cards apart.
  if (mine.length < 2 || !mine.some((o) => isReverse(o.rarity))) return null
  if (item.rarity && isReverse(item.rarity)) return item.rarity
  return item.rarity === 'Normal' || item.rarity === 'Holofoil' ? 'plain' : null
}

/**
 * Turns per-frame outcomes into counted cards, one per showing. A card counts once it has been
 * recognized in stableFrames frames in a row. Frames are matched by card alone (showingKey): the same card
 * read by its code in one frame and its art in the next, or matched to another of its artworks,
 * is still one showing, and never counts again while shown. It counts again only after nothing
 * has been in view, in consecutive `none` frames, for absentMs, or once a different card has
 * counted. A card that was one of the last recentCards to count doesn't count again either until
 * the view clears: a pile of scanned cards in view never clears it, and the card on top shows each
 * time the one held over it is lowered. Unsure frames neither build nor break a streak, but they break an absence, since a
 * card is in view. A card whose art matches poorly (a holo, a full-art print, a case's glare)
 * flickers between recognized and far-art `none` frames, so one far-art `none` right after a
 * recognized frame counts as unsure; a second in a row is a real `none`.
 *
 * A Pokémon card's Normal and its Reverse Holofoil are one card but two to count: a pack often
 * holds both, shown one after the other. So the card shown, read as the other finish (finishOf)
 * for finishFrames in a row, counts again, once per finish until the view clears. A read whose
 * finish isn't settled is the card shown, whichever it was, and so is any read when the counted
 * one's finish wasn't settled.
 *
 * A best guess has to hold for guessFrames, so the frames that may yet read its language or number
 * come first. As it can't be taken back, it holds for swapFrames while a card shown hasn't cleared:
 * a brief guess of another card there is more likely the same card's twin than a new one, but a
 * hand swapping cards may never empty the view. Any frame of the card shown starts it over.
 */
export function createShowingTracker(
  opts: {
    stableFrames?: number
    guessFrames?: number
    swapFrames?: number
    absentMs?: number
    settleMs?: number
    recentCards?: number
    finishFrames?: number
  } = {}
): ShowingTracker {
  const stableFrames = opts.stableFrames ?? STABLE_FRAMES
  const guessFrames = opts.guessFrames ?? GUESS_STABLE_FRAMES
  const swapFrames = opts.swapFrames ?? GUESS_SWAP_FRAMES
  const absentMs = opts.absentMs ?? ABSENT_MS
  const settleMs = opts.settleMs ?? PHOTO_SETTLE_MS
  const recentCards = opts.recentCards ?? RECENT_CARDS
  const finishFrames = opts.finishFrames ?? FINISH_SWAP_FRAMES
  let streakOf: string | null = null
  let streak = 0
  let shown: string | null = null
  // The finish the card shown was counted as, when settled (finishOf).
  let shownFinish: string | null = null
  // The finishes of the card shown counted since the view cleared.
  let finishesCounted = new Set<string>()
  let absentSince: number | null = null
  let settledUntil = 0
  // The cards counted lately, newest first, since the view last cleared.
  let recent: string[] = []
  let held: ScanDraft | null = null
  // A card was recognized, and no `none` frame has come since.
  let justSeen = false

  const clearStreak = (): void => {
    streakOf = null
    streak = 0
  }
  const remember = (key: string): void => {
    recent = [key, ...recent.filter((k) => k !== key)].slice(0, recentCards)
  }

  return {
    push(now, outcome) {
      if (outcome.kind === 'none' && outcome.far && justSeen) {
        justSeen = false
        absentSince = null
        return null
      }
      if (outcome.kind === 'unsure') {
        absentSince = null
        return null
      }
      if (outcome.kind === 'none') {
        justSeen = false
        clearStreak()
        absentSince ??= now
        if (now - absentSince >= absentMs) {
          shown = null
          shownFinish = null
          finishesCounted = new Set()
          settledUntil = 0
          recent = []
          held = null
        }
        return null
      }
      absentSince = null
      justSeen = true
      if (now < settledUntil) return null
      const { guess } = outcome.item
      const key = showingKey(outcome.item)
      if (key === shown) {
        const finish = finishOf(outcome.item)
        // A frame naming no finish says nothing about its finish: a run of another finish goes on.
        // It still ends a run of another card, as any frame of the card shown does.
        if (finish === null) {
          if (!streakOf?.startsWith(`${key}:`)) clearStreak()
          return null
        }
        // Counted when no finish was named: the first one named is the card's, not another copy.
        if (shownFinish === null) {
          shownFinish = finish
          finishesCounted.add(finish)
          clearStreak()
          return null
        }
        if (finish === shownFinish) {
          clearStreak()
          return null
        }
        // The other finish of the card shown: its twin swapped in, or the read wavering.
        const finishKey = `${key}:${finish}`
        streak = finishKey === streakOf ? streak + 1 : 1
        streakOf = finishKey
        if (streak < finishFrames) return null
        clearStreak()
        shownFinish = finish
        if (finishesCounted.has(finish)) return null
        finishesCounted.add(finish)
        held = null
        return outcome.item
      }
      streak = key === streakOf ? streak + 1 : 1
      streakOf = key
      const needed = !guess ? stableFrames : shown === null ? guessFrames : swapFrames
      if (streak < needed) return null
      clearStreak()
      if (recent.includes(key)) {
        held = outcome.item
        return null
      }
      shown = key
      shownFinish = finishOf(outcome.item)
      finishesCounted = new Set(shownFinish ? [shownFinish] : [])
      held = null
      remember(key)
      return outcome.item
    },

    settle(now, item = null) {
      clearStreak()
      shown = item ? showingKey(item) : null
      shownFinish = item ? finishOf(item) : null
      finishesCounted = new Set(shownFinish ? [shownFinish] : [])
      held = null
      if (shown !== null) remember(shown)
      settledUntil = now + settleMs
    },

    heldBack() {
      return held
    },

    reset() {
      clearStreak()
      settledUntil = 0
      justSeen = false
      shown = null
      shownFinish = null
      finishesCounted = new Set()
      absentSince = null
      recent = []
      held = null
    }
  }
}
