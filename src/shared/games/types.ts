import type { Language } from '../languages'

export type GameId = 'ygo' | 'pkm' | 'op' | 'mtg' | 'rush'

export const GAME_IDS: readonly GameId[] = ['ygo', 'pkm', 'op', 'mtg', 'rush']

/** What decides which games a viewer sees. */
export interface ViewerFacts {
  isOwner: boolean
  testerGames: readonly GameId[]
}

/** The UI words that differ per game. */
export interface GameVocab {
  cardId: string
  printingCode: string
  rarity: string
  regionLabel(lang: Language): string
}

export interface CardAspect {
  width: number
  height: number
}

/** The aspect as a CSS ratio (`aspect-ratio`) or ratio expression (inside `calc()`), e.g. `421 / 614`. */
export const cssAspect = (a: CardAspect): string => `${a.width} / ${a.height}`

export interface FilterDef {
  key: string
  label: string
  kind: 'multi' | 'range'
}

export interface GameDef {
  id: GameId
  name: string
  /** The game's dot in the game switch. */
  color: string
  features: { scan: boolean; pokedex: boolean }
  /**
   * The card art's width and height, in the proportion the game's card images are served at: every
   * art frame takes this aspect, so the picture fills it without being cut off.
   */
  cardAspect: CardAspect
  crossLanguagePriceFallback: boolean
  /**
   * The language filter's starting value, and what clearing it returns to. A game whose cards are
   * printed in one language only (Rush Duel: Japanese) starts there, not on an empty English view.
   */
  defaultLanguage: Language
  /** 'ygo': market, eBay, twin and set-price fallbacks. 'marketOnly': the printing's own market price, any language. */
  priceRule: 'ygo' | 'marketOnly'
  /** 'testers': the owner, plus the accounts on the game's tester list. */
  access: 'everyone' | 'owner' | 'testers'
  vocab: GameVocab
  filters: FilterDef[]
  /** The card facts the details panel lists, in order, as keys of the card's game-specific facts. */
  details: { key: string; label: string }[]
}
