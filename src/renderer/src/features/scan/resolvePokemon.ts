import { collectorNumberCandidates } from '@shared/scan/collectorNumber'
import { normalizeName } from '@shared/scan/names'
import {
  englishNameLikeness,
  japaneseNameLikeness,
  readsEnglishName,
  readsJapaneseName,
  type PokemonTextLanguage
} from '@shared/scan/pokemonLanguage'
import {
  ART_FAR_DISTANCE,
  ART_MATCH_DEPTH,
  ART_MAX_DISTANCE,
  PKM_ART_MIN_MARGIN,
  PKM_ART_MAX_DISTANCE_ANY_SET,
  PKM_GUESS_NAME_LIKENESS,
  PKM_NAME_ART_LEAD,
  PKM_NAME_IN_SET_CLEAR,
  PKM_NAME_IN_SET_LIKENESS,
  PKM_TWIN_MAYBE_ART,
  PKM_TWIN_OTHER_ART,
  PKM_GUESS_REPRINT_LEAD,
  PKM_GUESS_RULES,
  type PkmGuessRule
} from '@shared/scan/thresholds'
import { gemVersion } from '@shared/scan/gemPattern'
import type { ScanDraft, ScanPrinting } from '@shared/scan/types'
import type { RawSignals } from './engine'
import { applyAscPattern } from './ascVersion'
import { applyReverseCheck } from './reverseCheck'
import { pokemonVersion } from './vision/pokemonVersion'
import type { ResolveContext, ScanOutcome } from './resolve'

type Read = PokemonTextLanguage | 'zh-hans'

/** A Pokémon set code's collector number and total: "M6A 036/103" is 036 of 103. */
function numberOfCode(code: string): { number: string; total: string | null } | null {
  const printed = code.trim().split(/\s+/).at(-1) ?? ''
  const [number, total] = printed.split('/')
  return number ? { number, total: total ?? null } : null
}

/** A name without its accents: one catalog's "Poké Pad" is another's "Poke Pad". */
const unaccented = (name: string): string => name.normalize('NFKD').replace(/\p{M}/gu, '')

/**
 * The Simplified Chinese printings standing in for printings' cards, by the card each stands in
 * for. Most Chinese cards have no art of their own to match, so a Chinese card stands in for:
 * - the English card the catalog shows its art from (`art_twin_id`, chineseOfArt): a main set
 *   such as CSV6C gathers its cards from several English sets, renumbered;
 * - an English or Japanese card that prints its number, of the same total, under its name: a
 *   Chinese set is often its Japanese set's twin, card for card (30th Celebration and MEGA
 *   Expansion 30th Celebration share every number and name, Classic Collection included).
 * Within the picked set when one is picked.
 */
async function chineseTwins(
  printings: ScanPrinting[],
  ctx: ResolveContext
): Promise<Map<number, ScanPrinting[]>> {
  const out = new Map<number, ScanPrinting[]>()
  const inSet = ctx.setPrintings ? new Set(ctx.setPrintings.map((p) => p.printingId)) : null
  const add = (cardId: number, twins: ScanPrinting[]): void => {
    const list = out.get(cardId) ?? []
    for (const t of twins) if (!list.some((x) => x.printingId === t.printingId)) list.push(t)
    if (list.length) out.set(cardId, list)
  }
  const others = [
    ...new Set(printings.filter((p) => p.language !== 'zh-hans').map((p) => p.cardId))
  ]
  const linked = others.length ? ((await ctx.lookups.chineseOfArt?.(others)) ?? []) : []
  for (const { twinId, printing } of linked)
    if (!inSet || inSet.has(printing.printingId)) add(twinId, [printing])
  const asked = new Map<string, Promise<ScanPrinting[]>>()
  for (const p of printings) {
    if (p.language === 'zh-hans') continue
    const n = numberOfCode(p.setCode)
    if (!n) continue
    const key = `${n.number}/${n.total}`
    if (!asked.has(key)) asked.set(key, ctx.lookups.printingsByNumber({ setAbbrev: null, ...n }))
    const twins = (await asked.get(key)!).filter(
      (t) =>
        t.language === 'zh-hans' &&
        sameName(unaccented(t.name), unaccented(p.name)) &&
        (!inSet || inSet.has(t.printingId))
    )
    add(p.cardId, twins)
  }
  return out
}

