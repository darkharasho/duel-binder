import { useEffect, useMemo, useState } from 'react'
import { englishSetName } from '@shared/setNames'
import { GAMES, printingNoun } from '@shared/games'
import {
  ArrowRightIcon,
  CopyIcon,
  HistoryIcon,
  FolderIcon,
  LanguagesIcon,
  LayersIcon,
  RadioIcon,
  ScanTextIcon,
  SettingsIcon,
  ShieldCheckIcon,
  ShuffleIcon,
  SparklesIcon,
  StarIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon
} from 'lucide-react'
import { CardArt } from '@/components/CardArt'
import { useReverseLook } from '@/components/useReverseLook'
import type { EngineFactory } from '@/features/scan/engine'
import { useScanLanguage, useScanPickers, type PickerProps } from '@/features/scan/pickerOptions'
import { copiesOnList, ownedText, surePrinting, useOwned } from '@/features/scan/owned'
import { choicesFor, flagText, pickerLabel } from '@/features/scan/ScanRowItem'
import { useScanHub } from '@/features/scan/ScanHub'
import { useScanPingSetting } from '@/lib/useScanPing'
import type { PickerOption } from '@/features/scan/SearchPicker'
import type { ScanRow } from '@/features/scan/session'
import { SCAN_PROFILES } from '@shared/scan/profiles'
import { codeModeGame } from '@/features/scan/codeMode'
import { useGame } from '@/lib/game'
import { formatUsd } from '@/lib/format'
import { cn } from '@/lib/utils'
import { FoundBurst } from '@/features/scan/FoundBurst'
import { FoilToggle } from '@/features/scan/FoilToggle'
import { scanStillDownloading } from './copy'
import { PhoneCamera } from './PhoneCamera'
import { useGameDownloading } from './useCatalogStatus'
import { PickerSheet } from './PickerSheet'
import { PrintingSheet } from './PrintingSheet'
import { ReviewSheet } from './ReviewSheet'
import { SessionsSheet } from './SessionsSheet'
import { StreamScreen } from './stream/StreamScreen'
import {
  GLASS,
  listValue,
  photoFor,
  priceOf,
  priceRange,
  printingOf,
  versionToPick
} from '@/features/scan/scanLook'

const CARD = cn('flex min-h-28 shrink-0 gap-3 rounded-3xl p-2.5', GLASS)

