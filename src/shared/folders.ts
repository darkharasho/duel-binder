import type { GameId } from './games'

/**
 * Folders: per-game sub-collections that hold copies. A folder never changes collection totals,
 * value, binder completion, decks, dashboards, value history or friend views.
 */
export const MAX_FOLDERS = 50 // per owner and game
export const MAX_FOLDER_NAME = 40
/** The value of the filter's "Unfiled" choice. */
export const UNFILED = 'unfiled'

export interface Folder {
  uid: string
  game: GameId
  name: string
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface FolderDraft {
  uid?: string
  game: GameId
  name: string
  sortOrder?: number
}

/** How many copies of one printing a folder holds. */
export interface FolderShare {
  folderUid: string
  quantity: number
}

export interface FolderSummary {
  totalCards: number
  uniqueCards: number
  totalValue: number
  slabs: number
  slabValue: number
}

/** `from` / `to` of null mean Unfiled. */
export interface MoveCopiesInput {
  printingId: number
  imageId: number
  from: string | null
  to: string | null
  quantity: number
}

/** Thrown for a bad folder name; callers map it to their own error type (as GradedFieldError is). */
export class FolderNameError extends Error {}

/** Trims a folder name; throws FolderNameError if it is empty or over MAX_FOLDER_NAME characters. */
export function checkFolderName(name: string): string {
  const t = (typeof name === 'string' ? name : '').trim()
  if (!t) throw new FolderNameError('Folder name is required')
  if (t.length > MAX_FOLDER_NAME)
    throw new FolderNameError(`Folder name must be at most ${MAX_FOLDER_NAME} characters`)
  return t
}
