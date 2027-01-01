import { SupporterHeart } from '@/components/SupporterHeart'
import { useState } from 'react'
import { BookOpen, Heart, Users } from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { EmptyHero, EmptySteps } from '@/components/EmptyHero'
import { PageHeader, PageTitle } from '@/components/PageHeader'
import { Button } from '@/components/ui/button'
import { RowsSkeleton } from '@/components/ui/loading'
import { useAccountUser } from '@/lib/accountUser'
import { api, queryKeys } from '@/lib/api'
import { formatRelative } from '@/lib/format'
import { friendsErrorMessage, useFriendsAvailable, useFriendsOverview } from '@/lib/friends'
import { useCompactLayout } from '@/lib/phoneFrame'
import { isPhone } from '@/lib/platform'
import { usePageWide } from '@/lib/usePageWide'
import { cn } from '@/lib/utils'
import { FRIENDS_SIGNED_OUT } from '@shared/friends'
import type { Friend, FriendUser } from '@shared/types'
import { AddFriendForm } from './AddFriendForm'
import { FriendAvatar } from './FriendAvatar'
import { FriendBinder } from './FriendBinder'
import { ReportDialog } from './ReportDialog'

/**
 * A row's classes on the phone. The name keeps enough width to read, so buttons that don't fit
 * beside it go under it. `friend` is a friend's name with the picture in the same box.
 */
const PHONE_ROW = {
  // Room between rows for the finger-sized areas of a wrapped row's buttons and the next name.
  list: 'space-y-2.5',
  row: 'flex-wrap gap-y-2.5',
  name: 'basis-[140px]',
  friend: 'basis-[184px] touch-target',
  // Room between two lines of buttons for each one's finger-sized area.
  buttons: 'flex flex-wrap items-center gap-x-2 gap-y-3',
  button: 'touch-target'
}
/** Elsewhere the row is one line, and the buttons' group isn't a box of its own. */
const ROW: typeof PHONE_ROW = {
  list: 'space-y-2',
  row: '',
  name: '',
  friend: '',
  buttons: 'contents',
  button: ''
}

type Confirming = { id: number; action: 'unfriend' | 'block' }

const friendStats = (f: Friend): string =>
  `${f.cardCount} ${f.cardCount === 1 ? 'card' : 'cards'} · Updated ${formatRelative(f.updatedAt)}`

/** What a friend lets you see, under the empty page's add form. */
const FRIEND_STEPS = [
  { icon: BookOpen, title: 'Look through their binder', text: 'Their cards, sets and binders.' },
  { icon: Heart, title: 'See what they want', text: 'Their wishlist, next to what you own.' },
  { icon: Users, title: 'Find who has a card', text: 'Every card shows which friends own it.' }
] as const

/** The Friends page with no friends and no requests: the add form, front and centre. */
function NoFriends(): React.JSX.Element {
  const { user } = useAccountUser()
  return (
    <EmptyHero
      id="no-friends"
      eyebrow="Friends"
      title="Collect with friends"
      blurb="Add a friend by their Duel Binder username. They get a request, and once they accept you can see each other's cards."
    >
      <AddFriendForm className="mx-auto mt-7 flex w-full max-w-md flex-col items-center [&_form]:w-full" />
      {user?.username && (
        <p className="mt-3 text-center text-sm text-muted-foreground">
          Your username is <span className="font-medium text-foreground">@{user.username}</span>
        </p>
      )}
      <EmptySteps steps={FRIEND_STEPS} />
    </EmptyHero>
  )
}

