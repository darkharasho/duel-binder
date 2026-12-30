import type { Api, InvokeChannel } from '../../../src/shared/ipc'
import type { AccountLinkChannel, PortalChannel } from '../../../src/shared/portal'
import type { BrowseFilters, CollectionFilters } from '../../../src/shared/types'
import type { Scope } from '../../../src/main/repo/scope'
import { explainQuery } from '../../../src/main/repo/explainQuery'
import { settleRollups } from './rollups'
import {
  checkAddInput,
  checkDelta,
  checkId,
  checkLanguage,
  checkNotesLength,
  checkObject,
  checkString,
  checkUpdatePatch
} from '../../../src/main/repo/args'
import {
  borrowedArt,
  getCardDetail,
  japaneseArt,
  searchCards,
  traditionalArt
} from '../../../src/main/repo/cards'
import { clearCollection, collectionSize } from '../../../src/main/repo/clearCollection'
import { browseCards, browseFacetsFast } from '../../../src/main/repo/browse'
import { pokedexSpecies, pokedexSummary } from '../../../src/main/repo/pokedex'
import { POKEDEX_SIZE } from '../../../src/shared/pokedex'
import {
  CollectionError,
  addEntry,
  entriesForCard,
  getFacets,
  listEntries,
  removeEntry,
  updateEntry
} from '../../../src/main/repo/collection'
import {
  bindersForCard,
  getBinder,
  listBinders,
  previewBinder,
  removeBinder,
  saveBinder,
  setBinderEdit
} from '../../../src/main/repo/binders'
import { ruleFieldValues } from '../../../src/main/repo/binderRules'
import type { BinderDraft, BinderEditLevel, RuleField } from '../../../src/shared/binders'
import { MAX_PKEY } from './sync'
import {
  adjustPrinting,
  getChecklist,
  listSetNames,
  listSetsFast
} from '../../../src/main/repo/sets'
import { getStats, recordSnapshot } from '../../../src/main/repo/stats'
import {
  listWishlist,
  removeWish,
  setWish,
  settleWishlist,
  wishesForCard
} from '../../../src/main/repo/wishlist'
import { listFavourites, setFavourite } from '../../../src/main/repo/favourites'
import type { FolderDraft, MoveCopiesInput } from '../../../src/shared/folders'
import {
  folderSummary,
  foldersForCard,
  listFolders,
  moveCopies,
  removeFolder,
  saveFolder
} from '../../../src/main/repo/folders'
import { gradedForCard, listGraded, removeGraded, saveGraded } from '../../../src/main/repo/graded'
import type { AppDeps } from './app'
import { currentUser, gamesFor } from './auth'
import { EmailAuthError } from './emailAuth'
import { clientIp } from './authLimits'
import {
  addEmail,
  changeEmail,
  changePassword,
  confirmEmail,
  resendEmailCode
} from './emailAccount'
import {
  FriendError,
  acceptFriend,
  areFriends,
  blockUser,
  friendsOverview,
  ignoreFriend,
  cancelFriendRequest,
  removeFriend,
  requestFriend,
  unblockUser
} from './friends'
import { friendStats, friendsWithCard } from './friendCards'
import {
  friendWishlist,
  friendsOwning,
  friendsWanting,
  setWishlistVisible,
  wishlistVisible
} from './wishlist'
import { getPrefs, setPrefs } from './prefs'
import { friendBinder, friendBinders } from './friendBinders'
import { friendSessions } from './scanSessions'
import { userScope } from './scope'
import { openManage, showOnSite, startCheckout, supporterStatus } from './supporters'
import { dismissLinkHint, listSignIns, removeSignIn, setUsername } from './accountRpc'
import { linkApple, linkCode } from './link'
import { mergeWithTicket } from './merge'
import { checkReport, reportUser } from './reports'
import { GAME_HEADER } from '../../../src/shared/cloud'
import {
  decksForFriends,
  friendDeck,
  getDeck,
  listDecks,
  markDeckSeen,
  removeDeck,
  resolveDeckLines,
  saveDeck
} from '../../../src/main/repo/decks'
import { slabForFriends } from '../../../src/shared/graded'
import type { GameId } from '../../../src/shared/games'

