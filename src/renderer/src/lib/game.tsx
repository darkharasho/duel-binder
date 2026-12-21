/* eslint-disable react-refresh/only-export-components -- the provider and its hook belong together */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { GAMES, gameOfId, type CardAspect, type GameDef, type GameId } from '@shared/games'
import { decksAvailable } from '@shared/decks/formats'
import { api } from '@/lib/api'

export interface GameState {
  /** The game every page shows. */
  game: GameId
  def: GameDef
  /** The games this account may switch between; the switch shows only with more than one. */
  available: GameId[]
  setGame(g: GameId): Promise<void>
}

/**
 * Query key roots that are the same whichever game shows (the account, sync and app status), so
 * a game switch keeps them; every other query is reset. A root belongs here only if nothing under
 * it depends on the game: a game's rows kept here would show under the other game. The list is
 * pinned by a test (game-switch.test.tsx), so adding to it is a deliberate edit.
 */
export const GAME_FREE: ReadonlySet<string> = new Set([
  'account',
  'sync',
  'me',
  'update',
  'app',
  'images',
  'phone'
])

const YGO_ONLY: { game: GameId; available: GameId[] } = { game: 'ygo', available: ['ygo'] }

/** Whether a query's rows belong to the game shown (so a switch drops them). */
const ofGame = (q: { queryKey: readonly unknown[] }): boolean =>
  !GAME_FREE.has(String(q.queryKey[0]))

/**
 * Set while this window switches the game. Main says data changed when the game does; the switch
 * reloads every page itself, so the data-changed refetch would only do the same reads twice.
 */
let switching = false
export const switchingGame = (): boolean => switching

/** Outside a provider (a page rendered on its own, in tests) everything is Yu-Gi-Oh!. */
const GameContext = createContext<GameState>({
  ...YGO_ONLY,
  def: GAMES.ygo,
  setGame: async () => {}
})

export const useGame = (): GameState => useContext(GameContext)

/**
 * The game being switched to, until its pages have loaded: the switches show it at once, with a
 * spinner, so a slow switch doesn't look like a missed tap. Its own context, so the spinner coming
 * and going re-renders only the switches, not every page and card that reads the game.
 */
const SwitchingContext = createContext<GameId | null>(null)
export const useSwitchingTo = (): GameId | null => useContext(SwitchingContext)

/**
 * The aspect of a card's art frame: the card's own game's, read from its id (a Pokémon id is in its
 * own range, so a friend's or a scanned card of either game is framed right), else the game shown.
 */
export function useCardAspect(imageId?: number): CardAspect {
  const { game } = useGame()
  return GAMES[imageId !== undefined && imageId > 0 ? gameOfId(imageId) : game].cardAspect
}

/** The game a card is of: read from its id like the aspect, else the game shown. */
export function useCardGame(imageId?: number): GameId {
  const { game } = useGame()
  return imageId !== undefined && imageId > 0 ? gameOfId(imageId) : game
}

/** Whether a page is in this game: Scan (and its Sessions) and the Pokédex only for a game that has them. */
export function pageInGame(page: string, def: GameDef): boolean {
  if (page === 'pokedex') return def.features.pokedex
  if (page === 'decks') return decksAvailable(def.id)
  return (page !== 'scan' && page !== 'sessions') || def.features.scan
}

/**
 * Knows the game shown and the games available, from `api.games`. It reads them again after any
 * data or account change (a sign-in, sign-out or deleted account can reset the game), and when
 * the game differs from the one shown it resets every game's query, so no page keeps the old
 * game's rows. With a `fallback`, that shows until the first read lands and no page reads before it.
 */
