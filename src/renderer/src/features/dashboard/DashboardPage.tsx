import { useMemo, useState } from 'react'
import { printingReverseLook } from '@shared/reverseHolo'
import { useQuery } from '@tanstack/react-query'
import type { CollectionStats, EntryView } from '@shared/types'
import type { NavigateFn } from '@/components/AppShell'
import { GamePill } from '@/components/GameSwitch'
import { useArtWash } from '@/components/artWashContext'
import { CardArt } from '@/components/CardArt'
import { CardSheet } from '@/components/CardSheet'
import { TiltCard } from '@/components/TiltCard'
import { scanFor } from '@/components/scanFor'
import { Skeleton } from '@/components/ui/loading'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UnderlineTabs } from '@/components/UnderlineTabs'
import { CardPanel } from '@/features/card/CardPanel'
import { EntryValue, StaleBadge } from '@/features/collection/EntryValue'
import { displayTotal } from '@/features/collection/displayTotal'
import { gradedWorth, gradedTotals, gradeTitle, type GradedCopy } from '@shared/graded'
import { SlabPrice } from '@/features/graded/GradedCopies'
import { SlabArt } from '@/features/graded/SlabArt'
import { api, queryKeys } from '@/lib/api'
import { formatRelative, formatUsd } from '@/lib/format'
import { useGame } from '@/lib/game'
import { useRailFrame, useTabsFrame } from '@/lib/phoneFrame'
import { rarityColors } from '@/lib/rarityColors'
import { cn } from '@/lib/utils'
import { StartHere } from './StartHere'
import { ValueChart } from './ValueChart'

interface Props {
  onNavigate: NavigateFn
  onAddCard?: () => void
  /** Opens Add card with this text typed. */
  onSearch?: (query: string) => void
  /** The phone's account button, where nothing else leads to Settings. */
  account?: React.ReactNode
  /** Opens Sessions, on the phone where nothing else leads there. */
  onOpenSessions?: () => void
}

// Card types keep colours a collector would expect (rarities live in lib/rarityColors); anything else falls back in order.
const FRAME_COLORS: Record<string, string> = {
  normal: '#e3c56a',
  effect: '#e08a46',
  spell: '#2fae98',
  trap: '#c0508f',
  fusion: '#9b6fd0',
  ritual: '#6b8fd6',
  synchro: '#e8e6e1',
  xyz: '#5d5d66',
  link: '#3d7fd6',
  token: '#a8a39a',
  skill: '#4fa3d1'
}
const FALLBACK = ['#7aa38a', '#b98b6b', '#8a87b8', '#b8869c', '#7f9cad', '#a3a06a']

const colorFor = (map: Record<string, string>, key: string, i: number): string =>
  map[key] ??
  (key.includes('_') ? map[key.split('_')[0]] : undefined) ??
  FALLBACK[i % FALLBACK.length]

/**
 * A rarity's legend text. Copies with no price are never shown as $0: a rarity with none priced reads
 * "No price", a partly priced one says how many copies its amount leaves out.
 */
function rarityText(r: CollectionStats['byRarity'][number]): string {
  const unpriced = r.unpriced ?? 0
  if (unpriced >= r.count && r.count > 0) return `No price · ${r.count}`
  const note = unpriced > 0 ? ` (${unpriced} no price)` : ''
  return `${formatUsd(r.value)} · ${r.count}${note}`
}

interface Segment {
  label: string
  amount: number
  text: string
  color: string
}