/** The newest row of the session, with its printing cycled or the row removed in place. */
function LastScan({ row, burst }: { row: ScanRow; burst: number }): React.JSX.Element {
  const { session, flashed } = useScanHub()
  const owned = useOwned(row.cardId, surePrinting(row))
  const scanned = copiesOnList(session.rows, row)
  const language = useScanLanguage()
  const choices = useMemo(() => choicesFor(row, language), [row, language])
  // A Pokémon version still to pick has no printing to show yet, only its card's price range.
  const current = printingOf(row)
  const at = choices.findIndex((c) => c.key === String(current))
  const printing = row.options.find((o) => o.printingId === current)
  const reverse = useReverseLook(row, printing?.rarity, printing?.setCode)
  const price = priceOf(row)
  const range = versionToPick(row) ? priceRange(row) : null
  const flag = flagText(row)
  const sub = [row.setCode, printing?.setName && englishSetName(printing.setName)]
    .filter(Boolean)
    .join(' · ')

  const cycle = (): void => {
    const next = choices[(at + 1) % choices.length]
    session.setPrinting(row.key, Number(next.key))
  }

  const details = (
    <>
      <CardArt
        imageId={row.imageId}
        printingId={photoFor(row)}
        size="small"
        alt=""
        reverse={reverse}
        className={cn(
          'w-14 shrink-0 self-start',
          burst > 0 && 'motion-safe:animate-[scan-drop_500ms_ease-in_both]'
        )}
      />
      <div className="min-w-0 flex-1 text-left text-[13px] leading-[18px]">
        <p className="truncate text-base font-semibold leading-5">{row.name}</p>
        {sub && <p className="truncate text-muted-foreground">{sub}</p>}
        {price != null && (
          <p aria-label={`Price of ${row.name}`} className="text-emerald-400 tabular-nums">
            {formatUsd(price)}
          </p>
        )}
        {range && (
          <p aria-label={`Price range of ${row.name}`} className="tabular-nums text-white/75">
            {formatUsd(range.low)} – {formatUsd(range.high)}
          </p>
        )}
        {row.rarity && !versionToPick(row) && (
          <p className="mt-0.5 flex items-center gap-1 text-white/75">
            <StarIcon aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{row.rarity}</span>
          </p>
        )}
        <p className="flex items-center gap-1 text-white/75">
          <CopyIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">
            {owned === null ? `×${scanned} this scan` : ownedText(owned, scanned, row.game)}
          </span>
        </p>
        {flag && <p className="text-amber-300">{flag}</p>}
      </div>
    </>
  )

  return (
    <section
      aria-label="Last scan"
      // Keyed by the burst, so each new scan replays the bump and the art dropping in.
      key={burst}
      className={cn(
        CARD,
        burst > 0 && 'motion-safe:animate-[scan-bump_450ms_350ms_both]',
        row.key === flashed && 'scan-reread'
      )}
    >
      {/* With several printings, a tap on the card lists them all to pick from (the cycle
          button's one at a time is slow for a card with dozens). */}
      {choices.length > 1 ? (
        <PrintingSheet
          label={pickerLabel(row)}
          title={printingNoun(row.game ?? 'ygo') === 'version' ? 'Version' : 'Printing'}
          value={current === null ? null : String(current)}
          options={choices}
          onPick={(v) => session.setPrinting(row.key, Number(v))}
          searchPlaceholder="Search code, rarity or set"
          disabled={session.committing}
          className="-m-1 min-w-0 flex-1 items-start gap-3 rounded-2xl p-1 active:bg-white/[0.06]"
        >
          {details}
        </PrintingSheet>
      ) : (
        <div className="flex min-w-0 flex-1 gap-3">{details}</div>
      )}
      <div className="flex shrink-0 items-center">
        <FoilToggle
          row={row}
          onPick={(id) => session.setPrinting(row.key, id)}
          disabled={session.committing}
          className="mr-1 h-9"
        />
        {choices.length > 1 && (
          <button
            type="button"
            aria-label={`Next ${printingNoun(row.game ?? 'ygo')} of ${row.name}`}
            disabled={session.committing}
            onClick={cycle}
            className="flex h-12 w-11 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] text-white/75 active:bg-white/[0.08] disabled:opacity-50"
          >
            <ShuffleIcon aria-hidden className="size-5" />
            <span className="tabular-nums">
              {at < 0 ? '–' : at + 1}/{choices.length}
            </span>
          </button>
        )}
        <button
          type="button"
          aria-label={`Remove ${row.name}`}
          disabled={session.committing}
          onClick={() => session.remove(row.key)}
          className="flex h-12 w-11 items-center justify-center rounded-xl text-white/75 active:bg-white/[0.08] disabled:opacity-50"
        >
          <XIcon aria-hidden className="size-5" />
        </button>
      </div>
    </section>
  )
}

/** A picker as a pill: its icon, its name, and what it's set to; it opens a picker sheet. */
function Chip({
  label,
  name,
  title,
  icon: Icon,
  picker,
  shown,
  searchPlaceholder
}: {
  label: string
  name: string
  title: string
  icon: typeof StarIcon
  picker: PickerProps
  shown: (picked: PickerOption | undefined) => string
  searchPlaceholder: string
}): React.JSX.Element {
  const picked = picker.options.find((o) => o.key === picker.value)
  return (
    <PickerSheet
      label={label}
      title={title}
      value={picker.value}
      options={picker.options}
      onPick={picker.onPick}
      searchPlaceholder={searchPlaceholder}
      className={cn(
        'h-[38px] max-w-[60vw] shrink-0 gap-1.5 rounded-full px-3.5 text-sm font-medium active:bg-white/[0.12]',
        GLASS
      )}
    >
      <Icon aria-hidden className="size-4 shrink-0 text-white/55" />
      <span className="sr-only">{name} </span>
      <span className="truncate">{shown(picked)}</span>
    </PickerSheet>
  )
}

const CODE_MODE_KEY = 'scan.codeMode'

/** Whether the phone scanner reads set codes only (Code mode), kept on this device. */
function useCodeModeSetting(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => localStorage.getItem(CODE_MODE_KEY) === '1')
  const set = (next: boolean): void => {
    setOn(next)
    localStorage.setItem(CODE_MODE_KEY, next ? '1' : '0')
  }
  return [on, set]
}

const ROUND = 'flex size-11 items-center justify-center rounded-full backdrop-blur-md'

