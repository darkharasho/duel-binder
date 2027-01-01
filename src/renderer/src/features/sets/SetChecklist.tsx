import { useEffect, useMemo, useRef, useState } from 'react'
import { reverseLook } from '@shared/reverseHolo'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CardGridSkeleton } from '@/components/ui/loading'
import { ArrowLeft, Ellipsis } from 'lucide-react'
import { toast } from 'sonner'
import type { Language } from '@shared/languages'
import { englishSetName, nativeSetName } from '@shared/setNames'
import type {
  CardSearchResult,
  Friend,
  ChecklistCard,
  CountMode,
  SetChecklist as SetChecklistData,
  SetSummary
} from '@shared/types'
import { CardArt } from '@/components/CardArt'
import { rarityScanFor } from '@/components/scanFor'
import { useArtPrefetch } from '@/lib/artPrefetch'
import { checklistUnpriced, useRequestPrices } from '@/lib/priceRequests'
import { useTileImage } from '@/lib/cardSize'
import { useChunkedList } from '@/lib/useChunkedList'
import { CardSheet } from '@/components/CardSheet'
import { FilterBar } from '@/components/FilterBar'
import { FilterOptionChip } from '@/components/FilterChip'
import { ChipOptions, FilterPanel, FilterSection } from '@/components/FilterPanel'
import { FavouriteHeart } from '@/components/FavouriteHeart'
import { TiltCard } from '@/components/TiltCard'
import {
  NUMBERED_TILE,
  NUMBERED_TILE_BUTTON,
  NUMBERED_TILE_HEART,
  TILE_NAME
} from '@/components/tileLayout'
import { useArtWash } from '@/components/artWashContext'
import { GamePill } from '@/components/GameSwitch'
import { LanguageTag } from '@/components/LanguageTag'
import { PageHeader } from '@/components/PageHeader'
import { listNav } from '@/components/panelNav'
import { SearchInput } from '@/components/SearchInput'
import { SortControl } from '@/components/SortControl'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UnderlineTabs } from '@/components/UnderlineTabs'
import { CardPanel, type CardPanelSeed } from '@/features/card/CardPanel'
import { usePrefetchNeighbours } from '@/features/card/usePrefetchNeighbours'
import { api, invalidateAfterEdit, queryKeys } from '@/lib/api'
import { useOpenInPage } from '@/lib/backStack'
import { useFavourites } from '@/lib/favourites'
import { useWishlist } from '@/lib/wishlist'
import { RarityWishHeart } from '@/components/RarityWishHeart'
import type { ActiveChip } from '@/lib/filters'
import { byGame } from '@shared/games'
import { useGame } from '@/lib/game'
import { useCompactLayout, useRailFrame } from '@/lib/phoneFrame'
import { isPhone, isWeb } from '@/lib/platform'
import { createSerialQueue } from '@/lib/serialQueue'
import { useFilterPanel } from '@/lib/useFilterPanel'
import { formatUsd } from '@/lib/format'
import { cn } from '@/lib/utils'
import { PlaceholdersButton } from './PlaceholdersDialog'
import { BulkMode } from './BulkMode'
import { FriendCardSheet } from '../friends/FriendCardSheet'
import { SetArt } from './SetArt'
import { SetProgress } from './SetProgress'
import {
  adjustChecklistCard,
  checklistSorts,
  checklistTiles,
  filterTiles,
  filterTilesByRarity,
  filterTilesByVersion,
  matchesCardSearch,
  patchSetSummary,
  progressFor,
  rarityCounts,
  replaceChecklistCard,
  sortCards,
  sortTiles,
  rarityByKey,
  tileArt,
  tileNumberLabel,
  tileRarity,
  tilePrice,
  versionArt,
  versionCounts,
  type ChecklistSort,
  type SortDir,
  type Tile,
  type TileFilter
} from './setsView'

