// Pure helpers for the set-wide sweep: no I/O, no imports from app code.
import { isSingleCard, askingPrice } from './price.js'

// Title tokens -> the catalog's set_rarity names.
export const RARITY_ALIASES = Object.freeze({
  N: 'Common',
  Common: 'Common',
  R: 'Rare',
  SR: 'Super Rare',
  UR: 'Ultra Rare',
  SE: 'Secret Rare',
  SCR: 'Secret Rare',
  PSE: 'Prismatic Secret Rare',
  PSER: 'Prismatic Secret Rare',
  QCSE: 'Quarter Century Secret Rare',
  QCSCR: 'Quarter Century Secret Rare',
  UL: 'Ultimate Rare',
  Relief: 'Ultimate Rare',
  CR: "Collector's Rare",
  NP: 'Normal Parallel Rare',
  'N-P': 'Normal Parallel Rare',
  Parallel: 'Normal Parallel Rare',
  UPR: 'Ultra Parallel Rare',
  GR: 'Gold Rare',
  GMR: 'Grand Master Rare',
  NR: 'Normal Rare',
  // Spelled-out names, so a longer one swallows the short tokens inside it.
  'Quarter Century Secret Rare': 'Quarter Century Secret Rare',
  'Quarter Century Secret': 'Quarter Century Secret Rare',
  'Prismatic Secret Rare': 'Prismatic Secret Rare',
  // Sellers write it as one word as often as two; never bare, for Grandmaster of the Six Samurai.
  'Grand Master Rare': 'Grand Master Rare',
  'Grandmaster Rare': 'Grand Master Rare',
  'Starlight Rare': 'Starlight Rare',
  'Prismatic Secret': 'Prismatic Secret Rare',
  'Ultimate Rare': 'Ultimate Rare',
  "Collector's Rare": "Collector's Rare",
  'Normal Parallel Rare': 'Normal Parallel Rare',
  'Ultra Parallel Rare': 'Ultra Parallel Rare',
  'Millennium Rare': 'Millennium Rare',
  'Normal Rare': 'Normal Rare',
  'Secret Rare': 'Secret Rare',
  'Ultra Rare': 'Ultra Rare',
  'Super Rare': 'Super Rare',
  'Gold Rare': 'Gold Rare',
  'Extra Secret Rare': 'Extra Secret Rare',
  'Rare Parallel Rare': 'Rare Parallel Rare',
  'Short Print': 'Short Print',
  'Super Short Print': 'Super Short Print',
  // 25th alone is the anniversary, not the rarity.
  '25th Secret Rare': 'Quarter Century Secret Rare',
  '25th Secret': 'Quarter Century Secret Rare',
  '25th Anniversary Secret Rare': 'Quarter Century Secret Rare',
  '25th Anniversary Secret': 'Quarter Century Secret Rare',
  // Every catalog rarity (ja, ko, zh, ae) that contains a shorter alias maps to itself, so it is never
  // read as that inner rarity ("Gold Secret Rare" is not "Secret Rare").
  'Secret Parallel Rare': 'Secret Parallel Rare',
  'Super Parallel Rare': 'Super Parallel Rare',
  'Extra Secret Parallel Rare': 'Extra Secret Parallel Rare',
  'Holographic Parallel Rare': 'Holographic Parallel Rare',
  'Holographic Rare': 'Holographic Rare',
  '10000 Secret Rare': '10000 Secret Rare',
  '20th Secret Rare': '20th Secret Rare',
  'Gold Secret Rare': 'Gold Secret Rare',
  'Ultra Secret Rare': 'Ultra Secret Rare',
  'Millennium Gold Rare': 'Millennium Gold Rare',
  'Millennium Secret Rare': 'Millennium Secret Rare',
  'Millennium Super Rare': 'Millennium Super Rare',
  'Millennium Ultra Rare': 'Millennium Ultra Rare',
  'Premium Gold Rare': 'Premium Gold Rare',
  'Kaiba Corporation Common': 'Kaiba Corporation Common',
  'Kaiba Corporation Ultra Rare': 'Kaiba Corporation Ultra Rare',
  'Secret Rare Special Blue Version': 'Secret Rare Special Blue Version',
  'Duel Terminal Normal Parallel Rare': 'Duel Terminal Normal Parallel Rare',
  'Duel Terminal Normal Rare Parallel Rare': 'Duel Terminal Normal Rare Parallel Rare',
  'Duel Terminal Rare Parallel Rare': 'Duel Terminal Rare Parallel Rare',
  'Duel Terminal Secret Parallel Rare': 'Duel Terminal Secret Parallel Rare',
  'Duel Terminal Super Parallel Rare': 'Duel Terminal Super Parallel Rare',
  'Duel Terminal Ultra Parallel Rare': 'Duel Terminal Ultra Parallel Rare',
  // Catalog art and version variants, whole.
  "Collector's Rare (Alternate art)": "Collector's Rare (Alternate art)",
  'Common (Alternate art)': 'Common (Alternate art)',
  'Common (Alternate artwork)': 'Common (Alternate artwork)',
  'Common (International artwork)': 'Common (International artwork)',
  'Common (Overframe)': 'Common (Overframe)',
  'Normal Parallel Rare (Alternate art)': 'Normal Parallel Rare (Alternate art)',
  'Premium Gold Rare (Alternate art)': 'Premium Gold Rare (Alternate art)',
  'Prismatic Secret Rare (Alternate art)': 'Prismatic Secret Rare (Alternate art)',
  'Quarter Century Secret Rare (2nd artwork)': 'Quarter Century Secret Rare (2nd artwork)',
  'Quarter Century Secret Rare (3rd artwork)': 'Quarter Century Secret Rare (3rd artwork)',
  'Quarter Century Secret Rare (4th artwork)': 'Quarter Century Secret Rare (4th artwork)',
  'Quarter Century Secret Rare (6th artwork)': 'Quarter Century Secret Rare (6th artwork)',
  'Quarter Century Secret Rare (7th artwork)': 'Quarter Century Secret Rare (7th artwork)',
  'Quarter Century Secret Rare (8th artwork)': 'Quarter Century Secret Rare (8th artwork)',
  'Quarter Century Secret Rare (9th artwork)': 'Quarter Century Secret Rare (9th artwork)',
  'Quarter Century Secret Rare (Alternate art)': 'Quarter Century Secret Rare (Alternate art)',
  'Quarter Century Secret Rare (Alternate artwork)':
    'Quarter Century Secret Rare (Alternate artwork)',
  'Quarter Century Secret Rare (International artwork)':
    'Quarter Century Secret Rare (International artwork)',
  'Quarter Century Secret Rare (New artwork)': 'Quarter Century Secret Rare (New artwork)',
  'Secret Parallel Rare (Alternate art)': 'Secret Parallel Rare (Alternate art)',
  'Secret Rare (2nd artwork)': 'Secret Rare (2nd artwork)',
  'Secret Rare (3rd artwork)': 'Secret Rare (3rd artwork)',
  'Secret Rare (4th artwork)': 'Secret Rare (4th artwork)',
  'Secret Rare (6th artwork)': 'Secret Rare (6th artwork)',
  'Secret Rare (7th artwork)': 'Secret Rare (7th artwork)',
  'Secret Rare (8th artwork)': 'Secret Rare (8th artwork)',
  'Secret Rare (9th artwork)': 'Secret Rare (9th artwork)',
  'Secret Rare (Alternate art)': 'Secret Rare (Alternate art)',
  'Secret Rare (Alternate artwork)': 'Secret Rare (Alternate artwork)',
  'Secret Rare (Edited artwork)': 'Secret Rare (Edited artwork)',
  'Secret Rare (International artwork)': 'Secret Rare (International artwork)',
  'Secret Rare (Japanese artwork)': 'Secret Rare (Japanese artwork)',
  'Secret Rare (New artwork)': 'Secret Rare (New artwork)',
  'Secret Rare (Special Blue Version)': 'Secret Rare (Special Blue Version)',
  'Secret Rare (Special Red Version)': 'Secret Rare (Special Red Version)',
  'Short Print (Alternate art)': 'Short Print (Alternate art)',
  'Super Rare (Alternate art)': 'Super Rare (Alternate art)',
  'Ultimate Rare (Alternate art)': 'Ultimate Rare (Alternate art)',
  'Ultimate Rare (Manga-Style Color Version)': 'Ultimate Rare (Manga-Style Color Version)',
  'Ultra Parallel Rare (Alternate art)': 'Ultra Parallel Rare (Alternate art)',
  'Ultra Rare (2nd artwork)': 'Ultra Rare (2nd artwork)',
  'Ultra Rare (3rd artwork)': 'Ultra Rare (3rd artwork)',
  'Ultra Rare (Alternate art)': 'Ultra Rare (Alternate art)',
  'Ultra Rare (Alternate artwork)': 'Ultra Rare (Alternate artwork)',
  'Ultra Rare (Overframe)': 'Ultra Rare (Overframe)',
  'Ultra Rare (Special Blue Version)': 'Ultra Rare (Special Blue Version)',
  'Ultra Rare (Special Purple Version)': 'Ultra Rare (Special Purple Version)'
})

