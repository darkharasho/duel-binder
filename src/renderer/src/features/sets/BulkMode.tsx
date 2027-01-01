import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { ChecklistCard } from '@shared/types'
import { SearchInput } from '@/components/SearchInput'
import { isPhone } from '@/lib/platform'
import { usePageWide } from '@/lib/usePageWide'
import { cn } from '@/lib/utils'
import { BulkTile } from './BulkTile'
import { JustAdded, type AddedItem } from './JustAdded'
import { bulkTiles, filterBulkCards, type BulkTileData } from './setsView'

type Adjust = (cardId: number, printingId: number, delta: 1 | -1) => Promise<boolean>

interface BulkModeProps {
  /** Frozen and sorted, not filtered by the page search: bulk mode has its own. */
  cards: ChecklistCard[]
  /** The set's name, which each tile's code picker shows after the code. */
  setName?: string
  pending: Record<number, number>
  /** Resolves true when the server saved the click, false when it failed. */
  adjust: Adjust
}

interface BulkSlotProps {
  tile: BulkTileData
  setName?: string
  printingId: number | undefined
  busy: boolean
  highlighted: boolean
  hidden: boolean
  onPick: (key: string, printingId: number) => void
  onPickerClose: () => void
  onAdd: (tile: BulkTileData, printingId: number) => void
  adjustRef: RefObject<Adjust>
}

/** Gives one tile handlers that stay the same across renders, so its memo can hold. */
function BulkSlot({
  tile,
  setName,
  printingId,
  busy,
  highlighted,
  hidden,
  onPick,
  onPickerClose,
  onAdd,
  adjustRef
}: BulkSlotProps): React.JSX.Element {
  const { key, card, rarity } = tile
  const cardId = card.cardId
  const pick = useCallback((id: number) => onPick(key, id), [onPick, key])
  // Tile data is rebuilt on every count change; read it through a ref to keep `adjust` stable.
  const tileRef = useRef(tile)
  useEffect(() => {
    tileRef.current = tile
  })
  // A + joins the "Just added" strip like Enter does; a − only adjusts.
  const adjust = useCallback(
    (id: number, delta: 1 | -1) =>
      delta === 1 ? onAdd(tileRef.current, id) : void adjustRef.current(cardId, id, delta),
    [onAdd, adjustRef, cardId]
  )
  return (
    <BulkTile
      card={card}
      rarity={rarity}
      setName={setName}
      printingId={printingId ?? rarity.defaultPrintingId}
      onPickCode={pick}
      onPickerClose={onPickerClose}
      busy={busy}
      highlighted={highlighted}
      hidden={hidden}
      onAdjust={adjust}
    />
  )
}

/** The tile's chosen printing, or its default when unset or no longer among its codes. */
function printingFor(tile: BulkTileData, chosen: number | undefined): number {
  const { codes, defaultPrintingId } = tile.rarity
  return codes.some((c) => c.printingId === chosen) ? chosen! : defaultPrintingId
}

