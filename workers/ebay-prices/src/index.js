import {
  EBAY_WORDS,
  buildQuery,
  titleMatches,
  isSingleCard,
  namesOtherRarity,
  namesLongerRarity,
  matchesTone,
  isOverframe,
  namesOverframe,
  namesBareRarity,
  rarityText,
  askingPrice,
  buildGradedQuery,
  gradedTitleMatches,
  isGrade,
  isGrader
} from './price.js'
import { setPrices, parseListing, sweepKey } from './set.js'

const OAUTH_URL = 'https://api.ebay.com/identity/v1/oauth2/token'
const BROWSE_URL = 'https://api.ebay.com/buy/browse/v1/item_summary/search'
const OAUTH_BODY =
  'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope'
const CACHE_TTL = 604800
// A graded lookup that found too few listings: tried again a day later.
const NO_PRICE_TTL = 86400
const ATTEMPTS = 3
const MAX_FIELD = 200
const QUOTA_URL =
  'https://api.ebay.com/developer/analytics/v1_beta/rate_limit/?api_context=buy&api_name=browse'
const SET_PAGE = 200
const SET_MAX_PAGES = 5
const SET_LANGS = new Set(['ja', 'ko', 'zh-hans', 'zh-hant', 'ae'])
// eBay's "Pokémon Individual Cards" category, and its Graded condition.
const POKEMON_CATEGORY = '183454'
const GRADED_CONDITION = '2750'
// Pokémon sweep: at most 3 Browse calls a set; the portal's budget counts on this.
const POKEMON_MAX_PAGES = 3
const POKEMON_LANGS = new Set(['zh-hans', 'zh-hant'])
const POKEMON_CODE = /^[A-Za-z0-9.]{3,12}$/
const POKEMON_MAX_CODES = 2
// Each game's individual-cards category, for graded lookups (a slab is listed with the singles).
const GRADED_CATEGORIES = Object.freeze({
  ygo: '31395',
  pkm: POKEMON_CATEGORY,
  op: '183454',
  mtg: '38292'
})
// One Piece sweep: one card-number prefix (OP05, ST01, EB04, PRB02) in Japanese, at most 3 calls, in
// eBay's CCG Individual Cards category; the portal picks the listings (onePieceSweep.ts).
const CCG_SINGLES_CATEGORY = '183454'
const ONEPIECE_MAX_PAGES = 3
const ONEPIECE_LANGS = new Set(['ja'])
const ONEPIECE_CODE = /^[A-Z]{2,3}[0-9]{2}$/
// Rush Duel sweep: one set (KP01, SD01; a code without its RD/) in Japanese, at most 3 calls, in the same
// category; the portal picks the listings (rushSweep.ts).
const RUSH_MAX_PAGES = 3
const RUSH_LANGS = new Set(['ja'])
const RUSH_CODE = /^[A-Z0-9]{3,5}$/
// 'ygo-collection-tracker' is what app versions before the Duel Binder rename send.
const CLIENTS = new Set(['duel-binder', 'ygo-collection-tracker'])

let cachedToken = null // { value, expiresAt }

// Test-only.
export function resetTokenCache() {
  cachedToken = null
}

