import type { BinderEditAction, BinderEditLevel, BinderGoal, BinderRules } from './binders'
import type { Me } from './cloud'
import type { Language } from './languages'

export interface CardRow {
  id: number
  name: string
  type: string
  frameType: string
  race: string
  attribute: string | null
  level: number | null
  linkval: number | null
  atk: number | null
  def: number | null
  archetype: string | null
  desc: string
  tcgplayerPrice: number | null
  /** A Pokémon card's own facts (from pokemon_cards); absent on Yu-Gi-Oh!. */
  pokemon?: PokemonFacts
  /** A One Piece card's own facts (from onepiece_cards); absent on the other games. */
  onePiece?: OnePieceFacts
  /** A Magic card's own facts (from mtg_cards); absent on the other games. */
  magic?: MagicFacts
  /** A Rush Duel card's own facts (from rush_cards); absent on the other games. */
  rush?: RushFacts
}

export interface PokemonFacts {
  category: string
  hp: number | null
  types: string[]
  stage: string | null
  rarity: string | null
  illustrator: string | null
  /** The card's Japanese name, when it has one. */
  localName: string | null
}

export interface OnePieceFacts {
  cardType: string
  colors: string[]
  cost: number | null
  life: number | null
  power: number | null
  counter: number | null
  attribute: string[]
  traits: string[]
  blockIcon: number | null
  /** The printed base number, e.g. OP01-001. */
  number: string
}

export interface MagicFacts {
  typeLine: string
  types: string[]
  manaCost: string | null
  manaValue: number | null
  colors: string[]
  oracleText: string | null
  power: string | null
  toughness: string | null
  loyalty: string | null
  defense: string | null
  /** The printed name in the card's language (face names joined with ' // '); null on English. */
  localName: string | null
  /** The colour identity's letters ("W", "U", …), as Commander reads it. */
  colorIdentity?: string[]
  /** Scryfall's layout ('normal', 'split', 'transform', …). */
  layout?: string
  /** The artist(s) of the card's art, joined with ', '. Only the card details fill it. */
  artist?: string | null
}

export interface RushFacts {
  cardType: string
  attribute: string | null
  types: string[]
  level: number | null
  atk: number | null
  def: number | null
  maximumAtk: number | null
  /** True on a LEGEND card; the details show it only then. */
  legend: boolean
  requirement: string | null
  effect: string | null
  /** The card's Japanese name, when it has one. */
  jaName: string | null
  archseries: string[]
}

export interface Printing {
  id: number
  cardId: number
  setName: string
  setCode: string
  setRarity: string
  setRarityCode: string
  /** This printing's price: its TCGplayer market price, else YGOPRODeck's set price. */
  setPrice: number | null
  missingFromApi: boolean
  language: Language
  /** The printing's sync key, which binders refer to it by. Only where the query selects it. */
  pkey?: string
  /** One Piece only: the image of this printing's own Bandai entry (an Alternate Art's art). */
  artImageId?: number
  /** The set's release date (ISO YYYY-MM-DD), when known. Only from the card details read. */
  releaseDate?: string
  /** The printing's TCGplayer product, when known; only where the query selects it. */
  tcgProductId?: number
}

/** sortOrder 0 is the original art. */
export interface CardImage {
  imageId: number
  cardId: number
  sortOrder: number
  /** A two-faced Magic card's back face image; absent when the image has no back (and on other games). */
  backImageId?: number
}

export interface CardSearchResult {
  id: number
  name: string
  type: string
  defaultImageId: number
  matchedSetCode: string | null
  /** Magic only: the card row's language (each language is its own card of the same English name). */
  language?: Language
  /** Magic only: the printed name in that language, when it has one. */
  localName?: string
  /** A version row: the one printing a term or field words named. Absent on a card row. */
  printingId?: number
  setName?: string
  setCode?: string
  rarity?: string
  /** That printing's art, as the card panel shows it. */
  imageId?: number
  /** The approved term phrase that named the version. */
  term?: string
  /** Set when the query was respelt: the corrected words, as searched. */
  nearMiss?: string
}

export interface CardDetail {
  card: CardRow
  printings: Printing[]
  images: CardImage[]
}

