import type { GameId } from './types'

/** Pokémon card ids live at or above this; Yu-Gi-Oh! passcodes are far below it. */
export const PKM_ID_MIN = 2 ** 40

/**
 * Rush Duel ids live in [2^37, 2^38): above every Yu-Gi-Oh! id (passcodes, token ids below 2^31),
 * below Magic's. A card or image is a Yugipedia page id added to RUSH_ID_MIN, so it is stable and
 * names its page.
 */
export const RUSH_ID_MIN = 2 ** 37

/** Magic ids live in [2^38, 2^39): above every Yu-Gi-Oh! id, below One Piece's. */
export const MTG_ID_MIN = 2 ** 38

/** One Piece card ids live in [2^39, 2^40): above every Yu-Gi-Oh! id, below Pokémon's. */
export const ONEPIECE_ID_MIN = 2 ** 39

/**
 * Yu-Gi-Oh! cards printed with no passcode that YGOPRODeck doesn't list (character tokens and the
 * like) have ids in [TOKEN_ID_MIN, TOKEN_ID_MAX): a Yugipedia page id above TOKEN_ID_MIN, the
 * card's page for a card id, its scan's file page for an image id. A page keeps its id through
 * renames, and the two kinds share one numbering, so an id is stable and names its file. Above
 * every YGOPRODeck id (passcodes, and its own 9-digit ids at about 500 million) and below 2^31,
 * so these are plain Yu-Gi-Oh! ids to everything else, and a fingerprint file stays format v1.
 */
export const TOKEN_ID_MIN = 2_000_000_000
export const TOKEN_ID_MAX = 2 ** 31

export const tokenId = (pageId: number): number => TOKEN_ID_MIN + pageId
export const isTokenId = (id: number): boolean => id >= TOKEN_ID_MIN && id < TOKEN_ID_MAX

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n))

/** Synchronous SHA-256 (no node:crypto, which the phone build rejects; Web Crypto is async). */
export function sha256(message: Uint8Array): Uint8Array {
  const len = message.length
  const padded = new Uint8Array(Math.ceil((len + 9) / 64) * 64)
  padded.set(message)
  padded[len] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor((len * 8) / 2 ** 32))
  view.setUint32(padded.length - 4, (len * 8) >>> 0)

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ])
  const w = new Uint32Array(64)
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4)
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
    }
    let [a, b, c, d, e, f, g, hh] = h
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      hh = g; g = f; f = e; e = (d + t1) | 0
      d = c; c = b; b = a; a = (t1 + t2) | 0
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh
  }
  const out = new Uint8Array(32)
  const ov = new DataView(out.buffer)
  h.forEach((v, i) => ov.setUint32(i * 4, v))
  return out
}

/**
 * A stable numeric id for a Pokémon card: the first 52 bits of SHA-256 of `pkm:${sourceId}`,
 * folded into [2^40, 2^53) so it is a safe integer that never collides with a Yu-Gi-Oh! passcode.
 */
export function pokemonId(sourceId: string): number {
  const d = sha256(new TextEncoder().encode(`pkm:${sourceId}`))
  let h = 0n
  for (let i = 0; i < 7; i++) h = (h << 8n) | BigInt(d[i])
  h >>= 4n // 56 bits read, keep the first 52
  const lo = 2n ** 40n
  return Number(lo + (h % (2n ** 53n - lo)))
}

/**
 * A stable numeric id for a One Piece row: the first 52 bits of SHA-256 of `op:${sourceId}`
 * (7 bytes read, `>> 4`, as in pokemonId), taken mod 2^39 and added to 2^39, so it lands in
 * [2^39, 2^40).
 *
 * The source-id convention (permanent once shipped):
 * - A card is one number per region: `onePieceCardId('en', 'OP05-119')`, i.e.
 *   `onePieceId('en/OP05-119')`. Alternate arts, manga, SP and TR share the card, so they share
 *   its number and game text.
 * - An image is one Bandai entry: `onePieceImageId('en', 'OP05-119')` is the base entry
 *   (`'en/OP05-119#img'`) and `onePieceImageId('en', 'OP05-119_p1')` a parallel
 *   (`'en/OP05-119_p1#img'`). The `#img` suffix follows scripts/catalog/pokemon/write.ts.
 * - A DON!! card has no number: it is one TCGplayer product, `onePieceDonCardId('en', 593801)`, i.e.
 *   `onePieceId('en/don/593801')`, and its one image `'en/don/593801#img'`. No Bandai number has a
 *   `/`, so these never share a source id with a numbered card.
 * Callers use the wrappers, never the strings.
 */
export function onePieceId(sourceId: string): number {
  const d = sha256(new TextEncoder().encode(`op:${sourceId}`))
  let h = 0n
  for (let i = 0; i < 7; i++) h = (h << 8n) | BigInt(d[i])
  h >>= 4n
  const lo = 2n ** 39n
  return Number(lo + (h % lo))
}

export const onePieceCardId = (region: string, number: string): number => onePieceId(`${region}/${number}`)
export const onePieceImageId = (region: string, bandaiId: string): number =>
  onePieceId(`${region}/${bandaiId}#img`)
export const onePieceDonCardId = (region: string, productId: number): number =>
  onePieceId(`${region}/don/${productId}`)
export const onePieceDonImageId = (region: string, productId: number): number =>
  onePieceId(`${region}/don/${productId}#img`)

/**
 * A stable numeric id for a Magic row: the first 52 bits of SHA-256 of `mtg:${sourceId}` (7 bytes
 * read, `>> 4`, as in onePieceId), taken mod 2^38 and added to 2^38, so it lands in [2^38, 2^39).
 *
 * Source ids (permanent once shipped):
 * - a card is one oracle card per language: `mtgCardId('en', oracleId)` = `mtgId('en/<oracle_id>')`
 * - an image is one Scryfall object: `mtgImageId(scryfallId)` = `mtgId('<scryfall id>#img')`
 * - a two-faced card's back face image: `mtgBackImageId(scryfallId)` = `mtgId('<scryfall id>#back')`
 * Callers use the wrappers, never the strings. Scryfall UUIDs are lowercased before hashing.
 */
export function mtgId(sourceId: string): number {
  const d = sha256(new TextEncoder().encode(`mtg:${sourceId}`))
  let h = 0n
  for (let i = 0; i < 7; i++) h = (h << 8n) | BigInt(d[i])
  h >>= 4n
  const lo = 2n ** 38n
  return Number(lo + (h % lo))
}

export const mtgCardId = (lang: string, oracleId: string): number =>
  mtgId(`${lang}/${oracleId.toLowerCase()}`)
export const mtgImageId = (scryfallId: string): number => mtgId(`${scryfallId.toLowerCase()}#img`)
export const mtgBackImageId = (scryfallId: string): number => mtgId(`${scryfallId.toLowerCase()}#back`)

export const rushId = (pageId: number): number => {
  // Stay inside the Rush range: past 2 ** 37 the id would reach the next game's.
  if (!Number.isInteger(pageId) || pageId < 0 || pageId >= RUSH_ID_MIN)
    throw new RangeError(`Rush page id out of range: ${pageId}`)
  return RUSH_ID_MIN + pageId
}
export const isRushId = (id: number): boolean => id >= RUSH_ID_MIN && id < MTG_ID_MIN

export function gameOfId(id: number): GameId {
  return id >= PKM_ID_MIN
    ? 'pkm'
    : id >= ONEPIECE_ID_MIN
      ? 'op'
      : id >= MTG_ID_MIN
        ? 'mtg'
        : id >= RUSH_ID_MIN
          ? 'rush'
          : 'ygo'
}
