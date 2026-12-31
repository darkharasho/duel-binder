import { Fragment, useState } from 'react'
import { printingReverseLook } from '@shared/reverseHolo'
import { useQuery } from '@tanstack/react-query'
import type { Language } from '@shared/languages'
import type { GradedCopy } from '@shared/graded'
import type { CardSearchResult } from '@shared/types'
import { CardDetails } from '@/components/CardDetails'
import { CopyNameButton } from '@/components/CopyNameButton'
import { CardDrawer } from '@/components/CardDrawer'
import { PanelCardArt } from '@/components/PanelCardArt'
import type { PanelNav } from '@/components/panelNav'
import { BuyLinks } from '@/components/BuyLinks'
import { PanelPrice, SlabPanelPrice } from '@/components/PanelPrice'
import { scanFor } from '@/components/scanFor'
import { Button } from '@/components/ui/button'
import { LoadingState } from '@/components/ui/loading'
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { EntryEditor } from '@/features/collection/EntryEditor'
import { CardFolders } from '@/features/folders/CardFolders'
import { FriendCopies } from '@/features/friends/FriendCopies'
import { FriendWants } from '@/features/friends/FriendWants'
import { GradedCopies } from '@/features/graded/GradedCopies'
import { SlabArt } from '@/features/graded/SlabArt'
import { api, queryKeys } from '@/lib/api'
import { useGame } from '@/lib/game'
import { useCardLayout } from '@/lib/phoneFrame'
import { rarityColor, rarityTextColor } from '@/lib/rarityColors'
import { cardTypeRows, type CardTypeRow } from './cardTypes'
import { CardTypeList } from './CardTypeList'

/** What a page already knows of a card, shown until the card's details load. */
export interface CardPanelSeed {
  name: string
  type: string
  imageId: number
  /** The card's cheapest price. */
  price: number | null
  defaultPrintingId: number | null
}

interface CardPanelProps {
  cardId: number
  /** The entry the panel opened on, when the page selected one. */
  entryId?: number
  /** The folder in view on the page behind: entry edits file into / take from it. */
  folder?: string
  /** The printing to show when there's no entry to; else the seed's default one. */
  printingId?: number | null
  seed?: CardPanelSeed
  /** Tells the page which entry is selected, for those that track it. */
  onSelectEntry?: (entryId: number) => void
  onClose: () => void
  /** Opens the full Add Card dialog (printing, quantity); hidden when omitted. */
  onMoreOptions?: (card: CardSearchResult, printingId: number) => void
  /** A line over the price, e.g. the card's set and number. */
  caption?: string
  /** The set the panel was opened from; its printings are listed first. */
  preferSet?: { setName: string; language: Language }
  /** Lists only preferSet's printings. */
  onlySet?: boolean
  nav?: PanelNav
  /** A graded copy the panel was opened on: drawn in its case and priced by its grade while its printing is shown. */
  slab?: GradedCopy
}

const NONE_OWNED: ReadonlySet<number> = new Set()

/** The row the user picked, for the card and page entry they picked it on. */
interface Pick {
  cardId: number
  openedOn: number | undefined
  entryId: number | null
  printingId: number | null
}

/**
 * A card's side panel, owned or not: its art, the headline price of the selected row, and the list
 * of every type of the card. Selecting a row only changes what's shown: edits go to the selected
 * row's own entry. Rendered inside a CardSheet.
 */
