import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { UNFILED } from '@shared/folders'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { api, invalidateAfterEdit, queryKeys } from '@/lib/api'
import { formatUsd } from '@/lib/format'
import { useGame } from '@/lib/game'
import { FolderDialog } from './FolderDialog'

const plural = (n: number, one: string, many: string): string =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/**
 * What a folder (or Unfiled) holds, above the list. A real folder can be renamed or deleted here;
 * deleting turns its cards Unfiled, and the page's choice falls back to All once the list drops it.
 */
export function FolderHeader({ folder }: { folder: string }): React.JSX.Element {
  const { game } = useGame()
  const qc = useQueryClient()
  const real = folder !== UNFILED
  const folders = useQuery({ queryKey: queryKeys.folders(game), queryFn: () => api.folders.list() })
  const summary = useQuery({
    queryKey: queryKeys.folderSummary(folder),
    queryFn: () => api.folders.summary(folder)
  })
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const remove = useMutation({
    mutationFn: () => api.folders.remove(folder),
    onSuccess: async () => {
      await invalidateAfterEdit(qc)
      setDeleting(false)
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not delete the folder')
  })
  const found = real ? folders.data?.find((f) => f.uid === folder) : undefined
  const name = real ? (found?.name ?? '') : 'Unfiled'
  const s = summary.data
  const parts = s
    ? [
        `📁 ${name}`,
        plural(s.totalCards, 'card', 'cards'),
        `${s.uniqueCards.toLocaleString('en-US')} unique`,
        formatUsd(s.totalValue + s.slabValue),
        ...(s.slabs > 0 ? [plural(s.slabs, 'slab', 'slabs')] : [])
      ]
    : [`📁 ${name}`]
  return (
    <div className="flex items-center gap-2 text-sm">
      <p className="min-w-0 truncate font-medium tabular-nums">{parts.join(' · ')}</p>
      {real && found && (
        <>
          <Button variant="ghost" size="sm" onClick={() => setRenaming(true)}>
            Rename
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="More folder actions">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
      {renaming && found && (
        <FolderDialog game={game} folder={found} onClose={() => setRenaming(false)} />
      )}
      {deleting && found && (
        <Dialog open onOpenChange={(o) => !o && setDeleting(false)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Delete folder</DialogTitle>
              <DialogDescription>
                Delete folder &quot;{found.name}&quot;? Its cards stay in your collection as
                Unfiled.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDeleting(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                Delete
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