export function FriendsPage(): React.JSX.Element {
  const qc = useQueryClient()
  const available = useFriendsAvailable()
  const overview = useFriendsOverview()
  const compact = useCompactLayout()
  // A friend's stats go under the name where a row can't hold both, as on an open Duo stood up.
  const wide = usePageWide(768)
  const stacked = compact || (isPhone() && !wide)
  const look = isPhone() ? PHONE_ROW : ROW
  const [viewing, setViewing] = useState<Friend | null>(null)
  const [confirming, setConfirming] = useState<Confirming | null>(null)
  const [reporting, setReporting] = useState<{ user: FriendUser; blocked: boolean } | null>(null)
  const refresh = (): Promise<void> => qc.invalidateQueries({ queryKey: queryKeys.friends })
  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSettled: refresh
  })

  const isConfirming = (id: number, action: Confirming['action']): boolean =>
    confirming?.id === id && confirming.action === action
  /** "Unfriend Bob?" / "Block Bob?" with Confirm and Cancel, in place of the row's buttons. */
  const confirmButtons = (user: FriendUser, run: () => Promise<void>): React.JSX.Element => (
    <>
      <span className="text-sm">
        {confirming?.action === 'block' ? 'Block' : 'Unfriend'} {user.displayName ?? user.username}?
      </span>
      <Button
        size="sm"
        className={look.button}
        variant="destructive"
        onClick={() => {
          setConfirming(null)
          act.mutate(run)
        }}
      >
        Confirm
      </Button>
      <Button
        size="sm"
        className={look.button}
        variant="outline"
        onClick={() => setConfirming(null)}
      >
        Cancel
      </Button>
    </>
  )
  const blockButton = (user: FriendUser): React.JSX.Element => (
    <Button
      size="sm"
      className={look.button}
      variant="ghost"
      disabled={act.isPending}
      onClick={() => setConfirming({ id: user.id, action: 'block' })}
    >
      Block
    </Button>
  )
  const reportButton = (user: FriendUser, blocked = false): React.JSX.Element => (
    <Button
      size="sm"
      className={look.button}
      variant="ghost"
      onClick={() => setReporting({ user, blocked })}
    >
      Report
    </Button>
  )

  const header = (
    <PageHeader>
      <PageTitle title="Friends" />
    </PageHeader>
  )

  if (!available) {
    return (
      <div className="space-y-4 p-8 page-sm:p-4">
        {header}
        <EmptyHero
          id="friends-signed-out"
          eyebrow="Friends"
          title="Collect with friends"
          blurb={FRIENDS_SIGNED_OUT}
        >
          <EmptySteps steps={FRIEND_STEPS} />
        </EmptyHero>
      </div>
    )
  }

  if (viewing) {
    return <FriendBinder key={viewing.id} friend={viewing} onBack={() => setViewing(null)} />
  }

  const data = overview.data
  // An older portal leaves out sent requests.
  const outgoing = data?.outgoing ?? []
  // No friends and nobody asking: the add form moves into the middle of the page, and stays there
  // while your own requests wait (they list under it).
  const empty = !!data && data.friends.length === 0 && data.incoming.length === 0
  // Until the list loads it isn't known where the add form goes.
  const formAtTop = !overview.isPending && !empty
  const sent = outgoing.length > 0 && (
    <section aria-label="Sent requests" className="space-y-2">
      <h2 className="text-sm font-semibold">Sent</h2>
      <ul className={look.list}>
        {outgoing.map((r) => (
          <li key={r.id} className={cn('flex items-center gap-3', look.row)}>
            <FriendAvatar user={r} />
            <div className={cn('min-w-0 flex-1', look.name)}>
              <div className="truncate text-sm font-medium">{r.displayName ?? r.username}</div>
              <div className="truncate text-xs text-muted-foreground">
                @{r.username} · Sent {formatRelative(r.sentAt)}
              </div>
            </div>
            <div className={look.buttons}>
              <Button
                size="sm"
                className={look.button}
                variant="outline"
                disabled={act.isPending}
                onClick={() => act.mutate(() => api.friends.cancel(r.id))}
              >
                Cancel request
              </Button>
              {reportButton(r)}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
  return (
    <div className="space-y-4 p-8 page-sm:p-4">
      {header}
      {/* Compact, the friend list and requests come first. The key keeps a name half typed as
          folding moves the form. */}
      {!compact && formAtTop && <AddFriendForm key="add" />}
      {overview.isError && (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-muted-foreground">
            {friendsErrorMessage(overview.error)}
          </p>
          <Button variant="outline" className={look.button} onClick={() => void overview.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {act.isError && (
        <p
          role="alert"
          className="inline-block rounded-2xl bg-popover px-3 py-1.5 text-sm text-destructive"
        >
          {friendsErrorMessage(act.error)}
        </p>
      )}
      {data && data.incoming.length > 0 && (
        <section aria-label="Friend requests" className="space-y-2">
          <h2 className="text-sm font-semibold">Requests</h2>
          <ul className={look.list}>
            {data.incoming.map((r) => (
              <li key={r.id} className={cn('flex items-center gap-3 page-sm:flex-wrap', look.row)}>
                <FriendAvatar user={r} />
                <div className={cn('min-w-0 flex-1', look.name)}>
                  <div className="truncate text-sm font-medium">{r.displayName ?? r.username}</div>
                  <div className="truncate text-xs text-muted-foreground">@{r.username}</div>
                </div>
                <div className={look.buttons}>
                  {isConfirming(r.id, 'block') ? (
                    confirmButtons(r, () => api.friends.block(r.id))
                  ) : (
                    <>
                      <Button
                        size="sm"
                        className={look.button}
                        disabled={act.isPending}
                        onClick={() => act.mutate(() => api.friends.accept(r.id))}
                      >
                        Accept
                      </Button>
                      <Button
                        size="sm"
                        className={look.button}
                        variant="outline"
                        disabled={act.isPending}
                        onClick={() => act.mutate(() => api.friends.ignore(r.id))}
                      >
                        Ignore
                      </Button>
                      {blockButton(r)}
                      {reportButton(r)}
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {overview.isLoading && <RowsSkeleton label="Loading friends" count={4} />}
      {empty && <NoFriends />}
      {empty && <div className="mx-auto max-w-xl">{sent}</div>}
      {data &&
        (data.friends.length === 0 ? (
          !empty && <p className="text-sm text-muted-foreground">No friends yet.</p>
        ) : (
          <section aria-label="Your friends" className="space-y-2">
            {/* Named only when requests sit above or below it. */}
            {(data.incoming.length > 0 || outgoing.length > 0 || data.blocked.length > 0) && (
              <h2 className="text-sm font-semibold">Friends</h2>
            )}
            <ul className={look.list}>
              {data.friends.map((f) => (
                <li
                  key={f.id}
                  className={cn('flex items-center gap-3 page-sm:flex-wrap', look.row)}
                >
                  <button
                    type="button"
                    onClick={() => setViewing(f)}
                    className={cn(
                      'flex min-w-0 flex-1 items-center gap-3 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring',
                      look.friend
                    )}
                  >
                    <FriendAvatar user={f} />
                    <span className="min-w-0">
                      <span className="flex items-center gap-1 text-sm font-medium">
                        <span className="truncate">{f.displayName ?? f.username}</span>
                        {f.supporter && <SupporterHeart />}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        @{f.username}
                      </span>
                      {stacked && (
                        <span className="block truncate text-xs text-muted-foreground">
                          {friendStats(f)}
                        </span>
                      )}
                    </span>
                    {!stacked && (
                      <span className="ml-auto whitespace-nowrap text-xs text-muted-foreground">
                        {friendStats(f)}
                      </span>
                    )}
                  </button>
                  <div className={look.buttons}>
                    {isConfirming(f.id, 'unfriend') ? (
                      confirmButtons(f, () => api.friends.remove(f.id))
                    ) : isConfirming(f.id, 'block') ? (
                      confirmButtons(f, () => api.friends.block(f.id))
                    ) : (
                      <>
                        <Button
                          size="sm"
                          className={look.button}
                          variant="outline"
                          onClick={() => setConfirming({ id: f.id, action: 'unfriend' })}
                        >
                          Unfriend
                        </Button>
                        {blockButton(f)}
                        {reportButton(f)}
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      {!empty && sent}
      {compact && formAtTop && <AddFriendForm key="add" />}
      {data && data.blocked.length > 0 && (
        <section aria-label="Blocked" className="space-y-2">
          <h2 className="text-sm font-semibold">Blocked</h2>
          <ul className={look.list}>
            {data.blocked.map((b) => (
              <li key={b.id} className={cn('flex items-center gap-3', look.row)}>
                <FriendAvatar user={b} />
                <div className={cn('min-w-0 flex-1', look.name)}>
                  <div className="truncate text-sm font-medium">{b.displayName ?? b.username}</div>
                  <div className="truncate text-xs text-muted-foreground">@{b.username}</div>
                </div>
                <div className={look.buttons}>
                  <Button
                    size="sm"
                    className={look.button}
                    variant="outline"
                    disabled={act.isPending}
                    onClick={() => act.mutate(() => api.friends.unblock(b.id))}
                  >
                    Unblock
                  </Button>
                  {reportButton(b, true)}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {reporting && (
        <ReportDialog
          user={reporting.user}
          blocked={reporting.blocked}
          onClose={() => setReporting(null)}
        />
      )}
    </div>
  )
}
