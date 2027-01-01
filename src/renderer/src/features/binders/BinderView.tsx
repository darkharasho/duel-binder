import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { PencilIcon } from 'lucide-react'
import type { BinderCard, BinderDetail } from '@shared/types'
import { normalizeRules, type BinderRule } from '@shared/binders'
import { useArtWash } from '@/components/artWashContext'
import { CardSheet } from '@/components/CardSheet'
import { GamePill } from '@/components/GameSwitch'
import { PageHeader } from '@/components/PageHeader'
import { binderScanFor } from '@/components/scanFor'
import { UnderlineTabs } from '@/components/UnderlineTabs'
import { Button } from '@/components/ui/button'
import { SetProgress } from '@/features/sets/SetProgress'
import { CardPanel } from '@/features/card/CardPanel'
import { SortControl } from '@/components/SortControl'
import { api, queryKeys } from '@/lib/api'
import { formatUsd } from '@/lib/format'
import { useGame } from '@/lib/game'
import { useRailFrame } from '@/lib/phoneFrame'
import { cn } from '@/lib/utils'
import { isPhone, isWeb } from '@/lib/platform'
import { BinderGrid } from './BinderGrid'
import { BinderPlaceholdersButton } from './BinderPlaceholders'
import { GOAL_LABEL, binderProgress, languagesLabel } from './binderProgress'
import {
  binderOrder,
  binderSorts,
  saveBinderOrder,
  sortBinderCards,
  type BinderOrder
} from './binderSort'

type View = 'all' | 'owned' | 'missing'
const VIEWS = [
  { value: 'all', label: 'All' },
  { value: 'owned', label: 'Owned' },
  { value: 'missing', label: 'Missing' }
] as const

const ruleText = (r: BinderRule): { label: string; value: string } =>
  r.field === 'name'
    ? { label: 'Name', value: r.op === 'is' ? r.value : `contains ${r.value}` }
    : {
        label: r.field.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
        value: r.values.join(', ')
      }

function Chip({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <span className="rounded-full bg-popover px-3 py-1 text-xs">
      <span className="text-muted-foreground">{label}</span> {children}
    </span>
  )
}

interface Props {
  detail: BinderDetail
  /** Someone else's binder: no edit or remove controls. */
  readOnly?: boolean
  onEdit?: () => void
  onRemove?: (card: BinderCard) => void
  /** A back button, at the start of the name's line. */
  back?: React.ReactNode
  /** The name's line is the page's pinned title bar (the page has no header of its own). */
  titleBar?: boolean
}