type Params<T> = T extends (...args: infer A) => unknown ? A : never

type ChannelMethod<C extends InvokeChannel> = C extends `${infer N}:${infer M}`
  ? N extends keyof Api
    ? M extends keyof Api[N]
      ? Api[N][M]
      : never
    : never
  : never

type RpcDeps = AppDeps & { userId: number; game: GameId; ip: string; sessionHash: string }

/** The caller's db once the game's catalog rollups are settled (see rollups.ts): for the fast paths. */
const rolled = ({ db, game, now }: RpcDeps): AppDeps['db'] => {
  settleRollups(db, game, now())
  return db
}

type Handler<C extends InvokeChannel> = (
  deps: RpcDeps,
  scope: Scope,
  ...args: Params<ChannelMethod<C>>
) => unknown

const MAX_UID = 64
const MAX_QUERY = 100
const EDIT_LEVELS: readonly BinderEditLevel[] = ['card', 'art', 'printing']
const RULE_FIELD_NAMES: readonly RuleField[] = [
  'name',
  'artist',
  'cardType',
  'frameType',
  'race',
  'category',
  'energyType',
  'stage',
  'attribute',
  'level',
  'archetype',
  'set',
  'rarity'
]

/** A string of 1 to `max` characters. */
function checkBounded(v: unknown, what: string, max: number): string {
  const s = checkString(v, what)
  if (s.length < 1 || s.length > max)
    throw new CollectionError(`${what} must be a string of 1 to ${max} characters`)
  return s
}

function checkDraft(v: unknown): BinderDraft {
  const draft = checkObject(v, 'Binder')
  if (draft.uid !== undefined) checkBounded(draft.uid, 'uid', MAX_UID)
  return draft as unknown as BinderDraft
}

/** The validated id of an accepted friend of `me`; anyone else is refused. */
function friendId(db: AppDeps['db'], me: number, id: unknown): number {
  const friend = checkId(id, 'userId')
  if (!areFriends(db, me, friend)) throw new FriendError("You aren't friends with this user")
  return friend
}

/** A Worker-only channel's handler (shared/portal.ts's ACCOUNT_LINK_CHANNELS): no Api method types it. */
type WorkerHandler = (deps: RpcDeps, scope: Scope, ...args: unknown[]) => unknown