export interface EntryView {
  id: number
  quantity: number
  notes: string
  createdAt: string
  updatedAt: string
  /** The printing's set's release date, as YYYY-MM-DD; the English set's if its own has none. */
  releaseDate?: string | null
  card: CardRow
  printing: Printing
  /**
   * The artwork shown when the printing has no scan of its own. Users no longer pick it: it is the
   * card's original art, the art the scanner matched, or one picked in an older version; kept
   * (and synced) as before.
   */
  imageId: number
  /**
   * The printing's own scan shows over imageId. False only for a friend's entry seen from the
   * desktop or phone app, whose printing ids are the server's, not this catalog's.
   */
  printingScan: boolean
  /**
   * A friend's item seen from the desktop or phone app: this catalog's id for its printing, whose
   * photo shows (printingScan is false there, the printing's id being the server's). See
   * friendPrintings.ts.
   */
  photoPrintingId?: number | null
  unitPrice: number | null
  priceApproximate: boolean
  /** null: no price from any source the entry's game has (Pokémon has only TCGplayer for now). */
  priceSource: 'tcgplayer' | 'ygoprodeck' | 'ebay' | null
  priceCheckedAt: string | null
  /** eBay listings behind the asking price (non-English copies only). */
  priceListingCount: number | null
  noPriceReason: 'no-listings' | 'pending' | 'unavailable' | null
  /** A Korean copy with no eBay price of its own, priced (approximately) by its Japanese twin's eBay price. */
  priceFromJapanese?: true
  totalValue: number
}

export interface AddEntryInput {
  printingId: number
  imageId: number
  quantity: number
  /**
   * Names this add, so sending it again (its reply was lost, the page reloaded mid-add) returns
   * the first result instead of adding the copies twice.
   */
  requestId?: string
  /** Files the new copies into this folder; a folder that is gone files them to Unfiled. */
  folderUid?: string
}

export interface UpdateEntryInput {
  quantity?: number
  notes?: string
  printingId?: number
  /** No longer sent by the app (art comes from the printing); still accepted from older clients. */
  imageId?: number
  /** The folder in view: a quantity change files into / takes from it first. */
  folderUid?: string
}

/** 'value' is an entry's total (price × quantity); 'unitPrice' is one copy's price. */
export type SortKey = 'name' | 'value' | 'unitPrice' | 'quantity' | 'added' | 'released'

export interface CollectionFilters {
  q?: string
  /** A folder uid, or UNFILED: only the copies in it (quantity and value count just those). */
  folder?: string
  cardTypes?: string[]
  attributes?: string[]
  levelMin?: number
  levelMax?: number
  /** Rush Duel only. */
  atkMin?: number
  atkMax?: number
  defMin?: number
  defMax?: number
  archetypes?: string[]
  setNames?: string[]
  rarities?: string[]
  language?: Language
  /** Pokémon only (ignored on Yu-Gi-Oh!, as the Yu-Gi-Oh! fields are ignored on Pokémon). */
  pkmCategories?: string[]
  pkmTypes?: string[]
  pkmStages?: string[]
  pkmRarities?: string[]
  hpMin?: number
  hpMax?: number
  /** One Piece only. */
  opColors?: string[]
  opCardTypes?: string[]
  opAttributes?: string[]
  opTraits?: string[]
  opRarities?: string[]
  /** The version part of a printing's label ('Base', 'Alternate Art', a product name). */
  opVersions?: string[]
  opBlocks?: string[]
  /** Magic only. */
  mtgColors?: string[]
  /** Cards whose colour identity is within these colours (Colorless: also none at all). */
  mtgIdentityIn?: string[]
  mtgTypes?: string[]
  mtgFinishes?: string[]
  /** Rush Duel only. */
  rushCardTypes?: string[]
  rushAttributes?: string[]
  rushTypes?: string[]
  rushRarities?: string[]
  rushSets?: string[]
  manaValueMin?: number
  manaValueMax?: number
  mtgPowerMin?: number
  mtgPowerMax?: number
  mtgToughnessMin?: number
  mtgToughnessMax?: number
  costMin?: number
  costMax?: number
  powerMin?: number
  powerMax?: number
  counterMin?: number
  counterMax?: number
  /** Only the cards the owner hearted. Never applied to a friend's collection: favourites are private. */
  favourites?: boolean
  sort: SortKey
  dir: 'asc' | 'desc'
}

/**
 * 'atk', 'def' and 'level' are Yu-Gi-Oh! only, 'hp' is Pokémon only and 'cost' and 'power' are One
 * Piece only; on another game each sorts by name.
 */
export type BrowseSort =
  'name' | 'released' | 'price' | 'atk' | 'def' | 'level' | 'hp' | 'cost' | 'power'

