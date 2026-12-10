import type { SqlDb } from '../../../src/main/db/sql'
import { createPriceClient, type PriceClient } from '../../../src/main/prices/client'
import { refreshIntlPrices } from '../../../src/main/prices/refresh'
import { refreshSweepQueue, runSweep, type SweepClient } from './sweep'
import { runPokemonSweep } from './pokemonSweep'
import { runOnePieceSweep } from './onePieceSweep'
import { runRushSweep } from './rushSweep'
import { runGradedPrices } from './gradedPrices'
import type { GradedPriceClient } from '../../../src/main/prices/client'

/** Lookups per alarm run. */
export const PRICE_BATCH = 25
/** After a write: soon enough to feel live, late enough to batch a burst of edits. */
export const PRICE_SOON_MS = 5_000
/** More candidates left and the service is answering. */
export const PRICE_MORE_MS = 60_000
/** Every lookup in the run failed. */
export const PRICE_FAILED_MS = 3_600_000
/** Nothing left to price: look again for prices going stale. */
export const PRICE_IDLE_MS = 21_600_000

/** The env slice the price client needs; `PRICES` is the service binding to the eBay price Worker. */
export interface PriceEnv {
  PRICE_WORKER_URL: string
  PRICES?: { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> }
  /** Browse calls a day for the Chinese Pokémon sweep. Unset or "0" is off; see pokemonSweep.ts. */
  POKEMON_SWEEP_DAILY_CALLS?: string
  /** Browse calls a day for the Japanese One Piece sweep. Unset or "0" is off; see onePieceSweep.ts. */
  ONEPIECE_SWEEP_DAILY_CALLS?: string
  /** Browse calls a day for the Japanese Rush Duel sweep. Unset or "0" is off; see rushSweep.ts. */
  RUSH_SWEEP_DAILY_CALLS?: string
}

/**
 * The price alarm's client, or null when PRICE_WORKER_URL is empty. With the PRICES service binding the
 * lookups go through it (a plain fetch to a workers.dev Worker on the same account can fail with error
 * 1042); the binding ignores the host, so PRICE_WORKER_URL stays the URL base either way.
 */
export function priceClientFor(env: PriceEnv): PriceClient | null {
  if (!env.PRICE_WORKER_URL) return null
  const binding = env.PRICES
  return createPriceClient({
    url: env.PRICE_WORKER_URL,
    ...(binding
      ? { fetchFn: (input: RequestInfo | URL, init?: RequestInit) => binding.fetch(input, init) }
      : {})
  })
}

/** The slice of Durable Object storage the price alarm uses. */
export interface AlarmStorage {
  getAlarm(): Promise<number | null>
  setAlarm(t: number): Promise<void>
}

export interface PriceQueue {
  /**
   * Arm the alarm PRICE_SOON_MS ahead unless one is already due sooner. `paced` (price requests, which
   * come often) also keeps an alarm due within PRICE_MORE_MS, so requests never run the alarm faster
   * than its batch pacing.
   */
  soon(opts?: { paced?: boolean }): Promise<void>
}

/**
 * Arms the alarm at `at` unless one is already set at or before it (or at or before `keepWithin`). A time at or before `nowMs` counts as no
 * alarm: inside an alarm handler `getAlarm()` may still return the alarm that is firing.
 */
async function armBy(
  storage: AlarmStorage,
  at: number,
  nowMs: number,
  keepWithin = at
): Promise<void> {
  const current = await storage.getAlarm()
  if (current !== null && current > nowMs && current <= Math.max(at, keepWithin)) return
  await storage.setAlarm(at)
}

export function alarmQueue(storage: AlarmStorage, now: () => number): PriceQueue {
  return {
    // Never rejects: a write that succeeded must not fail because the alarm could not be armed.
    async soon(opts) {
      try {
        const t = now()
        await armBy(storage, t + PRICE_SOON_MS, t, opts?.paced ? t + PRICE_MORE_MS : undefined)
      } catch (e) {
        console.error('Price alarm could not be queued', e)
      }
    }
  }
}

/**
 * Durable Object start. Arms the alarm when none is set (first start, or a lost alarm) and after any
 * migration ran: a migration can mark prices stale (resetting checked_at), and the idle alarm could
 * otherwise sit up to PRICE_IDLE_MS before pricing them. `soon` keeps an alarm already due sooner.
 */
export async function armOnStart(
  storage: AlarmStorage,
  queue: PriceQueue,
  migrated: number
): Promise<void> {
  if (migrated > 0 || (await storage.getAlarm()) === null) await queue.soon()
}

/**
 * One alarm run: refresh up to PRICE_BATCH, then re-arm (more left and something updated → +60 s;
 * all failed → +1 h; else +6 h). Never throws.
 */
export async function runPriceAlarm(
  db: SqlDb,
  client: PriceClient | null,
  storage: AlarmStorage,
  now: () => Date,
  sweep: SweepClient | null = null,
  opts: {
    limit?: number
    pokemonDailyCalls?: number
    onePieceDailyCalls?: number
    rushDailyCalls?: number
    /** Prices the slabs people own (gradedPrices.ts); left out, none are priced. */
    graded?: GradedPriceClient | null
  } = {}
): Promise<void> {
  let delay = PRICE_IDLE_MS
  try {
    // refreshIntlPrices never rejects; the catch is for anything around it.
    const r = await refreshIntlPrices(db, client, { now: now(), limit: opts.limit ?? PRICE_BATCH })
    if (r.updated === 0 && r.failed > 0) delay = PRICE_FAILED_MS
    else if (r.remaining > 0 && r.updated > 0) delay = PRICE_MORE_MS
  } catch (e) {
    console.error('Price alarm failed', e)
    delay = PRICE_FAILED_MS
  }
  try {
    // Owned slabs' graded prices: a few a run, within their own daily cap.
    const r = await runGradedPrices(db, opts.graded ?? null, now())
    if (r.more && r.priced > 0) delay = Math.min(delay, PRICE_MORE_MS)
  } catch (e) {
    console.error('Graded prices failed', e)
  }
  try {
    // The weekly set sweep; its failures never touch the per-card pacing above.
    const at = now()
    refreshSweepQueue(db, at)
    const r = await runSweep(db, sweep, at)
    if (r.more && r.swept > 0) delay = Math.min(delay, PRICE_MORE_MS)
    // What Yu-Gi-Oh! leaves. Never touches the delay: it takes whichever alarms come anyway.
    else {
      await runPokemonSweep(db, sweep, at, opts.pokemonDailyCalls ?? 0)
      // What Yu-Gi-Oh! and Pokémon leave; it reserves Pokémon's unspent allowance, so it never takes it.
      await runOnePieceSweep(
        db,
        sweep,
        at,
        opts.onePieceDailyCalls ?? 0,
        opts.pokemonDailyCalls ?? 0
      )
      // What the three leave; it reserves Pokémon's and One Piece's unspent allowances.
      await runRushSweep(
        db,
        sweep,
        at,
        opts.rushDailyCalls ?? 0,
        opts.pokemonDailyCalls ?? 0,
        opts.onePieceDailyCalls ?? 0
      )
    }
  } catch (e) {
    console.error('Set sweep failed', e)
  }
  try {
    // Web writes can run while lookups are in flight; keep an earlier alarm they queued.
    const t = now().getTime()
    await armBy(storage, t + delay, t)
  } catch (e) {
    console.error('Price alarm could not re-arm', e)
  }
}