/**
 * The cards whose art is close enough and within PKM_ART_MIN_MARGIN of the best, closest first. A
 * Pokémon card's English and Japanese twins share art, as do reprints, so they all come in and
 * the language or number decides between them rather than the margin. Null when the group
 * can't be trusted to be whole: an artwork in it is missing from the catalog, or every match
 * ranked falls inside the margin, so more may lie past the last.
 */
async function artGroup(raw: RawSignals, ctx: ResolveContext): Promise<number[] | null> {
  const [top] = raw.art
  // No set picked: a far match with nothing else agreeing is as likely the background.
  const max = ctx.setPrintings ? ART_MAX_DISTANCE : PKM_ART_MAX_DISTANCE_ANY_SET
  if (!top || top.distance > max) return []
  const near = raw.art.filter(
    (a) => a.distance <= max && a.distance <= top.distance + PKM_ART_MIN_MARGIN
  )
  if (near.length === raw.art.length && raw.art.length >= ART_MATCH_DEPTH) return null
  const cardOf = new Map(
    (await ctx.lookups.cardsForImages(near.map((a) => a.imageId))).map((c) => [c.imageId, c.cardId])
  )
  const cards: number[] = []
  for (const a of near) {
    const cardId = cardOf.get(a.imageId)
    if (cardId === undefined) return null
    if (!cards.includes(cardId)) cards.push(cardId)
  }
  return cards
}

/**
 * Whether a card of the same name and language as card matched too, past the art group's margin
 * but within ART_MAX_DISTANCE: likely a reprint whose reference is a poor product photo, which
 * the art can't tell from card. Other cards' art that close is rare.
 */
async function reprintBehind(
  raw: RawSignals,
  card: ScanPrinting,
  ctx: ResolveContext
): Promise<boolean> {
  const [top] = raw.art
  const behind = raw.art.filter(
    (a) => a.distance > top.distance + PKM_ART_MIN_MARGIN && a.distance <= ART_MAX_DISTANCE
  )
  if (!behind.length) return false
  const cards = (await ctx.lookups.cardsForImages(behind.map((a) => a.imageId))).map(
    (c) => c.cardId
  )
  const others = await ctx.lookups.printingsForCards(cards.filter((id) => id !== card.cardId))
  return others.some((p) => p.language === card.language && sameName(p.name, card.name))
}

/**
 * Whether the closest artwork is more than PKM_ART_MIN_MARGIN ahead of the closest one of a card
 * of another name, over every match ranked: asked of art found only by the holder search, which
 * looks at many more quads and so has more chances of a chance match. A match whose card isn't
 * known, ranked before any other name, can't be told and fails. With no other name ranked at
 * all, any is further than the last, which artGroup has already seen past the margin.
 */
async function clearOfOtherNames(raw: RawSignals, ctx: ResolveContext): Promise<boolean> {
  const [top] = raw.art
  const cardOf = new Map(
    (await ctx.lookups.cardsForImages(raw.art.map((a) => a.imageId))).map((c) => [
      c.imageId,
      c.cardId
    ])
  )
  const nameOf = new Map(
    (await ctx.lookups.printingsForCards(unique([...cardOf.values()]))).map((p) => [
      p.cardId,
      p.name
    ])
  )
  const name = (imageId: number): string | undefined => {
    const cardId = cardOf.get(imageId)
    return cardId === undefined ? undefined : nameOf.get(cardId)
  }
  const topName = name(top.imageId)
  if (topName === undefined) return false
  for (const a of raw.art) {
    const other = name(a.imageId)
    if (other === undefined) return false
    if (!sameName(other, topName)) return a.distance > top.distance + PKM_ART_MIN_MARGIN
  }
  return true
}

/**
 * Of cards, the one whose artwork comes closest and by how much ahead of the next: a card none of
 * whose artworks is ranked is further than the last ranked, so it is behind by at least that.
 * Null when the closest isn't ranked, or a card isn't and the ranking stopped short of
 * ART_MATCH_DEPTH (it holds every artwork searched, so that card's art wasn't searched at all).
 */
