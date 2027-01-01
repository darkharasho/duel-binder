import { memo } from 'react'
import { reverseLook } from '@shared/reverseHolo'
import { Minus, Plus } from 'lucide-react'
import type { ChecklistCard, ChecklistRarity } from '@shared/types'
import { CardArt } from '@/components/CardArt'
import { Button } from '@/components/ui/button'
import { Select, SelectTrigger } from '@/components/ui/select'
import { formatUsd } from '@/lib/format'
import { useGame } from '@/lib/game'
import { isPhone } from '@/lib/platform'
import { rarityColor, rarityTextColor } from '@/lib/rarityColors'
import { cn } from '@/lib/utils'
import { CodeOptions, CodeValue } from './CodePicker'
import { rarityKey, versionArt } from './setsView'

interface BulkTileProps {
  card: ChecklistCard
  rarity: ChecklistRarity
  /** The set's name, which the code picker's options show after each code. */
  setName?: string
  /** The chosen code's printing; the parent owns the choice. */
  printingId: number
  onPickCode: (printingId: number) => void
  /** Called instead of returning focus to the code picker when it closes. */
  onPickerClose?: () => void
  busy: boolean
  highlighted: boolean
  /** Filtered out by the search; kept mounted so clearing the box needn't rebuild it. */
  hidden?: boolean
  onAdjust: (printingId: number, delta: 1 | -1) => void
}

/** Keeps focus in bulk mode's search box when a tile button is clicked. */
const keepFocus = (e: React.MouseEvent): void => e.preventDefault()

/** One rarity of a card in bulk mode: a big photo, its code, and a −/count/+ stepper. */
export const BulkTile = memo(function BulkTile({
  card,
  rarity,
  setName,
  printingId: chosenId,
  onPickCode,
  onPickerClose,
  busy,
  highlighted,
  hidden,
  onAdjust
}: BulkTileProps): React.JSX.Element {
  const { game } = useGame()
  // A sync can drop the chosen printing; fall back to the default rather than adjusting a dead id.
  const printingId = rarity.codes.some((c) => c.printingId === chosenId)
    ? chosenId
    : rarity.defaultPrintingId
  const selected = rarity.codes.find((c) => c.printingId === printingId)
  const label = `${card.name} ${rarity.rarity}`
  const owned = rarity.owned > 0
  const phone = isPhone()
  const touch = phone ? 'touch-target' : undefined

  return (
    // content-visibility lets the browser skip laying out tiles scrolled out of view.
    <li
      hidden={hidden}
      className={cn(
        '[content-visibility:auto]',
        phone ? '[contain-intrinsic-size:auto_18rem]' : '[contain-intrinsic-size:auto_22rem]'
      )}
    >
      <div
        role="group"
        aria-label={label}
        aria-current={highlighted || undefined}
        data-tile-key={`${card.cardId}:${rarityKey(rarity)}`}
        data-highlighted={highlighted}
        data-owned={owned}
        className={cn(
          'flex flex-col gap-1.5 rounded-lg p-1.5',
          owned && 'ring-2 ring-emerald-500',
          // Declared after the owned ring so the highlight wins when both apply.
          highlighted && 'ring-2 ring-primary ring-offset-2 ring-offset-background'
        )}
      >
        <div className="relative">
          <button
            type="button"
            tabIndex={-1}
            onMouseDown={keepFocus}
            aria-label={`Add one ${label} (photo)`}
            onClick={() => onAdjust(printingId, 1)}
            className="block w-full cursor-pointer rounded-[6px]"
          >
            <CardArt
              imageId={versionArt(card, rarity, printingId)}
              size="small"
              alt={card.name}
              printingId={printingId}
              className="w-full"
              reverse={reverseLook(rarity.rarity, selected?.setCode ?? '', {
                category: card.type,
                types: card.pokemonTypes,
                stage: card.pokemonStage
              })}
            />
          </button>
          <span
            style={{
              backgroundColor: rarityColor(rarity.rarity, game),
              color: rarityTextColor(rarity.rarity, game)
            }}
            className="pointer-events-none absolute top-1 left-1 rounded-full px-2 py-0.5 text-[10px] leading-none font-semibold shadow-sm"
          >
            {rarity.rarity}
          </span>
        </div>
        <div className="min-w-0 px-0.5 text-xs">
          <div className="flex items-baseline justify-between gap-1">
            <span className="truncate text-muted-foreground">{selected?.setCode}</span>
            {rarity.price !== null && (
              <span className="text-muted-foreground tabular-nums">{formatUsd(rarity.price)}</span>
            )}
          </div>
          <div className="truncate font-medium">{card.name}</div>
        </div>
        {rarity.codes.length > 1 && (
          <Select value={String(printingId)} onValueChange={(v) => onPickCode(Number(v))}>
            <SelectTrigger
              size="sm"
              aria-label={`Set code for ${label}`}
              className={cn('w-full px-2 text-xs', phone ? 'data-[size=sm]:h-[44px]' : 'h-7')}
            >
              <CodeValue rarity={rarity} printingId={printingId} setName={setName} />
            </SelectTrigger>
            <CodeOptions
              rarity={rarity}
              setName={setName}
              onCloseAutoFocus={
                onPickerClose
                  ? (e) => {
                      e.preventDefault()
                      onPickerClose()
                    }
                  : undefined
              }
            />
          </Select>
        )}
        <div className="flex items-center justify-between gap-1.5">
          <Button
            variant="outline"
            size="icon-sm"
            className={touch}
            aria-label={`Remove one ${label}`}
            onMouseDown={keepFocus}
            disabled={!selected || selected.owned === 0}
            onClick={() => onAdjust(printingId, -1)}
          >
            <Minus />
          </Button>
          <span
            aria-busy={busy}
            className={cn('text-center text-sm tabular-nums', busy && 'text-muted-foreground')}
          >
            {rarity.owned}
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            className={touch}
            aria-label={`Add one ${label}`}
            onMouseDown={keepFocus}
            onClick={() => onAdjust(printingId, 1)}
          >
            <Plus />
          </Button>
        </div>
      </div>
    </li>
  )
})