/** Filters for the Browse page: every card in the database, not just owned ones. */
export interface BrowseFilters {
  q?: string
  cardTypes?: string[]
  attributes?: string[]
  races?: string[]
  archetypes?: string[]
  setNames?: string[]
  rarities?: string[]
  levelMin?: number
  levelMax?: number
  /** Rush Duel only. */
  atkMin?: number
  atkMax?: number
  defMin?: number
  defMax?: number
  owned?: 'all' | 'owned' | 'missing'
  /** Only cards with a printing in this language, and its sets and rarities; none is every language. */
  language?: Language
  /** Only the cards the user hearted. */
  favourites?: boolean
  /** Pokémon only (ignored on Yu-Gi-Oh!, as the Yu-Gi-Oh! fields are ignored on Pokémon). */
  pkmCategories?: string[]
  pkmTypes?: string[]
  pkmStages?: string[]
  pkmRarities?: string[]
  hpMin?: number
  hpMax?: number
  /** One Piece only. */
  opColors?: string[]
  opCardTypes?: string[]
  opAttributes?: string[]
  opTraits?: string[]
  opRarities?: string[]
  /** The version part of a printing's label ('Base', 'Alternate Art', a product name). */
  opVersions?: string[]
  opBlocks?: string[]
  /** Magic only. */
  mtgColors?: string[]
  /** Cards whose colour identity is within these colours (Colorless: also none at all). */
  mtgIdentityIn?: string[]
  mtgTypes?: string[]
  mtgFinishes?: string[]
  /** Rush Duel only. */
  rushCardTypes?: string[]
  rushAttributes?: string[]
  rushTypes?: string[]
  rushRarities?: string[]
  rushSets?: string[]
  manaValueMin?: number
  manaValueMax?: number
  mtgPowerMin?: number
  mtgPowerMax?: number
  mtgToughnessMin?: number
  mtgToughnessMax?: number
  costMin?: number
  costMax?: number
  powerMin?: number
  powerMax?: number
  counterMin?: number
  counterMax?: number
  sort: BrowseSort
  dir: 'asc' | 'desc'
  offset?: number
  limit?: number
}

export interface BrowseCard {
  id: number
  name: string
  type: string
  frameType: string
  attribute: string | null
  race: string
  level: number | null
  linkval: number | null
  atk: number | null
  def: number | null
  imageId: number
  /** TCGplayer market price for the card (cheapest English printing), when known. */
  price: number | null
  /** Earliest English release date across its printings ('YYYY-MM-DD'). */
  releasedAt: string | null
  /** Copies owned in any printing or language. */
  owned: number
  /** An English printing to preselect when adding the card, if it has one. */
  defaultPrintingId: number | null
  /** A Magic card's language: each language is its own card under the English name. */
  language?: Language
  /** A Magic card's printed name in its language, when not English. */
  localName?: string
  /** A Magic card's whole type line ("Legendary Creature — Goblin"); `type` is its first type. */
  mtgTypeLine?: string
  /** A Magic card's colour identity letters, mana value and layout, for a deck add. */
  mtgColorIdentity?: string[]
  mtgManaValue?: number | null
  mtgLayout?: string
  /** Set on a version tile: the printing the search words named ("trainer gallery charizard"). */
  focusPrintingId?: number
  /** That printing's set code without its subset tag ("LOR TG03/30"). */
  focusLabel?: string
}

export interface BrowsePage {
  cards: BrowseCard[]
  total: number
}

export interface BrowseFacets {
  cardTypes: string[]
  attributes: string[]
  races: string[]
  archetypes: string[]
  setNames: string[]
  rarities: string[]
  /** The languages the game has printings in. */
  languages: Language[]
  /** Pokémon only: filled on Pokémon, absent otherwise (the Yu-Gi-Oh! facets are empty arrays there). */
  pkmCategories?: string[]
  pkmTypes?: string[]
  pkmStages?: string[]
  pkmRarities?: string[]
  /** One Piece only. */
  opColors?: string[]
  opCardTypes?: string[]
  opAttributes?: string[]
  opTraits?: string[]
  opRarities?: string[]
  /** The version part of a printing's label ('Base', 'Alternate Art', a product name). */
  opVersions?: string[]
  opBlocks?: string[]
  /** Magic only. */
  mtgColors?: string[]
  mtgTypes?: string[]
  mtgFinishes?: string[]
  /** Rush Duel only. */
  rushCardTypes?: string[]
  rushAttributes?: string[]
  rushTypes?: string[]
  rushRarities?: string[]
  rushSets?: string[]
}