async function closestOf(
  raw: RawSignals,
  cards: number[],
  ctx: ResolveContext
): Promise<{ cardId: number; lead: number } | null> {
  const cardOf = new Map(
    (await ctx.lookups.cardsForImages(raw.art.map((a) => a.imageId))).map((c) => [
      c.imageId,
      c.cardId
    ])
  )
  const closest = new Map<number, number>()
  for (const a of raw.art) {
    const cardId = cardOf.get(a.imageId)
    if (cardId !== undefined && cards.includes(cardId) && !closest.has(cardId))
      closest.set(cardId, a.distance)
  }
  const ranked = [...closest].sort((a, b) => a[1] - b[1])
  if (!ranked.length) return null
  const [[cardId, best]] = ranked
  if (ranked.length > 1) return { cardId, lead: ranked[1][1] - best }
  if (raw.art.length < ART_MATCH_DEPTH) return null
  return { cardId, lead: raw.art[raw.art.length - 1].distance - best }
}

/** How much closer the closest of cards' artworks is than the closest of the next card's. */
async function artLead(raw: RawSignals, cards: number[], ctx: ResolveContext): Promise<number> {
  const cardOf = new Map(
    (await ctx.lookups.cardsForImages(raw.art.map((a) => a.imageId))).map((c) => [
      c.imageId,
      c.cardId
    ])
  )
  const seen = new Set<number>()
  const closest: number[] = []
  for (const a of raw.art) {
    const cardId = cardOf.get(a.imageId)
    if (cardId === undefined || !cards.includes(cardId) || seen.has(cardId)) continue
    seen.add(cardId)
    closest.push(a.distance)
  }
  return closest.length < 2 ? Infinity : closest[1] - closest[0]
}

/** The printings of the first collector number, over every code band read, that names any. */
async function byNumber(raw: RawSignals, ctx: ResolveContext): Promise<ScanPrinting[]> {
  const tried = new Set<string>()
  for (const text of raw.codeTexts) {
    for (const n of collectorNumberCandidates(text)) {
      const key = `${n.setAbbrev}|${n.number}|${n.total}`
      if (tried.has(key)) continue
      tried.add(key)
      const found = await ctx.lookups.printingsByNumber(n)
      if (found.length) return found
    }
  }
  return []
}

/** The card the first name read, in order, names; null when none does. */
async function nameRead(
  raw: RawSignals,
  ctx: ResolveContext
): Promise<{ cardId: number; name: string } | null> {
  for (const text of raw.nameTexts) {
    const match = await ctx.lookups.matchName(text)
    if (match) return match
  }
  return null
}

/**
 * Whether a name read agrees with the card: it is the card, or a card of the same name (a
 * Pokémon has many cards of one name). Names with no Latin letters are compared as they are,
 * as normalizeName leaves nothing of them.
 */
const sameName = (a: string, b: string): boolean =>
  normalizeName(a) ? normalizeName(a) === normalizeName(b) : a === b

const unique = (ids: number[]): number[] => [...new Set(ids)]

/** A set code's collector number, as printed: "BLK 085/86" and "85/86" are one number. */
const numberOf = (code: string): string =>
  (code.trim().split(/\s+/).at(-1) ?? '').replace(/^0+(?=\d)/, '')

/** A collector number with no leading zeros: "003" and "3" are one number. */
const bare = (n: string): string => n.replace(/^0+(?=\d)/, '')

/**
 * Whether a number read shows code's number (its total aside) and none shows a number of
 * twinCodes; never when a twin prints the same number.
 */
function readsOwnNumber(raw: RawSignals, code: string, twinCodes: string[]): boolean {
  const own = numberOfCode(code)?.number
  if (!own) return false
  const twins = new Set(twinCodes.flatMap((c) => numberOfCode(c)?.number ?? []).map(bare))
  if (twins.has(bare(own))) return false
  const read = new Set(
    raw.codeTexts.flatMap((t) => collectorNumberCandidates(t).map((n) => bare(n.number)))
  )
  return read.has(bare(own)) && ![...twins].some((n) => read.has(n))
}

/**
 * Whether a number read shows code's total, its number misread ("PED 03/088" for POR 083/088),
 * and no twin of twinCodes prints that total or has its number read: Trainer Kit and My First
 * Battle reprints are numbered of 30 or 48. Never when a twin prints the same total.
 */
