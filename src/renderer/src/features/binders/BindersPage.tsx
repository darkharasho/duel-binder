import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CardGridSkeleton, LoadingState } from '@/components/ui/loading'
import { toast } from 'sonner'
import { ChevronLeftIcon } from 'lucide-react'
import type { BinderCard, BinderDetail, BinderSummary } from '@shared/types'
import { reverseLook } from '@shared/reverseHolo'
import { CardArt } from '@/components/CardArt'
import { useArtWash } from '@/components/artWashContext'
import { PageHeader, PageTitle } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { SetProgress } from '@/features/sets/SetProgress'
import { api, queryKeys } from '@/lib/api'
import { useBackHandler, useOpenInPage } from '@/lib/backStack'
import { cn } from '@/lib/utils'
import { EmptyHero } from '@/components/EmptyHero'
import { BINDER_COLOURS, binderStyle } from './binderColour'
import { BinderForm } from './BinderForm'
import './binderLook.css'
import { BinderView } from './BinderView'
import { GOAL_LABEL, binderProgress, languagesLabel } from './binderProgress'

/** The list's layout: binders stood side by side like a shelf. */
export const SHELF =
  'grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-x-8 gap-y-10 page-sm:grid-cols-2 page-sm:gap-x-4 page-sm:gap-y-8'

export function Row({ b, onOpen }: { b: BinderSummary; onOpen: () => void }): React.JSX.Element {
  const hasGoal = b.goal !== 'none'
  const progress = binderProgress(b)
  const total = progress.total
  const complete = hasGoal && !b.tooBroad && progress.complete
  return (
    <li className="min-w-0">
      <button
        type="button"
        onClick={onOpen}
        className="group/cover block w-full rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
      >
        <div className="binder-cover binder-leather" style={binderStyle(b.uid)}>
          <div className="binder-window">
            {b.coverImageId ? (
              <CardArt
                imageId={b.coverImageId}
                printingId={b.coverPrintingId}
                reverse={
                  b.coverReverse &&
                  reverseLook(b.coverReverse.finish, b.coverReverse.setCode, b.coverReverse)
                }
                size="small"
                alt=""
                className="w-full rounded-[2px]"
              />
            ) : (
              <div className="aspect-[59/86] rounded-[2px] bg-white/5" />
            )}
          </div>
          <div className="binder-title" data-foil={complete}>
            {b.name}
          </div>
          {complete && <div className="binder-ribbon" aria-hidden />}
        </div>
        <div className="mt-5 min-w-0 space-y-1.5 px-1">
          {hasGoal && total > 0 && <SetProgress progress={progress} />}
          {!hasGoal ? (
            <div className="text-xs tabular-nums">
              {b.tooBroad
                ? 'Too broad to track'
                : `${b.ownedSlots} ${b.ownedSlots === 1 ? 'card' : 'cards'}`}
            </div>
          ) : total === 0 && !b.tooBroad ? (
            <div className="text-xs text-muted-foreground">Nothing to track yet</div>
          ) : b.tooBroad ? (
            <div className="text-xs text-muted-foreground">Too broad to track</div>
          ) : (
            <div className={cn('text-xs tabular-nums', progress.complete && 'text-complete')}>
              {progress.complete
                ? 'Complete'
                : `${progress.owned} of ${total} · ${b.missingSlots} missing`}
            </div>
          )}
          <div className="truncate text-xs text-muted-foreground">
            {[
              b.hasRules ? 'Rule' : 'Manual',
              ...(b.editable
                ? [GOAL_LABEL[b.goal], languagesLabel(b.languages)]
                : ['needs a newer app']),
              ...(b.friendsVisible ? [] : ['private'])
            ].join(' · ')}
          </div>
        </div>
      </button>
    </li>
  )
}

/** Back to the binders list, at the start of an open binder's name line. */
export function BackToBinders({ onBack }: { onBack: () => void }): React.JSX.Element {
  return (
    <Button variant="ghost" size="sm" className="-ml-2 -mr-1 shrink-0" onClick={onBack}>
      <ChevronLeftIcon className="size-4" />
      Binders
    </Button>
  )
}