async function cacheKey(p) {
  // A one-rarity lookup keeps its v3 key, so those cached results stay good.
  // An overframe gets v5: its v3/v4 answers counted plain listings.
  // A Grand Master Rare gets v6: before it, "Grandmaster" listings never counted.
  const v = isOverframe(p.rarity)
    ? 'v5'
    : /grand master/i.test(p.rarity)
      ? 'v6'
      : p.rarities > 1
        ? 'v4'
        : 'v3'
  const fields = [v, p.code, p.name.toLowerCase(), p.set, p.rarity, p.lang]
  if (p.rarities > 1) fields.push(String(p.rarities))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fields.join('|')))
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${v}:${hex}`
}

const respond = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Retries network errors, 429 and 5xx: 3 attempts, 1 s then 2 s.
async function fetchWithRetry(url, init) {
  let res = null
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      res = await fetch(url, init)
      if (res.status !== 429 && res.status < 500) return res
    } catch {
      res = null
    }
    if (attempt < ATTEMPTS - 1) await sleep(1000 * 2 ** attempt)
  }
  return res
}

async function getToken(env) {
  if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value
  const res = await fetchWithRetry(OAUTH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${env.EBAY_APP_ID}:${env.EBAY_CERT_ID}`)}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: OAUTH_BODY
  })
  if (!res || res.status !== 200) throw new Error(`oauth ${res ? res.status : 'network'}`)
  const data = await res.json().catch(() => null)
  if (!data || !data.access_token) throw new Error('oauth malformed')
  const ttl = Number(data.expires_in) || 7200
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (ttl - 60) * 1000 }
  return cachedToken.value
}