export interface Facets {
  cardTypes: string[]
  attributes: string[]
  archetypes: string[]
  setNames: string[]
  rarities: string[]
  languages: Language[]
  /** Pokémon only: filled on Pokémon, absent otherwise (the Yu-Gi-Oh! facets are empty arrays there). */
  pkmCategories?: string[]
  pkmTypes?: string[]
  pkmStages?: string[]
  pkmRarities?: string[]
  /** One Piece only. */
  opColors?: string[]
  opCardTypes?: string[]
  opAttributes?: string[]
  opTraits?: string[]
  opRarities?: string[]
  /** The version part of a printing's label ('Base', 'Alternate Art', a product name). */
  opVersions?: string[]
  opBlocks?: string[]
  /** Magic only. */
  mtgColors?: string[]
  mtgTypes?: string[]
  mtgFinishes?: string[]
  /** Rush Duel only. */
  rushCardTypes?: string[]
  rushAttributes?: string[]
  rushTypes?: string[]
  rushRarities?: string[]
  rushSets?: string[]
}

export interface CollectionStats {
  totalCards: number
  uniqueCards: number
  totalValue: number
  approximateCount: number
  /**
   * Copies with no price at all (left out of totalValue, never counted as $0). Optional: a server that
   * predates it doesn't send it.
   */
  unpricedCount?: number
  /** `unpriced`: copies of the rarity with no price (optional, as unpricedCount). */
  byRarity: { rarity: string; count: number; value: number; unpriced?: number }[]
  /** Yu-Gi-Oh!'s frame types; on Pokémon the category (Pokémon/Trainer/Energy) in the same field. */
  byFrameType: { frameType: string; count: number }[]
  topEntries: EntryView[]
  /** The dearest single copies: entries by unit price. */
  topSingles: EntryView[]
  /** Newest additions first. */
  recentEntries: EntryView[]
  /** One point per day the value was recorded, oldest first. */
  valueHistory: ValuePoint[]
  pricesUpdatedAt: string | null
}

/** A friend's dashboard. `valueHistory` is always empty: their history stays theirs. */
export interface FriendStats extends CollectionStats {
  /** Distinct cards both of you have, in any printing. */
  sharedCards: number
}

export interface ValuePoint {
  /** Local date, YYYY-MM-DD. */
  date: string
  totalValue: number
  totalCards: number
}

export interface SyncStatus {
  state: 'idle' | 'checking' | 'downloading' | 'saving' | 'error'
  lastSyncAt: string | null
  dbVersion: string | null
  cardCount: number
  error: string | null
  /** Why the switch to the server's catalog hasn't finished yet; null once it has (or before it's tried). */
  blocked: string | null
  /** When a blocked switch tries again: on the next run (Retry can help), or only after a restart. */
  blockedRetry: 'next-run' | 'next-launch' | null
}

/**
 * The desktop's image downloads since its queue was last empty (all zeros when none are under
 * way). Images download as pages ask for them, so a first visit to a page queues its art.
 */
export interface ImageDownloads {
  /** Card art and printing scans. */
  cards: { done: number; total: number }
  /** Set logos, pack art and set images. */
  sets: { done: number; total: number }
}

/** The desktop's Duel Binder account, as the renderer sees it. Never carries the token. */
export interface AccountStatus {
  state: 'signed-out' | 'signing-in' | 'idle' | 'syncing' | 'offline' | 'error'
  /** The signed-in account. */
  user: Me | null
  /** Name of the account whose cards this computer shows (kept after sign-out). */
  localOwner: string | null
  lastSyncedAt: string | null
  error: string | null
  /** The shown account's entries waiting for this computer's catalog to gain their printing. */
  pendingCount: number
  /** The shown account's entries that can't sync (see `UnsyncedEntry`). */
  unsyncedCount: number
  /** The app can't be used signed out; false only in the dev fake-data profile. */
  signInRequired: boolean
  /** A Discord sign-in whose email an email account uses; the app asks for that account's password (`account.claim`). */
  claim?: { email: string; provider: 'discord' }
}

/** A collection entry the server can't take, with why. */
export interface UnsyncedEntry {
  uid: string
  name: string
  setCode: string
  setName: string
  rarity: string
  language: Language
  quantity: number
  reason: string
}

/** The eBay price service address shown in Settings. */
export interface PriceSettings {
  /** The saved address, or the built-in one; '' means prices are turned off. */
  url: string
  defaultUrl: string
  isDefault: boolean
  /** YGO_PRICE_WORKER_URL is set, so the saved address is ignored. */
  envOverride: boolean
}

