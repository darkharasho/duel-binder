import type { GameId } from '@shared/games'
import { parseSetup, type BattleSetup } from '@shared/battleSetup'
import { parseBattle, type BattleState } from './log'

export interface BattlePreset {
  name: string
  setup: BattleSetup
}

const battleKey = (game: GameId): string => `scan.battle.${game}`
const setupKey = (game: GameId): string => `scan.battle.setup.${game}`
const presetsKey = (game: GameId): string => `scan.battle.presets.${game}`

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Full or unavailable storage only costs what a restart would have brought back.
  }
}

export const readBattle = (game: GameId): BattleState | null =>
  parseBattle(read(battleKey(game)), game)
export const writeBattle = (game: GameId, s: BattleState | null): void => write(battleKey(game), s)

/** The setup a game's last battle was started or edited with. */
export const readSetup = (game: GameId): BattleSetup | null =>
  parseSetup(read(setupKey(game)), game)
export const writeSetup = (game: GameId, s: BattleSetup): void => write(setupKey(game), s)

export function readPresets(game: GameId): BattlePreset[] {
  const saved = read(presetsKey(game))
  if (!Array.isArray(saved)) return []
  return saved.flatMap((p: unknown) => {
    const { name, setup } = (typeof p === 'object' && p !== null ? p : {}) as Record<
      string,
      unknown
    >
    const parsed = parseSetup(setup, game)
    return typeof name === 'string' && name && parsed ? [{ name, setup: parsed }] : []
  })
}
export const writePresets = (game: GameId, p: BattlePreset[]): void => write(presetsKey(game), p)