interface SetChecklistProps {
  setName: string
  language: Language
  mode: CountMode
  onModeChange: (m: CountMode) => void
  onBack: () => void
  onAddMissing?: (card: CardSearchResult, printingId: number) => void
  /** Shows this friend's progress read-only instead of your own. */
  friend?: Friend
  /** Whose binder this is, shown above a friend's set. */
  friendHeader?: React.ReactNode
}

/** A card's clicks not yet answered, in queue order, and the server's last answer for it. */
interface InFlight {
  confirmed: ChecklistCard
  ops: { printingId: number; delta: 1 | -1 }[]
}

const FILTERS: readonly { value: TileFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'owned', label: 'Owned' },
  { value: 'missing', label: 'Missing' }
]

function BackButton({ onBack }: { onBack: () => void }): React.JSX.Element {
  return (
    <Button variant="ghost" size="sm" onClick={onBack} title="Back to all sets (Esc)">
      <ArrowLeft />
      All sets
    </Button>
  )
}

/** Esc, the mouse's back button and Android's back leave the set, unless a dialog or panel is open. */
function useBackShortcuts(onBack: () => void): void {
  useOpenInPage(onBack)
  const latest = useRef(onBack)
  useEffect(() => {
    latest.current = onBack
  })
  useEffect(() => {
    const overlayOpen = (): boolean => document.querySelector('[role="dialog"]') !== null
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || overlayOpen()) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      latest.current()
    }
    const onMouse = (e: MouseEvent): void => {
      if (e.button === 3 && !overlayOpen()) latest.current()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mouseup', onMouse)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mouseup', onMouse)
    }
  }, [])
}

/** What the card panel shows of a checklist card until its details load; `key` is the opened tile's rarityKey. */
const seedOf = (card: ChecklistCard, key: string | null): CardPanelSeed => {
  const r = rarityByKey(card, key) ?? card.rarities[0]
  return {
    name: card.name,
    type: card.type,
    imageId: key === null ? card.imageId : versionArt(card, r),
    price: r?.price ?? card.price,
    defaultPrintingId: r?.defaultPrintingId ?? null
  }
}