export interface UpdateStatus {
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'
  mode: 'auto' | 'notify'
  version: string | null
  error: string | null
}

export type CountMode = 'cards' | 'rarities'

export interface SetSummary {
  language: Language
  setName: string
  setCode: string // sets.set_code, else setPrefix of the set's lowest printing code
  tcgDate: string | null // 'YYYY-MM-DD'
  imageKey: string | null // file stem under images/sets/, already validated
  packImageKey: string | null // official pack render, under images/sets/ like imageKey
  logoImageKey: string | null // English set logo from Yugipedia, under images/sets/ like imageKey
  coverImageId: number | null // artwork of the set's hit, or its rarest printing with no prices
  totalCards: number
  ownedCards: number
  totalRarities: number
  ownedRarities: number
  listRows: number | null // Yugipedia list rows; null for English
  unmatchedRows: number | null // rows not matched to a card; null for English
  series: string | null // the series the Sets page groups it under; Pokémon only
}

/** A set's name, language and code: what labels a set name (sets.names), without the Sets list's counts and art. */
export interface SetNameEntry {
  language: Language
  setName: string
  setCode: string
}

export interface ChecklistCode {
  printingId: number
  setCode: string
  owned: number
  /** One Piece, Magic: the version's own art, when the card has that image; else the card's imageId. */
  imageId?: number
}

export interface ChecklistRarity {
  rarity: string
  /**
   * Magic: one version of the rarity, `<rarity>|<code>`, since a card's showcase and borderless
   * versions share a rarity name but are separate cards to collect. Absent for other games, where
   * `rarity` alone tells a card's entries apart. See rarityKey.
   */
  key?: string
  /** Magic: the version's own collector number, which the card's lowest number isn't. */
  number?: number | null
  numberLabel?: string
  owned: number
  codes: ChecklistCode[] // sorted by setCode
  defaultPrintingId: number // pickDefaultCode over codes
  /** A friend's checklist: this catalog's printing for defaultPrintingId's photo, as on EntryView. */
  photoPrintingId?: number | null
  entryId: number | null // most recently updated entry of this rarity in this set
  price: number | null // dearest printing price of this rarity in this set
}

export interface ChecklistCard {
  cardId: number
  name: string
  type: string
  number: number | null
  numberLabel: string // from the lowest-numbered code
  imageId: number // original art (card_images sort_order 0)
  owned: number // sum over rarities
  entryId: number | null // most recently updated entry of the card in this set
  rarities: ChecklistRarity[] // sorted by rarity name
  price: number | null // dearest printing price in this set, else the card's price
  atk: number | null
  def: number | null
  level: number | null // level, rank or link rating
  cardRarity?: string | null // Pokémon only: the card's own rarity (null when unknown), apart from its finishes
  hp?: number | null // Pokémon only
  pokemonTypes?: string[] // Pokémon only: the card's Energy types
  pokemonStage?: string | null // Pokémon only: "Basic", "Stage1"…
}

export interface SetChecklist {
  set: SetSummary
  cards: ChecklistCard[]
}

export interface FriendUser {
  id: number
  username: string
  displayName: string | null
  avatarUrl: string | null
  /** A supporter (the heart badge); left out otherwise, and by portals before supporters. */
  supporter?: true
}

/** A friend's copies of one printing of a card. */
export interface FriendCardPrinting {
  setCode: string
  rarity: string
  language: Language
  quantity: number
}

/** A friend who has a card: their copies across its printings. */
export interface FriendCardCopies extends FriendUser {
  quantity: number
  printings: FriendCardPrinting[]
}

export interface Friend extends FriendUser {
  /** Copies across live entries (sum of quantity). */
  cardCount: number
  /** Latest change to any of their entries, tombstones included; null with none. */
  updatedAt: string | null
}

export interface FriendRequest extends FriendUser {
  sentAt: string
}

export interface FriendsOverview {
  friends: Friend[]
  incoming: FriendRequest[]
  /** Requests you sent that haven't been accepted; missing from a portal older than 0.90. */
  outgoing?: FriendRequest[]
  /** People you've blocked, by name. */
  blocked: FriendUser[]
}

export type FriendRequestResult = { status: 'sent' } | { status: 'accepted'; friend: FriendUser }

