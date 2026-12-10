import { useCallback, useSyncExternalStore } from 'react'
import { GAMES, type GameId } from '@shared/games'
import { isLanguage, type Language, type LanguageFilter } from '@shared/languages'
import { useGame } from '@/lib/game'

/**
 * Where a game's choice is remembered. The English-first games share one, so a language picked in
 * one holds in the others; a game that starts elsewhere (Rush Duel, Japanese only) keeps its own,
 * so English picked for Yu-Gi-Oh! doesn't leave it on an empty view.
 */
const keyOf = (game: GameId): string =>
  GAMES[game].defaultLanguage === 'en' ? 'language.filter' : `language.filter.${game}`

/** What the filter starts as in a game, and what clearing the filters returns it to. */
export const defaultLanguageOf = (game: GameId): LanguageFilter => GAMES[game].defaultLanguage

// Set only when localStorage rejects a write, so the choice still holds for the session.
const memoryFallback = new Map<string, LanguageFilter>()

function read(game: GameId): LanguageFilter {
  const key = keyOf(game)
  const remembered = memoryFallback.get(key)
  if (remembered !== undefined) return remembered
  try {
    const v = localStorage.getItem(key)
    return v === 'all' || isLanguage(v) ? v : defaultLanguageOf(game)
  } catch {
    return defaultLanguageOf(game)
  }
}

// localStorage is the source of truth (re-read on every snapshot); the listeners just wake
// every mounted consumer so the Collection and Sets pages agree without a remount.
const listeners = new Set<() => void>()
const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb)
  // Another window, such as the scan window, sharing this localStorage changed it.
  window.addEventListener('storage', cb)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', cb)
  }
}

function write(game: GameId, f: LanguageFilter): void {
  const key = keyOf(game)
  try {
    localStorage.setItem(key, f)
    memoryFallback.delete(key)
  } catch {
    memoryFallback.set(key, f) // storage unavailable: remembered for this session only
  }
  listeners.forEach((cb) => cb())
}

/**
 * The language filter of the game shown, remembered in localStorage, and its default (English,
 * or Japanese for Rush Duel).
 */
export function useLanguageFilter(): [LanguageFilter, (f: LanguageFilter) => void, LanguageFilter] {
  const { game } = useGame()
  const filter = useSyncExternalStore(subscribe, () => read(game))
  const set = useCallback((f: LanguageFilter) => write(game, f), [game])
  return [filter, set, defaultLanguageOf(game)]
}

/**
 * The language the filter says cards are in. English is left out: it's only the filter's default,
 * so it says nothing about a card in hand.
 */
export function printedLanguage(filter: LanguageFilter): Language | null {
  return filter === 'all' || filter === 'en' ? null : filter
}

export function matchesLanguage(filter: LanguageFilter, language: Language): boolean {
  return filter === 'all' || filter === language
}

interface InLanguage {
  setName: string
  language: Language
}

/**
 * Which of these sets (or printings) the filter lists. English also takes the Asian-English sets
 * that never came out in English, such as Essential Selection 01: their cards are printed in
 * English. An Asian-English set sharing an English set's name is that set's Asian printing, so it
 * stays under Asian-English alone.
 */
export function setLanguageMatcher(
  filter: LanguageFilter,
  sets: readonly InLanguage[]
): (s: InLanguage) => boolean {
  if (filter !== 'en') return (s) => matchesLanguage(filter, s.language)
  const english = new Set(sets.filter((s) => s.language === 'en').map((s) => s.setName))
  return (s) => s.language === 'en' || (s.language === 'ae' && !english.has(s.setName))
}