// Japanese Rush Duel: title tokens -> the Rush catalog's set_rarity names. Kept apart from
// RARITY_ALIASES (R, SR, UR... mean other things there). The abbreviations are src/shared/games/rush.ts
// RUSH_RARITY_ABBR's (tests/shared/rush-rarity-aliases.test.ts keeps the two in step). A bare "Rare",
// "Red Version" or "Special Blue Version" is never read: the first is in too many titles, the others
// belong to more than one rarity.
const rushVersions = (base, abbr, rarity, versions) =>
  Object.fromEntries([
    [abbr, rarity],
    [rarity, rarity],
    ...versions.flatMap((v) => [
      [`${base} ${v}`, rarity],
      [`${base} (${v})`, rarity],
      [`${base} ${v.replace('Special ', '')}`, rarity]
    ])
  ])
export const RUSH_RARITY_ALIASES = Object.freeze({
  N: 'Common',
  C: 'Common',
  Common: 'Common',
  R: 'Rare',
  SR: 'Super Rare',
  'Super Rare': 'Super Rare',
  UR: 'Ultra Rare',
  'Ultra Rare': 'Ultra Rare',
  SE: 'Secret Rare',
  ScR: 'Secret Rare',
  Secret: 'Secret Rare',
  'Secret Rare': 'Secret Rare',
  RR: 'Rush Rare',
  'Rush Rare': 'Rush Rare',
  ORR: 'Over Rush Rare',
  'Over Rush': 'Over Rush Rare',
  'Over Rush Rare': 'Over Rush Rare',
  GRR: 'Gold Rush Rare',
  'Gold Rush': 'Gold Rush Rare',
  'Gold Rush Rare': 'Gold Rush Rare',
  FORR: 'Full Over Rush Rare',
  'Full Over Rush': 'Full Over Rush Rare',
  'Full Over Rush Rare': 'Full Over Rush Rare',
  NPR: 'Normal Parallel Rare',
  'Normal Parallel Rare': 'Normal Parallel Rare',
  UPR: 'Ultra Parallel Rare',
  'Ultra Parallel Rare': 'Ultra Parallel Rare',
  SPR: 'Super Parallel Rare',
  'Super Parallel Rare': 'Super Parallel Rare',
  ...rushVersions('Ultra Rare', 'URBlue', 'Ultra Rare (Special Blue Version)', [
    'Special Blue Version'
  ]),
  ...rushVersions('Ultra Rare', 'URPurple', 'Ultra Rare (Special Purple Version)', [
    'Special Purple Version'
  ]),
  ...rushVersions('Ultra Rare', 'URRed', 'Ultra Rare (Special Red Version)', [
    'Special Red Version'
  ]),
  ...rushVersions('Secret Rare', 'ScRBlue', 'Secret Rare (Special Blue Version)', [
    'Special Blue Version'
  ]),
  ...rushVersions('Secret Rare', 'ScRRed', 'Secret Rare (Special Red Version)', [
    'Special Red Version'
  ]),
  ...rushVersions('Rush Rare', 'RRRed', 'Rush Rare (Special Red Version)', ['Special Red Version']),
  ...rushVersions('Over Rush Rare', 'ORRBlack', 'Over Rush Rare (Premium Black Version)', [
    'Premium Black Version'
  ])
})

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// Whole words only, so R never matches inside "Rescue". Short tokens (N, R, SR...) must be
// upper case and not touch a hyphen or apostrophe, so "Rock 'n' Roll" and "Link-R" stay unread.
const isShort = (token) => token === token.toUpperCase()
const aliasPatterns = (aliases, shortEdge = "A-Za-z0-9'\u2019-") =>
  Object.entries(aliases).map(([token, rarity]) => {
    const short = isShort(token)
    const edge = short ? shortEdge : 'A-Za-z0-9'
    return {
      rarity,
      re: new RegExp(`(?<![${edge}])${escape(token)}(?![${edge}])`, short ? 'g' : 'gi')
    }
  })
