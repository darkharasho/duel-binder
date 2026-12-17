import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { GameId } from '@shared/games'
import { MAX_FOLDER_NAME, type Folder } from '@shared/folders'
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

/** Names a new folder, or renames `folder`; `onSaved` gets the saved folder. */
export function FolderDialog({
  game,
  folder,
  onClose,
  onSaved
}: {
  game: GameId
  folder?: Folder
  onClose: () => void
  onSaved?: (f: Folder) => void
}): React.JSX.Element {
  const qc = useQueryClient()
  const [name, setName] = useState(folder?.name ?? '')
  const save = useMutation({
    mutationFn: () =>
      api.folders.save({ ...(folder ? { uid: folder.uid } : {}), game, name: name.trim() }),
    onSuccess: async (saved) => {
      await invalidateAfterEdit(qc)
      onSaved?.(saved)
      onClose()
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not save the folder')
  })
  const valid = name.trim() !== ''
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (valid && !save.isPending) save.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>{folder ? 'Rename folder' : 'New folder'}</DialogTitle>
            <DialogDescription>
              Folders sort your copies. They never change your totals or value.
            </DialogDescription>
          </DialogHeader>
          <Input
            aria-label="Folder name"
            autoFocus
            maxLength={MAX_FOLDER_NAME}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || save.isPending}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
