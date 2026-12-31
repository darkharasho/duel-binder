import { isLanguage, type Language } from '@shared/languages'
import type { SqlDb } from '../db/sql'
import { ebayPricesHidden, LOCAL, scopeGame, setEbayPricesHidden } from '../repo/scope'
import { readRollup } from '../repo/rollup'
import type { BrowseFacets, SetSummary } from '../../shared/types'
import { rollupJobKey, type RollupJob } from '../repo/rollupJobs'
import { explainQuery } from '../repo/explainQuery'
import { borrowedArt, getCardDetail, japaneseArt, searchCards, traditionalArt } from '../repo/cards'
import { browseCards, browseFacetsFast } from '../repo/browse'
import { checkLanguage, checkNotesLength } from '../repo/args'
import {
  addEntry,
  entriesForCard,
  getFacets,
  listEntries,
  removeEntry,
  updateEntry
} from '../repo/collection'
import { clearCollection, collectionSize } from '../repo/clearCollection'
import {
  adjustPrinting,
  getChecklist,
  listSetNames,
  listSetsFast,
  setNamesRollupKey
} from '../repo/sets'
import {
  cardsForImages,
  imagesForLanguage,
  chineseOfArt,
  numberPrefixes,
  matchName,
  printingsByCode,
  printingsByNumber,
  printingsForCards,
  printingsOfArt,
  printingsForSet
} from '../repo/scan'
import { getStats, recordSnapshot } from '../repo/stats'
import { pokedexSpecies, pokedexSummary } from '../repo/pokedex'
import { POKEDEX_SIZE } from '../../shared/pokedex'
import type { BinderDraft, BinderEditAction, BinderTarget, RuleField } from '../../shared/binders'
import {
  bindersForCard,
  getBinder,
  listBinders,
  previewBinder,
  removeBinder,
  saveBinder,
  setBinderEdit
} from '../repo/binders'
import { ruleFieldValues } from '../repo/binderRules'
import { listWishlist, removeWish, setWish, settleWishlist, wishesForCard } from '../repo/wishlist'
import { listFavourites, setFavourite } from '../repo/favourites'
import { gradedForCard, listGraded, removeGraded, saveGraded } from '../repo/graded'
import type { GradedDraft } from '@shared/graded'
import type { FolderDraft, MoveCopiesInput } from '@shared/folders'
import {
  folderSummary,
  foldersForCard,
  listFolders,
  moveCopies,
  removeFolder,
  saveFolder
} from '../repo/folders'
import {
  getDeck,
  listDecks,
  markDeckSeen,
  removeDeck,
  resolveDeckLines,
  saveDeck
} from '../repo/decks'
import type { DeckDraft, DeckVerdictMark } from '@shared/decks/types'
import type { DeckLineRef } from '@shared/decks/ygo/lists'
import { activeOwner, listSyncIssues } from '../cloud/localSync'
import {
  deleteScanSession,
  fillScanSessionPrices,
  listScanSessions,
  recordScanSession,
  removeScanSessionCard,
  setScanSessionHidden,
  sessionCardsOf
} from '../repo/scanSessions'
import { localScope } from '../repo/scope'
import { isGameId } from '@shared/games'
import { activeGame, setActiveGame } from '../cloud/activeGame'
import type { GameId } from '@shared/games'
import type { CollectorNumber } from '@shared/scan/collectorNumber'

/** The channels whose handlers only need the database, so the phone runs them too. */
export const DATA_CHANNELS = [
  'cards:search',
  'cards:explain',
  'cards:get',
  'cards:browse',
  'cards:browseFacets',
  'cards:borrowedArt',
  'cards:traditionalArt',
  'cards:japaneseArt',
  'collection:list',
  'collection:forCard',
  'collection:add',
  'collection:update',
  'collection:remove',
  'collection:size',
  'collection:clear',
  'collection:facets',
  'wishlist:list',
  'wishlist:forCard',
  'wishlist:set',
  'wishlist:remove',
  'sessions:record',
  'sessions:list',
  'sessions:setHidden',
  'sessions:delete',
  'sessions:removeCard',
  'favourites:list',
  'favourites:set',
  'decks:list',
  'decks:get',
  'decks:save',
  'decks:remove',
  'decks:markSeen',
  'decks:resolve',
  'folders:list',
  'folders:save',
  'folders:remove',
  'folders:move',
  'folders:summary',
  'folders:forCard',
  'graded:list',
  'graded:forCard',
  'graded:save',
  'graded:remove',
  'binders:list',
  'binders:get',
  'binders:preview',
  'binders:save',
  'binders:remove',
  'binders:edit',
  'binders:forCard',
  'binders:fieldValues',
  'scan:printingsByCode',
  'scan:printingsByNumber',
  'scan:printingsForSet',
  'scan:printingsForCards',
  'scan:printingsOfArt',
  'scan:matchName',
  'scan:cardsForImages',
  'scan:imagesForLanguage',
  'scan:chineseOfArt',
  'scan:numberPrefixes',
  'pokedex:summary',
  'pokedex:species',
  'stats:get',
  'sets:list',
  'sets:names',
  'sets:checklist',
  'sets:adjust',
  'account:unsynced',
  'games:available',
  'games:active',
  'games:setActive',
  'prices:ebayHidden',
  'prices:setEbayHidden'
] as const

