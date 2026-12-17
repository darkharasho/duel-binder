import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { GameId } from '@shared/games'
import { MAX_FOLDERS, UNFILED } from '@shared/folders'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { api, queryKeys } from '@/lib/api'
import { FolderDialog } from './FolderDialog'

const ALL = '__all'
const NEW = '__new'

/** Chooses a folder: All (null), Unfiled, one of the game's folders, or a new one. */
export function FolderPicker({
  game,
  value,
  onChange,
  allowAll = true,
  allowCreate = true,
  label = 'Folder'
}: {
  game: GameId
  value: string | null
  onChange: (v: string | null) => void
  allowAll?: boolean
  allowCreate?: boolean
  /** The trigger's accessible name. */
  label?: string
}): React.JSX.Element {
  const folders = useQuery({ queryKey: queryKeys.folders(game), queryFn: () => api.folders.list() })
  const [creating, setCreating] = useState(false)
  const list = folders.data ?? []
  return (
    <>
      <Select
        value={value ?? ALL}
        onValueChange={(v) => {
          if (v === NEW) setCreating(true)
          else onChange(v === ALL ? null : v)
        }}
      >
        <SelectTrigger aria-label={label} className="w-auto max-w-40 min-w-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {allowAll && <SelectItem value={ALL}>All</SelectItem>}
          <SelectItem value={UNFILED}>Unfiled</SelectItem>
          {list.map((f) => (
            <SelectItem key={f.uid} value={f.uid}>
              {f.name}
            </SelectItem>
          ))}
          {allowCreate && (
            <>
              <SelectSeparator />
              <SelectItem value={NEW} disabled={list.length >= MAX_FOLDERS}>
                New folder…
              </SelectItem>
            </>
          )}
        </SelectContent>
      </Select>
      {creating && (
        <FolderDialog
          game={game}
          onClose={() => setCreating(false)}
          onSaved={(f) => onChange(f.uid)}
        />
      )}
    </>
  )
}