function readsOwnTotal(raw: RawSignals, code: string, twinCodes: string[]): boolean {
  const own = numberOfCode(code)?.total
  if (!own) return false
  const twins = twinCodes.flatMap((c) => numberOfCode(c) ?? [])
  if (twins.some((t) => t.total === null || bare(t.total) === bare(own))) return false
  const reads = raw.codeTexts.flatMap((t) => collectorNumberCandidates(t))
  const twinNumbers = new Set(twins.map((t) => bare(t.number)))
  return (
    reads.some((n) => n.total !== null && bare(n.total) === bare(own)) &&
    !reads.some((n) => twinNumbers.has(bare(n.number)))
  )
}

/** Printed rarities, lowercased, that are mostly not foil. Any other rarity is a holo. */
const PLAIN_RARITIES = new Set(['common', 'uncommon', 'rare', 'promo', 'none'])

/**
 * Other sets' printings the scanned art could equally be, for the row's printing picker: a
 * reprint shares its original's art, so whichever set the scan picked may be wrong. They are the
 * cards of the named card's name and language whose art matched within ART_MAX_DISTANCE, and its
 * unseen twins (ScanPrinting.unseenTwinCodes), each only with an artwork, which the collection
 * needs to add it. The scan's own pick stands; these are only there to switch to.
 */
async function reprintsOf(
  raw: RawSignals,
  item: ScanDraft,
  ctx: ResolveContext
): Promise<ScanPrinting[]> {
  const own = item.options.filter((p) => p.cardId === item.cardId)
  const card = own.find((p) => p.printingId === item.printingId) ?? own[0]
  if (!card) return []
  const near = raw.art.filter((a) => a.distance <= ART_MAX_DISTANCE).map((a) => a.imageId)
  const others = near.length
    ? unique((await ctx.lookups.cardsForImages(near)).map((c) => c.cardId)).filter(
        (id) => id !== card.cardId
      )
    : []
  const found = others.length ? await ctx.lookups.printingsForCards(others) : []
  for (const code of new Set(own.flatMap((p) => p.unseenTwinCodes ?? []))) {
    const n = numberOfCode(code)
    if (n) found.push(...(await ctx.lookups.printingsByNumber({ setAbbrev: null, ...n })))
  }
  // A Gem Pack's versions are cards of their own that share the art: already offered, not reprints.
  const seen = new Set(item.options.map((p) => p.printingId))
  return found.filter((p) => {
    if (
      seen.has(p.printingId) ||
      p.cardId === card.cardId ||
      p.language !== card.language ||
      !p.imageIds.length ||
      !sameName(p.name, card.name)
    )
      return false
    seen.add(p.printingId)
    return true
  })
}

/** The usual versions of a card of this printed rarity, likeliest first. */
const baseVersions = (printedRarity: string | null | undefined): string[] =>
  !printedRarity || PLAIN_RARITIES.has(printedRarity.toLowerCase())
    ? ['Normal', 'Holofoil']
    : ['Holofoil', 'Normal']

/**
 * The card's draft, its versions to pick from: sure when it has one, else set to the version most
 * copies of its printed rarity are (baseVersions), flagged check-rarity, else flagged pick-printing
 * on the cheapest, which is only a placeholder (the overlay shows the range across them). A reverse holo is often the
 * cheapest, and the foil can't tell one yet.
 */
async function draft(
  cardId: number,
  raw: RawSignals,
  ctx: ResolveContext,
  via: ScanDraft['via'],
  versionCards?: number[]
): Promise<ScanDraft | null> {
  if (versionCards) return versionsDraft(cardId, versionCards, raw, ctx, via)
  const options = await ctx.lookups.printingsForCards([cardId])
  if (!options.length) return null
  const cheapest = (list: ScanPrinting[]): ScanPrinting =>
    list.reduce((a, b) => ((b.price ?? Infinity) < (a.price ?? Infinity) ? b : a))
  const printing = cheapest(options)
  const plain =
    baseVersions(options[0].printedRarity)
      .map((label) => options.filter((o) => o.rarity === label))
      .find((list) => list.length) ?? []
  const [top] = raw.art
  const imageId =
    top && printing.imageIds.includes(top.imageId) ? top.imageId : printing.imageIds[0]
  if (imageId === undefined) return null
  // The foil, when it names one of the versions for sure, is the version; else a range.
  const label =
    options.length > 1
      ? pokemonVersion(
          raw.version ?? null,
          options.map((o) => o.rarity)
        )
      : null
  const named = label === null ? null : options.filter((o) => o.rarity === label)
  const chosen = named?.length === 1 ? named[0] : plain.length ? cheapest(plain) : printing
  return {
    cardId,
    name: printing.name,
    imageId,
    printingId: chosen.printingId,
    setCode: chosen.setCode,
    rarity: chosen.rarity,
    options,
    flag:
      options.length === 1 || named?.length === 1
        ? null
        : plain.length
          ? 'check-rarity'
          : 'pick-printing',
    via,
    game: 'pkm',
    // Priced as the raw card either way; the key is left out for a bare one.
    ...(raw.slab ? { slab: true as const } : {})
  }
}