/** One stacked bar with a legend underneath, largest first. */
function Breakdown({ title, segments }: { title: string; segments: Segment[] }): React.JSX.Element {
  const sorted = [...segments].sort((a, b) => b.amount - a.amount)
  const total = sorted.reduce((n, s) => n + s.amount, 0)
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold">{title}</h2>
      {sorted.length === 0 ? (
        <p className="text-sm text-muted-foreground">No data yet</p>
      ) : (
        <>
          {/* No bar when every amount is 0 (e.g. only unpriced cards); the legend still lists them. */}
          <div aria-hidden className="mb-3 flex h-2.5 overflow-hidden rounded-[2px] bg-white/5">
            {total > 0 &&
              sorted.map((s) => (
                <div
                  key={s.label}
                  style={{ width: `${(s.amount / total) * 100}%`, background: s.color }}
                />
              ))}
          </div>
          <ul
            aria-label={title}
            className="grid grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] gap-x-6 gap-y-1.5 text-[13px]"
          >
            {sorted.map((s) => (
              <li key={s.label} className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="size-2 shrink-0 rounded-[2px]"
                  style={{ background: s.color }}
                />
                <span className="truncate">{s.label}</span>
                <span className="ml-auto shrink-0 font-mono text-xs text-muted-foreground">
                  {s.text}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/** The newest additions, each opening its card in place. */
function RecentlyAdded({
  entries,
  onOpen
}: {
  entries: EntryView[]
  onOpen: (entry: EntryView) => void
}): React.JSX.Element {
  return (
    <section className="page-lg:col-span-2 page-xl:col-span-1">
      <h2 className="mb-3 text-sm font-semibold">Recently added</h2>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">No data yet</p>
      ) : (
        <ul
          aria-label="Recently added"
          className="-mx-1.5 grid gap-x-6 page-lg:grid-cols-2 page-xl:grid-cols-1 page-sm:flex page-sm:snap-x page-sm:gap-x-2 page-sm:overflow-x-auto page-sm:overscroll-x-contain page-sm:pb-1"
        >
          {entries.map((e) => (
            <li key={e.id} className="min-w-0 page-sm:w-56 page-sm:shrink-0 page-sm:snap-start">
              <button
                type="button"
                onClick={() => onOpen(e)}
                className="flex w-full items-center gap-3 rounded-md px-1.5 py-1 text-left text-[13px] hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <CardArt
                  imageId={e.imageId}
                  printingId={scanFor(e)}
                  size="small"
                  alt=""
                  className="w-7 shrink-0 rounded-[2px]"
                  reverse={printingReverseLook(e.printing, e.card)}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{e.card.name}</span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    {e.printing.setCode}
                    {e.quantity > 1 && ` ×${e.quantity}`}
                  </span>
                </span>
                <span className="shrink-0 text-right text-[11px] text-muted-foreground">
                  {formatRelative(e.updatedAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const titleCase = (s: string): string =>
  s
    .split('_')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ')

/** A stat on one line; on a page area under 568 px, a tile in a 2-column grid. */
const statTile = 'flex gap-1.5 page-sm:flex-wrap'

const STALE_MS = 24 * 60 * 60 * 1000
const isStale = (iso: string | null): boolean => {
  if (iso === null) return true
  const t = new Date(iso).getTime()
  return Number.isNaN(t) || Date.now() - t > STALE_MS
}

type MostBy = 'total' | 'single'
const MOST_BY_KEY = 'dashboard.mostValuableBy'
const MOST_BY_OPTIONS = [
  { value: 'total', label: 'Total' },
  { value: 'single', label: 'Single' }
] as const

function readMostBy(): MostBy {
  try {
    return localStorage.getItem(MOST_BY_KEY) === 'single' ? 'single' : 'total'
  } catch {
    return 'total'
  }
}

/** What the total leaves out or estimates. */
export function PriceNotes({ stats }: { stats: CollectionStats }): React.JSX.Element {
  const n = stats.approximateCount
  const unpriced = stats.unpricedCount ?? 0
  return (
    <>
      {n > 0 && (
        <p className="mt-1 text-xs text-muted-foreground tabular-nums">
          ≈ includes {n} approximate {n === 1 ? 'price' : 'prices'}
        </p>
      )}
      {unpriced > 0 && (
        <p className="mt-1 text-xs text-muted-foreground tabular-nums">
          Leaves out {unpriced} {unpriced === 1 ? 'card' : 'cards'} with no price yet
        </p>
      )}
    </>
  )
}

/** The dearest cards by total or by single copy. Shows nothing with no cards. */
export function MostValuable({
  stats,
  onOpen,
  onSeeAll,
  slabs = [],
  onOpenSlab
}: {
  stats: CollectionStats
  onOpen: (entry: EntryView) => void
  onSeeAll: () => void
  /** Graded copies, ranked among the cards by their graded worth, else raw price (one copy either way). */
  slabs?: GradedCopy[]
  onOpenSlab?: (slab: GradedCopy) => void
}): React.JSX.Element | null {
  // Most valuable by an entry's total (price × copies) or by one copy's price.
  const [mostBy, setMostByState] = useState<MostBy>(readMostBy)
  const setMostBy = (v: MostBy): void => {
    setMostByState(v)
    try {
      localStorage.setItem(MOST_BY_KEY, v)
    } catch {
      /* storage unavailable: the choice just isn't remembered */
    }
  }
  const entries = mostBy === 'single' ? stats.topSingles : stats.topEntries
  const amountOf = (e: EntryView): number | null =>
    mostBy === 'single' ? e.unitPrice : displayTotal(e)
  // A slab is one copy, so it ranks the same by total or single; with no graded price it ranks by
  // the raw card's price, and slabs with neither stay out.
  const top: ({ entry: EntryView } | { slab: GradedCopy })[] = [
    ...entries.map((entry) => ({ entry, worth: amountOf(entry) ?? 0 })),
    ...slabs.map((slab) => ({ slab, worth: gradedWorth(slab) })).filter((s) => s.worth > 0)
  ].sort((a, b) => b.worth - a.worth)
  if (top.length === 0) return null
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between">
        <div className="flex items-baseline gap-4">
          <h2 className="text-sm font-semibold">Most valuable</h2>
          <UnderlineTabs
            label="Most valuable by"
            value={mostBy}
            options={MOST_BY_OPTIONS}
            onChange={setMostBy}
            className="gap-3 [&>*]:pb-0.5 [&>*]:text-[13px]"
          />
        </div>
        <button
          type="button"
          onClick={onSeeAll}
          className="text-[13px] text-muted-foreground hover:text-foreground"
        >
          See all
        </button>
      </div>
      {/* One row of as many as fit, stretched to the full width; the rest sit in zero-height rows, clipped.
          On a phone, all ten in a row that swipes sideways, edge to edge. */}
      <ul className="-mx-1 grid auto-rows-[0] grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] grid-rows-[auto] gap-x-2 overflow-hidden page-sm:-mx-4 page-sm:flex page-sm:snap-x page-sm:snap-mandatory page-sm:scroll-px-3 page-sm:overflow-x-auto page-sm:overscroll-x-contain page-sm:px-3 page-sm:[scrollbar-width:none]">
        {top.slice(0, 10).map((item) =>
          'slab' in item ? (
            <li
              key={`slab-${item.slab.uid}`}
              className="min-w-0 page-sm:w-28 page-sm:shrink-0 page-sm:snap-start"
            >
              <button
                type="button"
                onClick={() => onOpenSlab?.(item.slab)}
                aria-label={`${item.slab.card.name}, ${gradeTitle(item.slab)}`}
                className="group flex min-h-full w-full flex-col justify-end gap-2 rounded-md p-1 text-left focus-visible:outline-2 focus-visible:outline-ring"
              >
                <SlabArt slab={item.slab} />
                <span className="min-w-0 text-xs leading-snug">
                  <span className="line-clamp-2 min-h-[2lh]">{item.slab.card.name}</span>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    {item.slab.printing.setCode} · {gradeTitle(item.slab)}
                  </span>
                  <span className="block font-mono text-[11px]">
                    <SlabPrice slab={item.slab} />
                  </span>
                </span>
              </button>
            </li>
          ) : (
            <EntryTile
              key={item.entry.id}
              e={item.entry}
              amount={amountOf(item.entry)}
              onOpen={onOpen}
            />
          )
        )}
      </ul>
    </section>
  )
}

/** One card of the Most valuable row. */
function EntryTile({
  e,
  amount,
  onOpen
}: {
  e: EntryView
  amount: number | null
  onOpen: (entry: EntryView) => void
}): React.JSX.Element {
  return (
    <li className="min-w-0 page-sm:w-28 page-sm:shrink-0 page-sm:snap-start">
      <button
        type="button"
        onClick={() => onOpen(e)}
        className="group flex min-h-full w-full flex-col justify-end gap-2 rounded-md p-1 text-left focus-visible:outline-2 focus-visible:outline-ring"
      >
        <TiltCard>
          <CardArt
            imageId={e.imageId}
            printingId={scanFor(e)}
            size="small"
            alt=""
            className="w-full rounded-[4px] shadow-[0_8px_20px_rgb(0_0_0/0.5)]"
            reverse={printingReverseLook(e.printing, e.card)}
          />
        </TiltCard>
        <span className="min-w-0 text-xs leading-snug">
          <span className="line-clamp-2 min-h-[2lh]">{e.card.name}</span>
          <span className="block truncate font-mono text-[11px] text-muted-foreground">
            {e.printing.setCode}
            {e.quantity > 1 && ` ×${e.quantity}`}
          </span>
          <span className="block font-mono text-[11px]">
            <EntryValue entry={e} amount={amount} />
          </span>
          <StaleBadge entry={e} />
        </span>
      </button>
    </li>
  )
}

/** By rarity, by card type and the newest additions. */
export function Breakdowns({
  stats,
  onOpen
}: {
  stats: CollectionStats
  onOpen: (entry: EntryView) => void
}): React.JSX.Element {
  const { def } = useGame()
  return (
    <div className="grid gap-10 page-lg:grid-cols-2 page-xl:grid-cols-3 page-sm:grid-cols-1">
      <Breakdown
        title={`By ${def.vocab.rarity.toLowerCase()}`}
        segments={stats.byRarity.map((r, i) => ({
          label: r.rarity,
          amount: r.value,
          text: rarityText(r),
          color: colorFor(rarityColors(def.id), r.rarity, i)
        }))}
      />
      <Breakdown
        title="By card type"
        segments={stats.byFrameType.map((r, i) => ({
          label: titleCase(r.frameType),
          amount: r.count,
          text: String(r.count),
          color: colorFor(FRAME_COLORS, r.frameType, i)
        }))}
      />
      <RecentlyAdded entries={stats.recentEntries} onOpen={onOpen} />
    </div>
  )
}

function Content({
  stats,
  onNavigate
}: {
  stats: CollectionStats
  onNavigate: NavigateFn
}): React.JSX.Element {
  const stale = isStale(stats.pricesUpdatedAt)
  // A card opens over Home, as on every other page, rather than taking you to the collection.
  const [open, setOpen] = useState<{ cardId: number; entryId: number } | null>(null)
  const [openSlab, setOpenSlab] = useState<GradedCopy | null>(null)
  const openEntry = (e: EntryView): void => setOpen({ cardId: e.card.id, entryId: e.id })
  // Slabs sit apart from the collection's totals: a tile of their own, shown once there are any.
  const graded = useQuery({ queryKey: queryKeys.graded, queryFn: () => api.graded.list() })
  const slabs = graded.data ? gradedTotals(graded.data) : null
  const close = (): void => setOpen(null)
  return (
    <>
      <div className="grid gap-x-12 gap-y-8 page-lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <header className="self-end">
          <p className="text-[13px] text-foreground">Your collection is worth</p>
          <p className="mt-1 text-5xl font-semibold tracking-tight tabular-nums page-sm:text-4xl">
            {formatUsd(stats.totalValue)}
          </p>
          <PriceNotes stats={stats} />
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-foreground page-sm:grid page-sm:grid-cols-2 page-sm:gap-2">
            <div className={statTile}>
              <span className="font-semibold text-foreground">{stats.totalCards}</span>
              <span>Total cards</span>
            </div>
            <div className={statTile}>
              <span className="font-semibold text-foreground">{stats.uniqueCards}</span>
              <span>Unique cards</span>
            </div>
            {slabs && slabs.count > 0 && (
              <button
                type="button"
                onClick={() => onNavigate('graded')}
                className={cn(statTile, 'text-left hover:underline')}
              >
                <span className="font-semibold text-foreground">{slabs.count}</span>
                <span>
                  Graded
                  {slabs.value > 0 && (
                    <span className="tabular-nums"> · {formatUsd(slabs.value)}</span>
                  )}
                </span>
              </button>
            )}
            <div className={cn(statTile, 'items-baseline page-sm:col-span-2')}>
              <span>Prices updated</span>
              <span>{formatRelative(stats.pricesUpdatedAt)}</span>
              {stale && (
                <span className="rounded-full bg-popover px-2 text-[11px] text-amber-400">
                  stale
                </span>
              )}
            </div>
          </div>
        </header>
        <ValueChart history={stats.valueHistory} />
      </div>

      <MostValuable
        stats={stats}
        onOpen={openEntry}
        onSeeAll={() => onNavigate('collection')}
        slabs={graded.data}
        onOpenSlab={setOpenSlab}
      />

      <Breakdowns stats={stats} onOpen={openEntry} />
      {open && (
        <CardSheet onClose={close}>
          <CardPanel
            cardId={open.cardId}
            entryId={open.entryId}
            onSelectEntry={(entryId) => setOpen({ cardId: open.cardId, entryId })}
            onClose={close}
          />
        </CardSheet>
      )}
      {openSlab && (
        <CardSheet onClose={() => setOpenSlab(null)}>
          <CardPanel
            cardId={openSlab.card.id}
            printingId={openSlab.printing.id}
            seed={{
              name: openSlab.card.name,
              type: openSlab.card.type,
              imageId: openSlab.imageId,
              price: openSlab.rawPrice,
              defaultPrintingId: openSlab.printing.id
            }}
            onClose={() => setOpenSlab(null)}
            slab={openSlab}
          />
        </CardSheet>
      )}
    </>
  )
}

/** The dashboard's shape while its stats load: no "$0.00" or "0 cards" before they arrive. */
function DashboardSkeleton(): React.JSX.Element {
  return (
    <div role="status" aria-label="Loading your collection" className="space-y-10">
      <div className="grid gap-x-12 gap-y-8 page-lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="space-y-3 self-end">
          <Skeleton className="h-3.5 w-40" />
          <Skeleton className="h-12 w-56" />
          <Skeleton className="h-3.5 w-72" />
        </div>
        <Skeleton className="h-40 w-full rounded-md" />
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-x-2 overflow-hidden page-sm:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="w-full" style={{ aspectRatio: '59 / 86' }} />
        ))}
      </div>
    </div>
  )
}

export function DashboardPage({
  onNavigate,
  onAddCard,
  onSearch,
  account,
  onOpenSessions
}: Props): React.JSX.Element {
  const stats = useQuery({ queryKey: queryKeys.stats, queryFn: () => api.stats.get() })
  const data = stats.data
  const washCards = useMemo(
    () => data?.topEntries.map((e) => ({ imageId: e.imageId, frameType: e.card.frameType })),
    [data]
  )
  useArtWash(washCards ?? null)
  const rail = useRailFrame()
  const tabs = useTabsFrame()

  return (
    <TooltipProvider>
      <div className="max-w-[1800px] space-y-10 px-8 pb-10 pt-3 page-sm:space-y-8 page-sm:px-4">
        <h1 className="sr-only">Dashboard</h1>
        {/* No title to see here, so the pill starts the page. */}
        {(rail || tabs) && (
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 empty:hidden">
            <GamePill />
            {(account || onOpenSessions) && (
              <div className="ml-auto flex items-center gap-4">
                {onOpenSessions && (
                  <button
                    type="button"
                    onClick={onOpenSessions}
                    className="touch-target whitespace-nowrap text-[13px] focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    Scan sessions
                  </button>
                )}
                {account}
              </div>
            )}
          </div>
        )}
        {data && data.totalCards === 0 ? (
          <StartHere
            onNavigate={onNavigate}
            onSearch={onSearch ?? (() => onAddCard?.())}
            blurb="Add your first cards and this page fills with your collection's value, priciest cards and set progress."
          />
        ) : data ? (
          <Content stats={data} onNavigate={onNavigate} />
        ) : stats.isPending ? (
          <DashboardSkeleton />
        ) : null}
      </div>
    </TooltipProvider>
  )
}
