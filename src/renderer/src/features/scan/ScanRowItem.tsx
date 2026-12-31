import { memo, useMemo } from 'react'
import {
  ChevronDownIcon,
  CopyIcon,
  MinusIcon,
  PlusIcon,
  StarIcon,
  TriangleAlertIcon,
  XIcon
} from 'lucide-react'
import { GAMES, printingNoun } from '@shared/games'
import { gemVersionName } from '@shared/gemVersions'
import { languageInfo, type Language } from '@shared/languages'
import { printingChip, printingParts, printingSearch, printingText } from '@shared/printingLabel'
import { englishSetName } from '@shared/setNames'
import { CardArt } from '@/components/CardArt'
import { useReverseLook } from '@/components/useReverseLook'
import { formatUsd } from '@/lib/format'
import { cn } from '@/lib/utils'
import { ownedText, surePrinting, useOwned } from './owned'
import type { ScanDraft } from './resolve'
import { GLASS, photoFor, priceOf, priceRange, printingOf, versionToPick } from './scanLook'
import { BattleCardMenu } from './battle/BattleCardMenu'
import { FoilToggle } from './FoilToggle'
import { PrintingPicker } from './PrintingPicker'
import { SlabRowActions } from './SlabRowActions'
import { OptionLabel, type PickerOption } from './SearchPicker'
import type { ScanRow } from './session'

// eslint-disable-next-line react-refresh/only-export-components -- shared with the phone's last-scan card
export const FLAG_TEXT: Record<NonNullable<ScanDraft['flag']>, string> = {
  'check-rarity': 'Check rarity',
  'pick-printing': 'Check printing',
  'other-set': 'From another set'
}

/**
 * The row's flag as the list words it: Yu-Gi-Oh!'s FLAG_TEXT, a Pokémon version to pick or check, or
 * a best guess to check.
 */
// eslint-disable-next-line react-refresh/only-export-components -- shared with the phone's last-scan card
export const flagText = (row: Pick<ScanDraft, 'game' | 'flag' | 'guess'>): string | null => {
  // A Rush card to check is worded as Yu-Gi-Oh!'s: it has rarities and printings, not versions.
  const version =
    row.game === 'pkm' && (versionToPick(row) || row.flag === 'check-rarity')
  if (row.guess) return version ? 'Best guess, check card and version' : 'Best guess, check card'
  return version ? 'Check version' : row.flag && FLAG_TEXT[row.flag]
}

/** "Rarity for Dark Magician", "Version for Pikachu": the row's printing picker. */
// eslint-disable-next-line react-refresh/only-export-components -- shared with the phone's review
export const pickerLabel = (row: Pick<ScanDraft, 'game' | 'name'>): string =>
  `${GAMES[row.game ?? 'ygo'].vocab.rarity} for ${row.name}`

/**
 * What the row's dropdown offers, always only the row's card: the rarities its set code came in
 * when the code was read off the card, else every printing it was matched to, so a printing
 * picked for an art or name match can still be changed to another code. Each shows as every
 * printing picker does (see @shared/printingLabel): its code as a badge (none when it has no
 * code), then "Set name - Rarity" with its art variant, and its language when they differ.
 *
 * With a scan language (see useScanLanguage), only printings in it are listed, plus the row's own
 * printing whatever its language. When none are in it, as for a Japanese code read under English,
 * every one is listed. A code read is already one language, being one set code.
 *
 * A Pokémon card's versions share its number, so each shows its version and price instead.
 * Its options may hold reprints of its art in other sets too (see resolvePokemon's reprintsOf),
 * listed with the rest: then each also shows its code as a badge and its set's name, so a scan
 * put in the wrong set can be moved to the right one.
 */