/**
 * The draft of a card whose versions are cards of their own (a Gem Pack's, see inChinese), every
 * version to pick from: on the version the foil's pattern names (gemVersion: energy symbol, Poké
 * Ball, Master Ball, logo stamp), or else on cardId's own printing, flagged pick-printing.
 */
async function versionsDraft(
  cardId: number,
  cards: number[],
  raw: RawSignals,
  ctx: ResolveContext,
  via: ScanDraft['via']
): Promise<ScanDraft | null> {
  const options = await ctx.lookups.printingsForCards(cards)
  // The version the foil's pattern names, when it names one; else the card stood in for, to pick.
  const told = gemVersion(raw.version?.gem, options)
  const own = told ?? options.find((o) => o.cardId === cardId)
  const imageId = own?.imageIds[0]
  if (!own || imageId === undefined) return null
  return {
    cardId: own.cardId,
    name: own.name,
    imageId,
    printingId: own.printingId,
    setCode: own.setCode,
    rarity: own.rarity,
    options,
    flag: told || options.length < 2 ? null : 'pick-printing',
    via,
    game: 'pkm',
    ...(raw.slab ? { slab: true as const } : {})
  }
}

/** Whether Chinese printings are all one set's, by one name: one card's versions. */
const versionsOfOne = (list: ScanPrinting[]): boolean =>
  list.every((p) => p.setName === list[0].setName && sameName(p.name, list[0].name))

/**
 * What a frame shows of a Pokémon card, named for certain only when art, number and language
 * agree on one card; else, where a PKM_GUESS_RULES rule allows, named as a best guess (`guess` on
 * the draft). A Chinese, European (or any other uncatalogued) card shares its art and often its number
 * with a Japanese or English twin, so a card is named only in a language read as English or
 * Japanese, or said to be Simplified Chinese (never read off the text: the scanner can't tell it
 * from a blurred English text box), where it is named through its twin (chineseTwins); anything
 * else, unread included, is `unsure` unless the name band nearly reads a name of the art's cards
 * (likelyInLanguage).
 *
 * - With a collector number read: the art's cards that carry it, or with no art close, the
 *   number's cards a name read agrees with; one of them in the read language is named,
 *   `via: 'code'`.
 * - Without: the art's cards; one of them in the read language is named.
 * - Either way, never a card with a reprint of its art that has no artwork to match
 *   (ScanPrinting.unseenTwin).
 * - Art found only by the holder search (artVia), never unless it is past the margin from every
 *   card of another name (clearOfOtherNames).
 * - Nothing at all, and the closest artwork past ART_FAR_DISTANCE: `none`, far.
 *
 * The language is read only once there's a card to name, and at most once; a read that fails
 * counts as unread. Unread, a card is still named when its name band reads as its English or
 * printed Japanese name (Chinese prints neither Latin names nor kana); the name decides only
 * among the cards the art and number already allow.
 */