export type DataChannel = (typeof DATA_CHANNELS)[number]

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (...args: any[]) => Promise<unknown>

function wholeNumber(n: unknown, what: string): number {
  if (typeof n !== 'number' || !Number.isInteger(n))
    throw new Error(`${what} must be a whole number`)
  return n
}

/** How long, and how many, named adds are remembered to answer a repeat. */
const REPEAT_ADD_MS = 30 * 60_000
const MAX_REMEMBERED_ADDS = 500

export function createDataHandlers({
  db,
  onEdit,
  availableGames,
  onGameChanged,
  buildRollup,
  browsed
}: {
  db: SqlDb
  onEdit(): void
  /** The games the signed-in account may use; signed out, `['ygo']`. */
  availableGames(): GameId[]
  /** The game shown changed: every page should reload. */
  onGameChanged(): void
  /**
   * Builds and stores a rollup off the main process (src/main/rollupRunner.ts). Without it, or when
   * it fails, a missing rollup is built here, as before.
   */
  buildRollup?(job: RollupJob): Promise<unknown>
  /** Browse asked for its filters in this language (undefined: every language). */
  browsed?(language: Language | undefined): void
}): Record<DataChannel, Handler> {
  /**
   * The job's rollup from `buildRollup` when none is stored yet; undefined when one is stored, the
   * build failed, or the game shown changed meanwhile (the caller then reads it as usual).
   */
  const offThread = async (job: RollupJob): Promise<unknown> => {
    if (!buildRollup || readRollup(db, rollupJobKey(job)) !== undefined) return undefined
    try {
      const value = await buildRollup(job)
      return scopeGame(db, LOCAL) === job.game ? value : undefined
    } catch (e) {
      console.warn('Rollup build failed', e)
      return undefined
    }
  }
  // Keep today's value snapshot meaning "end of day" as the collection changes.
  const snapshotAfter = <T>(result: T): T => {
    recordSnapshot(db)
    return result
  }
  // A write to the collection: the account syncs it shortly.
  const edited = <T>(result: T): T => {
    onEdit()
    return result
  }
  // A write that can add copies: a wish whose target is now met goes, in the same sync.
  const collected = <T>(result: T): T => {
    settleWishlist(db, LOCAL, new Date())
    return edited(snapshotAfter(result))
  }
  // Named adds already done, with what they returned, oldest first.
  const doneAdds = new Map<string, { at: number; result: unknown }>()
  const rememberAdd = (id: string, result: unknown): void => {
    const now = Date.now()
    for (const [key, { at }] of doneAdds) {
      if (doneAdds.size < MAX_REMEMBERED_ADDS && now - at < REPEAT_ADD_MS) break
      doneAdds.delete(key)
    }
    doneAdds.set(id, { at: now, result })
  }
  return {
    'cards:search': async (q: string) => searchCards(db, q),
    'cards:explain': async (q: string) => explainQuery(db, LOCAL, q),
    'cards:get': async (cardId: number) => getCardDetail(db, cardId),
    'cards:browse': async (f) => browseCards(db, f),
    'cards:browseFacets': async (language) => {
      const lang = isLanguage(language) ? language : undefined
      browsed?.(lang)
      const built = await offThread({ kind: 'facets', game: scopeGame(db, LOCAL), language: lang })
      return (built as BrowseFacets | undefined) ?? browseFacetsFast(db, undefined, lang)
    },
    'cards:borrowedArt': async () => borrowedArt(db),
    'cards:traditionalArt': async () => traditionalArt(db),
    'cards:japaneseArt': async () => japaneseArt(db),
    'collection:list': async (f) => listEntries(db, f),
    'collection:forCard': async (cardId: number) => entriesForCard(db, cardId),
    'collection:add': async (input) => {
      checkNotesLength(input)
      const id: unknown = input?.requestId
      if (typeof id !== 'string') return collected(addEntry(db, input))
      const done = doneAdds.get(id)
      if (done && Date.now() - done.at < REPEAT_ADD_MS) return done.result
      const result = collected(addEntry(db, input))
      rememberAdd(id, result)
      return result
    },
    'collection:update': async (id: number, patch) => {
      checkNotesLength(patch)
      return collected(updateEntry(db, id, patch))
    },
    'collection:remove': async (id: number) => edited(snapshotAfter(removeEntry(db, id))),
    'collection:size': async (game: unknown) => collectionSize(db, game),
    'collection:clear': async (game: unknown) => edited(snapshotAfter(clearCollection(db, game))),
    'collection:facets': async () => getFacets(db),
    'wishlist:list': async () => listWishlist(db),
    'wishlist:forCard': async (cardId: number) => wishesForCard(db, cardId),
    'wishlist:set': async (printingId: number, quantity: number | null) =>
      edited(setWish(db, printingId, quantity)),
    'wishlist:remove': async (printingId: number) => edited(removeWish(db, printingId)),
    'sessions:record': async (s: { uid: string; game: GameId; cards: unknown }) => {
      if (!s || typeof s.uid !== 'string' || !s.uid) throw new Error('uid must be text')
      if (!isGameId(s.game)) throw new Error('unknown game')
      return edited(
        recordScanSession(db, { uid: s.uid, game: s.game, cards: sessionCardsOf(db, s.cards) })
      )
    },
    'sessions:list': async (game: GameId) => {
      if (!isGameId(game)) throw new Error('unknown game')
      // Priced with the game it lists, as the wishlist is.
      const scope = localScope(`'${game}'`)
      fillScanSessionPrices(db, game, scope)
      return listScanSessions(db, game, scope)
    },
    'sessions:setHidden': async (uid: string, hidden: boolean) =>
      edited(setScanSessionHidden(db, uid, hidden === true)),
    'sessions:delete': async (uid: string) => edited(deleteScanSession(db, uid)),
    'sessions:removeCard': async (
      uid: string,
      card: { pkey: unknown; imageId: unknown; addedAt: unknown }
    ) => {
      if (typeof uid !== 'string' || !uid) throw new Error('uid must be text')
      const { pkey, imageId, addedAt } = card ?? {}
      if (typeof pkey !== 'string' || typeof imageId !== 'number' || typeof addedAt !== 'number')
        throw new Error('card must name pkey, imageId and addedAt')
      return edited(removeScanSessionCard(db, uid, { pkey, imageId, addedAt }))
    },
    'favourites:list': async () => listFavourites(db),
    'favourites:set': async (cardId: number, on: boolean) =>
      edited(setFavourite(db, wholeNumber(cardId, 'cardId'), on)),
    'decks:list': async () => listDecks(db),
    'decks:get': async (uid: string) => getDeck(db, uid),
    'decks:save': async (draft: DeckDraft) => edited(saveDeck(db, draft)),
    'decks:remove': async (uid: string) => edited(removeDeck(db, uid)),
    'decks:markSeen': async (uid: string, mark: DeckVerdictMark) => markDeckSeen(db, uid, mark),
    'decks:resolve': async (refs: DeckLineRef[]) => resolveDeckLines(db, refs),
    'folders:list': async () => listFolders(db),
    'folders:save': async (draft: FolderDraft) => edited(saveFolder(db, draft)),
    'folders:remove': async (uid: string) => edited(removeFolder(db, uid)),
    'folders:move': async (input: MoveCopiesInput) => edited(moveCopies(db, input)),
    'folders:summary': async (folder: string) => folderSummary(db, folder),
    'folders:forCard': async (cardId: number) => foldersForCard(db, wholeNumber(cardId, 'cardId')),
    'graded:list': async (folder?: string) =>
      listGraded(db, LOCAL, folder === undefined ? {} : { folder: String(folder) }),
    'graded:forCard': async (cardId: number) => gradedForCard(db, wholeNumber(cardId, 'cardId')),
    'graded:save': async (draft: GradedDraft) => edited(saveGraded(db, draft)),
    'graded:remove': async (uid: string) => edited(removeGraded(db, uid)),
    'binders:list': async () => listBinders(db),
    'binders:get': async (uid: string) => getBinder(db, uid),
    'binders:preview': async (draft: BinderDraft) => previewBinder(db, draft),
    'binders:save': async (draft: BinderDraft) => edited(saveBinder(db, draft)),
    'binders:remove': async (uid: string) => edited(removeBinder(db, uid)),
    'binders:edit': async (uid: string, target: BinderTarget, action: BinderEditAction | null) =>
      edited(setBinderEdit(db, uid, target, action)),
    'binders:forCard': async (cardId: number) => bindersForCard(db, cardId),
    'binders:fieldValues': async (field: RuleField, q: string) =>
      ruleFieldValues(db, field, q, LOCAL),
    'scan:printingsByCode': async (code: string) => printingsByCode(db, code),
    'scan:printingsByNumber': async (n: CollectorNumber) => {
      const text = (x: unknown): boolean => typeof x === 'string' && x.length > 0 && x.length <= 16
      if (!n || !text(n.number) || !(n.total === null || text(n.total))) return []
      return printingsByNumber(db, {
        setAbbrev: text(n.setAbbrev) ? n.setAbbrev : null,
        number: n.number,
        total: n.total
      })
    },
    'scan:printingsForSet': async (setName: string, language: Language) =>
      printingsForSet(db, setName, checkLanguage(language)),
    'scan:printingsForCards': async (cardIds: number[]) => printingsForCards(db, cardIds),
    'scan:matchName': async (text: string) => matchName(db, text),
    'scan:chineseOfArt': async (cardIds: unknown) => {
      if (!Array.isArray(cardIds) || !cardIds.every((i) => Number.isInteger(i)))
        throw new Error('Card ids must be a list of integers')
      return chineseOfArt(db, cardIds)
    },
    'scan:numberPrefixes': async () => numberPrefixes(db),
    'scan:imagesForLanguage': async (language: Language) =>
      imagesForLanguage(db, checkLanguage(language)),
    'scan:printingsOfArt': async (imageIds: unknown) => {
      if (!Array.isArray(imageIds) || !imageIds.every((i) => Number.isInteger(i)))
        throw new Error('Image ids must be a list of integers')
      return printingsOfArt(db, imageIds)
    },
    'scan:cardsForImages': async (imageIds: unknown) => {
      if (!Array.isArray(imageIds) || !imageIds.every((i) => Number.isInteger(i)))
        throw new Error('Image ids must be a list of integers')
      return cardsForImages(db, imageIds)
    },
    'pokedex:summary': async () => pokedexSummary(db),
    'pokedex:species': async (dexNo: number) => {
      const n = wholeNumber(dexNo, 'dexNo')
      if (n < 1 || n > POKEDEX_SIZE) throw new Error(`dexNo must be between 1 and ${POKEDEX_SIZE}`)
      return pokedexSpecies(db, n)
    },
    'stats:get': async () => getStats(db),
    'sets:list': async () => {
      const built = await offThread({ kind: 'sets', game: scopeGame(db, LOCAL) })
      return listSetsFast(db, LOCAL, built as SetSummary[] | undefined)
    },
    'sets:names': async () => {
      const game = scopeGame(db, LOCAL)
      if (readRollup(db, setNamesRollupKey(game)) !== undefined) return listSetNames(db)
      const built = await offThread({ kind: 'sets', game })
      return listSetNames(db, LOCAL, built as SetSummary[] | undefined)
    },
    'sets:checklist': async (setName: string, language: Language) =>
      getChecklist(db, setName, checkLanguage(language)),
    'sets:adjust': async (setName: string, language: Language, printingId: number, delta: 1 | -1) =>
      collected(adjustPrinting(db, setName, checkLanguage(language), printingId, delta)),
    'account:unsynced': async () => listSyncIssues(db, activeOwner(db)),
    'games:available': async () => availableGames(),
    'games:active': async () => activeGame(db, availableGames()),
    'prices:ebayHidden': async () => ebayPricesHidden(db),
    'prices:setEbayHidden': async (hidden: unknown) => setEbayPricesHidden(db, hidden === true),
    'games:setActive': async (game: unknown) => {
      const available = availableGames()
      const before = activeGame(db, available)
      setActiveGame(db, available, game)
      if (game !== before) onGameChanged()
    }
  }
}
