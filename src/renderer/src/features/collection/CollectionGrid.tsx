import { memo } from 'react'
import { printingReverseLook } from '@shared/reverseHolo'
import { useTileImage } from '@/lib/cardSize'
import type { EntryView } from '@shared/types'
import { Badge } from '@/components/ui/badge'
import { CardArt } from '@/components/CardArt'
import { FavouriteHeart } from '@/components/FavouriteHeart'
import { TiltCard } from '@/components/TiltCard'
import { scanFor } from '@/components/scanFor'
import { LanguageTag } from '@/components/LanguageTag'
import { TILE, TILE_BUTTON, TILE_HEART, TILE_NAME } from '@/components/tileLayout'
import type { Favourites } from '@/lib/favourites'
import { useChunkedList } from '@/lib/useChunkedList'
import { cn } from '@/lib/utils'
import { EntryValue, StaleBadge } from './EntryValue'
import { displayTotal } from './displayTotal'

interface Props {
  entries: EntryView[]
  selectedId: number | null
  onSelect: (entry: EntryView) => void
  /** The owner's favourites, for a heart on each tile; left out on a friend's collection. */
  favourites?: Favourites
}

export function CollectionGrid({
  entries,
  selectedId,
  onSelect,
  favourites
}: Props): React.JSX.Element {
  const [shown, endRef] = useChunkedList(entries)
  const tileImage = useTileImage()
  return (
    <ul
      ref={endRef}
      className="grid grid-cols-[repeat(auto-fill,minmax(calc(150px*var(--card-scale,1)),1fr))] gap-x-4 gap-y-6 max-md:grid-cols-3 max-md:gap-x-2 max-md:gap-y-4"
      aria-label="Collection grid"
    >
      {shown.map((e) => (
        <GridTile
          key={e.id}
          entry={e}
          selected={e.id === selectedId}
          onSelect={onSelect}
          tileImage={tileImage}
          favourites={favourites}
          favourite={favourites?.isFavourite(e.card.id)}
        />
      ))}
    </ul>
  )
}

interface TileProps {
  entry: EntryView
  selected: boolean
  onSelect: (entry: EntryView) => void
  tileImage: ReturnType<typeof useTileImage>
  favourites?: Favourites
  /** Whether the heart is on: a heart toggle re-renders only its own tile, not the whole grid. */
  favourite?: boolean
}

/**
 * One entry's tile. Memoized so a selection, a heart or the next step of a long list renders only
 * the tiles it changed, not the thousands already there.
 */
const GridTile = memo(
  function GridTile({
    entry: e,
    selected,
    onSelect,
    tileImage,
    favourites
  }: TileProps): React.JSX.Element {
    return (
      <li className={cn(TILE, 'lazy-item [--lazy-h:calc(310px*var(--card-scale,1))]')}>
        <button
          type="button"
          data-nav-key={e.id}
          onClick={() => onSelect(e)}
          aria-pressed={selected}
          className={cn(
            TILE_BUTTON,
            'group rounded-md p-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-white/[0.06]'
          )}
        >
          <TiltCard className="mb-2">
            <CardArt
              imageId={e.imageId}
              printingId={scanFor(e)}
              size={tileImage}
              alt={e.card.name}
              className="w-full rounded-[4px] shadow-[0_8px_20px_rgb(0_0_0/0.45)]"
              reverse={printingReverseLook(e.printing, e.card)}
            />
            <Badge className="absolute right-1.5 top-1.5 font-mono shadow">×{e.quantity}</Badge>
          </TiltCard>
          <div className={cn('truncate text-[15px] font-semibold', favourites && TILE_NAME)}>
            {e.card.name}
          </div>
          <div className="mt-0.5 min-w-0 space-y-0.5">
            <div className="flex items-center justify-between gap-2 font-mono text-[11.5px] font-medium">
              <span className="flex min-w-0 items-center gap-1">
                <span className="truncate">
                  {e.printing.setCode} · {e.printing.setRarity}
                </span>
                <LanguageTag language={e.printing.language} />
              </span>
              <span className="flex shrink-0 items-baseline gap-1.5">
                <StaleBadge entry={e} compact />
                <EntryValue entry={e} amount={displayTotal(e)} />
              </span>
            </div>
          </div>
        </button>
        {favourites && (
          <FavouriteHeart
            cardId={e.card.id}
            name={e.card.name}
            favourites={favourites}
            className={TILE_HEART}
          />
        )}
      </li>
    )
  },
  (a, b) =>
    a.entry === b.entry &&
    a.selected === b.selected &&
    a.onSelect === b.onSelect &&
    a.tileImage === b.tileImage &&
    (a.favourites === undefined) === (b.favourites === undefined) &&
    a.favourite === b.favourite
)
