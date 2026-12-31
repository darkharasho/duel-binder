import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { GameId } from '@shared/games/types'
import { api, invalidateAfterEdit } from '@/lib/api'
import { track } from '@/lib/usage'
import { copiesOnList } from './owned'
import type { ScanDraft } from './resolve'
import { printingOf } from './scanLook'
import { sessionCardOf } from './sessionCards'
import type { ScanSessionCardDraft } from '@shared/scanSessions'
import type { SlabRead } from '@shared/scan/slabLabel'

export interface ScanRow extends ScanDraft {
  key: string
  quantity: number
  addedAt: number
  error?: string
}

const STORAGE_KEY = 'scan.session.v1'

/** The two games' ids overlap, so a Pokémon row's key says which it is. */
export const rowKey = (d: Pick<ScanDraft, 'printingId' | 'cardId' | 'imageId' | 'game'>): string =>
  `${d.game === 'pkm' ? 'pkm:' : ''}${d.printingId ?? 'c' + d.cardId}:${d.imageId}`

/** A fresh id, made without crypto.randomUUID where it is missing (insecure pages). */
function uniqueId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/** Rows saved before a second game had no game: they're Yu-Gi-Oh's. */
const inGame = (r: ScanRow, game: GameId): boolean => (r.game ?? 'ygo') === game

const isRow = (v: unknown): v is ScanRow => {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  return (
    typeof r.key === 'string' &&
    typeof r.cardId === 'number' &&
    typeof r.imageId === 'number' &&
    typeof r.name === 'string' &&
    typeof r.quantity === 'number' &&
    Array.isArray(r.options) &&
    r.options.every((o) => typeof o === 'object' && o !== null)
  )
}

function load(): ScanRow[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed
          .filter(isRow)
          // A key with '#' is already one row's own; older lists had one row per printing.
          .map((r) => (r.key.includes('#') ? r : { ...r, key: rowKey(r) }))
      : []
  } catch {
    return []
  }
}

function save(rows: ScanRow[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rows))
  } catch {
    // Storage full or unavailable: the list still works for this session. An older saved list
    // mustn't outlive it, or rows added since would come back after a restart.
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Unavailable altogether: there is nothing stale to come back.
    }
  }
}

/** Forgets the saved list of unsaved scans (a mounted session keeps its own copy until it changes). */
export function clearSavedScans(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Unavailable storage holds no list.
  }
}

const messageOf = (err: unknown): string =>
  err instanceof Error ? err.message : 'Could not add card'

/**
 * The unsaved scans of `game`. Both games share one saved list, so a game's scans wait there while
 * the other game shows; everything here (the rows, the total, Add, Clear) is the one game's.
 */