function Open({
  uid,
  onBack,
  onEdit
}: {
  uid: string
  onBack: () => void
  onEdit?: (detail: BinderDetail) => void
}): React.JSX.Element {
  useOpenInPage(onBack)
  const qc = useQueryClient()
  const q = useQuery({ queryKey: queryKeys.binder(uid), queryFn: () => api.binders.get(uid) })
  // A slot's key is `${level}:${target}`; a pkey holds colons, so split on the first one only.
  const remove = async (card: BinderCard): Promise<void> => {
    const target = card.key.slice(card.key.indexOf(':') + 1)
    try {
      await api.binders.edit(uid, { level: card.level, target }, 'remove')
      // One prefix covers the list, this page and each card's binders.
      await qc.invalidateQueries({ queryKey: queryKeys.binders })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not update the binder')
    }
  }
  return (
    <div className="space-y-4 p-8 page-sm:p-4">
      {q.data ? (
        <BinderView
          detail={q.data}
          titleBar
          back={<BackToBinders onBack={onBack} />}
          onEdit={onEdit && (() => q.data && onEdit(q.data))}
          onRemove={(card) => void remove(card)}
        />
      ) : (
        <>
          <PageHeader>
            <BackToBinders onBack={onBack} />
          </PageHeader>
          {q.isSuccess && (
            <p className="text-sm text-muted-foreground">This binder no longer exists.</p>
          )}
          {q.isPending && <LoadingState label="Loading the binder…" />}
        </>
      )}
    </div>
  )
}

/** Example binders on the empty page: a cover each, and what its rule collects. */
const EXAMPLES = [
  { name: 'Every artwork', colour: BINDER_COLOURS[0], text: 'Each version of one card' },
  { name: 'A whole set', colour: BINDER_COLOURS[1], text: 'One of every card in a set' },
  { name: 'Chase rares', colour: BINDER_COLOURS[2], text: 'One rarity across every set' }
] as const

function NoBinders({ onNew }: { onNew: () => void }): React.JSX.Element {
  return (
    <EmptyHero
      id="no-binders"
      title="Start your first binder"
      blurb="A binder tracks a group of cards you want to collect and shows what's still missing, page by page."
    >
      <div className="mt-7 flex justify-center">
        <Button size="lg" onClick={onNew}>
          New binder
        </Button>
      </div>
      <ul
        aria-label="Binder ideas"
        className="mx-auto mt-14 grid max-w-2xl grid-cols-3 gap-8 page-sm:gap-4"
      >
        {EXAMPLES.map((e) => (
          <li key={e.name} className="min-w-0">
            <button
              type="button"
              onClick={onNew}
              className="group/cover block w-full rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
            >
              <div
                className="binder-cover binder-leather"
                style={{ '--binder': e.colour } as React.CSSProperties}
              >
                <div className="binder-window">
                  <div className="aspect-[59/86] rounded-[2px] bg-white/5" />
                </div>
                <div className="binder-title">{e.name}</div>
              </div>
              <p className="mt-4 px-1 text-xs text-muted-foreground">{e.text}</p>
            </button>
          </li>
        ))}
      </ul>
    </EmptyHero>
  )
}

/** The current game's binders, with progress; opening one shows its slots. */
export function BindersPage(): React.JSX.Element {
  const list = useQuery({ queryKey: queryKeys.binders, queryFn: () => api.binders.list() })
  const [uid, setUid] = useState<string | null>(null)
  // The form: a binder being edited, or true for a new one.
  const [form, setForm] = useState<BinderDetail | true | null>(null)
  // The covers wash the list; an open binder washes from its own cards.
  const washCards = useMemo(
    () =>
      uid
        ? undefined
        : (list.data ?? []).flatMap((b) => (b.coverImageId ? [{ imageId: b.coverImageId }] : [])),
    [uid, list.data]
  )
  useArtWash(washCards)
  const cancel = (): void => setForm(null)
  // Not useOpenInPage: the lit tab or icon keeps the form and what's typed in it.
  useBackHandler(form !== null, cancel)
  if (form)
    return (
      <BinderForm
        binder={form === true ? undefined : form}
        onCancel={cancel}
        onDone={(saved) => {
          setForm(null)
          // A deleted binder goes back to the list; a saved one stays open.
          setUid(saved ?? null)
        }}
      />
    )
  if (uid) return <Open uid={uid} onBack={() => setUid(null)} onEdit={setForm} />
  const binders = list.data ?? []
  const empty = list.isSuccess && binders.length === 0
  return (
    <div className="space-y-4 p-8 page-sm:p-4">
      <PageHeader>
        <PageTitle title="Binders">
          {!empty && <Button onClick={() => setForm(true)}>New binder</Button>}
        </PageTitle>
      </PageHeader>
      {empty ? (
        <NoBinders onNew={() => setForm(true)} />
      ) : list.isPending ? (
        <CardGridSkeleton label="Loading binders" count={6} className={SHELF} />
      ) : (
        <ul className={SHELF} aria-label="Binders">
          {binders.map((b) => (
            <Row key={b.uid} b={b} onOpen={() => setUid(b.uid)} />
          ))}
        </ul>
      )}
    </div>
  )
}