export function GameProvider({
  children,
  fallback
}: {
  children: React.ReactNode
  fallback?: React.ReactNode
}): React.JSX.Element {
  const qc = useQueryClient()
  const [known, setKnown] = useState<typeof YGO_ONLY | null>(null)
  const shown = useRef<GameId | null>(null)
  // Reads can overlap (a switch and its data-changed event); only the latest one lands.
  const reads = useRef(0)
  const fellBack = useRef(false)
  const [switchingTo, setSwitchingTo] = useState<GameId | null>(null)
  // Only the latest switch clears the spinner or shows its game.
  const switches = useRef(0)
  // The game the latest switch is going to, until it lands.
  const target = useRef<GameId | null>(null)
  // The app is told about switches one at a time, in the order picked, so it ends on the last pick.
  const told = useRef<Promise<void>>(Promise.resolve())
  /**
   * Each game's rows as a switch away from it left them, shown at once when switching back (and
   * refetched behind them), so a switch back isn't a blank page. Dropped on any account change.
   */
  const saved = useRef(new Map<GameId, { key: readonly unknown[]; data: unknown; at: number }[]>())

  const read = useCallback(async (): Promise<void> => {
    const n = ++reads.current
    let next = YGO_ONLY
    try {
      const [available, game] = await Promise.all([api.games.available(), api.games.active()])
      next = { game, available }
      fellBack.current = false
    } catch {
      // Unreadable (offline web, a failed IPC): Yu-Gi-Oh!, which every account has. The requests
      // must agree with the page, so the app is asked to show Yu-Gi-Oh! too (the web api already
      // falls back to it on its own; this is for main and the phone's store). Once per failure
      // run: the phone's setActive always fires a data change, which reads again.
      if (!fellBack.current) {
        fellBack.current = true
        await api.games.setActive('ygo').catch(() => {})
      }
    }
    if (n !== reads.current) return
    const before = shown.current
    shown.current = next.game
    setKnown((k) =>
      k && k.game === next.game && k.available.join() === next.available.join() ? k : next
    )
    // Query keys don't name the game, so the old game's rows are dropped, not just refetched.
    if (before !== null && before !== next.game) {
      saved.current.clear()
      void qc.resetQueries({ predicate: ofGame })
    }
  }, [qc])

  useEffect(() => {
    void read()
    // A switch's own data change is skipped: the switch shows the game itself and reads after.
    // Read now, it could land first and take the switch for an outside change, dropping the rows
    // kept for a switch back.
    const offData = api.app.onDataChanged(() => {
      if (!switching) void read()
    })
    const offAccount = api.account.onChange(() => {
      saved.current.clear()
      void read()
    })
    return () => {
      offData()
      offAccount()
    }
  }, [read])

  const setGame = useCallback(
    async (g: GameId): Promise<void> => {
      // A pick while another switch is on its way counts against that switch's game: picking the
      // game still shown goes back to it, rather than being dropped as already shown.
      if ((target.current ?? shown.current) === g) return
      const n = ++switches.current
      target.current = g
      const done = (): void => {
        if (n !== switches.current) return
        target.current = null
        setSwitchingTo(null)
      }
      setSwitchingTo(g)
      const tell = told.current.then(async () => {
        switching = true
        try {
          await api.games.setActive(g)
        } finally {
          switching = false
        }
      })
      told.current = tell.catch(() => {})
      try {
        await tell
      } catch (e) {
        done()
        throw e
      }
      // A later pick takes over; it shows its own game once the app has it.
      if (n !== switches.current) return
      // Read after the wait: a quicker switch may have landed meanwhile, and these rows are its.
      const from = shown.current
      if (from === g) {
        done()
        return
      }
      // Main shows `g` now: switch at once, not after reading it back (which queued behind the
      // pages' refetches, keeping the old game on screen for half a second).
      reads.current++
      if (from !== null) {
        const rows = qc
          .getQueryCache()
          .findAll({ predicate: ofGame })
          .filter((q) => q.state.status === 'success')
          .map((q) => ({ key: q.queryKey, data: q.state.data, at: q.state.dataUpdatedAt }))
        saved.current.set(from, rows)
      }
      shown.current = g
      setKnown((k) => ({ game: g, available: k?.available ?? YGO_ONLY.available }))
      // The spinner stays until the pages on screen have the new game's rows.
      void qc.resetQueries({ predicate: ofGame }).then(done, done)
      // Refetching already (the reset), but the game's last rows show meanwhile.
      for (const r of saved.current.get(g) ?? [])
        qc.setQueryData(r.key, r.data, { updatedAt: r.at })
      saved.current.delete(g)
      // Stale, so a page opened later refetches too (its rows may predate a sync).
      void qc.invalidateQueries({ predicate: ofGame, refetchType: 'none' })
      await read()
    },
    [qc, read]
  )

  const value = useMemo<GameState>(() => {
    const { game, available } = known ?? YGO_ONLY
    return { game, available, def: GAMES[game], setGame }
  }, [known, setGame])

  if (!known && fallback !== undefined) return <>{fallback}</>
  return (
    <GameContext.Provider value={value}>
      <SwitchingContext.Provider value={switchingTo}>{children}</SwitchingContext.Provider>
    </GameContext.Provider>
  )
}
