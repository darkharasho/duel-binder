import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { GameId } from '@shared/games'
import { UNFILED, type Folder, type FolderShare } from '@shared/folders'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { api, invalidateAfterEdit } from '@/lib/api'
import { FolderPicker } from './FolderPicker'

/** One place a printing's copies sit: a folder uid, or null for Unfiled. */
interface Source {
  uid: string | null
  name: string
  count: number
}

/**
 * Moves some copies of one printing between folders (Unfiled included). The count runs from 1 to
 * what the source holds.
 */
export function MoveCopiesDialog({
  game,
  printingId,
  imageId,
  shares,
  unfiled,
  folders,
  onClose
}: {
  game: GameId
  printingId: number
  imageId: number
  shares: FolderShare[]
  unfiled: number
  folders: Folder[]
  onClose: () => void
}): React.JSX.Element {
  const qc = useQueryClient()
  const sources: Source[] = [
    ...(unfiled > 0 ? [{ uid: null, name: 'Unfiled', count: unfiled }] : []),
    ...shares
      .filter((s) => s.quantity > 0)
      .map((s) => ({
        uid: s.folderUid as string | null,
        name: folders.find((f) => f.uid === s.folderUid)?.name ?? 'Folder',
        count: s.quantity
      }))
  ]
  const largest = sources.reduce((a, b) => (b.count > a.count ? b : a), sources[0])
  const [from, setFrom] = useState<string | null>(largest?.uid ?? null)
  const [to, setTo] = useState<string | null>(from === null ? (folders[0]?.uid ?? null) : null)
  const [quantity, setQuantity] = useState('1')
  const source = sources.find((s) => s.uid === from)
  const max = source?.count ?? 1
  const qty = Number(quantity)
  const valid =
    quantity.trim() !== '' && Number.isInteger(qty) && qty >= 1 && qty <= max && to !== from
  const move = useMutation({
    mutationFn: () => api.folders.move({ printingId, imageId, from, to, quantity: qty }),
    onSuccess: async () => {
      await invalidateAfterEdit(qc)
      onClose()
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not move the copies')
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Move copies</DialogTitle>
          <DialogDescription>Choose where the copies are now and where they go.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (valid && !move.isPending) move.mutate()
          }}
        >
          <div className="grid gap-1.5 text-sm">
            From
            <Select
              value={from ?? UNFILED}
              onValueChange={(v) => {
                setFrom(v === UNFILED ? null : v)
                setQuantity('1')
              }}
            >
              <SelectTrigger aria-label="From">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sources.map((s) => (
                  <SelectItem key={s.uid ?? UNFILED} value={s.uid ?? UNFILED}>
                    {s.name} ({s.count})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5 text-sm">
            To
            <FolderPicker
              game={game}
              value={to ?? UNFILED}
              onChange={(v) => setTo(v === UNFILED ? null : v)}
              allowAll={false}
              allowCreate={false}
              label="To"
            />
          </div>
          <label className="grid gap-1.5 text-sm">
            Copies
            <Input
              type="number"
              min={1}
              max={max}
              step={1}
              inputMode="numeric"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="w-28 tabular-nums"
            />
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || move.isPending}>
              Move
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