const ALIAS_PATTERNS = aliasPatterns(RARITY_ALIASES)
// Rush also keeps a slash off a short token, so "N/A" is not a Common.
const RUSH_ALIAS_PATTERNS = aliasPatterns(RUSH_RARITY_ALIASES, "A-Za-z0-9'\u2019/-")

// The rarities the text names, from `patterns`. A name inside a longer name of another rarity is part
// of that one ("Over Rush Rare" is not also a "Rush Rare").
function raritiesIn(text, patterns) {
  const spans = []
  for (const { rarity, re } of patterns) {
    for (const m of text.matchAll(re))
      spans.push({ rarity, start: m.index, end: m.index + m[0].length })
  }
  const kept = spans.filter(
    (a) =>
      !spans.some(
        (b) =>
          b.rarity !== a.rarity &&
          b.start <= a.start &&
          b.end >= a.end &&
          b.end - b.start > a.end - a.start
      )
  )
  return [...new Set(kept.map((s) => s.rarity))]
}

// The one rarity the text names; null for none or for two different ones.
function rarityIn(text, patterns) {
  const rarities = raritiesIn(text, patterns)
  return rarities.length === 1 ? rarities[0] : null
}

/** Every Rush Duel rarity (catalog set_rarity names) the text names. */
export const rushRaritiesIn = (text) => raritiesIn(String(text), RUSH_ALIAS_PATTERNS)

