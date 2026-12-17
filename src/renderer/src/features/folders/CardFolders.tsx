import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { GameId } from '@shared/games'
import { UNFILED } from '@shared/folders'
import { gradeTitle, type GradedCopy, type GradedDraft } from '@shared/graded'
import { Button } from '@/components/ui/button'
import { api, invalidateAfterEdit, queryKeys } from '@/lib/api'
import { FolderPicker } from './FolderPicker'
import { MoveCopiesDialog } from './MoveCopiesDialog'

const draftOf = (s: GradedCopy, folderUid: string | null): GradedDraft => ({
  uid: s.uid,
  printingId: s.printing.id,
  imageId: s.imageId,
  company: s.company,
  grade: s.grade,
  label: s.label,
  cert: s.cert,
  subgrades: s.subgrades,
  value: s.value,
  paid: s.paid,
  notes: s.notes,
  folderUid
})

/**
 * The card panel's filing: where each owned printing's copies sit, with Move to…, and a folder
 * control on each slab. Shows nothing when the game has no folders. Your own cards only.
 */
export function CardFolders({
  cardId,
  game
}: {
  cardId: number
  game: GameId
}): React.JSX.Element | null {
  const qc = useQueryClient()
  const folders = useQuery({ queryKey: queryKeys.folders(game), queryFn: () => api.folders.list() })
  const filing = useQuery({
    queryKey: queryKeys.folderShares(cardId),
    queryFn: () => api.folders.forCard(cardId)
  })
  const copies = useQuery({
    queryKey: queryKeys.forCard(cardId),
    queryFn: () => api.collection.forCard(cardId)
  })
  const slabs = useQuery({
    queryKey: queryKeys.gradedForCard(cardId),
    queryFn: () => api.graded.forCard(cardId)
  })
  const [moving, setMoving] = useState<number | null>(null)
  const fileSlab = useMutation({
    mutationFn: ({ slab, folderUid }: { slab: GradedCopy; folderUid: string | null }) =>
      api.graded.save(draftOf(slab, folderUid)),
    onSuccess: () => invalidateAfterEdit(qc),
    onError: (e) => toast.error(e instanceof Error ? e.message : 'Could not move the slab')
  })
  const list = folders.data ?? []
  if (list.length === 0 || !filing.data) return null
  const nameOf = (uid: string): string => list.find((f) => f.uid === uid)?.name ?? 'Folder'
  const lines = filing.data.entries.flatMap((e) => {
    const copy = copies.data?.find((c) => c.id === e.entryId)
    return copy ? [{ e, copy }] : []
  })
  const slabList = slabs.data ?? []
  if (lines.length === 0 && slabList.length === 0) return null
  const open = lines.find((l) => l.e.entryId === moving)
  return (
    <section aria-label="Folders" className="space-y-2">
      <h3 className="text-sm font-medium">Folders</h3>
      <ul className="space-y-1.5">
        {lines.map(({ e, copy }) => {
          const parts = [
            ...e.shares
              .filter((s) => s.quantity > 0)
              .map((s) => `${s.quantity} in ${nameOf(s.folderUid)}`),
            ...(e.unfiled > 0 ? [`${e.unfiled} Unfiled`] : [])
          ]
          return (
            <li key={e.entryId} className="flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                {lines.length > 1 && (
                  <span className="font-mono text-muted-foreground">{copy.printing.setCode} </span>
                )}
                <span>In folders: {parts.join(' · ')}</span>
              </div>
              <Button variant="outline" size="sm" onClick={() => setMoving(e.entryId)}>
                Move to…
              </Button>
            </li>
          )
        })}
        {slabList.map((s) => {
          const folderUid = filing.data.slabs.find((x) => x.uid === s.uid)?.folderUid ?? s.folderUid
          return (
            <li key={s.uid} className="flex items-center justify-between gap-2 text-xs">
              <span className="min-w-0 truncate">{gradeTitle(s)} · Move to…</span>
              <FolderPicker
                game={game}
                label={`Folder for ${gradeTitle(s)}`}
                value={folderUid ?? UNFILED}
                onChange={(v) => fileSlab.mutate({ slab: s, folderUid: v === UNFILED ? null : v })}
                allowAll={false}
                allowCreate={false}
              />
            </li>
          )
        })}
      </ul>
      {open && (
        <MoveCopiesDialog
          game={game}
          printingId={open.copy.printing.id}
          imageId={open.copy.imageId}
          shares={open.e.shares}
          unfiled={open.e.unfiled}
          folders={list}
          onClose={() => setMoving(null)}
        />
      )}
    </section>
  )
}