export async function resolvePokemonSignals(
  raw: RawSignals,
  ctx: ResolveContext
): Promise<ScanOutcome> {
  if (!raw.found) return { kind: 'none' }
  const unsure: ScanOutcome = { kind: 'unsure' }
  let read: Promise<Read> | null = null
  const language = (): Promise<Read> =>
    (read ??= Promise.resolve()
      .then(() => ctx.readLanguage?.() ?? null)
      .catch(() => null))
  let names: Promise<string[]> | null = null
  const localNames = (): Promise<string[]> =>
    (names ??= Promise.resolve()
      .then(() => ctx.readLocalName?.() ?? [])
      .catch(() => []))

  const group = await artGroup(raw, ctx)
  if (group === null) return unsure
  const rules = ctx.guessRules ?? PKM_GUESS_RULES
  // Set once a rule has let something past that certainty wouldn't have.
  let guess = false
  const may = (rule: PkmGuessRule): boolean => {
    if (rules.includes(rule)) guess = true
    return rules.includes(rule)
  }
  if (
    raw.artVia === 'holder' &&
    group.length &&
    !(await clearOfOtherNames(raw, ctx)) &&
    !may('holder')
  )
    return unsure
  const numbered = await byNumber(raw, ctx)
  // A card with a reprint of its art that has no artwork of its own is named only as a guess: the
  // art can't tell them apart. A number read can, unless the reprint prints the same one, as a
  // Classic Collection reprint does its original's.
  // Nor is it a reprint when its product photo is other art: same name, same illustrator. A photo
  // only nearly that far could be either, so the card is named, marked as a guess.
  const untold = async (p: ScanPrinting): Promise<'yes' | 'maybe' | false> => {
    if (!p.unseenTwin) return false
    // A twin printed only in sets other than the picked ones isn't the card in hand: the user
    // said which set it is (Celebrations' Classic Collection Charizard and 30th Classic
    // Collection's differ only by the anniversary stamp, which the scanner doesn't read).
    if (ctx.setPrintings && p.unseenTwinCodes?.length) {
      const picked = new Set(ctx.setPrintings.map((s) => s.setCode))
      if (!p.unseenTwinCodes.some((c) => picked.has(c))) return false
    }
    const read = numbered.filter((n) => n.cardId === p.cardId).map((n) => numberOf(n.setCode))
    const told = !!p.unseenTwinCodes?.length && read.length > 0
    if (told && !p.unseenTwinCodes!.some((c) => read.includes(numberOf(c)))) return false
    // A read of the card's own number tells it from twins of other numbers, though its total is
    // misread ("003/903" for 003/103) and so finds no printing.
    if (p.unseenTwinCodes?.length && readsOwnNumber(raw, p.setCode, p.unseenTwinCodes)) return false
    // So does a read of its own total, its number misread, when no twin prints that total.
    if (p.unseenTwinCodes?.length && readsOwnTotal(raw, p.setCode, p.unseenTwinCodes)) return false
    const twins = p.unseenTwinImages ?? []
    if (!ctx.artDistance || !twins.length || twins.length < new Set(p.unseenTwinCodes).size)
      return 'yes'
    let closest = Infinity
    for (const twin of twins) {
      for (const own of p.imageIds) {
        const distance = await ctx.artDistance(own, twin)
        if (distance === null) return 'yes'
        closest = Math.min(closest, distance)
      }
    }
    if (closest >= PKM_TWIN_OTHER_ART) return false
    return closest < PKM_TWIN_MAYBE_ART ? 'yes' : 'maybe'
  }
  const named = async (cardId: number, via: ScanDraft['via']): Promise<ScanOutcome> => {
    const drafted = await draft(cardId, raw, ctx, via, versions.get(cardId))
    if (!drafted) return unsure
    // A Chinese card named through its twin is told from its reprints by the number already
    // (two Chinese cards at one name and number name neither), and having no art of its own, nor
    // an illustrator on record, every Chinese card of its name looks like an unseen twin.
    const twinned = stand.has(cardId) ? [] : drafted.options.filter((p) => p.unseenTwin)
    const twin = twinned.length ? await untold(twinned[0]) : false
    if (twin && !may(twin === 'maybe' ? 'twin-maybe' : 'twin')) return unsure
    // A best guess is left as it is: its language is assumed, not read. Judged only now, as the
    // twin decision above can make it one. The check leaves the options alone, so that decision
    // is the same either way.
    const item = guess
      ? drafted
      : applyAscPattern(applyReverseCheck(drafted, raw, ctx.reverseRefs), raw)
    const reprints = await reprintsOf(raw, item, ctx)
    const offered = reprints.length ? { ...item, options: [...item.options, ...reprints] } : item
    return { kind: 'recognized', item: guess ? { ...offered, guess: true } : offered }
  }

  /**
   * Chinese cards stood in for (chineseTwins), by card, and the card each stands in for: the art
   * and number are its twin's, so it ranks, and is checked for reprints, as its twin.
   */
  const stand = new Map<number, { twin: number; printing: ScanPrinting }>()
  const twinOf = (cardId: number): number => stand.get(cardId)?.twin ?? cardId
  /** A Chinese card standing for several cards that are one card's versions: all of them. */
  const versions = new Map<number, number[]>()
  /**
   * The Simplified Chinese cards among printings, own art or a twin's. A twin with several
   * Chinese cards (two sets that print one name at one number) can't say which: none. Unless
   * they're all one set's, by one name: a Gem Pack numbers each version of a card as a card of
   * its own (CBB7C 1501 to 1507), so they stand as the first, with the rest its versions.
   */
  const inChinese = async (printings: ScanPrinting[]): Promise<number[]> => {
    const ids = printings.filter((p) => p.language === 'zh-hans').map((p) => p.cardId)
    for (const [twin, list] of await chineseTwins(printings, ctx)) {
      const cards = unique(list.map((p) => p.cardId))
      if (cards.length !== 1 && !versionsOfOne(list)) continue
      const first = [...list].sort((a, b) => a.setCode.localeCompare(b.setCode))[0]
      stand.set(first.cardId, { twin, printing: first })
      if (cards.length > 1) versions.set(first.cardId, cards)
      ids.push(first.cardId)
    }
    return unique(ids)
  }
  const printingOf = (printings: ScanPrinting[], cardId: number): ScanPrinting =>
    printings.find((p) => p.cardId === cardId) ?? stand.get(cardId)!.printing

  /**
   * The cards among printings in the language read. With no language read, the name band
   * decides, never against the art: the English cards whose name the English read shows
   * (readsEnglishName), or the Japanese ones whose printed name the Japanese read shows
   * (readsJapaneseName); neither when both do. Text read as kanji alone (which the Japanese
   * model makes of a blurred English text box and of Chinese text alike) leaves the English name
   * only: a Chinese card prints its name in Chinese. Only with the art agreeing: without it, the
   * name read already stands for the card.
   */
  const inLanguage = async (printings: ScanPrinting[]): Promise<number[]> => {
    const lang = await language()
    if (lang === 'other') return []
    if (lang === 'zh-hans') return inChinese(printings)
    if (lang === 'en' || lang === 'ja')
      return unique(printings.filter((p) => p.language === lang).map((p) => p.cardId))
    if (!group.length) return []
    const en = printings.filter(
      (p) => p.language === 'en' && raw.nameTexts.some((r) => readsEnglishName(r, p.name))
    )
    if (lang === 'kanji') return unique(en.map((p) => p.cardId))
    const ja = printings.filter((p) => p.language === 'ja')
    const reads = ja.length ? await localNames() : []
    const jaNamed = ja.filter((p) => reads.some((r) => readsJapaneseName(r, p.localName ?? p.name)))
    if (en.length && jaNamed.length) return []
    return unique([...en, ...jaNamed].map((p) => p.cardId))
  }

  /**
   * With no language told, the cards whose name the name band nearly reads, in the language of the
   * nearest: Chinese text comes nowhere near either language's name, so the guess stays off a
   * Chinese card, which a guess at the language alone wouldn't.
   */
  const likelyInLanguage = async (printings: ScanPrinting[]): Promise<number[]> => {
    if (!rules.includes('language')) return []
    const lang = await language()
    if (lang !== null && lang !== 'kanji') return []
    const reads = await localNames()
    const likeness = (p: ScanPrinting): number =>
      p.language === 'en'
        ? englishNameLikeness(raw.nameTexts, p.name)
        : p.language === 'ja'
          ? japaneseNameLikeness(reads, p.localName ?? p.name)
          : 0
    const likely = printings.filter((p) => likeness(p) >= PKM_GUESS_NAME_LIKENESS)
    if (!likely.length) return []
    const nearest = likely.reduce((a, b) => (likeness(b) > likeness(a) ? b : a))
    return unique(likely.filter((p) => p.language === nearest.language).map((p) => p.cardId))
  }

  /**
   * The one card of printings to name: the language's, and when that leaves none or several, a
   * rule's best guess. Only among the art's cards, closest first; null when there's none.
   */
  const pick = async (printings: ScanPrinting[]): Promise<number | null> => {
    let ids = await inLanguage(printings)
    if (!group.length) return ids.length === 1 ? ids[0] : null
    if (!ids.length) {
      ids = await likelyInLanguage(printings)
      if (ids.length) may('language')
      else if ((await language()) === null && may('language-default'))
        ids = unique(printings.filter((p) => p.language === 'en').map((p) => p.cardId))
      if (!ids.length) return null
    }
    if (ids.length < 2) return ids[0] ?? null
    const rank = (id: number): number => group.indexOf(twinOf(id))
    const closest = [...ids].sort((a, b) => rank(a) - rank(b))[0]
    const name = printingOf(printings, closest).name
    const reprints = ids.every((id) => sameName(printingOf(printings, id).name, name))
    const lead = ctx.reprintLead ?? PKM_GUESS_REPRINT_LEAD
    const twins = unique(ids.map(twinOf))
    // Two Chinese cards standing in for one card: the art can't tell them apart.
    if (twins.length < ids.length) return null
    if (!reprints || (await artLead(raw, twins, ctx)) < lead) return null
    return may('reprint') ? closest : null
  }

  /**
   * With a set picked and no art matched, the set's card whose name the name band reads: a pale
   * full-art foil under room light (30th Celebration's Lapras 131) can hash as far from its own art
   * as from any other, though its name reads plainly. Among only the set's names an English read
   * needs no more than PKM_NAME_IN_SET_LIKENESS (englishNameLikeness), with every other name of
   * the set PKM_NAME_IN_SET_CLEAR behind; a Japanese one is read as readsJapaneseName has it. Two
   * cards of the set by that name (Lapras 017 and 131) are told by the art, the closest named, as
   * a guess, when PKM_NAME_ART_LEAD ahead of the other; else none. Either way the art, though
   * past ART_MAX_DISTANCE, must be closest to that name of all the set's cards: a card of another
   * set by a name the set has (any Pikachu, with a set picked over a mixed pile) is not.
   */
  const nameInSet = async (): Promise<ScanOutcome | null> => {
    const set = ctx.setPrintings
    if (!set?.length) return null
    const en = set.filter((p) => p.language === 'en')
    const likeness = new Map<string, number>()
    for (const p of en)
      if (!likeness.has(p.name)) likeness.set(p.name, englishNameLikeness(raw.nameTexts, p.name))
    const [best, next] = [...likeness].sort((a, b) => b[1] - a[1])
    const read =
      best &&
      best[1] >= PKM_NAME_IN_SET_LIKENESS &&
      (next?.[1] ?? 0) <= best[1] - PKM_NAME_IN_SET_CLEAR
        ? en.filter((p) => p.name === best[0])
        : []
    const jaSet = set.filter((p) => p.language === 'ja')
    const reads = jaSet.length ? await localNames() : []
    const ja = jaSet.filter((p) => reads.some((r) => readsJapaneseName(r, p.localName ?? p.name)))
    const ids = unique([...read, ...ja].map((p) => p.cardId))
    if (!ids.length) return null
    const top = await closestOf(raw, unique(set.map((p) => p.cardId)), ctx)
    if (!top || !ids.includes(top.cardId)) return null
    if (ids.length === 1) return named(ids[0], 'name')
    const closest = await closestOf(raw, ids, ctx)
    if (!closest || closest.lead < PKM_NAME_ART_LEAD) return null
    guess = true
    return named(closest.cardId, 'name')
  }

  if (numbered.length) {
    const name = group.length ? null : await nameRead(raw, ctx)
    const cards = numbered.filter((p) =>
      group.length
        ? group.includes(p.cardId)
        : !!name && (name.cardId === p.cardId || sameName(name.name, p.name))
    )
    if (cards.length) {
      const id = await pick(cards)
      return id === null ? unsure : named(id, 'code')
    }
    if (!group.length) return (await nameInSet()) ?? unsure
    if (!may('misread')) return unsure
  }

  if (!group.length) {
    const byName = await nameInSet()
    if (byName) return byName
    const [top] = raw.art
    return top && top.distance > ART_FAR_DISTANCE ? { kind: 'none', far: true } : unsure
  }
  const printings = await ctx.lookups.printingsForCards(group)
  const id = await pick(printings)
  if (id === null) return unsure
  // A Chinese card's reprints are its twin's.
  const card = printingOf(printings, twinOf(id))
  return (await reprintBehind(raw, card, ctx)) && !may('behind') ? unsure : named(id, 'art')
}