/** One binder: its rule, goal and progress, and a grid of its slots. */
export function BinderView({
  detail,
  readOnly,
  onEdit,
  onRemove,
  back,
  titleBar
}: Props): React.JSX.Element {
  const [view, setView] = useState<View>('all')
  const [open, setOpen] = useState<BinderCard | null>(null)
  const { game } = useGame()
  const qc = useQueryClient()
  // The order just chosen here, until the saved binder comes back with it.
  const [chosen, setChosen] = useState<{ uid: string; order: BinderOrder } | null>(null)
  const current = chosen?.uid === detail.uid ? chosen.order : binderOrder(detail.uid, detail.rules)
  const sorts = binderSorts()
  const chooseOrder = (o: BinderOrder): void => {
    setChosen({ uid: detail.uid, order: o })
    // Saved on the binder, so every device and friend sees the same order. A friend's binder, or
    // one this app can't save, remembers it on this device only.
    if (readOnly || !detail.editable) {
      saveBinderOrder(detail.uid, o)
      return
    }
    void api.binders
      .save({
        uid: detail.uid,
        name: detail.name,
        rules: normalizeRules({ ...detail.rules, order: o }),
        goal: detail.goal,
        languages: detail.languages,
        friendsVisible: detail.friendsVisible
      })
      .then(() => qc.invalidateQueries({ queryKey: queryKeys.binders }))
      .then(() => setChosen(null))
      .catch(() => saveBinderOrder(detail.uid, o))
  }
  // A friend's binder sits under their header, which has the pill.
  const rail = useRailFrame() && titleBar
  const progress = binderProgress(detail)
  const hasGoal = detail.goal !== 'none'
  const sorted = useMemo(
    () => sortBinderCards(detail.cards, current, game),
    [detail.cards, current, game]
  )
  const shown = useMemo(
    () =>
      sorted.filter((c) =>
        view === 'owned' ? c.owned > 0 : view === 'missing' ? c.owned === 0 : true
      ),
    [sorted, view]
  )
  // Slots with no art (imageId 0) can't wash the page.
  const washCards = useMemo(
    () =>
      detail.cards.flatMap((c) =>
        c.imageId > 0 ? [{ imageId: c.imageId, frameType: c.card.frameType }] : []
      ),
    [detail.cards]
  )
  useArtWash(washCards)
  const summary = [
    hasGoal && progress.total === 0
      ? 'Nothing to track yet'
      : hasGoal
        ? `${progress.owned} of ${progress.total} · ${detail.missingSlots} missing`
        : `${detail.cards.length} ${detail.cards.length === 1 ? 'card' : 'cards'}`,
    ...(hasGoal && detail.missingSlots > 0 && !detail.tooBroad
      ? [`est. value to finish ${formatUsd(detail.valueToFinish)}`]
      : [])
  ].join(' · ')

  const chips = (
    <>
      {detail.rules.match === 'any' && detail.rules.rules.length > 1 && (
        <Chip label="Matches">any rule</Chip>
      )}
      {detail.rules.rules.map((r, i) => {
        const t = ruleText(r)
        return (
          <Chip key={i} label={t.label}>
            {t.value}
          </Chip>
        )
      })}
      {detail.editable && (
        <>
          <Chip label="Goal">{GOAL_LABEL[detail.goal]}</Chip>
          <Chip label="Languages">{languagesLabel(detail.languages)}</Chip>
        </>
      )}
      {!readOnly && <Chip label="Friends">{detail.friendsVisible ? 'can see' : 'cannot see'}</Chip>}
    </>
  )

  // The first of two lines above the binder: name and rules; progress and the Show tabs follow.
  const nameLine = (
    <div data-pin className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {back}
      <h2
        className={cn(
          'min-w-0 truncate text-xl font-semibold',
          // In the rail frame the name has a line to itself, over Binders and the game.
          rail ? 'order-first basis-full' : 'max-w-[40%] shrink-0 page-sm:max-w-[75%]'
        )}
      >
        {detail.name}
      </h2>
      {rail && <GamePill />}
      {/* In a narrow page the rules go on their own line under the name. The phone app's page stays
          narrow beside its sidebar, where they would stack up in what's left of the row. */}
      <div
        className={cn(
          'order-last flex w-full flex-wrap gap-2',
          isPhone()
            ? 'page-lg:order-none page-lg:w-auto page-lg:min-w-0 page-lg:flex-1'
            : 'not-page-sm:order-none not-page-sm:w-auto not-page-sm:min-w-0 not-page-sm:flex-1'
        )}
      >
        {chips}
      </div>
      {!readOnly &&
        (detail.editable ? (
          onEdit && (
            <Button variant="secondary" size="sm" className="ml-auto shrink-0" onClick={onEdit}>
              <PencilIcon className="size-3.5" />
              Edit
            </Button>
          )
        ) : (
          <p className="ml-auto shrink-0 text-sm text-muted-foreground">
            Update the app to edit this binder.
          </p>
        ))}
    </div>
  )

  return (
    <div className="space-y-3">
      {titleBar ? <PageHeader pill={false}>{nameLine}</PageHeader> : nameLine}
      {detail.tooBroad ? (
        <p className="text-sm text-muted-foreground">
          This rule matches too many cards to track.
          {!readOnly && ' Edit it to narrow it down.'}
        </p>
      ) : (
        <>
          {/* Progress and the Show tabs share a row, so the binder below gets the height. */}
          <div className="@container flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              {hasGoal && progress.total > 0 && (
                <SetProgress progress={progress} className="w-40 shrink-0" />
              )}
              <p className="text-sm text-muted-foreground tabular-nums">
                {summary}
                {hasGoal && detail.unpricedMissing > 0 && (
                  <span className="text-xs">
                    {' · '}
                    <span>
                      {detail.unpricedMissing}{' '}
                      {detail.unpricedMissing === 1 ? 'card has' : 'cards have'} no price
                    </span>
                  </span>
                )}
              </p>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-3">
              {hasGoal && (
                <UnderlineTabs
                  label="Show"
                  value={view}
                  options={VIEWS}
                  onChange={setView}
                  className="-mb-2"
                />
              )}
              {detail.cards.length > 1 && (
                <SortControl
                  options={sorts}
                  value={current.by}
                  dir={current.dir}
                  onChange={(by, dir) => chooseOrder({ by, dir })}
                />
              )}
              {!readOnly && !isWeb() && detail.cards.length > 0 && (
                <BinderPlaceholdersButton detail={detail} cards={sorted} />
              )}
            </div>
          </div>
          {detail.cards.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing in this binder yet.
              {!readOnly && ' Open a card to add it.'}
            </p>
          ) : (
            <BinderGrid
              // A new filter or order starts again from the first page.
              resetKey={`${view}:${current.by}:${current.dir}`}
              uid={detail.uid}
              cards={shown}
              onOpen={setOpen}
              onRemove={onRemove}
              readOnly={readOnly}
              markComplete={hasGoal}
            />
          )}
        </>
      )}
      {open && (
        <CardSheet onClose={() => setOpen(null)}>
          <CardPanel
            cardId={open.card.id}
            printingId={binderScanFor(open)}
            seed={{
              name: open.card.name,
              type: open.card.type,
              imageId: open.imageId,
              price: open.price,
              defaultPrintingId: binderScanFor(open)
            }}
            onClose={() => setOpen(null)}
          />
        </CardSheet>
      )}
    </div>
  )
}