export function SetChecklist({
  setName,
  language,
  mode,
  onModeChange,
  onBack,
  onAddMissing,
  friend,
  friendHeader
}: SetChecklistProps): React.JSX.Element {
  const { game } = useGame()
  const [filter, setFilter] = useState<TileFilter>('all')
  const [q, setQ] = useState('')
  const [pickedRarities, setPickedRarities] = useState<string[]>([])
  const [pickedVersions, setPickedVersions] = useState<string[]>([])
  const [sort, setSort] = useState<{ by: ChecklistSort; dir: SortDir }>({
    by: 'number',
    dir: 'asc'
  })
  const [selected, setSelected] = useState<{ cardId: number; entryId: number } | null>(null)
  // A card not owned yet opens with steppers instead of an entry editor.
  const [unowned, setUnowned] = useState<{ cardId: number; rarityKey: string | null } | null>(null)
  // The opened tile, for stepping to its neighbours (a card has one tile per rarity).
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [friendCard, setFriendCard] = useState<{ cardId: number; entryId: number } | null>(null)
  // Favourites are private: a friend's set has no hearts.
  const ownFavourites = useFavourites(!friend)
  const favourites = friend ? undefined : ownFavourites
  // The printings wanted, for the hearts of "Every rarity" tiles.
  const wishlist = useWishlist({ enabled: !friend && mode === 'rarities' })
  const wanted = useMemo(
    () => new Set((wishlist.data ?? []).map((w) => w.printing.id)),
    [wishlist.data]
  )
  const [bulk, setBulk] = useState(false)
  const panel = useFilterPanel(!bulk)
  // The phone's compact layout has the count mode and bulk add in a "⋯" menu, to fit the width.
  const compact = useCompactLayout()
  const rail = useRailFrame()
  const touch = isPhone() ? 'touch-target' : undefined
  // Card ids shown in bulk mode, frozen so saves never re-filter a card away mid-click.
  const [frozen, setFrozen] = useState<{
    filter: TileFilter
    mode: CountMode
    ids: Set<number>
  } | null>(null)
  const [pending, setPending] = useState<Record<number, number>>({})
  const queues = useRef(new Map<number, ReturnType<typeof createSerialQueue>>())
  const inFlight = useRef(new Map<number, InFlight>())
  const qc = useQueryClient()
  useBackShortcuts(onBack)

  const checklist = useQuery({
    queryKey: friend
      ? queryKeys.friendChecklist(friend.id, setName, language)
      : queryKeys.setChecklist(setName, language),
    queryFn: () =>
      friend
        ? api.friends.checklist(friend.id, setName, language)
        : api.sets.checklist(setName, language)
  })
  const data = checklist.data
  // An OCG set's unpriced printings: the portal prices them and they show after the next sync.
  useRequestPrices(useMemo(() => (friend ? [] : checklistUnpriced(data)), [friend, data]))
  const washCards = useMemo(
    () => data?.cards.filter((c) => c.imageId > 0).map((c) => ({ imageId: c.imageId })),
    [data]
  )
  useArtWash(washCards ?? null)
  const tiles = useMemo(
    () =>
      data
        ? sortTiles(
            filterTilesByVersion(
              filterTilesByRarity(filterTiles(checklistTiles(data, mode), filter), pickedRarities),
              pickedVersions
            ).filter((t) => matchesCardSearch(t.card, q)),
            sort.by,
            sort.dir
          )
        : [],
    [data, mode, filter, pickedRarities, pickedVersions, q, sort]
  )
  const [shownTiles, tilesEndRef] = useChunkedList(tiles)
  useArtPrefetch(
    useMemo(
      () =>
        tiles.map((t) => ({
          imageId: tileArt(t),
          printingId: rarityScanFor(tileRarity(t) ?? t.card.rarities[0])
        })),
      [tiles]
    )
  )
  const tileImage = useTileImage()
  // A friend's cards open in their own panel, which doesn't load these.
  const openIndex = friend ? -1 : tiles.findIndex((t) => t.key === openKey)
  usePrefetchNeighbours(
    openIndex === -1 ? undefined : tiles[openIndex - 1]?.card.cardId,
    openIndex === -1 ? undefined : tiles[openIndex + 1]?.card.cardId
  )

  // Recompute the frozen ids on entering bulk mode and when the filter or count mode changes.
  if (bulk && data && (!frozen || frozen.filter !== filter || frozen.mode !== mode)) {
    // Bulk layout is one item per card whatever the count mode.
    const ids = filterTiles(checklistTiles(data, 'cards'), filter).map((t) => t.card.cardId)
    setFrozen({ filter, mode, ids: new Set(ids) })
  }
  const bulkCards = useMemo(
    () =>
      data && frozen
        ? sortCards(
            data.cards.filter((c) => frozen.ids.has(c.cardId)),
            sort.by,
            sort.dir
          )
        : [],
    [data, frozen, sort]
  )

  const bumpPending = (cardId: number, by: 1 | -1): void =>
    setPending((p) => ({ ...p, [cardId]: (p[cardId] ?? 0) + by }))

  /** Shows a card as its last server answer with the +/- still in flight applied on top. */
  const show = (f: InFlight): void => {
    const card = f.ops.reduce(
      (c, op) => adjustChecklistCard(c, op.printingId, op.delta),
      f.confirmed
    )
    const next = qc.setQueryData<SetChecklistData | null>(
      queryKeys.setChecklist(setName, language),
      (old) => (old ? replaceChecklistCard(old, card) : old)
    )
    // The set list stays mounted behind the checklist; patch its one row rather than refetch it.
    if (next)
      qc.setQueryData<SetSummary[]>(queryKeys.setsList, (list) =>
        list ? patchSetSummary(list, next.set) : list
      )
  }

  /**
   * Queues one +/- for a card. The count moves at once; each server answer replaces the card (set
   * counts recomputed) with later clicks re-applied, so nothing is refetched per click. Resolves
   * true once the server saved the click, false if it failed; never rejects.
   */
  const adjust = (cardId: number, printingId: number, delta: 1 | -1): Promise<boolean> => {
    const key = queryKeys.setChecklist(setName, language)
    let f = inFlight.current.get(cardId)
    if (!f) {
      const card = qc
        .getQueryData<SetChecklistData | null>(key)
        ?.cards.find((c) => c.cardId === cardId)
      if (!card) return Promise.resolve(false)
      f = { confirmed: card, ops: [] }
      inFlight.current.set(cardId, f)
    }
    const flight = f
    flight.ops.push({ printingId, delta })
    // A checklist fetch landing later would overwrite the optimistic card; cancelling reverts
    // asynchronously, so write after it. show() derives from `flight`, so write order is moot.
    void qc.cancelQueries({ queryKey: key }).then(() => show(flight))

    let queue = queues.current.get(cardId)
    if (!queue) {
      queue = createSerialQueue()
      queues.current.set(cardId, queue)
    }
    bumpPending(cardId, 1)
    /** Retires this click; a failed one (no card) rolls back to the last server answer. */
    const settle = (card: ChecklistCard | null): void => {
      flight.ops.shift()
      if (card) flight.confirmed = card
      if (flight.ops.length === 0) inFlight.current.delete(cardId)
    }
    let saved = false
    return queue(async () => {
      let card: ChecklistCard
      try {
        card = await api.sets.adjust(setName, language, printingId, delta)
      } catch (e) {
        settle(null)
        void qc.cancelQueries({ queryKey: key }).then(() => show(flight))
        throw e
      }
      settle(card)
      await qc.cancelQueries({ queryKey: key })
      show(flight)
      saved = true
    })
      .catch((e: unknown) => {
        toast.error(e instanceof Error ? e.message : 'Could not update the collection')
      })
      .finally(() => {
        bumpPending(cardId, -1)
        // Once this card's clicks are done, refresh what else counts copies. ['sets'] is skipped
        // since the checklist and set list are patched above.
        if (inFlight.current.has(cardId)) return
        void invalidateAfterEdit(qc, (k) => k[0] === 'sets')
      })
      .then(() => saved)
  }

  if (data === null) {
    return (
      <div className="space-y-4 p-8 page-sm:p-4">
        <BackButton onBack={onBack} />
        <p className="py-16 text-center text-lg font-medium">
          This set is no longer in the card data
        </p>
      </div>
    )
  }
  if (!data) {
    return (
      <div className="space-y-4 p-8 page-sm:p-4">
        <BackButton onBack={onBack} />
        {checklist.isPending && <CardGridSkeleton label="Loading the set" count={18} />}
      </div>
    )
  }

  // A friend's header already holds the page's h1.
  const Title = friend ? 'h2' : 'h1'
  const progress = progressFor(data.set, mode)
  const rarities = rarityCounts(data)
  const sorts = checklistSorts(game)
  const versions = versionCounts(data)
  // Bulk mode ignores the rarity, so nothing filters there.
  const canFilter = !bulk && (rarities.length > 1 || versions.length > 1)
  const toggleRarity = (r: string): void =>
    setPickedRarities((p) => (p.includes(r) ? p.filter((x) => x !== r) : [...p, r]))
  const toggleVersion = (v: string): void =>
    setPickedVersions((p) => (p.includes(v) ? p.filter((x) => x !== v) : [...p, v]))
  const clearFilters = (): void => {
    setPickedRarities([])
    setPickedVersions([])
  }
  const chips: ActiveChip[] = canFilter
    ? [
        ...pickedRarities.map((r) => ({ key: r, label: r, onRemove: () => toggleRarity(r) })),
        ...pickedVersions.map((v) => ({
          key: `version:${v}`,
          label: v,
          onRemove: () => toggleVersion(v)
        }))
      ]
    : []
  const toggleBulk = (): void => {
    setBulk(!bulk)
    setFrozen(null)
  }

  const open = (t: Tile): void => {
    setOpenKey(t.key)
    if (friend) {
      if (t.entryId !== null) setFriendCard({ cardId: t.card.cardId, entryId: t.entryId })
      return
    }
    if (t.owned > 0 && t.entryId !== null) {
      setUnowned(null)
      setSelected({ cardId: t.card.cardId, entryId: t.entryId })
      return
    }
    setSelected(null)
    setUnowned({ cardId: t.card.cardId, rarityKey: t.rarityKey })
  }
  const close = (): void => {
    setSelected(null)
    setUnowned(null)
  }
  const unownedCard = unowned ? data.cards.find((c) => c.cardId === unowned.cardId) : undefined
  const openCardId = selected?.cardId ?? unownedCard?.cardId
  const nav = listNav(tiles, openIndex, open, (t) => t.key)

  return (
    <TooltipProvider>
      <div className="flex items-start">
        <div className="min-w-0 flex-1 space-y-4 p-8 page-sm:p-4">
          <PageHeader pill={false}>
            {friend && friendHeader}
            <div className="flex flex-wrap items-center gap-2">
              <BackButton onBack={onBack} />
              {/* In the rail frame the name has a line to itself, over All sets and the game. */}
              <Title
                className={cn(
                  'flex min-w-0 items-center gap-2 text-xl font-semibold',
                  rail && 'order-first basis-full'
                )}
              >
                <span className="truncate">
                  {englishSetName(data.set.setName, data.set.setCode)}
                </span>
                <LanguageTag language={data.set.language} />
                {nativeSetName(data.set.setName, data.set.setCode) && (
                  <span className="truncate text-sm font-normal text-muted-foreground">
                    {data.set.setName}
                  </span>
                )}
              </Title>
              {rail && <GamePill />}
            </div>
            <div className="flex flex-wrap items-end gap-3 border-b border-white/[0.08]">
              <UnderlineTabs label="Show" value={filter} options={FILTERS} onChange={setFilter} />
              <div className="ml-auto flex flex-wrap items-center gap-3 pb-2 page-sm:gap-2">
                {bulk && (
                  <span className="text-sm text-muted-foreground">
                    Changes save as you {isPhone() ? 'tap' : 'click'}.
                  </span>
                )}
                {(!compact || bulk) && !friend && (
                  <Button
                    variant={bulk ? 'default' : 'outline'}
                    size="sm"
                    className={touch}
                    onClick={toggleBulk}
                  >
                    {bulk ? 'Done' : 'Bulk add'}
                  </Button>
                )}
                {/* Kind A: Pokémon-only; 'op' has no placeholder cards. */}
                {!compact && !friend && !isWeb() && game === 'pkm' && (
                  <PlaceholdersButton set={data.set} cards={data.cards} />
                )}
                {compact && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="icon-sm" aria-label="More tools">
                        <Ellipsis />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuLabel>Count</DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={mode}
                        onValueChange={(m) => {
                          if (m === 'cards' || m === 'rarities') onModeChange(m)
                        }}
                      >
                        <DropdownMenuRadioItem value="cards">Each card once</DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="rarities">Every rarity</DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                      {!friend && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={toggleBulk}>
                            {bulk ? 'Done' : 'Bulk add'}
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </div>
            <FilterBar
              sizable
              lead={<BackButton onBack={onBack} />}
              // Bulk mode has its own search box, and shows every rarity.
              search={
                !bulk && (
                  <SearchInput
                    label="Search this set"
                    placeholder="Search this set by name, number or code"
                    value={q}
                    onChange={setQ}
                  />
                )
              }
              filtersOpen={panel.open}
              onToggleFilters={canFilter ? () => panel.setOpen(!panel.open) : undefined}
              sort={
                <SortControl
                  crowded={!compact && !bulk}
                  options={sorts}
                  value={sort.by}
                  dir={sort.dir}
                  onChange={(by, dir) => setSort({ by, dir })}
                />
              }
              toggle={
                !compact && (
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    value={mode}
                    onValueChange={(m) => {
                      if (m === 'cards' || m === 'rarities') onModeChange(m)
                    }}
                  >
                    {/* Short words when the side panel leaves the bar narrow. */}
                    <ToggleGroupItem value="cards" aria-label="Each card once" className={touch}>
                      <span className="@max-[50rem]:hidden">Each card once</span>
                      <span className="@[50rem]:hidden">Cards</span>
                    </ToggleGroupItem>
                    <ToggleGroupItem value="rarities" aria-label="Every rarity" className={touch}>
                      <span className="@max-[50rem]:hidden">Every rarity</span>
                      <span className="@[50rem]:hidden">Rarities</span>
                    </ToggleGroupItem>
                  </ToggleGroup>
                )
              }
              chips={chips}
              onClearAll={clearFilters}
              resultCount={`${tiles.length.toLocaleString('en-US')} ${tiles.length === 1 ? 'card' : 'cards'}`}
            />
          </PageHeader>

          <header className="flex flex-wrap items-center gap-5">
            <SetArt
              imageKey={data.set.imageKey}
              packImageKey={data.set.packImageKey}
              logoImageKey={data.set.logoImageKey}
              coverImageId={data.set.coverImageId}
              setCode={data.set.setCode}
              className="size-24 rounded-[3px] shadow-[0_8px_20px_rgb(0_0_0/0.5)]"
            />
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[13px]">
                {data.set.setCode}
                {data.set.tcgDate && ` · ${data.set.tcgDate}`} · {progress.owned} of{' '}
                {progress.total}
              </p>
              {data.set.listRows !== null && data.set.unmatchedRows ? (
                <p className="text-sm text-muted-foreground">
                  {data.set.listRows - data.set.unmatchedRows} of {data.set.listRows} cards listed;{' '}
                  {data.set.unmatchedRows} couldn&apos;t be identified
                </p>
              ) : null}
              <SetProgress progress={progress} className="mt-2 max-w-md" />
            </div>
          </header>

          {!bulk && q.trim() !== '' && tiles.length === 0 && (
            <p className="py-12 text-center text-sm text-muted-foreground">
              No cards in this set match &ldquo;{q.trim()}&rdquo;
            </p>
          )}

          {bulk ? (
            <BulkMode
              cards={bulkCards}
              setName={data.set.setName}
              pending={pending}
              adjust={adjust}
            />
          ) : (
            <ul
              ref={tilesEndRef}
              className="grid grid-cols-[repeat(auto-fill,minmax(calc(7.5rem*var(--card-scale,1)),1fr))] gap-3 page-sm:grid-cols-3 page-sm:gap-1.5"
            >
              {shownTiles.map((t) => {
                const owned = t.owned > 0
                const priced = sort.by === 'price' ? tilePrice(t) : null
                const rarityTile = tileRarity(t)
                return (
                  <li
                    key={t.key}
                    className={cn(
                      NUMBERED_TILE,
                      'lazy-item [--lazy-h:calc(240px*var(--card-scale,1))]'
                    )}
                  >
                    <button
                      type="button"
                      data-owned={owned}
                      data-nav-key={t.key}
                      aria-label={t.rarity ? `${t.card.name}, ${t.rarity}` : t.card.name}
                      disabled={friend !== undefined && !owned}
                      onClick={() => open(t)}
                      className={cn(
                        NUMBERED_TILE_BUTTON,
                        // On the tile, so the hover stays while the pointer is on the heart.
                        'relative rounded-lg p-1.5 text-left outline-none group-hover/tile:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
                        !owned && 'grayscale brightness-[.4]' /* on art: fixed */
                      )}
                    >
                      <TiltCard className="mb-1">
                        <CardArt
                          imageId={tileArt(t)}
                          printingId={rarityScanFor(tileRarity(t) ?? t.card.rarities[0])}
                          size={tileImage}
                          alt=""
                          className="w-full"
                          reverse={reverseLook(t.rarity, data.set.setCode, {
                            category: t.card.type,
                            types: t.card.pokemonTypes,
                            stage: t.card.pokemonStage
                          })}
                        />
                      </TiltCard>
                      {owned && (
                        <span className="absolute right-2.5 top-2.5 rounded-full bg-primary px-1.5 text-xs font-semibold tabular-nums text-primary-foreground">
                          ×{t.owned}
                        </span>
                      )}
                      <span
                        className={cn(
                          'truncate text-[15px] font-semibold',
                          favourites && TILE_NAME
                        )}
                      >
                        {t.card.name}
                      </span>
                      <span className="mt-1 flex min-w-0 flex-col gap-1 font-mono text-[11.5px] font-medium">
                        <span className="flex justify-between gap-2">
                          <span className="truncate">{tileNumberLabel(t)}</span>
                          {/* A card's own price isn't otherwise on its tile, so the order would be a mystery. */}
                          {priced?.price != null && (
                            <span className="shrink-0">{formatUsd(priced.price)}</span>
                          )}
                        </span>
                        {(priced?.rarity ?? t.rarity) && (
                          <span className="truncate">{priced?.rarity ?? t.rarity}</span>
                        )}
                      </span>
                    </button>
                    {favourites && t.rarity !== null && rarityTile ? (
                      // One rarity's tile wants just that rarity, an overframe apart from the
                      // plain card; a card's tile favourites the whole card.
                      <RarityWishHeart
                        printingId={rarityTile.defaultPrintingId}
                        printingIds={rarityTile.codes.map((c) => c.printingId)}
                        wanted={rarityTile.codes.some((c) => wanted.has(c.printingId))}
                        label={`${t.card.name}, ${t.rarity}`}
                        className={NUMBERED_TILE_HEART}
                      />
                    ) : (
                      favourites && (
                        <FavouriteHeart
                          cardId={t.card.cardId}
                          name={t.card.name}
                          favourites={favourites}
                          className={NUMBERED_TILE_HEART}
                        />
                      )
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          {friend && friendCard && (
            <FriendCardSheet friend={friend} {...friendCard} onClose={() => setFriendCard(null)} />
          )}

          {openCardId !== undefined && (
            <CardSheet onClose={close}>
              <CardPanel
                cardId={openCardId}
                entryId={selected?.entryId}
                seed={unownedCard && seedOf(unownedCard, unowned?.rarityKey ?? null)}
                caption={
                  unownedCard && `${englishSetName(data.set.setName)} · ${unownedCard.numberLabel}`
                }
                preferSet={{ setName: data.set.setName, language: data.set.language }}
                // op, mtg, rush: step 2 revisits; its cards, like Yu-Gi-Oh!'s, reappear across
                // sets.
                onlySet={byGame(game, { ygo: true, pkm: false, op: true, mtg: true, rush: true })}
                onSelectEntry={
                  selected
                    ? (entryId) => setSelected({ cardId: selected.cardId, entryId })
                    : undefined
                }
                onClose={close}
                onMoreOptions={(card, printingId) => {
                  close()
                  onAddMissing?.(card, printingId)
                }}
                nav={nav}
              />
            </CardSheet>
          )}
        </div>
        {canFilter && (
          <FilterPanel
            wide={panel.wide}
            open={panel.open}
            onOpenChange={panel.setOpen}
            description="Filter this set's cards"
            onClearAll={chips.length > 0 ? clearFilters : undefined}
          >
            <FilterSection title="Rarity" defaultOpen picked={pickedRarities.length}>
              <ChipOptions>
                {rarities.map((r) => (
                  <FilterOptionChip
                    key={r.rarity}
                    label={r.rarity}
                    count={r.count}
                    selected={pickedRarities.includes(r.rarity)}
                    onClick={() => toggleRarity(r.rarity)}
                  />
                ))}
              </ChipOptions>
            </FilterSection>
            {versions.length > 1 && (
              <FilterSection title="Version" defaultOpen picked={pickedVersions.length}>
                <ChipOptions>
                  {versions.map((v) => (
                    <FilterOptionChip
                      key={v.version}
                      label={v.version}
                      count={v.count}
                      selected={pickedVersions.includes(v.version)}
                      onClick={() => toggleVersion(v.version)}
                    />
                  ))}
                </ChipOptions>
              </FilterSection>
            )}
          </FilterPanel>
        )}
      </div>
    </TooltipProvider>
  )
}