// eslint-disable-next-line react-refresh/only-export-components -- shared with the phone's last-scan card
export function choicesFor(row: ScanRow, language: Language | null): PickerOption[] {
  const own = row.game === 'pkm' ? row.options : row.options.filter((o) => o.cardId === row.cardId)
  const matched =
    row.via === 'code' && row.printingId !== null && row.flag !== 'pick-printing'
      ? own.filter((o) => o.setCode === row.setCode)
      : own
  const inLanguage = matched.some((o) => o.language === language)
  const shown = inLanguage
    ? matched.filter((o) => o.language === language || o.printingId === row.printingId)
    : matched
  const languages = new Set(shown.map((o) => o.language)).size > 1
  const sets = new Set(shown.map((o) => o.cardId)).size > 1
  return shown.map((o) => {
    const tag = languageInfo(o.language).tag
    if (row.game === 'pkm') {
      const note = [o.price == null ? null : formatUsd(o.price), languages ? tag : null]
        .filter(Boolean)
        .join(' · ')
      const search = `${o.rarity} ${o.setCode} ${o.setName} ${tag}`.toLowerCase()
      const version = gemVersionName(o.setCode, o.rarity)
      if (!sets) {
        const label = [version, note].filter(Boolean).join(' · ')
        return {
          key: String(o.printingId),
          label,
          search: version === o.rarity ? search : `${version.toLowerCase()} ${search}`
        }
      }
      const title = englishSetName(o.setName)
      return {
        key: String(o.printingId),
        label: [`${o.setCode} ${title} - ${version}`, note].filter(Boolean).join(' · '),
        search: version === o.rarity ? search : `${version.toLowerCase()} ${search}`,
        badge: o.setCode || undefined,
        title,
        rarity: version,
        note: note || undefined
      }
    }
    const p = { setCode: o.setCode, setName: o.setName, rarity: o.rarity, variant: o.variant }
    return {
      key: String(o.printingId),
      label: printingText(p, languages ? tag : undefined),
      search: printingSearch(p, tag),
      badge: printingChip(p) ?? undefined,
      ...printingParts(p),
      note: languages ? tag : undefined
    }
  })
}

/** The printing's set as the row's subtitle names it: its code, or its set's name when it has none. */
// eslint-disable-next-line react-refresh/only-export-components -- shared with the phone's review
export function setLabelFor(row: ScanRow): string | null {
  if (row.setCode) return row.setCode
  const name = row.options.find((o) => o.printingId === row.printingId)?.setName
  return name ? englishSetName(name) : null
}

export interface ScanRowActions {
  setPrinting(key: string, printingId: number): void
  setQuantity(key: string, q: number): void
  setSlab(key: string, on: boolean): void
  takeOne(key: string): void
  remove(key: string): void
}

/** The rip battle as a row needs it to show and change its side. */
export interface RowBattle {
  sides: { id: string; name: string }[]
  manual: boolean
  move(key: string, id: string, to: string | null): void
  moveFrom(key: string, id: string, to: string): void
}

const STEP =
  'flex size-8 items-center justify-center rounded-full text-white/85 hover:bg-white/[0.1] active:bg-white/[0.14] disabled:opacity-40'