export function useScanSession(
  game: GameId = 'ygo',
  folderUid: string | null = null
): {
  rows: ScanRow[]
  /** Every game's rows as of now, ahead of `rows` while a change waits to be drawn. */
  latestRows(): ScanRow[]
  total: number
  committing: boolean
  /** Hears each row a commit saves: its key and the copies saved. Returns the unsubscribe. */
  onSaved(listener: (key: string, quantity: number) => void): () => void
  /** Adds a row of its own (never merged into another) and returns its key. */
  add(d: ScanDraft): string
  /** Copies of the draft's card on the list, read at once: an add just made counts. */
  copiesOf(d: ScanDraft): number
  /**
   * Takes a background rarity read onto a row the user hasn't touched (a rarity or printing edit
   * clears its flag; a quantity change marks it read), once: the flag stays (a guess never
   * changes it) unless the read is sure (unflagged), quantity and key are kept. A read of another
   * card is taken only as one of the row's options (a Gem Pack version), with its card. False when
   * it didn't apply.
   */
  applyRead(key: string, next: ScanDraft): boolean
  /** Changes a row's version; returns the row as it now is, or null when nothing changed. */
  setPrinting(key: string, printingId: number): ScanRow | null
  setQuantity(key: string, q: number): void
  /**
   * Marks a row as a graded slab or not. A slab row is held out of Add (a slab is a graded copy,
   * never a collection entry) until it is added as a graded copy (takeOne) or marked as not one.
   */
  setSlab(key: string, on: boolean): void
  /** Takes one copy off a row (the whole row at one), as when it was added as a graded copy. */
  takeOne(key: string): void
  /** Notes what a slab row's label was read as, for the graded-copy form to start from. */
  setSlabRead(key: string, read: SlabRead): void
  remove(key: string): void
  clear(): void
  /**
   * Fills in prices that have arrived since the rows were scanned (a price asked for by
   * useRequestPrices comes down with a sync). Prices already shown are kept.
   */
  refreshPrices(): Promise<void>
  /** Rows added and failed, and the cards (copies) the added rows held. */
  commit(): Promise<{ added: number; failed: number; cards: number }>
} {
  const qc = useQueryClient()
  const [allRows, setRows] = useState<ScanRow[]>(load)
  // Always the latest list, so back-to-back updates and the async commit never read stale state.
  const ref = useRef(allRows)
  const committingRef = useRef(false)
  const folderRef = useRef(folderUid)
  useEffect(() => {
    folderRef.current = folderUid
  }, [folderUid])
  const [committing, setCommitting] = useState(false)
  const listeners = useRef(new Set<(key: string, quantity: number) => void>())
  const onSaved = useCallback((listener: (key: string, quantity: number) => void) => {
    listeners.current.add(listener)
    return () => {
      listeners.current.delete(listener)
    }
  }, [])

  const update = useCallback((fn: (rows: ScanRow[]) => ScanRow[]): void => {
    const next = fn(ref.current)
    ref.current = next
    save(next)
    setRows(next)
  }, [])

  // Another tab (the home-screen app and a browser tab, say) changed the saved list: take it up,
  // or this tab's next change would write its stale copy over that tab's scans.
  useEffect(() => {
    const onStorage = (e: StorageEvent): void => {
      if (e.key !== STORAGE_KEY && e.key !== null) return
      const next = load()
      ref.current = next
      setRows(next)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const add = useCallback(
    (d: ScanDraft): string => {
      // Every scan is its own row, so a wrong rarity on one can be changed without the others.
      const key = `${rowKey(d)}#${uniqueId()}`
      update((list) => [{ ...d, key, quantity: 1, addedAt: Date.now() }, ...list])
      return key
    },
    [update]
  )

  const latestRows = useCallback(() => ref.current, [])

  const copiesOf = useCallback((d: ScanDraft) => copiesOnList(ref.current, d), [])

  const setPrinting = useCallback(
    (key: string, printingId: number): ScanRow | null => {
      let changed: ScanRow | null = null
      update((list) => {
        const row = list.find((r) => r.key === key)
        const opt = row?.options.find((o) => o.printingId === printingId)
        if (!row || !opt) return list
        // A reprint in another set is another card: its name, and an artwork of its own, which
        // the collection needs the printing's card to have. A printing of the same card with art
        // of its own (a Rush Over Rush Rare, a One Piece parallel) takes that art, or the entry
        // keeps the other rarity's picture.
        const card =
          opt.cardId !== row.cardId
            ? { cardId: opt.cardId, name: opt.name, imageId: opt.imageIds[0] ?? row.imageId }
            : opt.imageIds.length > 0 && !opt.imageIds.includes(row.imageId)
              ? { imageId: opt.imageIds[0] }
              : {}
        const next: ScanRow = {
          ...row,
          ...card,
          printingId,
          setCode: opt.setCode,
          rarity: opt.rarity,
          flag: null,
          error: undefined
        }
        // Choosing is looking at it, so a guess is one no longer.
        delete next.guess
        changed = next
        return list.map((r) => (r.key === key ? next : r))
      })
      return changed
    },
    [update]
  )

  const applyRead = useCallback(
    (key: string, next: ScanDraft): boolean => {
      const row = ref.current.find((r) => r.key === key)
      if (!row || committingRef.current || row.flag === null || row.read) return false
      // Another card only as one of the row's own options: a Gem Pack version, a card of its own.
      const version =
        next.cardId !== row.cardId &&
        row.options.some((o) => o.printingId === next.printingId && o.cardId === next.cardId)
      if (next.cardId !== row.cardId && !version) return false
      update((list) =>
        list.map((r) =>
          r.key === key
            ? {
                ...r,
                ...(version ? { cardId: next.cardId, name: next.name, imageId: next.imageId } : {}),
                printingId: next.printingId,
                rarity: next.rarity,
                setCode: next.setCode,
                // A sure read (a Gem Pack's pattern) settles the row; a tilt's stays to be checked.
                ...(next.flag === null ? { flag: null } : {}),
                read: true
              }
            : r
        )
      )
      return true
    },
    [update]
  )

  const setQuantity = useCallback(
    (key: string, q: number): void =>
      update((list) =>
        !Number.isFinite(q)
          ? list
          : q < 1
            ? list.filter((r) => r.key !== key)
            : // Changing the count is touching the row: marked read, so a background read leaves it be.
              list.map((r) =>
                r.key === key ? { ...r, quantity: Math.floor(q), read: true as const } : r
              )
      ),
    [update]
  )

  const setSlab = useCallback(
    (key: string, on: boolean): void =>
      update((list) =>
        list.map((r) => {
          if (r.key !== key || (r.slab === true) === on) return r
          const next: ScanRow = { ...r, error: undefined }
          if (on) next.slab = true
          else {
            delete next.slab
            delete next.slabRead
          }
          return next
        })
      ),
    [update]
  )

  const setSlabRead = useCallback(
    (key: string, read: SlabRead): void =>
      update((list) => list.map((r) => (r.key === key && r.slab ? { ...r, slabRead: read } : r))),
    [update]
  )

  const takeOne = useCallback(
    (key: string): void =>
      update((list) =>
        list.flatMap((r) =>
          r.key !== key ? [r] : r.quantity > 1 ? [{ ...r, quantity: r.quantity - 1 }] : []
        )
      ),
    [update]
  )

  const remove = useCallback(
    (key: string): void => update((list) => list.filter((r) => r.key !== key)),
    [update]
  )

  const clear = useCallback(
    (): void => update((list) => list.filter((r) => !inGame(r, game))),
    [game, update]
  )

  const refreshPrices = useCallback(async (): Promise<void> => {
    const cardIds = [
      ...new Set(
        ref.current
          .filter((r) => inGame(r, game) && r.options.some((o) => o.price == null))
          // An option may be another card's: a Pokémon reprint in another set.
          .flatMap((r) => [
            r.cardId,
            ...r.options.filter((o) => o.price == null).map((o) => o.cardId)
          ])
      )
    ]
    if (cardIds.length === 0) return
    const fresh = new Map(
      (await api.scan.printingsForCards(cardIds)).map((p) => [p.printingId, p.price])
    )
    update((list) => {
      let changed = false
      const next = list.map((r) => {
        if (!inGame(r, game)) return r
        let filled = false
        const options = r.options.map((o) => {
          const price = o.price == null ? fresh.get(o.printingId) : null
          if (price == null) return o
          filled = true
          return { ...o, price }
        })
        if (!filled) return r
        changed = true
        return { ...r, options }
      })
      return changed ? next : list
    })
  }, [game, update])

  const commit = useCallback(async (): Promise<{
    added: number
    failed: number
    cards: number
  }> => {
    if (committingRef.current) return { added: 0, failed: 0, cards: 0 }
    committingRef.current = true
    setCommitting(true)
    let added = 0
    let failed = 0
    let cards = 0
    const saved: ScanSessionCardDraft[] = []
    // A row with no printing, or a Pokémon version still to pick, waits for one. A slab waits to
    // be added as a graded copy, or marked as not one: it never goes in as a raw card.
    const batch = ref.current.filter((r) => inGame(r, game) && !r.slab)
    const unaddable = new Set(batch.filter((r) => printingOf(r) === null).map((r) => r.key))
    try {
      for (const row of batch.filter((r) => printingOf(r) !== null)) {
        try {
          await api.collection.add({
            printingId: row.printingId!,
            imageId: row.imageId,
            quantity: row.quantity,
            // This row as it stands: if the add landed but its reply didn't (the page reloaded
            // mid-Add), adding it again is answered without adding the copies twice. An edit
            // since (printing or quantity) changes the id. Same-printing rows add separately and
            // the collection combines them.
            requestId: `${row.key}@${row.printingId}x${row.quantity}`,
            // Filed in the add's own transaction; Unfiled sends nothing.
            ...(folderRef.current ? { folderUid: folderRef.current } : {})
          })
          added++
          cards += row.quantity
          const card = sessionCardOf(row, row.quantity)
          if (card) saved.push(card)
          track('scan:add')
          for (const l of [...listeners.current]) {
            try {
              l(row.key, row.quantity)
            } catch {
              // A listener's fault mustn't mark a saved card as failed.
            }
          }
          // The quantity may have been raised meanwhile: take off only what was added.
          update((list) =>
            list.flatMap((r) =>
              r.key !== row.key
                ? [r]
                : r.quantity > row.quantity
                  ? [{ ...r, quantity: r.quantity - row.quantity, error: undefined }]
                  : []
            )
          )
        } catch (err) {
          failed++
          const error = messageOf(err)
          update((list) => list.map((r) => (r.key === row.key ? { ...r, error } : r)))
        }
      }
    } finally {
      committingRef.current = false
      setCommitting(false)
    }
    // A record that fails mustn't touch the Add: the cards are in the collection either way. It
    // lands after the Add's own refresh, so the sessions refresh again once it has.
    if (saved.length > 0)
      try {
        void Promise.resolve(api.sessions.record({ uid: uniqueId(), game, cards: saved }))
          .then(() => qc.invalidateQueries({ queryKey: ['sessions'] }))
          .catch(() => undefined)
      } catch {
        // Nothing to do: the session is a record of the Add, not part of it.
      }
    // A clean Add leaves an empty list: rows with no printing go too. Rows scanned meanwhile stay.
    if (added > 0 && failed === 0) update((list) => list.filter((r) => !unaddable.has(r.key)))
    if (added > 0) void invalidateAfterEdit(qc)
    return { added, failed, cards }
  }, [game, qc, update])

  const rows = allRows.filter((r) => inGame(r, game))
  const total = rows.reduce((n, r) => n + r.quantity, 0)
  return {
    rows,
    latestRows,
    total,
    committing,
    onSaved,
    add,
    copiesOf,
    applyRead,
    setPrinting,
    setQuantity,
    setSlab,
    takeOne,
    setSlabRead,
    remove,
    clear,
    refreshPrices,
    commit
  }
}
