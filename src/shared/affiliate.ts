/**
 * Affiliate "buy" links to TCGplayer (through Impact) and eBay (through the eBay Partner Network).
 * The ids are public: they appear in every link. A blank id hides that store's link.
 */
import type { GameId } from './games/types'
import { languageInfo, type Language } from './languages'

export const AFFILIATE = {
  /** eBay Partner Network campaign id ("campid"). */
  ebayCampaignId: '5339251706',
  /** The Impact tracking link TCGplayer gives an affiliate; the target goes in its `u` parameter. */
  tcgplayerImpactBase: 'https://partner.tcgplayer.com/aNgLPj'
}
export type AffiliateIds = typeof AFFILIATE

/** True when any store's link can show. */
export const affiliateOn = (ids: AffiliateIds = AFFILIATE): boolean =>
  ids.ebayCampaignId !== '' || ids.tcgplayerImpactBase !== ''

export interface BuyTarget {
  game: GameId
  name: string
  setCode: string
  setRarity: string
  language: Language
  tcgProductId?: number | null
}

export type BuyStore = 'tcgplayer' | 'ebay'
export interface BuyLink {
  store: BuyStore
  label: string
  url: string
}

/** TCGplayer's product line per game; null where TCGplayer doesn't sell the game. */
const TCGPLAYER_LINE: Record<GameId, string | null> = {
  ygo: 'yugioh',
  pkm: 'pokemon',
  mtg: 'magic',
  op: 'one-piece-card-game',
  // TCGplayer sells no Japanese Rush Duel, so Rush gets no TCGplayer link.
  rush: null
}

const words = (...parts: string[]): string =>
  parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ')

/**
 * TCGplayer page for the printing: its product, else a search for English printings; else null.
 * Null for a game TCGplayer doesn't sell (Rush Duel).
 */
export function tcgplayerUrl(t: BuyTarget, ids: AffiliateIds = AFFILIATE): string | null {
  const line = TCGPLAYER_LINE[t.game]
  if (!ids.tcgplayerImpactBase || line === null) return null
  let target: string
  if (t.tcgProductId) target = `https://www.tcgplayer.com/product/${t.tcgProductId}`
  else if (t.language === 'en')
    target = `https://www.tcgplayer.com/search/${line}/product?q=${encodeURIComponent(
      words(t.name, t.setCode)
    )}`
  else return null
  return `${ids.tcgplayerImpactBase}?u=${encodeURIComponent(target)}`
}

// A Manga-Style tone, as the app names it after the rarity: "Ultra Rare (Manga-Style, Color)".
// Sellers spell tones too many ways to search by (as in the eBay price worker's buildQuery).
const TONED_RARITY = /^(.*?)\s*\([^()]*,\s*(color|monochrome)\)\s*$/i

/**
 * The rarity words sellers write. Yu-Gi-Oh! rarities are theirs already. A Pokémon "rarity" is a
 * finish ("Normal", "Holofoil"), of which only Reverse Holo and 1st Edition appear in titles.
 * A Rush Duel rarity is a seller word too ("Over Rush Rare"), without a bracketed version
 * ("Rush Rare (Special Red Version)"), which sellers spell too many ways to search by.
 * One Piece and Magic codes ("SR (Alternate Art)", "Rare (Foil)") only narrow a search.
 */
function sellerRarity(t: BuyTarget): string {
  if (t.game === 'ygo') return TONED_RARITY.exec(t.setRarity)?.[1] ?? t.setRarity
  if (t.game === 'rush') return t.setRarity.replace(/\s*\(.*$/, '')
  if (t.game !== 'pkm') return ''
  return words(
    /1st edition/i.test(t.setRarity) ? '1st Edition' : '',
    /reverse/i.test(t.setRarity) ? 'Reverse Holo' : ''
  )
}

/**
 * eBay search for the printing. Yu-Gi-Oh! sellers title listings by set code ("YA01-JP001"), which
 * already names the set and the language, so the code is the whole search; the English name and
 * rarity spellings ("QCSR") only lose listings. Otherwise: name, set code, seller rarity words and,
 * off English, the language.
 */
export function ebayUrl(t: BuyTarget, ids: AffiliateIds = AFFILIATE): string | null {
  if (!ids.ebayCampaignId) return null
  const code = t.setCode.trim()
  const rarity = sellerRarity(t)
  const language = t.language === 'en' ? '' : languageInfo(t.language).ebayWord
  const q = t.game === 'ygo' && code ? code : words(t.name, t.setCode, rarity, language)
  return (
    `https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(q)}` +
    `&mkcid=1&mkrid=711-53200-19255-0&siteid=0&campid=${encodeURIComponent(ids.ebayCampaignId)}` +
    `&toolid=10001&mkevt=1`
  )
}

/** The printing's buy links, TCGplayer first; empty when no store's id is set. */
export function buyLinks(t: BuyTarget, ids: AffiliateIds = AFFILIATE): BuyLink[] {
  const links: BuyLink[] = []
  const tcg = tcgplayerUrl(t, ids)
  if (tcg) links.push({ store: 'tcgplayer', label: 'Buy on TCGplayer', url: tcg })
  const ebay = ebayUrl(t, ids)
  if (ebay) links.push({ store: 'ebay', label: 'Buy on eBay', url: ebay })
  return links
}