// Arguments come off the wire untyped: every handler checks its own before use.
const HANDLERS: { [C in Exclude<PortalChannel, AccountLinkChannel>]: Handler<C> } & {
  [C in AccountLinkChannel]: WorkerHandler
} = {
  'cards:search': ({ db }, scope, q) => searchCards(db, checkString(q, 'q'), undefined, scope),
  'cards:explain': ({ db }, scope, q) => explainQuery(db, scope, checkString(q, 'q')),
  'cards:get': ({ db }, scope, cardId) => getCardDetail(db, checkId(cardId, 'cardId'), scope),
  'cards:browse': ({ db }, scope, f) =>
    browseCards(db, checkObject(f, 'Filters') as unknown as BrowseFilters, scope),
  'cards:browseFacets': (deps, scope, language) =>
    browseFacetsFast(rolled(deps), scope, language == null ? undefined : checkLanguage(language)),
  'cards:borrowedArt': ({ db }) => borrowedArt(db),
  'cards:traditionalArt': ({ db }) => traditionalArt(db),
  'cards:japaneseArt': ({ db }) => japaneseArt(db),
  // The catalog's part of these is a rollup (server-44): kept through a catalog upload, dropped
  // when it finishes (or the catalog is quiet a while), and built again on the next read.
  'sets:list': (deps, scope) => listSetsFast(rolled(deps), scope),
  'sets:names': (deps, scope) => listSetNames(rolled(deps), scope),
  'sets:checklist': ({ db }, scope, setName, language) =>
    getChecklist(db, checkString(setName, 'setName'), checkLanguage(language), scope),
  'sets:adjust': ({ db, now }, scope, setName, language, printingId, delta) => {
    const result = adjustPrinting(
      db,
      checkString(setName, 'setName'),
      checkLanguage(language),
      checkId(printingId, 'printingId'),
      checkDelta(delta),
      now(),
      scope
    )
    settleWishlist(db, scope, now())
    recordSnapshot(db, now(), scope)
    return result
  },
  'collection:list': ({ db }, scope, f) =>
    listEntries(db, checkObject(f, 'Filters') as unknown as CollectionFilters, scope),
  'collection:forCard': ({ db }, scope, cardId) =>
    entriesForCard(db, checkId(cardId, 'cardId'), scope),
  'collection:facets': ({ db }, scope) => getFacets(db, scope),
  'collection:add': ({ db, now }, scope, input) => {
    checkNotesLength(input)
    const entry = addEntry(db, checkAddInput(input), now(), scope)
    settleWishlist(db, scope, now())
    recordSnapshot(db, now(), scope)
    return entry
  },
  'collection:update': ({ db, now }, scope, id, patch) => {
    checkNotesLength(patch)
    const entry = updateEntry(db, checkId(id, 'id'), checkUpdatePatch(patch), now(), scope)
    settleWishlist(db, scope, now())
    recordSnapshot(db, now(), scope)
    return entry
  },
  'collection:remove': ({ db, now }, scope, id) => {
    removeEntry(db, checkId(id, 'id'), now(), scope)
    recordSnapshot(db, now(), scope)
  },
  'collection:size': ({ db }, scope, game) => collectionSize(db, game, scope),
  'collection:clear': ({ db, now }, scope, game) => {
    const removed = clearCollection(db, game, now(), scope)
    recordSnapshot(db, now(), scope)
    return removed
  },
  'friends:overview': ({ db, userId, game }) => friendsOverview(db, userId, game),
  'friends:request': ({ db, userId, now }, _s, username) =>
    requestFriend(db, userId, checkString(username, 'username'), now()),
  'friends:accept': ({ db, userId, now }, _s, id) =>
    acceptFriend(db, userId, checkId(id, 'userId'), now()),
  'friends:ignore': ({ db, userId }, _s, id) => ignoreFriend(db, userId, checkId(id, 'userId')),
  'friends:cancel': ({ db, userId }, _s, id) =>
    cancelFriendRequest(db, userId, checkId(id, 'userId')),
  'friends:remove': ({ db, userId }, _s, id) => removeFriend(db, userId, checkId(id, 'userId')),
  'friends:block': ({ db, userId, now }, _s, id) =>
    blockUser(db, userId, checkId(id, 'userId'), now()),
  'friends:unblock': ({ db, userId }, _s, id) => unblockUser(db, userId, checkId(id, 'userId')),
  'friends:report': (deps, _s, id, report) =>
    reportUser(deps, deps.userId, checkId(id, 'userId'), checkReport(report), deps.now()),
  // A friend's binder shows the caller's game; a friend who can't use it simply has no rows there.
  'friends:collection': ({ db, userId, game }, _s, id, f) => {
    const friend = friendId(db, userId, id)
    // Favourites and folders are private: the friend's never filter or cut what the caller sees.
    const filters = {
      ...(checkObject(f, 'Filters') as unknown as CollectionFilters),
      favourites: undefined,
      folder: undefined
    }
    return listEntries(db, filters, userScope(friend, game)).map((e) => ({ ...e, notes: '' }))
  },
  'friends:facets': ({ db, userId, game }, _s, id) =>
    getFacets(db, userScope(friendId(db, userId, id), game)),
  'friends:stats': ({ db, userId, game }, _s, id) =>
    friendStats(db, userId, friendId(db, userId, id), game),
  'friends:sets': (deps, _s, id) =>
    listSetsFast(rolled(deps), userScope(friendId(deps.db, deps.userId, id), deps.game)),
  'friends:checklist': ({ db, userId, game }, _s, id, setName, language) =>
    getChecklist(
      db,
      checkString(setName, 'setName'),
      checkLanguage(language),
      userScope(friendId(db, userId, id), game)
    ),
  'friends:forCard': ({ db, userId, game }, _s, cardId) =>
    friendsWithCard(db, userId, game, checkId(cardId, 'cardId')),
  'friends:wishlist': ({ db, userId, game }, _s, id) =>
    friendWishlist(db, friendId(db, userId, id), game),
  'friends:wanting': ({ db, userId, game }, _s, cardId) =>
    friendsWanting(db, userId, game, checkId(cardId, 'cardId')),
  'friends:owning': ({ db, userId, game }, _s, pkeys) => friendsOwning(db, userId, game, pkeys),
  'friends:wishlistVisible': ({ db, userId }) => wishlistVisible(db, userId),
  'friends:setWishlistVisible': ({ db, userId }, _s, visible) =>
    setWishlistVisible(db, userId, visible),
  'prefs:get': ({ db, userId }) => getPrefs(db, userId),
  'prefs:set': ({ db, userId }, _s, patch) => setPrefs(db, userId, patch),
  'wishlist:list': ({ db }, scope) => listWishlist(db, scope),
  'wishlist:forCard': ({ db }, scope, cardId) =>
    wishesForCard(db, checkId(cardId, 'cardId'), scope),
  'wishlist:set': ({ db, now }, scope, printingId, quantity) =>
    setWish(db, checkId(printingId, 'printingId'), quantity, now(), scope),
  'wishlist:remove': ({ db, now }, scope, printingId) =>
    removeWish(db, checkId(printingId, 'printingId'), now(), scope),
  'friends:binders': ({ db, userId, game }, _s, id) =>
    friendBinders(db, friendId(db, userId, id), game),
  'friends:binder': ({ db, userId, game }, _s, id, uid) =>
    friendBinder(db, friendId(db, userId, id), game, checkBounded(uid, 'uid', MAX_UID)),
  'friends:sessions': ({ db, userId, game }, _s, id) =>
    friendSessions(db, friendId(db, userId, id), game),
  // A friend's slabs of the caller's game; what they paid and their notes stay private.
  'friends:graded': ({ db, userId, game }, _s, id) =>
    listGraded(db, userScope(friendId(db, userId, id), game)).map(slabForFriends),
  // A friend's public decks of the caller's game; notes and their last verdict stay private.
  'friends:decks': ({ db, userId, game }, _s, id) =>
    decksForFriends(listDecks(db, userScope(friendId(db, userId, id), game))),
  'friends:deck': ({ db, userId, game }, _s, id, uid) =>
    friendDeck(db, checkBounded(uid, 'uid', MAX_UID), userScope(friendId(db, userId, id), game)),
  'favourites:list': ({ db }, scope) => listFavourites(db, scope),
  'favourites:set': ({ db, now }, scope, cardId, on) =>
    setFavourite(db, checkId(cardId, 'cardId'), on, now(), scope),
  'decks:list': ({ db }, scope) => listDecks(db, scope),
  'decks:get': ({ db }, scope, uid) => getDeck(db, checkBounded(uid, 'uid', MAX_UID), scope),
  'decks:save': ({ db, now }, scope, draft) => saveDeck(db, draft, now(), scope),
  'decks:remove': ({ db, now }, scope, uid) =>
    removeDeck(db, checkBounded(uid, 'uid', MAX_UID), now(), scope),
  'decks:markSeen': ({ db }, scope, uid, mark) =>
    markDeckSeen(db, checkBounded(uid, 'uid', MAX_UID), mark, scope),
  'decks:resolve': ({ db }, scope, refs) => resolveDeckLines(db, refs, scope),
  'folders:list': ({ db }, scope) => listFolders(db, scope),
  'folders:save': ({ db, now }, scope, draft) =>
    saveFolder(db, checkObject(draft, 'Folder') as unknown as FolderDraft, now(), scope),
  'folders:remove': ({ db, now }, scope, uid) =>
    removeFolder(db, checkBounded(uid, 'uid', MAX_UID), now(), scope),
  'folders:move': ({ db, now }, scope, input) => {
    const o = checkObject(input, 'Move')
    const end = (v: unknown, what: string): string | null =>
      v === null ? null : checkBounded(v, what, MAX_UID)
    return moveCopies(
      db,
      {
        printingId: checkId(o.printingId, 'printingId'),
        imageId: checkId(o.imageId, 'imageId'),
        from: end(o.from, 'from'),
        to: end(o.to, 'to'),
        quantity: checkId(o.quantity, 'quantity')
      } satisfies MoveCopiesInput,
      now(),
      scope
    )
  },
  'folders:summary': ({ db }, scope, folder) =>
    folderSummary(db, checkBounded(folder, 'folder', MAX_UID), scope),
  'folders:forCard': ({ db }, scope, cardId) =>
    foldersForCard(db, checkId(cardId, 'cardId'), scope),
  'graded:list': ({ db }, scope, folder) =>
    listGraded(
      db,
      scope,
      folder === undefined ? {} : { folder: checkBounded(folder, 'folder', MAX_UID) }
    ),
  'graded:forCard': ({ db }, scope, cardId) => gradedForCard(db, checkId(cardId, 'cardId'), scope),
  'graded:save': ({ db, now }, scope, draft) => saveGraded(db, draft, now(), scope),
  'graded:remove': ({ db, now }, scope, uid) => removeGraded(db, uid, now(), scope),
  'binders:list': ({ db }, scope) => listBinders(db, scope),
  'binders:get': ({ db }, scope, uid) => getBinder(db, checkBounded(uid, 'uid', MAX_UID), scope),
  'binders:preview': ({ db }, scope, draft) => previewBinder(db, checkDraft(draft), scope),
  'binders:save': ({ db, now }, scope, draft) => saveBinder(db, checkDraft(draft), now(), scope),
  'binders:remove': ({ db, now }, scope, uid) =>
    removeBinder(db, checkBounded(uid, 'uid', MAX_UID), now(), scope),
  'binders:edit': ({ db, now }, scope, uid, target, action) => {
    const t = checkObject(target, 'target')
    if (!EDIT_LEVELS.includes(t.level as BinderEditLevel))
      throw new CollectionError('target.level must be card, art or printing')
    checkBounded(t.target, 'target.target', MAX_PKEY)
    if (action !== null && action !== 'add' && action !== 'remove')
      throw new CollectionError('action must be add, remove or null')
    return setBinderEdit(
      db,
      checkBounded(uid, 'uid', MAX_UID),
      t as unknown as Parameters<typeof setBinderEdit>[2],
      action,
      now(),
      scope
    )
  },
  'binders:forCard': ({ db }, scope, cardId) =>
    bindersForCard(db, checkId(cardId, 'cardId'), scope),
  'binders:fieldValues': ({ db }, scope, field, q) => {
    if (!RULE_FIELD_NAMES.includes(field as RuleField))
      throw new CollectionError('Unknown rule field')
    const query = checkString(q, 'q')
    if (query.length > MAX_QUERY) throw new CollectionError('q is too long')
    return ruleFieldValues(db, field, query, scope)
  },
  'pokedex:summary': ({ db }, scope) => pokedexSummary(db, scope),
  'pokedex:species': ({ db }, scope, dexNo) => {
    const n = checkId(dexNo, 'dexNo')
    if (n > POKEDEX_SIZE) throw new CollectionError('dexNo is out of range')
    return pokedexSpecies(db, n, scope)
  },
  'stats:get': ({ db }, scope) => getStats(db, scope),
  'account:signIns': ({ db, userId }) => listSignIns(db, userId),
  'account:setUsername': (deps, _s, name) => setUsername(deps, deps.userId, name),
  'account:removeSignIn': (deps, _s, provider) => removeSignIn(deps, deps.userId, provider),
  'account:dismissLinkHint': (deps) => dismissLinkHint(deps, deps.userId),
  'account:addEmail': (deps, _s, email, password) => addEmail(deps, email, password),
  'account:confirmEmail': (deps, _s, ticket, code) => confirmEmail(deps, ticket, code),
  'account:resendEmailCode': (deps, _s, ticket) => resendEmailCode(deps, ticket),
  'account:changePassword': (deps, _s, current, next) => changePassword(deps, current, next),
  'account:changeEmail': (deps, _s, current, newEmail) => changeEmail(deps, current, newEmail),
  'account:linkCode': (deps, _s, code, verifier) => linkCode(deps, deps.userId, code, verifier),
  'account:linkApple': (deps, _s, input) => linkApple(deps, deps.userId, input),
  'account:merge': (deps, _s, ticket, choice) => mergeWithTicket(deps, deps.userId, ticket, choice),
  'supporter:status': (deps) => supporterStatus(deps, deps.userId),
  'supporter:checkout': (deps, _s, plan) => startCheckout(deps, deps.userId, plan),
  'supporter:manage': (deps) => openManage(deps, deps.userId),
  'supporter:setShowOnSite': (deps, _s, on) => showOnSite(deps, deps.userId, on)
}