/** One entry on the scan session list, as the phone's review shows it: a glass card. */
export const ScanRowItem = memo(function ScanRowItem({
  row,
  actions,
  language,
  scanned,
  highlighted = false,
  flashed = false,
  disabled = false,
  folderUid,
  battle,
  battleSide = null
}: {
  row: ScanRow
  actions: ScanRowActions
  /** The scan language the printing dropdown is narrowed to; null lists every language. */
  language: Language | null
  /** Copies of this card on the whole list, this row's among them. */
  scanned: number
  highlighted?: boolean
  /** A background rarity read just changed this row: an amber flash, apart from `highlighted`. */
  flashed?: boolean
  /** While the list is being added to the collection, rows can't change under it. */
  disabled?: boolean
  /** A slab added from this row is filed into this folder (the scan's File into). */
  folderUid?: string
  /** The rip battle on, or ended and still shown; none when left out. */
  battle?: RowBattle
  /** The id of the side the row is on in it. */
  battleSide?: string | null
}): React.JSX.Element {
  const choices = useMemo(() => choicesFor(row, language), [row, language])
  const price = priceOf(row)
  const range = versionToPick(row) ? priceRange(row) : null
  const current = printingOf(row)
  const chosen = row.options.find((o) => o.printingId === current)
  const reverse = useReverseLook(row, chosen?.rarity, chosen?.setCode)
  const flag = flagText(row)
  const owned = useOwned(row.cardId, surePrinting(row))
  const where = setLabelFor(row)
  const { key } = row
  const { setPrinting } = actions
  const pick = useMemo(() => (v: string) => setPrinting(key, Number(v)), [key, setPrinting])
  return (
    <li
      className={cn(
        'flex gap-3 rounded-[20px] p-2.5 transition-colors duration-700',
        GLASS,
        (row.flag || row.guess) && 'border-amber-400/45',
        row.slab && 'border-sky-400/45',
        highlighted && 'bg-emerald-400/10',
        flashed && 'scan-reread'
      )}
    >
      <CardArt
        imageId={row.imageId}
        printingId={photoFor(row)}
        size="small"
        alt=""
        className="w-12 shrink-0 self-start"
        reverse={reverse}
      />
      <div className="min-w-0 flex-1 text-[13px] leading-[18px]">
        <p className="truncate text-[15px] font-semibold leading-5">{row.name}</p>
        <p className="truncate text-muted-foreground">
          {where && <span className={cn(row.setCode && 'font-mono text-xs')}>{where}</span>}
          {where && (price != null || range) && ' · '}
          {price != null && (
            <span aria-label={`Price of ${row.name}`} className="text-emerald-400 tabular-nums">
              {formatUsd(price)}
            </span>
          )}
          {range && (
            <span aria-label={`Price range of ${row.name}`} className="tabular-nums">
              {formatUsd(range.low)} – {formatUsd(range.high)}
            </span>
          )}
        </p>
        <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
          <PrintingPicker
            label={pickerLabel(row)}
            value={current === null ? null : String(current)}
            options={choices}
            onPick={pick}
            searchPlaceholder="Search code, rarity or set…"
            disabled={disabled}
            className="h-8 min-w-0 max-w-full justify-start gap-1.5 rounded-full border-white/[0.12] bg-white/[0.08] px-2.5 text-xs shadow-none dark:bg-white/[0.08] dark:hover:bg-white/[0.14]"
            renderTrigger={(picked) => (
              <>
                <StarIcon aria-hidden className="size-3.5 shrink-0 text-white/60" />
                {picked ? (
                  <OptionLabel option={picked} compact />
                ) : (
                  <span className="truncate text-muted-foreground">
                    {`Choose a ${printingNoun(row.game ?? 'ygo')}`}
                  </span>
                )}
                <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 opacity-60" />
              </>
            )}
          />
          <FoilToggle
            row={row}
            onPick={(id) => setPrinting(key, id)}
            disabled={disabled}
            className="shrink-0"
          />
        </div>
        {battle && (
          <div className="mt-1.5 flex min-w-0">
            <BattleCardMenu
              cardName={row.name}
              side={battleSide}
              sides={battle.sides}
              manual={battle.manual}
              onMove={(to) => battle.move(key, key, to)}
              onMoveFrom={(to) => battle.moveFrom(key, key, to)}
            />
          </div>
        )}
        {owned && (
          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <CopyIcon aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{ownedText(owned, scanned, row.game)}</span>
          </p>
        )}
        {flag && (
          <p className="mt-1 flex items-center gap-1 text-xs text-amber-300">
            <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
            {flag}
          </p>
        )}
        {row.slab && (
          <SlabRowActions
            row={row}
            disabled={disabled}
            folderUid={folderUid}
            onAdded={() => actions.takeOne(row.key)}
            onNotSlab={() => actions.setSlab(row.key, false)}
          />
        )}
        {row.error && <p className="mt-1 text-xs text-destructive">{row.error}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end justify-between gap-1">
        <button
          type="button"
          aria-label={`Remove ${row.name}`}
          disabled={disabled}
          onClick={() => actions.remove(row.key)}
          className="-mr-1 -mt-1 flex size-8 items-center justify-center rounded-full text-white/55 hover:bg-white/[0.08] hover:text-white/85 disabled:opacity-40"
        >
          <XIcon aria-hidden className="size-4" />
        </button>
        <div className={cn('flex items-center rounded-full', GLASS)}>
          <button
            type="button"
            aria-label={`One fewer ${row.name}`}
            disabled={disabled}
            onClick={() => actions.setQuantity(row.key, row.quantity - 1)}
            className={STEP}
          >
            <MinusIcon aria-hidden className="size-4" />
          </button>
          <span
            aria-label={`Quantity of ${row.name}`}
            className="w-5 text-center text-sm font-semibold tabular-nums"
          >
            {row.quantity}
          </span>
          <button
            type="button"
            aria-label={`One more ${row.name}`}
            disabled={disabled}
            onClick={() => actions.setQuantity(row.key, row.quantity + 1)}
            className={STEP}
          >
            <PlusIcon aria-hidden className="size-4" />
          </button>
        </div>
      </div>
    </li>
  )
})