/** The Rush Duel rarity (a catalog set_rarity) a listing title names; null for none or two. */
export const rushRarityOf = (text) => rarityIn(String(text), RUSH_ALIAS_PATTERNS)

/** CORI-JP025 -> CORI-JP. */
export function sweepKey(code) {
  return String(code).replace(/\d+$/, '')
}

export function parseListing(title, key) {
  const text = String(title)
  const codeRe = new RegExp(`${escape(key)}\\d+`, 'i')
  const found = codeRe.exec(text)
  if (!found) return { code: null, rarity: null }
  // Blank the code out so its own letters are never read as a rarity token.
  const rest = text.slice(0, found.index) + ' ' + text.slice(found.index + found[0].length)

  const rarity = rarityIn(rest, ALIAS_PATTERNS)
  return { code: found[0].toUpperCase(), rarity }
}

export function setPrices(items, key) {
  const groups = new Map() // code -> { all: number[], byRarity: Map<string, number[]> }
  for (const i of items) {
    if (!isSingleCard(i.title) || i.price?.currency !== 'USD') continue
    const value = Number.parseFloat(i.price.value)
    if (!Number.isFinite(value)) continue
    const { code, rarity } = parseListing(i.title, key)
    if (!code) continue
    let g = groups.get(code)
    if (!g) groups.set(code, (g = { all: [], byRarity: new Map() }))
    g.all.push(value)
    if (rarity) {
      if (!g.byRarity.has(rarity)) g.byRarity.set(rarity, [])
      g.byRarity.get(rarity).push(value)
    }
  }
  const codes = {}
  for (const [code, g] of groups) {
    codes[code] = {
      all: askingPrice(g.all),
      byRarity: Object.fromEntries([...g.byRarity].map(([r, p]) => [r, askingPrice(p)]))
    }
  }
  return { codes }
}