/** A printing on someone's wishlist. */
export interface WishlistItem {
  /** The printing's sync key; the same on every device, unlike `printing.id`. */
  pkey: string
  card: CardRow
  printing: Printing
  /** The card's original art, shown when the printing has no scan. */
  imageId: number
  /** As on EntryView: false for a friend's item seen from the desktop or phone app. */
  printingScan: boolean
  /** As on EntryView. */
  photoPrintingId?: number | null
  /** Copies wanted; null for no target, which never removes the row by itself. */
  quantity: number | null
  /** Copies of this printing in the list owner's collection. */
  owned: number
  unitPrice: number | null
  priceApproximate: boolean
  addedAt: string
}

/** A printing of one card on the wishlist. */
export interface CardWish {
  printingId: number
  quantity: number | null
}

/** The friends who own a wanted printing, by its sync key. */
export interface WishOwners {
  pkey: string
  friends: (FriendUser & { quantity: number })[]
}

/** A friend who wants a card, and which of its printings. */
export interface FriendWantsCard extends FriendUser {
  printings: { setCode: string; rarity: string; language: Language }[]
}

/** A binder in a list, with its progress. */
export interface BinderSummary {
  uid: string
  name: string
  goal: BinderGoal
  /** Empty means every language. */
  languages: Language[]
  friendsVisible: boolean
  hasRules: boolean
  /** False when this app can't read the binder's rules: it shows, but can't be saved. */
  editable: boolean
  ownedSlots: number
  missingSlots: number
  /** The rules match over MAX_BINDER_MATCHES printings, so there are no slots to show. */
  tooBroad: boolean
  coverImageId: number | null
  /**
   * The cover slot's printing, whose photo shows over coverImageId; on a friend's binder seen from
   * the desktop or phone app, this catalog's twin of it (friendPrintings.ts). Absent from an older server.
   */
  coverPrintingId?: number | null
  /** A Pokémon Reverse Holofoil cover printing's finish, set code and card, for its reverse look. */
  coverReverse?: {
    finish: string
    setCode: string
    category: string | null
    types: string[]
    stage?: string | null
  } | null
}

/** One slot of a binder, owned or missing. */
export interface BinderCard {
  /** `${level}:${target}`. A pkey may hold colons, so split on the first colon only. */
  key: string
  level: BinderEditLevel
  card: CardRow
  /** The slot's art, or else the card's first; 0 when the card has none. */
  imageId: number
  printing: Printing | null
  /** As on EntryView: false for a friend's binder seen from the desktop or phone app. */
  printingScan: boolean
  /** As on EntryView. */
  photoPrintingId?: number | null
  /**
   * The printing the slot's wishlist heart wants: a printing slot's own; for a card or art slot, the
   * owned printing shown, or else the cheapest that could fill it. Null when the card has none;
   * absent from a server that predates it.
   */
  wishPrintingId?: number | null
  /**
   * When the slot came out: its printing's set date, or else the card's first release. Null when
   * undated, and absent from a server that predates it.
   */
  releaseDate?: string | null
  /**
   * A card or art slot's first release: its set and set number, which "Set" and "Set number" sort
   * it by (a printing slot uses its own printing). Absent from a server that predates it.
   */
  firstSet?: string | null
  firstSetCode?: string | null
  owned: number
  added: boolean
  /** The cheapest known price of a missing slot; null when owned or unpriced. */
  price: number | null
}

export interface BinderDetail extends BinderSummary {
  rules: BinderRules
  cards: BinderCard[]
  valueToFinish: number
  unpricedMissing: number
}

/** What a draft's rules match, before any hand edits. */
export interface BinderPreview {
  printings: number
  cards: number
  /** Slots the draft's goal would count as owned. */
  owned: number
  tooBroad: boolean
}

/** A binder as seen from one card. */
export interface CardBinder {
  uid: string
  name: string
  inBinder: boolean
  /** The edit on this card, or else on one of its printings. */
  edit: BinderEditAction | null
}

/** One Pokédex species the collection holds: National Pokédex number and copies owned. */
export interface PokedexSummary {
  caught: { dexNo: number; copies: number }[]
}

export interface PokedexCard {
  cardId: number
  /**
   * The printing the tile shows, so the card panel opens on it. Missing from a portal older than
   * this field: the panel then opens on the card with nothing picked.
   */
  printingId?: number
  /** Owned only: the copy the tile shows. */
  entryId?: number
  imageId: number
  name: string
  setName: string
  language: Language
  /** 0 in `missing`. */
  copies: number
}

export interface PokedexSpecies {
  dexNo: number
  owned: PokedexCard[]
  missing: PokedexCard[]
}

/** A game's collection by size: copies of cards, and graded slabs (counted apart). */
export interface CollectionSize {
  cards: number
  slabs: number
}
