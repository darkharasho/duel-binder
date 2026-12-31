import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BattleBoard } from '@shared/battle'
import type { BattleRules, BattleSetup } from '@shared/battleSetup'
import { GAME_IDS, type GameId } from '@shared/games'
import type { ScanDraft } from '../resolve'
import type { ScanRow } from '../session'
import { battleRowOf } from '../window/battle'
import {
  bankAll,
  bankCopies,
  boardOf,
  dismissBattle,
  editBattle,
  endBattle,
  moveCard,
  moveFrom,
  pullCard,
  startBattle,
  swapTo,
  syncRows,
  type BattleState,
  type LogRow
} from './log'
import { readBattle, writeBattle, writeSetup } from './store'

/** The shown game's rip battle, as the Scan page works it. */
export interface HubBattle {
  /** The battle on, or the last one, ended; null before any. */
  state: BattleState | null
  board: BattleBoard | null
  start(setup: BattleSetup): void
  /** The same battle again, from zero. */
  restart(): void
  end(): void
  /** Puts an ended battle and its result away. */
  dismiss(): void
  /** Says which side is ripping. */
  swap(side: string): void
  /** New rules and side names for the battle on; it scores every card again. */
  edit(rules: BattleRules, names: Record<string, string>): void
  /** Puts a card (a list row's key, and its entry in the battle) on a side, or leaves it out. */
  move(key: string, id: string, to: string | null): void
  /** Puts a card and all those after it on a side, which is then ripping. */
  moveFrom(key: string, id: string, to: string): void
}

const logRow = (r: ScanRow): LogRow => ({ key: r.key, at: r.addedAt, row: battleRowOf(r) })

type Battles = Record<GameId, BattleState | null>

/**
 * Keeps each game's rip battle: a log of the cards pulled and their sides that follows the scan
 * list while they are on it, and keeps them once they're added to the collection. `game` is the
 * one shown and `rows` its list; the other games' battles wait, untouched.
 */
export function useBattle(
  game: GameId,
  rows: ScanRow[]
): {
  battle: HubBattle
  /** A draft just counted, as the list row `key`. */
  pulled(key: string, draft: ScanDraft): void
  /** Copies of a list row are being added to the collection. */
  banked(key: string, copies: number): void
  /** The list is about to be cleared. */
  clearing(): void
} {
  const [battles, setBattles] = useState<Battles>(
    () => Object.fromEntries(GAME_IDS.map((g) => [g, readBattle(g)])) as Battles
  )
  // The latest, at once: pulls and swaps arriving together keep their order.
  const latest = useRef(battles)
  const gameRef = useRef(game)
  const rowsRef = useRef(rows)
  useEffect(() => {
    gameRef.current = game
    rowsRef.current = rows
  })

  const put = useCallback((g: GameId, next: BattleState | null): void => {
    if (latest.current[g] === next) return
    latest.current = { ...latest.current, [g]: next }
    writeBattle(g, next)
    setBattles(latest.current)
  }, [])
  const change = useCallback(
    (g: GameId, fn: (s: BattleState) => BattleState): void => {
      const s = latest.current[g]
      if (s) put(g, fn(s))
    },
    [put]
  )

  // Every render: the list is a new array each time, and an unchanged one changes nothing here.
  useEffect(() => {
    change(game, (s) => syncRows(s, rows.map(logRow)))
  })

  const pulled = useCallback(
    (key: string, draft: ScanDraft): void =>
      change(draft.game ?? 'ygo', (s) =>
        pullCard(s, logRow({ ...draft, key, quantity: 1, addedAt: Date.now() }))
      ),
    [change]
  )
  // An Add can outlast a game switch, so whichever battle has the card keeps it.
  const banked = useCallback(
    (key: string, copies: number): void =>
      GAME_IDS.forEach((g) => change(g, (s) => bankCopies(s, key, copies))),
    [change]
  )
  const clearing = useCallback(
    (): void => change(gameRef.current, (s) => (s.over ? bankAll(s) : s)),
    [change]
  )

  const actions = useMemo((): Omit<HubBattle, 'state' | 'board'> => {
    const begin = (setup: BattleSetup, fresh: boolean): void => {
      const g = gameRef.current
      writeSetup(g, setup)
      put(g, startBattle(g, setup, rowsRef.current.map(logRow), latest.current[g], fresh))
    }
    /** A card by its list row, or by its entry once it has left the list. */
    const card = (s: BattleState, key: string, id: string): LogRow | undefined => {
      const row = rowsRef.current.find((r) => r.key === key)
      return s.entries.find((e) => e.id === id) ?? (row && logRow(row))
    }
    return {
      start: (setup) => begin(setup, false),
      restart: () => {
        const s = latest.current[gameRef.current]
        if (s) begin(s.setup, true)
      },
      end: () => change(gameRef.current, endBattle),
      dismiss: () => change(gameRef.current, dismissBattle),
      swap: (side) => change(gameRef.current, (s) => swapTo(s, side)),
      edit: (rules, names) => {
        change(gameRef.current, (s) => editBattle(s, rules, names))
        const s = latest.current[gameRef.current]
        if (s) writeSetup(gameRef.current, s.setup)
      },
      move: (key, id, to) =>
        change(gameRef.current, (s) => {
          const c = card(s, key, id)
          return c ? moveCard(s, { key: c.key, at: c.at, row: c.row }, id, to) : s
        }),
      moveFrom: (key, id, to) =>
        change(gameRef.current, (s) => {
          const c = card(s, key, id)
          return c
            ? moveFrom(s, { key: c.key, at: c.at, row: c.row }, id, to, rowsRef.current.map(logRow))
            : s
        })
    }
  }, [change, put])

  const state = battles[game]?.dismissed ? null : battles[game]
  const battle = useMemo(
    (): HubBattle => ({ ...actions, state, board: state && boardOf(state) }),
    [actions, state]
  )
  return { battle, pulled, banked, clearing }
}
