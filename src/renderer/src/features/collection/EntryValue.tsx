import type { EntryView } from '@shared/types'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatRelative, formatUsd } from '@/lib/format'

const APPROX_TIP = "Set price unavailable — using the card's general TCGplayer price"

/** A USD amount; approximate prices get a `≈` prefix and an explanatory tooltip. */
export function ValueText({
  amount,
  approximate
}: {
  amount: number | null
  approximate: boolean
}): React.JSX.Element {
  const text = formatUsd(amount)
  if (amount === null || !approximate) return <span className="font-mono tabular-nums">{text}</span>
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="font-mono tabular-nums">
          <span aria-label="approximately">≈</span>
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent>{APPROX_TIP}</TooltipContent>
    </Tooltip>
  )
}

const TCG_TIP = 'TCGplayer market price (1st Edition when TCGplayer lists one)'

const NO_PRICE_TIPS = {
  'no-listings': 'No eBay listings found',
  pending: 'Checking eBay…',
  unavailable: 'Prices unavailable'
} as const

const JAPANESE_TIP =
  "No Korean eBay listings · estimate from the Japanese printing's eBay asking price"

/** The plain-language eBay price description: asking-price label + checked date + listing count. */
function ebayPriceDetail(entry: EntryView): string {
  if (entry.unitPrice === null) return NO_PRICE_TIPS[entry.noPriceReason ?? 'unavailable']
  if (entry.priceFromJapanese) return JAPANESE_TIP
  const parts = ['eBay asking price']
  if (entry.priceCheckedAt !== null) parts.push(`checked ${formatRelative(entry.priceCheckedAt)}`)
  if (entry.priceListingCount !== null)
    parts.push(
      `${entry.priceListingCount} ${entry.priceListingCount === 1 ? 'listing' : 'listings'}`
    )
  return parts.join(' · ')
}

/**
 * An entry's price. TCGplayer market prices and YGOPRODeck prices render as plain amounts (approximate
 * ones as `ValueText`) titled with their source; eBay prices carry a
 * visible "eBay" marker plus a tooltip with the asking-price label and checked date, or render as
 * "No price" with the reason.
 */
export function EntryValue({
  entry,
  amount
}: {
  entry: EntryView
  amount: number | null
}): React.JSX.Element {
  if (entry.priceSource !== 'ebay') {
    if (amount === null || entry.priceApproximate)
      return <ValueText amount={amount} approximate={entry.priceApproximate} />
    // Say where the number comes from.
    return (
      <span
        className="font-mono tabular-nums"
        title={entry.priceSource === 'tcgplayer' ? TCG_TIP : 'Set price via YGOPRODeck'}
      >
        {formatUsd(amount)}
      </span>
    )
  }
  const noPrice = amount === null
  const tip = noPrice
    ? NO_PRICE_TIPS[entry.noPriceReason ?? 'unavailable']
    : entry.priceFromJapanese
      ? JAPANESE_TIP
      : entry.priceCheckedAt === null
        ? 'eBay asking price'
        : `eBay asking price · checked ${formatRelative(entry.priceCheckedAt)}`
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {noPrice ? (
          <span className="text-muted-foreground">No price</span>
        ) : (
          <span className="inline-flex items-baseline gap-1">
            <span className="font-mono tabular-nums">
              {entry.priceApproximate && <span aria-label="approximately">≈</span>}
              {formatUsd(amount)}
            </span>
            <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              eBay
            </span>
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  )
}

/** Visible price details for a TCGplayer- or eBay-priced copy (entry detail); null for YGOPRODeck-priced ones. */
export function EbayPriceLine({ entry }: { entry: EntryView }): React.JSX.Element | null {
  if (entry.priceSource === 'tcgplayer')
    return <p className="text-xs text-muted-foreground">{TCG_TIP}</p>
  if (entry.priceSource !== 'ebay') return null
  return <p className="text-xs text-muted-foreground">{ebayPriceDetail(entry)}</p>
}

const STALE_TEXT = 'No longer in database — price may be stale'

/**
 * Marks a copy whose printing left the card database. The full sentence suits wide rows (table,
 * editor); `compact` is a small inline "Stale" tag for narrow card tiles, where the sentence wraps
 * into a block taller than the price above it.
 */
export function StaleBadge({
  entry,
  compact = false
}: {
  entry: EntryView
  compact?: boolean
}): React.JSX.Element | null {
  if (!entry.printing.missingFromApi) return null
  if (compact)
    return (
      <span
        title={STALE_TEXT}
        aria-label={STALE_TEXT}
        className="shrink-0 font-sans text-[10px] font-medium uppercase tracking-wide text-amber-400"
      >
        Stale
      </span>
    )
  return (
    <Badge
      variant="outline"
      className="w-auto whitespace-normal rounded-full border-transparent bg-popover text-left text-amber-400"
    >
      {STALE_TEXT}
    </Badge>
  )
}
