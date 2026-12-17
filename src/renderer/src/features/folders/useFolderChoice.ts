import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { GameId } from '@shared/games'
import { UNFILED } from '@shared/folders'
import { api, queryKeys } from '@/lib/api'

const keyOf = (game: GameId): string => `collection.folder.${game}`

/** The folder the Collection page last showed for a game (null is All). */
export function readFolderChoice(game: GameId): string | null {
  return read(game)
}

function read(game: GameId): string | null {
  try {
    return localStorage.getItem(keyOf(game))
  } catch {
    return null
  }
}

function write(game: GameId, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(keyOf(game))
    else localStorage.setItem(keyOf(game), value)
  } catch {
    // Unavailable storage only costs the remembered choice.
  }
}

/**
 * The folder the Collection and Graded pages show: null is All, else UNFILED or a folder uid.
 * Remembered per game; a stored folder that no longer exists reads as All.
 * With `enabled` false (a friend's page) it skips the folder read and answers All.
 */
export function useFolderChoice(
  game: GameId,
  enabled = true
): [choice: string | null, set: (c: string | null) => void] {
  const folders = useQuery({
    queryKey: queryKeys.folders(game),
    queryFn: () => api.folders.list(),
    enabled
  })
  const [read_, setRead] = useState<{ game: GameId; value: string | null }>(() => ({
    game,
    value: read(game)
  }))
  // A game switch reads that game's own choice.
  const stored = read_.game === game ? read_.value : read(game)
  const set = (c: string | null): void => {
    write(game, c)
    setRead({ game, value: c })
  }
  if (!enabled || stored === null || stored === UNFILED) return [enabled ? stored : null, set]
  // A folder choice stands until the list shows it gone.
  if (folders.data !== undefined && !folders.data.some((f) => f.uid === stored)) return [null, set]
  return [stored, set]
}