export function CardPanel({
  cardId,
  entryId,
  folder,
  printingId,
  seed,
  onSelectEntry,
  onClose,
  onMoreOptions,
  caption,
  preferSet,
  onlySet,
  nav,
  slab
}: CardPanelProps): React.JSX.Element {
  const { def, game } = useGame()
  const detail = useQuery({
    queryKey: queryKeys.card(cardId),
    queryFn: () => api.cards.get(cardId)
  })
  const copies = useQuery({
    queryKey: queryKeys.forCard(cardId),
    queryFn: () => api.collection.forCard(cardId)
  })
  // Rows keep their order while the panel is open, so an add can't move one from under the cursor.
  const [ownedAtOpen, setOwnedAtOpen] = useState<{ cardId: number; ids: Set<number> } | null>(null)
  if (copies.data && ownedAtOpen?.cardId !== cardId)
    setOwnedAtOpen({ cardId, ids: new Set(copies.data.map((c) => c.printing.id)) })
  const openOwned = ownedAtOpen?.cardId === cardId ? ownedAtOpen.ids : NONE_OWNED
  // The printing the page opened the panel on, when it named one.
  const opened = printingId ?? seed?.defaultPrintingId
  const rows = cardTypeRows({
    printings: detail.data?.printings ?? [],
    copies: copies.data ?? [],
    originalImageId: detail.data?.images[0]?.imageId,
    ownedAtOpen: openOwned,
    preferSet,
    onlySet,
    openedPrintingId: opened
  })

  const [pick, setPick] = useState<Pick | null>(null)
  const want =
    pick?.cardId === cardId && pick.openedOn === entryId
      ? pick
      : { entryId: entryId ?? null, printingId: printingId ?? seed?.defaultPrintingId ?? null }
  // When the selected entry goes (its last copy removed on its row), stay on its printing.
  const [lastShown, setLastShown] = useState<{ cardId: number; printingId: number } | null>(null)
  const selected =
    rows.find((r) => r.entry !== undefined && r.entry.id === want.entryId) ??
    rows.find((r) => r.printing.id === want.printingId) ??
    rows.find((r) => lastShown?.cardId === cardId && r.printing.id === lastShown.printingId)
  if (selected && (lastShown?.cardId !== cardId || lastShown.printingId !== selected.printing.id))
    setLastShown({ cardId, printingId: selected.printing.id })

  const selectRow = (row: CardTypeRow): void => {
    setPick({
      cardId,
      openedOn: entryId,
      entryId: row.entry?.id ?? null,
      printingId: row.printing.id
    })
    if (row.entry) onSelectEntry?.(row.entry.id)
  }
  /** An edit moved the selection to another entry (it merged into that one). */
  const selectEntry = (id: number): void => {
    setPick({ cardId, openedOn: entryId, entryId: id, printingId: null })
    onSelectEntry?.(id)
  }

  const entry = selected?.entry
  const shown = selected?.printing
  const frontArt = entry
    ? { imageId: entry.imageId, printingId: scanFor(entry) }
    : shown
      ? {
          // A One Piece version shows its own art (an Alternate Art is a different picture).
          imageId: shown.artImageId ?? (seed?.imageId || detail.data?.images[0]?.imageId),
          printingId: shown.id
        }
      : seed
        ? {
            imageId: seed.imageId || detail.data?.images[0]?.imageId,
            printingId: seed.defaultPrintingId
          }
        : undefined
  // A two-faced Magic card's art flips to its back. Showing another card, row or art turns it back
  // to the front, and so does coming back to this one.
  const backImageId = detail.data?.images.find((i) => i.imageId === frontArt?.imageId)?.backImageId
  const flipKey = `${cardId}:${selected?.key ?? ''}:${frontArt?.imageId ?? ''}`
  const [flip, setFlip] = useState({ key: flipKey, back: false })
  if (flip.key !== flipKey) setFlip({ key: flipKey, back: false })
  const flipped = backImageId !== undefined && flip.key === flipKey && flip.back
  const art = flipped ? { imageId: backImageId, printingId: null } : frontArt
  // Keep the last art up while a stepped-to card loads, so the floated card stays put.
  const [lastArt, setLastArt] = useState(art)
  if (
    art?.imageId !== undefined &&
    (art.imageId !== lastArt?.imageId || art.printingId !== lastArt?.printingId)
  )
    setLastArt(art)
  const panelArt = art?.imageId !== undefined ? art : lastArt

  const info = detail.data?.card ?? entry?.card ?? rows[0]?.entry?.card
  const name = seed?.name ?? info?.name
  const typeLine = info
    ? [info.type, info.attribute, info.race].filter(Boolean).join(' · ')
    : (seed?.type ?? '')
  // Price the row shown; rarities of one card can differ by orders of magnitude. The card's
  // cheapest price stands in on Yu-Gi-Oh! only: Pokémon prices never cross a language.
  const fallback = def.id === 'ygo' ? (seed?.price ?? null) : null
  const price = shown?.setPrice ?? fallback
  const priceLabel =
    shown?.setPrice != null
      ? shown.setRarity
      : fallback !== null
        ? 'cheapest printing'
        : shown?.setRarity

  // The slab the panel opened on, while its printing is the one shown: drawn in its case and
  // priced by its grader and grade.
  const slabShown = slab && (shown?.id ?? opened) === slab.printing.id ? slab : undefined

  // The caption names the set the panel opened from, which a row of another set isn't in.
  const inPreferredSet =
    !shown ||
    !preferSet ||
    (shown.setName === preferSet.setName && shown.language === preferSet.language)

  const pokemonVersion = def.id === 'pkm' ? shown?.setRarity : undefined

  const moreFor = shown?.id ?? seed?.defaultPrintingId ?? rows[0]?.printing.id
  // Until the card and its copies arrive, a spinner rather than "You have none yet". The list also
  // waits for the copies, as they decide whether it opens on them or on every printing.
  const loadingRows = copies.isPending || (rows.length === 0 && detail.isPending)
  const list = loadingRows ? (
    <LoadingState label="Loading printings…" className="py-8" />
  ) : (
    <CardTypeList
      key={cardId}
      cardId={cardId}
      cardName={name ?? ''}
      cardType={detail.data?.card.type}
      rows={rows}
      copies={copies.data}
      selectedKey={selected?.key}
      onSelect={selectRow}
      originalImageId={detail.data?.images[0]?.imageId}
      ownedAtOpen={openOwned}
      // On every printing when nothing is owned, or when the page opened a printing the user
      // doesn't own (a wish, a binder slot): that printing's heart and +/− are what they came for.
      startExpanded={
        !(copies.data ?? []).length ||
        (entryId === undefined &&
          opened != null &&
          !(copies.data ?? []).some((c) => c.printing.id === opened))
      }
      // A set's list is short, so it needs no gate.
      alwaysExpanded={!!onlySet}
      preferSet={preferSet}
    />
  )
  // The phone's full-screen sheet is long, so its list comes before the card text. The key keeps
  // the list, and what's typed in it, as folding or turning moves it.
  const compact = useCardLayout() !== 'beside'
  const keyedList = <Fragment key="list">{list}</Fragment>

  return (
    <CardDrawer
      header={
        <SheetHeader>
          <div className="flex items-center gap-1">
            <SheetTitle>{name ?? 'Card'}</SheetTitle>
            {name && <CopyNameButton name={name} />}
          </div>
          <SheetDescription>{typeLine}</SheetDescription>
        </SheetHeader>
      }
      art={
        panelArt?.imageId !== undefined && (
          <PanelCardArt
            imageId={panelArt.imageId}
            slab={slabShown && <SlabArt slab={slabShown} size="full" />}
            printingId={panelArt.printingId}
            alt={name ?? ''}
            nav={nav}
            reverse={printingReverseLook(shown, info)}
            flip={
              backImageId !== undefined && panelArt === art
                ? { back: flipped, onFlip: () => setFlip({ key: flipKey, back: !flipped }) }
                : undefined
            }
          />
        )
      }
    >
      <div className="space-y-1">
        {/* Pokémon versions share their art, so nothing else shows which one is selected. */}
        {pokemonVersion && (
          <p
            data-testid="selected-version"
            className="mb-2 w-fit rounded-full px-3 py-1 text-sm font-semibold"
            style={{
              backgroundColor: rarityColor(pokemonVersion, 'pkm'),
              color: rarityTextColor(pokemonVersion, 'pkm')
            }}
          >
            {pokemonVersion}
          </p>
        )}
        {caption && inPreferredSet && (
          <p className="font-mono text-[13px] text-muted-foreground">{caption}</p>
        )}
        {slabShown ? (
          <SlabPanelPrice slab={slabShown} />
        ) : (
          <PanelPrice entry={entry} price={price} label={priceLabel} plain={!!pokemonVersion} />
        )}
        {name && <BuyLinks card={{ id: cardId, name }} printing={shown} />}
      </div>

      {compact && keyedList}
      <CardDetails card={info} printing={shown} />
      {!compact && keyedList}

      {entry && (
        <EntryEditor
          key={entry.id}
          entry={entry}
          folder={folder}
          printings={detail.data?.printings ?? []}
          onSelectEntry={selectEntry}
          onClose={onClose}
        />
      )}

      <CardFolders cardId={cardId} game={game} />

      {name && (
        <GradedCopies
          cardId={cardId}
          cardName={name}
          printings={detail.data?.printings ?? []}
          printingId={shown?.id ?? moreFor ?? undefined}
        />
      )}

      {onMoreOptions && moreFor !== undefined && moreFor !== null && name && (
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            onMoreOptions(
              {
                id: cardId,
                name,
                type: info?.type ?? seed?.type ?? '',
                defaultImageId: panelArt?.imageId ?? 0,
                matchedSetCode: null
              },
              moreFor
            )
          }
        >
          More options…
        </Button>
      )}

      <FriendCopies cardId={cardId} />
      <FriendWants cardId={cardId} owned={(copies.data?.length ?? 0) > 0} />
    </CardDrawer>
  )
}