export function BulkMode({ cards, setName, pending, adjust }: BulkModeProps): React.JSX.Element {
  const [query, setQuery] = useState('')
  // The code chosen per tile (key -> printing); unset means the rarity's default. Kept here, not
  // in the tile, so a choice survives the tile leaving the grid while the search narrows.
  const [chosen, setChosen] = useState<Record<string, number>>({})
  // The tile Enter adds, by key; null (or a key no longer shown) means the first visible tile.
  const [highlightKey, setHighlightKey] = useState<string | null>(null)
  const [added, setAdded] = useState<AddedItem[]>([])
  const nextId = useRef(0)
  // The newest strip, readable between renders so two quick undos hit two different items.
  const addedRef = useRef<AddedItem[]>([])
  // Each strip item's save, so an undo can wait for it and only reverse an add that landed.
  const saves = useRef(new Map<number, Promise<boolean>>())
  // Whether an arrow key moved the highlight since the query last changed.
  const moved = useRef(false)
  const setStrip = useCallback((next: (list: AddedItem[]) => AddedItem[]): void => {
    addedRef.current = next(addedRef.current)
    setAdded(addedRef.current)
  }, [])
  // Every tile stays mounted and the search only hides the misses: clearing the box on a big set
  // would otherwise remount hundreds of tiles and reload all their images.
  const allTiles = useMemo(() => bulkTiles(cards), [cards])
  const tiles = useMemo(() => bulkTiles(filterBulkCards(cards, query)), [cards, query])
  const shown = useMemo(() => new Set(tiles.map((t) => t.key)), [tiles])
  const highlight = tiles.some((t) => t.key === highlightKey)
    ? highlightKey
    : (tiles[0]?.key ?? null)
  const grid = useRef<HTMLUListElement>(null)
  const adjustRef = useRef(adjust)
  useEffect(() => {
    adjustRef.current = adjust
  })
  const inputRef = useRef<HTMLInputElement>(null)
  const pick = useCallback((key: string, printingId: number) => {
    setChosen((c) => ({ ...c, [key]: printingId }))
  }, [])
  // The code picker takes focus while open; send it back to the box, not the picker, on close.
  const focusBox = useCallback(() => inputRef.current?.focus(), [])

  // The highlight last scrolled to. The effect runs again as a page kept behind the phone's scanner
  // shows, and mustn't move it then.
  const scrolledTo = useRef<string | null>(null)
  useEffect(() => {
    if (scrolledTo.current === highlight) return
    scrolledTo.current = highlight
    // jsdom has no scrollIntoView.
    grid.current?.querySelector('[data-highlighted="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [highlight])

  /** The one way to add: Enter, a tile's + and its photo all list the card under "Just added". */
  const add = useCallback(
    (tile: BulkTileData, printingId: number) => {
      const { card, rarity } = tile
      const item: AddedItem = {
        id: nextId.current++,
        cardId: card.cardId,
        printingId,
        name: card.name,
        rarity: rarity.rarity,
        setCode: rarity.codes.find((c) => c.printingId === printingId)?.setCode ?? '',
        imageId: card.imageId,
        category: card.type,
        types: card.pokemonTypes,
        stage: card.pokemonStage
      }
      setStrip((list) => [...list, item])
      const save = adjustRef.current(card.cardId, printingId, 1)
      saves.current.set(item.id, save)
      void save.then((saved) => {
        saves.current.delete(item.id)
        // A failed save was rolled back already, so there is nothing left to undo.
        if (!saved) setStrip((list) => list.filter((i) => i.id !== item.id))
      })
    },
    [setStrip]
  )

  const undo = useCallback(
    (id: number): void => {
      const item = addedRef.current.find((i) => i.id === id)
      if (!item) return
      setStrip((list) => list.filter((i) => i.id !== id))
      // Only reverse the add once it has saved; if it failed, nothing was added.
      const save = saves.current.get(id) ?? Promise.resolve(true)
      void save.then((saved) => {
        if (saved) void adjustRef.current(item.cardId, item.printingId, -1)
      })
    },
    [setStrip]
  )

  const changeQuery = (q: string): void => {
    setQuery(q)
    setHighlightKey(null)
    moved.current = false
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowUp': {
        if (tiles.length === 0) return
        e.preventDefault()
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1
        const at = tiles.findIndex((t) => t.key === highlight)
        const next = Math.min(tiles.length - 1, Math.max(0, at + step))
        setHighlightKey(tiles[next].key)
        moved.current = true
        return
      }
      case 'Enter': {
        // A second Enter on the cleared box must not add the first tile by surprise.
        // moved only counts while the arrowed tile is still shown (else the highlight fell back).
        if (query === '' && !(moved.current && highlightKey === highlight)) return
        const tile = tiles.find((t) => t.key === highlight)
        if (!tile) return
        e.preventDefault()
        add(tile, printingFor(tile, chosen[tile.key]))
        changeQuery('')
        return
      }
      case 'Backspace': {
        const newest = addedRef.current[addedRef.current.length - 1]
        if (query !== '' || !newest) return
        e.preventDefault()
        undo(newest.id)
        return
      }
      case 'Escape':
        if (query === '') return
        // Keep Esc from also leaving the set.
        e.preventDefault()
        e.stopPropagation()
        changeQuery('')
    }
  }

  // An open iPhone Duo's page is too narrow for tiles beside the search, so in the phone app the
  // column waits for a wider one: page-lg, asked here too.
  const phone = isPhone()
  const beside = usePageWide(1024)
  return (
    <div
      className={cn(
        'flex flex-col gap-4',
        phone
          ? 'page-lg:flex-row page-lg:items-start'
          : 'not-page-sm:flex-row not-page-sm:items-start'
      )}
    >
      {/* It stays put beside the tiles, so the phone keeps a tile's place through a fold, not its. */}
      <div
        data-keep-place="off"
        className={cn(
          'space-y-3',
          phone
            ? // Below the pinned header row and its fade.
              'page-lg:sticky page-lg:top-28 page-lg:w-72 page-lg:shrink-0'
            : 'not-page-sm:sticky not-page-sm:top-4 not-page-sm:w-72 not-page-sm:shrink-0'
        )}
      >
        <SearchInput
          label="Type a card number or name"
          placeholder="Search this set by number, name or code"
          inputRef={inputRef}
          autoFocus
          value={query}
          onChange={changeQuery}
          debounceMs={0}
          onKeyDown={onKeyDown}
        />
        {phone && !beside ? (
          // One row, there from the start: a list growing here would move the tiles from under the
          // finger.
          <div data-newest-add className="flex h-14 flex-col justify-center">
            {added.length > 0 ? (
              <JustAdded items={added.slice(-1)} onUndo={undo} />
            ) : (
              <p className="text-xs text-muted-foreground">The last card you add shows here.</p>
            )}
          </div>
        ) : (
          <JustAdded items={added} onUndo={undo} />
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-4">
        {tiles.length === 0 && query.trim() !== '' && (
          <p className="py-12 text-center text-sm text-muted-foreground">
            No cards in this set match &ldquo;{query.trim()}&rdquo;
          </p>
        )}
        <ul
          ref={grid}
          className={cn(
            'grid gap-3',
            // In px, so large text doesn't drop a folded Duo to one a row.
            phone
              ? 'grid-cols-[repeat(auto-fill,minmax(130px,1fr))]'
              : 'grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]'
          )}
        >
          {allTiles.map((tile) => (
            <BulkSlot
              key={tile.key}
              tile={tile}
              setName={setName}
              printingId={chosen[tile.key]}
              busy={(pending[tile.card.cardId] ?? 0) > 0}
              highlighted={tile.key === highlight}
              hidden={!shown.has(tile.key)}
              onPick={pick}
              onPickerClose={focusBox}
              onAdd={add}
              adjustRef={adjustRef}
            />
          ))}
        </ul>
      </div>
    </div>
  )
}