/**
 * The phone's scanner, full screen over the camera's own blurred picture: the camera on top, the
 * last card scanned under it, the language, set and rarity chips, and the session's count and
 * value with a button to the full list. The × goes back to the page it was opened from; the speaker
 * turns the found-card ping on or off; the gear opens Settings; Stream swaps it for Stream mode. The
 * clock shows past scans over the camera, and Sessions leaves for their page.
 */
export function ScannerScreen({
  engineFactory,
  onClose,
  onOpenSettings,
  onOpenSessions
}: {
  engineFactory?: EngineFactory
  onClose: () => void
  onOpenSettings: () => void
  onOpenSessions: () => void
}): React.JSX.Element {
  const { session, settings, setSettings } = useScanHub()
  const allSlabs = settings.assumeSlab === true
  const pickers = useScanPickers()
  // A game priced by version rather than Yu-Gi-Oh!'s rarities has no rarity for new scans.
  const { game } = useGame()
  const rarities = SCAN_PROFILES[game]?.rarityLook ?? false
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [streaming, setStreaming] = useState(false)
  const [pingOn, setPingOn] = useScanPingSetting()
  const [codeOn, setCodeOn] = useCodeModeSetting()
  const codeMode = codeOn && codeModeGame(game)
  const downloading = useGameDownloading(game)

  const last = session.rows.reduce<ScanRow | null>(
    (a, r) => (a === null || r.addedAt > a.addedAt ? r : a),
    null
  )
  const { value, priced, unpriced } = listValue(session.rows)
  const total = session.total

  // A new scan is the newest row's time moving on (a repeat scan moves it too); removing a row
  // or changing a printing doesn't. Counted while rendering, so the first one shows at once.
  const stamp = last?.addedAt ?? 0
  const [seen, setSeen] = useState(stamp)
  const [burst, setBurst] = useState(0)
  if (stamp !== seen) {
    setSeen(stamp)
    // A stream shows its own pulls; coming back from one replays none of them here.
    if (stamp > seen && !streaming) setBurst(burst + 1)
  }
  useEffect(() => {
    // A short buzz where the phone allows it (Android; iPhone browsers have no vibration).
    if (burst > 0) navigator.vibrate?.(30)
  }, [burst])

  // In place of the scanner, so its camera closes and only the stream's is open.
  if (streaming)
    return (
      <StreamScreen
        engineFactory={engineFactory}
        onExit={() => {
          setStreaming(false)
          setBurst(0)
        }}
      />
    )

  return (
    <div className="relative isolate flex h-full min-h-0 w-full flex-col overflow-hidden pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <PhoneCamera engineFactory={engineFactory} codeMode={codeMode} className="px-6 pt-3">
        <button
          type="button"
          aria-label="Close scanner"
          onClick={onClose}
          className={cn(ROUND, 'absolute left-2 top-2 bg-black/45 text-white')}
        >
          <XIcon aria-hidden className="size-5" />
        </button>
        <button
          type="button"
          aria-label="Stream"
          onClick={() => setStreaming(true)}
          className={cn(ROUND, 'absolute left-14 top-2 bg-black/45 text-white')}
        >
          <RadioIcon aria-hidden className="size-5" />
        </button>
        <button
          type="button"
          aria-label="Past scans"
          onClick={() => setSessionsOpen(true)}
          className={cn(ROUND, 'absolute left-[6.5rem] top-2 bg-black/45 text-white')}
        >
          <HistoryIcon aria-hidden className="size-5" />
        </button>
        <button
          type="button"
          aria-label="Sound when a card is found"
          aria-pressed={pingOn}
          onClick={() => setPingOn(!pingOn)}
          className={cn(ROUND, 'absolute right-14 top-2 bg-black/45 text-white')}
        >
          {pingOn ? (
            <Volume2Icon aria-hidden className="size-5" />
          ) : (
            <VolumeXIcon aria-hidden className="size-5" />
          )}
        </button>
        <button
          type="button"
          aria-label="Settings"
          onClick={onOpenSettings}
          className={cn(ROUND, 'absolute right-2 top-2 bg-black/45 text-white')}
        >
          <SettingsIcon aria-hidden className="size-5" />
        </button>
        {downloading && (
          <p
            role="status"
            className="absolute inset-x-3 top-14 rounded-xl bg-black/60 px-3 py-2 text-center text-sm text-white backdrop-blur-md"
          >
            {scanStillDownloading(GAMES[game].name)}
          </p>
        )}
        {burst > 0 && last && <FoundBurst key={burst} name={last.name} price={priceOf(last)} />}
      </PhoneCamera>
      <div className="shrink-0 px-3.5 pt-3">
        {last ? (
          <LastScan row={last} burst={burst} />
        ) : (
          <section
            aria-label="Last scan"
            className={cn(CARD, 'items-center justify-center text-sm text-muted-foreground')}
          >
            Scanned cards show up here
          </section>
        )}
      </div>
      <div className="flex min-w-0 shrink-0 gap-2 overflow-x-auto px-3.5 pt-2.5 [scrollbar-width:none]">
        {codeModeGame(game) && (
          <button
            type="button"
            aria-label="Code mode"
            aria-pressed={codeMode}
            onClick={() => setCodeOn(!codeOn)}
            className={cn(
              'flex h-[38px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium',
              codeMode
                ? 'bg-white text-black active:bg-white/80'
                : cn(GLASS, 'active:bg-white/[0.12]')
            )}
          >
            <ScanTextIcon
              aria-hidden
              className={cn('size-4 shrink-0', !codeMode && 'text-white/55')}
            />
            Code
          </button>
        )}
        <button
          type="button"
          aria-label="All slabs"
          aria-pressed={allSlabs}
          onClick={() => setSettings({ assumeSlab: !allSlabs })}
          className={cn(
            'flex h-[38px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium',
            allSlabs
              ? 'bg-white text-black active:bg-white/80'
              : cn(GLASS, 'active:bg-white/[0.12]')
          )}
        >
          <ShieldCheckIcon
            aria-hidden
            className={cn('size-4 shrink-0', !allSlabs && 'text-white/55')}
          />
          Slabs
        </button>
        <Chip
          label="Language"
          name="Language"
          title="Language"
          icon={LanguagesIcon}
          picker={pickers.language}
          shown={(p) => (!p || p.key === 'all' ? 'All' : p.label)}
          searchPlaceholder="Search languages"
        />
        <Chip
          label="Set"
          name="Set"
          title="Sets"
          icon={LayersIcon}
          picker={pickers.set}
          shown={(p) => (pickers.set.value === 'any' || !p ? 'Any set' : p.label)}
          searchPlaceholder="Search sets"
        />
        <Chip
          label="File into"
          name="File into"
          title="File into"
          icon={FolderIcon}
          picker={pickers.folder}
          shown={(p) => p?.label ?? 'Unfiled'}
          searchPlaceholder="Search folders"
        />
        {game === 'mtg' && (
          <Chip
            label="Finish"
            name="Finish"
            title="Finish"
            icon={SparklesIcon}
            picker={pickers.finish}
            shown={(p) => (!p || p.key === 'auto' ? 'Auto finish' : p.label)}
            searchPlaceholder="Search finishes"
          />
        )}
        {rarities && (
          <Chip
            label="New scans as"
            name="Rarity"
            title="New scans as"
            icon={StarIcon}
            picker={pickers.rarity}
            shown={(p) => (!p || p.key === 'auto' ? 'Auto rarity' : p.label)}
            searchPlaceholder="Search rarities"
          />
        )}
      </div>
      <div className="flex shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))] items-center justify-between px-4 pt-3">
        <div>
          <p className="text-[11px] uppercase tracking-wide text-muted-foreground tabular-nums">
            {total} {total === 1 ? 'card' : 'cards'}
          </p>
          {priced > 0 && (
            <p
              aria-label="Value of this scan"
              className="text-[21px] font-bold leading-7 tabular-nums"
            >
              {formatUsd(value)}
            </p>
          )}
          {priced > 0 && unpriced > 0 && (
            <p className="text-[11px] text-muted-foreground tabular-nums">
              {unpriced} with no price
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            onClick={onOpenSessions}
            className={cn(
              'flex h-11 items-center rounded-full px-4 text-sm font-medium active:bg-white/[0.12]',
              GLASS
            )}
          >
            Sessions
          </button>
          <button
            type="button"
            aria-label={`Review ${total} scanned`}
            aria-expanded={reviewing}
            onClick={() => setReviewing(true)}
            className="flex size-[50px] items-center justify-center rounded-full bg-white text-black shadow-lg active:bg-white/80"
          >
            <ArrowRightIcon aria-hidden className="size-5" />
          </button>
        </div>
      </div>
      {reviewing && <ReviewSheet onClose={() => setReviewing(false)} />}
      {sessionsOpen && <SessionsSheet game={game} onClose={() => setSessionsOpen(false)} />}
    </div>
  )
}