async function search(env, query, { offset = 0, limit = 50, category = '31395', filter } = {}) {
  const token = await getToken(env)
  const params = new URLSearchParams({ q: query, category_ids: category, limit: String(limit) })
  if (offset) params.set('offset', String(offset))
  if (filter) params.set('filter', filter)
  const res = await fetchWithRetry(`${BROWSE_URL}?${params}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' }
  })
  if (!res || res.status !== 200) {
    if (res && res.status === 401) cachedToken = null
    const err = new Error(`search ${res ? res.status : 'network'}`)
    err.status = res?.status
    throw err
  }
  const data = await res.json().catch(() => null)
  if (!data) throw new Error('search malformed')
  return data.itemSummaries ?? []
}

// A rarity without its bracketed tone or variant, lower case: "ultra rare" for "Ultra Rare (Overframe)".
const baseRarity = (r) =>
  String(r ?? '')
    .replace(/\s*\([^()]*\)\s*$/, '')
    .trim()
    .toLowerCase()

/**
 * The listing's rarity as the set sweep reads it (abbreviations too, "PSER" is Prismatic Secret
 * Rare), base form; null when it names none or several, or the lookup has no code.
 */
function listingRarity(title, ref) {
  if (!ref.code) return null
  const r = parseListing(title, sweepKey(ref.code)).rarity
  return r === null ? null : baseRarity(r)
}

/** True when the title names the requested rarity, spelled out or as the sweep's abbreviation. */
function namesAskedRarity(title, ref) {
  const asked = baseRarity(ref.rarity)
  if (asked === '') return true
  return rarityText(title).includes(asked) || listingRarity(title, ref) === asked
}

function matchingPrices(items, ref, { otherRarities = true } = {}) {
  // The first pass also drops listings naming a longer rarity that contains the requested one. When
  // the code comes in several rarities (ref.rarities), a listing must name the requested one: one
  // naming none could be any of them, and eBay's own match on the rarity words is loose.
  const several = ref.rarities > 1
  return items
    .filter(
      (i) =>
        titleMatches(i.title, ref) &&
        isSingleCard(i.title) &&
        matchesTone(i.title, ref.rarity) &&
        (otherRarities
          ? !namesLongerRarity(i.title, ref.rarity)
          : !namesOtherRarity(i.title, ref.rarity)) &&
        (!several || namesAskedRarity(i.title, ref)) &&
        i.price?.currency === 'USD'
    )
    .map((i) => Number.parseFloat(i.price.value))
    .filter(Number.isFinite)
}

/**
 * An overframe's prices: listings naming the overframe and no other rarity. Its plain printing
 * sells for a tenth as much, so a listing that doesn't say overframe is never counted.
 */
function overframePrices(items, ref) {
  const base = baseRarity(ref.rarity)
  return items
    .filter((i) => {
      const listed = listingRarity(i.title, ref)
      return (
        titleMatches(i.title, ref) &&
        isSingleCard(i.title) &&
        namesOverframe(i.title) &&
        !namesOtherRarity(i.title, ref.rarity) &&
        !namesBareRarity(i.title, ref.rarity, ref.name) &&
        (listed === null || listed === base) &&
        i.price?.currency === 'USD'
      )
    })
    .map((i) => Number.parseFloat(i.price.value))
    .filter(Number.isFinite)
}

async function lookup(env, params) {
  if (isOverframe(params.rarity)) {
    // One wide search without rarity words; no fallback, too few listings is no price.
    const prices = overframePrices(await search(env, buildQuery(params), { limit: 200 }), params)
    return {
      ...askingPrice(prices),
      rarityFallback: false,
      currency: 'USD',
      checkedAt: new Date().toISOString()
    }
  }
  let prices = matchingPrices(await search(env, buildQuery(params)), params)
  let rarityFallback = false
  if (prices.length < 2 && params.rarity) {
    // Without rarity in the query, drop listings that name a different rarity.
    const fallback = matchingPrices(
      await search(env, buildQuery({ ...params, rarity: '' })),
      params,
      { otherRarities: false }
    )
    if (fallback.length > prices.length) {
      prices = fallback
      rarityFallback = true
    }
  }
  return {
    ...askingPrice(prices),
    rarityFallback,
    currency: 'USD',
    checkedAt: new Date().toISOString()
  }
}

async function lookupSet(env, key, lang) {
  // Unquoted so eBay matches every number in the set; a bare "LOB-" has no region letters, so add the language word.
  const query = key.endsWith('-') ? `${key} ${EBAY_WORDS[lang]}` : key
  const items = []
  let calls = 0
  for (let page = 0; page < SET_MAX_PAGES; page++) {
    const got = await search(env, query, { offset: page * SET_PAGE, limit: SET_PAGE })
    calls++
    items.push(...got)
    if (got.length < SET_PAGE) break
  }
  return { ...setPrices(items, key), calls, checkedAt: new Date().toISOString() }
}

// Up to `maxPages` pages of a sweep query's raw listings: fixed price, USD, not graded.
async function rawListings(env, query, category, maxPages) {
  const items = []
  let calls = 0
  for (let page = 0; page < maxPages; page++) {
    const got = await search(env, query, {
      offset: page * SET_PAGE,
      limit: SET_PAGE,
      category,
      filter: 'buyingOptions:{FIXED_PRICE}'
    })
    calls++
    for (const i of got) {
      const price = Number.parseFloat(i.price?.value)
      if (i.price?.currency !== 'USD' || !Number.isFinite(price)) continue
      if (i.conditionId === GRADED_CONDITION) continue
      items.push({ title: String(i.title ?? ''), price, seller: String(i.seller?.username ?? '') })
    }
    if (got.length < SET_PAGE) break
  }
  return { items, calls, checkedAt: new Date().toISOString() }
}

// One Chinese Pokémon set's raw listings. No matching here: only the portal knows the set's numbers,
// names and versions, so it picks the listings (workers/portal/src/pokemonSweep.ts).
function lookupPokemonListings(env, codes, lang) {
  // eBay's (a,b) is OR; sellers write the set code with and without its trailing C.
  const codeQuery = codes.length > 1 ? `(${codes.join(',')})` : codes[0]
  // Traditional sets print Japanese-style codes, so the code alone would mostly find Japanese cards.
  const query = lang === 'zh-hant' ? `${codeQuery} Chinese` : codeQuery
  return rawListings(env, query, POKEMON_CATEGORY, POKEMON_MAX_PAGES)
}

// One Japanese One Piece number prefix's raw listings; the portal picks them (onePieceSweep.ts).
function lookupOnePieceListings(env, code, lang) {
  return rawListings(env, `${code} ${EBAY_WORDS[lang]}`, CCG_SINGLES_CATEGORY, ONEPIECE_MAX_PAGES)
}

// One Japanese Rush Duel set's raw listings; the portal picks them (rushSweep.ts).
function lookupRushListings(env, code) {
  return rawListings(env, `${code} rush duel`, CCG_SINGLES_CATEGORY, RUSH_MAX_PAGES)
}

// Remaining Browse calls for the day; null fields on any failure.
async function lookupQuota(env) {
  try {
    const token = await getToken(env)
    const res = await fetchWithRetry(QUOTA_URL, { headers: { Authorization: `Bearer ${token}` } })
    if (!res || res.status !== 200) throw new Error('quota')
    const data = await res.json()
    const limit = data.rateLimits
      ?.flatMap((l) => l.resources ?? [])
      .find((r) => r.name === 'buy.browse')?.rates?.[0]
    const remaining = Number(limit?.remaining)
    if (limit?.remaining == null || !Number.isFinite(remaining)) throw new Error('quota')
    return { remaining, resetAt: limit.reset ?? null }
  } catch {
    return { remaining: null, resetAt: null }
  }
}

async function gradedCacheKey(p) {
  const fields = [
    'g3',
    p.game,
    p.code,
    p.name.toLowerCase(),
    p.number,
    p.set,
    p.lang,
    p.company,
    p.grade,
    p.edition
  ]
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fields.join('|')))
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `g3:${hex}`
}

// One printing's asking price in one grader's slab at one grade: one Browse call over listings in
// eBay's Graded condition, the titles that name exactly this grade.
async function lookupGraded(env, params) {
  const items = await search(env, buildGradedQuery(params), {
    limit: 200,
    category: GRADED_CATEGORIES[params.game],
    // Fixed price only: an auction's price is its current bid, often a fraction of what it sells for.
    filter: `conditionIds:{${GRADED_CONDITION}},buyingOptions:{FIXED_PRICE}`
  })
  const prices = items
    .filter((i) => gradedTitleMatches(i.title, params) && i.price?.currency === 'USD')
    .map((i) => Number.parseFloat(i.price.value))
    .filter(Number.isFinite)
  return { ...askingPrice(prices), currency: 'USD', checkedAt: new Date().toISOString() }
}

/** Answers /v1/graded-price from KV, or looks it up and caches it for CACHE_TTL. */
async function gradedPrice(env, ctx, q) {
  const params = {
    game: q.get('game') ?? '',
    code: (q.get('code') ?? '').trim().toUpperCase(),
    name: (q.get('name') ?? '').trim(),
    number: (q.get('number') ?? '').trim(),
    // The printing's set name: a reprint line's listings count only for that line's printing.
    set: (q.get('set') ?? '').trim(),
    lang: q.get('lang') ?? '',
    company: (q.get('company') ?? '').trim().toUpperCase(),
    grade: (q.get('grade') ?? '').trim(),
    // '1st' or 'unlimited' when the printing says which; '' when it doesn't.
    edition: ['1st', 'unlimited'].includes(q.get('edition')) ? q.get('edition') : ''
  }
  if (params.grade.toLowerCase() === 'authentic') params.grade = 'Authentic'
  if (
    !Object.hasOwn(GRADED_CATEGORIES, params.game) ||
    !Object.hasOwn(EBAY_WORDS, params.lang) ||
    !isGrader(params.company) ||
    !isGrade(params.grade) ||
    !(params.code || params.name) ||
    [params.code, params.name, params.number, params.set].some((v) => v.length > MAX_FIELD)
  )
    return respond({ error: 'bad request' }, 400)
  const key = await gradedCacheKey(params)
  try {
    const hit = await env.PRICES.get(key)
    if (hit) return new Response(hit, { headers: { 'content-type': 'application/json' } })
  } catch {
    // KV read failure is a cache miss.
  }
  try {
    const result = await lookupGraded(env, params)
    const body = JSON.stringify(result)
    // Too few listings is kept a day, so a new slab's first listings show up soon.
    const ttl = result.price == null ? NO_PRICE_TTL : CACHE_TTL
    const write = Promise.resolve()
      .then(() => env.PRICES.put(key, body, { expirationTtl: ttl }))
      .catch(() => {})
    if (ctx?.waitUntil) ctx.waitUntil(write)
    else await write
    return new Response(body, { headers: { 'content-type': 'application/json' } })
  } catch (e) {
    console.error(
      'ebay graded lookup failed',
      String(e?.message ?? '')
        .split(' ')
        .slice(0, 2)
        .join(' ')
    )
    return respond({ error: 'upstream' }, 502)
  }
}

// Constant-time string compare: hashes both sides so length does not leak either.
async function tokenMatches(given, expected) {
  const enc = new TextEncoder()
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(given)),
    crypto.subtle.digest('SHA-256', enc.encode(expected))
  ])
  const x = new Uint8Array(a)
  const y = new Uint8Array(b)
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}

export default {
  async fetch(request, env, ctx) {
    if (request.method !== 'GET') return respond({ error: 'method not allowed' }, 405)
    const url = new URL(request.url)
    const clientOk = CLIENTS.has(request.headers.get('X-Client'))
    if (url.pathname === '/v1/titles') {
      // Owner-only term harvest: an unknown token looks like a missing route, and KV is never used.
      const given = (request.headers.get('Authorization') ?? '').replace(/^Bearer /, '')
      if (!env.HARVEST_TOKEN || !(await tokenMatches(given, env.HARVEST_TOKEN))) {
        return respond({ error: 'not found' }, 404)
      }
      const q = (url.searchParams.get('q') ?? '').trim()
      const game = url.searchParams.get('game') ?? ''
      if (!Object.hasOwn(GRADED_CATEGORIES, game) || !q || q.length > MAX_FIELD) {
        return respond({ error: 'bad request' }, 400)
      }
      try {
        const found = await search(env, q, { limit: 200, category: GRADED_CATEGORIES[game] })
        return respond({
          titles: found.map((i) => ({
            title: String(i.title ?? ''),
            seller: i.seller?.username ?? ''
          }))
        })
      } catch (e) {
        if (e?.status === 429) return respond({ error: 'rate limited' }, 429)
        console.error(
          'ebay titles failed',
          String(e?.message ?? '')
            .split(' ')
            .slice(0, 2)
            .join(' ')
        )
        return respond({ error: 'upstream' }, 502)
      }
    }
    if (url.pathname === '/v1/quota') {
      if (!clientOk) return respond({ error: 'bad request' }, 400)
      return respond(await lookupQuota(env))
    }
    if (url.pathname === '/v1/set') {
      const key = (url.searchParams.get('key') ?? '').trim().toUpperCase()
      const lang = url.searchParams.get('lang') ?? ''
      if (!clientOk || !SET_LANGS.has(lang) || !key || key.length > MAX_FIELD) {
        return respond({ error: 'bad request' }, 400)
      }
      try {
        return respond(await lookupSet(env, key, lang))
      } catch (e) {
        if (e?.status === 429) return respond({ error: 'rate limited' }, 429)
        console.error(
          'ebay set failed',
          String(e?.message ?? '')
            .split(' ')
            .slice(0, 2)
            .join(' ')
        )
        return respond({ error: 'upstream' }, 502)
      }
    }
    if (url.pathname === '/v1/pokemon-listings') {
      const codes = (url.searchParams.get('codes') ?? '').split(',').filter(Boolean)
      const lang = url.searchParams.get('lang') ?? ''
      if (
        !clientOk ||
        !POKEMON_LANGS.has(lang) ||
        codes.length === 0 ||
        codes.length > POKEMON_MAX_CODES ||
        !codes.every((c) => POKEMON_CODE.test(c))
      ) {
        return respond({ error: 'bad request' }, 400)
      }
      try {
        return respond(await lookupPokemonListings(env, codes, lang))
      } catch (e) {
        if (e?.status === 429) return respond({ error: 'rate limited' }, 429)
        console.error(
          'ebay pokemon listings failed',
          String(e?.message ?? '')
            .split(' ')
            .slice(0, 2)
            .join(' ')
        )
        return respond({ error: 'upstream' }, 502)
      }
    }
    if (url.pathname === '/v1/onepiece-listings') {
      const code = url.searchParams.get('code') ?? ''
      const lang = url.searchParams.get('lang') ?? ''
      if (!clientOk || !ONEPIECE_LANGS.has(lang) || !ONEPIECE_CODE.test(code)) {
        return respond({ error: 'bad request' }, 400)
      }
      try {
        return respond(await lookupOnePieceListings(env, code, lang))
      } catch (e) {
        if (e?.status === 429) return respond({ error: 'rate limited' }, 429)
        console.error(
          'ebay onepiece listings failed',
          String(e?.message ?? '')
            .split(' ')
            .slice(0, 2)
            .join(' ')
        )
        return respond({ error: 'upstream' }, 502)
      }
    }
    if (url.pathname === '/v1/rush-listings') {
      const code = url.searchParams.get('code') ?? ''
      const lang = url.searchParams.get('lang') ?? ''
      if (!clientOk || !RUSH_LANGS.has(lang) || !RUSH_CODE.test(code)) {
        return respond({ error: 'bad request' }, 400)
      }
      try {
        return respond(await lookupRushListings(env, code))
      } catch (e) {
        if (e?.status === 429) return respond({ error: 'rate limited' }, 429)
        console.error(
          'ebay rush listings failed',
          String(e?.message ?? '')
            .split(' ')
            .slice(0, 2)
            .join(' ')
        )
        return respond({ error: 'upstream' }, 502)
      }
    }
    if (url.pathname === '/v1/graded-price') {
      if (!clientOk) return respond({ error: 'bad request' }, 400)
      return gradedPrice(env, ctx, url.searchParams)
    }
    if (url.pathname !== '/v1/price') return respond({ error: 'not found' }, 404)

    const q = url.searchParams
    const params = {
      code: (q.get('code') ?? '').trim().toUpperCase(),
      name: (q.get('name') ?? '').trim(),
      set: (q.get('set') ?? '').trim(),
      rarity: (q.get('rarity') ?? '').trim(),
      lang: q.get('lang') ?? '',
      // How many rarities the catalog has under this code and language; 1 when not sent.
      rarities: Math.min(Math.max(Number.parseInt(q.get('rarities') ?? '1', 10) || 1, 1), 99)
    }
    if (
      !CLIENTS.has(request.headers.get('X-Client')) ||
      !Object.hasOwn(EBAY_WORDS, params.lang) ||
      !params.name ||
      [params.code, params.name, params.set, params.rarity].some((v) => v.length > MAX_FIELD)
    ) {
      return respond({ error: 'bad request' }, 400)
    }

    const key = await cacheKey(params)
    let hit = null
    try {
      hit = await env.PRICES.get(key)
    } catch {
      // KV read failure is a cache miss.
    }
    if (hit) return new Response(hit, { headers: { 'content-type': 'application/json' } })

    try {
      const body = JSON.stringify(await lookup(env, params))
      // Best-effort: a KV write failure must not fail a good result.
      let write
      try {
        write = Promise.resolve(env.PRICES.put(key, body, { expirationTtl: CACHE_TTL }))
      } catch {
        write = Promise.resolve()
      }
      write = write.catch(() => {})
      if (ctx?.waitUntil) ctx.waitUntil(write)
      else await write
      return new Response(body, { headers: { 'content-type': 'application/json' } })
    } catch (e) {
      // Status line only: never URLs, headers, bodies or env values.
      console.error(
        'ebay lookup failed',
        String(e?.message ?? '')
          .split(' ')
          .slice(0, 2)
          .join(' ')
      )
      return respond({ error: 'upstream' }, 502)
    }
  }
}