/** Writes that can leave a printing owned with no fresh price. */
const QUEUES_PRICES: ReadonlySet<string> = new Set([
  'account:merge',
  'collection:add',
  'collection:update',
  'sets:adjust'
])

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const isJson = (req: Request): boolean =>
  /^application\/json\s*(;|$)/i.test(req.headers.get('content-type') ?? '')

/** POST /api/rpc/:channel with `{ args: [...] }`; answers `{ result }`. */
export async function rpcRoute(req: Request, deps: AppDeps, channel: string): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'method-not-allowed' }, 405)
  // A non-simple content type forces a CORS preflight, so cross-site forms cannot reach the handlers.
  if (!isJson(req)) return json({ error: 'unsupported-media-type' }, 415)
  const user = await currentUser(req, deps)
  if (!user) return json({ error: 'signed-out' }, 401)
  if (!Object.hasOwn(HANDLERS, channel)) return json({ error: 'unknown-channel' }, 404)
  // The game comes from the caller and is checked against what they may use; unknown names fail too.
  const asked = req.headers.get(GAME_HEADER) || 'ygo'
  const game = gamesFor(deps, user.id, asked).find((g) => g === asked)
  if (!game) return json({ error: 'game-not-allowed' }, 403)

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Body must be JSON' }, 400)
  }
  const args = (body as { args?: unknown } | null)?.args
  if (!Array.isArray(args)) return json({ error: 'args must be an array' }, 400)

  try {
    const handler = HANDLERS[channel as PortalChannel] as (
      d: RpcDeps,
      s: Scope,
      ...a: unknown[]
    ) => unknown
    const result =
      (await handler(
        { ...deps, userId: user.id, game, ip: clientIp(req), sessionHash: user.tokenHash },
        userScope(user.id, game),
        ...args
      )) ?? null
    if (QUEUES_PRICES.has(channel)) await deps.prices.soon()
    return json({ result })
  } catch (e) {
    if (e instanceof CollectionError) return json({ error: e.message }, 400)
    if (e instanceof EmailAuthError) return json({ error: e.message }, e.status)
    throw e
  }
}
