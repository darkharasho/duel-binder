import { useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { GAMES, type GameId } from '@shared/games'
import type { CollectionSize } from '@shared/types'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api, invalidateAfterEdit } from '@/lib/api'
import { useGame } from '@/lib/game'

/** Letters and digits only, no accents or case: "pokemon" and "yugioh" are fine to type. */
const plain = (s: string): string =>
  s
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')

const count = (n: number, one: string): string =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`

const sizeText = ({ cards, slabs }: CollectionSize): string =>
  slabs > 0 ? `${count(cards, 'card')} and ${count(slabs, 'graded slab')}` : count(cards, 'card')

function ClearDialog({
  game,
  onBackup,
  onClose
}: {
  game: GameId
  onBackup?: () => void
  onClose: () => void
}): React.JSX.Element {
  const { name } = GAMES[game]
  const qc = useQueryClient()
  const inputId = useId()
  const [typed, setTyped] = useState('')
  // Under 'entries', so an edit or a sync while this is open brings the count up to date.
  const size = useQuery({
    queryKey: ['entries', 'size', game],
    queryFn: () => api.collection.size(game),
    staleTime: 0
  })
  const clear = useMutation({
    mutationFn: () => api.collection.clear(game),
    onSuccess: async (removed) => {
      toast.success(`Removed ${sizeText(removed)} from your ${name} collection`)
      onClose()
      await invalidateAfterEdit(qc)
    }
  })
  const empty = size.data !== undefined && size.data.cards === 0 && size.data.slabs === 0
  const ready = size.data !== undefined && !empty && plain(typed) === plain(name)
  return (
    <Dialog open onOpenChange={(o) => !o && !clear.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Clear {name} collection</DialogTitle>
          <DialogDescription>
            {size.isError
              ? "Couldn't count your cards. Close this and try again."
              : size.data === undefined
                ? 'Counting your cards…'
                : empty
                  ? `Your ${name} collection is already empty.`
                  : `This removes ${sizeText(size.data)} here and on every device signed in to your account. It can't be undone.`}
          </DialogDescription>
        </DialogHeader>
        {!empty && (
          <form
            id={`${inputId}-form`}
            className="space-y-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault()
              if (ready && !clear.isPending) clear.mutate()
            }}
          >
            <p className="text-muted-foreground">
              Your other games, binders, decks, wishlist and scan sessions stay. Folders stay too,
              but empty.
            </p>
            {onBackup && (
              <Button type="button" variant="outline" size="sm" onClick={onBackup}>
                Back up first…
              </Button>
            )}
            <label htmlFor={inputId} className="block">
              Type <span className="font-semibold">{name}</span> to confirm
            </label>
            <Input
              id={inputId}
              value={typed}
              autoComplete="off"
              disabled={clear.isPending}
              onChange={(e) => setTyped(e.target.value)}
            />
          </form>
        )}
        {clear.isError && (
          <p role="alert" className="text-sm text-destructive">
            {clear.error instanceof Error ? clear.error.message : "Couldn't clear the collection"}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={clear.isPending} onClick={onClose}>
            {empty ? 'Close' : 'Cancel'}
          </Button>
          {!empty && (
            <Button
              type="submit"
              form={`${inputId}-form`}
              variant="destructive"
              disabled={!ready || clear.isPending}
            >
              {clear.isPending ? 'Clearing…' : 'Clear collection'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Empties the collection of the game shown, after its name is typed. Only that game: a desktop
 * holds back the cards of a game whose catalog it hasn't downloaded, so it can't clear one it
 * never showed. `onBackup` (desktop) offers a backup in the dialog.
 */
export function ClearCollection({ onBackup }: { onBackup?: () => void }): React.JSX.Element {
  const { game, available } = useGame()
  // The game when the dialog opened: it never turns to another game while open.
  const [clearing, setClearing] = useState<GameId | null>(null)
  return (
    <div className="space-y-1.5">
      <Button variant="destructive" size="sm" onClick={() => setClearing(game)}>
        Clear {GAMES[game].name} collection…
      </Button>
      {available.length > 1 && (
        <p className="text-[13px] text-muted-foreground">
          To clear another game, switch to it first.
        </p>
      )}
      {clearing && (
        <ClearDialog game={clearing} onBackup={onBackup} onClose={() => setClearing(null)} />
      )}
    </div>
  )
}
