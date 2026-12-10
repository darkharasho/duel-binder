import { DurableObject } from 'cloudflare:workers'
import type { SqlDb } from '../../../src/main/db/sql'
import {
  createPrintingArtResolver,
  type PrintingArtResolver
} from '../../../src/main/yugipedia/artResolver'
import { createTcgplayerLookup } from '../../../src/main/tcgplayer/catalog'
import { createYugipediaClient } from '../../../src/main/yugipedia/client'
import { handle, type Env } from './app'
import { withAppCors } from './appCors'
import { bindingSender } from './emailSend'
import { createAnonImageQuota, createImageQuota, createMissCache, edgeImage } from './images'
import { doSql } from './doSql'
import { areaOf, createCostMeter } from './meter'
import { flushCosts } from './costs'
import { migrateServer } from './migrate'
import { handArtRoute } from './handArt'
import { opArtRoute } from './opArt'
import { appBundlesRoute } from './appBundles'
import { rulesPackRoute } from './rulesPack'
import { catalogSnapshotRoute } from './catalogSnapshot'
import { thumbsRoute } from './thumbs'
import { traceUploadRoute } from './traces'
import { alarmQueue, armOnStart, priceClientFor, runPriceAlarm, type PriceQueue } from './prices'
import { sweepClientFor } from './sweep'
import { gradedClientFor } from './gradedPrices'
import { pokemonDailyCalls } from './pokemonSweep'
import { onePieceDailyCalls } from './onePieceSweep'
import { rushDailyCalls } from './rushSweep'
import { handleSite } from './site/handler'
import { routeHost, withAssetCache } from './site/host'
import { createReleaseSource, type Downloads } from './site/releases'
import { cachedSupporterNames } from './site/supporterNames'

export interface WorkerEnv extends Env {
  STORE: DurableObjectNamespace<Store>
  ASSETS: Fetcher
  IMAGES: R2Bucket
  GITHUB_TOKEN?: string
  /** Service binding to the eBay price Worker; see priceClientFor. */
  PRICES?: Fetcher
  /** Cloudflare Email Sending binding (`[[send_email]]`); email sign-in also needs EMAIL_SIGN_IN = "on". */
  EMAIL?: SendEmail
  /** Browse calls a day for the Chinese Pokémon sweep (wrangler.toml); see pokemonSweep.ts. */
  POKEMON_SWEEP_DAILY_CALLS?: string
  /** Browse calls a day for the Japanese One Piece sweep (wrangler.toml); see onePieceSweep.ts. */
  ONEPIECE_SWEEP_DAILY_CALLS?: string
  /** Browse calls a day for the Japanese Rush Duel sweep (wrangler.toml); see rushSweep.ts. */
  RUSH_SWEEP_DAILY_CALLS?: string
}

/** The single Durable Object holding the catalog and every user's collection. */
export class Store extends DurableObject<WorkerEnv> {
  private readonly db: SqlDb
  private readonly yugipedia = createYugipediaClient({ version: 'portal' })
  private readonly printingArt: PrintingArtResolver
  private readonly prices: PriceQueue
  private readonly imageQuota = createImageQuota(Date.now)
  private readonly anonImageQuota = createAnonImageQuota(Date.now)
  private readonly anonMisses = createMissCache(Date.now)
  private readonly meter = createCostMeter(Date.now)

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    super(ctx, env)
    this.db = doSql(ctx.storage, (read, written) => this.meter.rows(read, written))
    this.printingArt = createPrintingArtResolver({
      db: this.db,
      client: this.yugipedia,
      quickUrl: createTcgplayerLookup(this.db)
    })
    this.prices = alarmQueue(ctx.storage, Date.now)
    void ctx.blockConcurrencyWhile(async () => {
      // First start, a lost alarm, or a migration that may have marked prices stale: price soon.
      await armOnStart(ctx.storage, this.prices, migrateServer(this.db))
    })
  }

  /** Keeps eBay prices fresh for every printing any user owns; re-arms itself. */
  async alarm(): Promise<void> {
    await this.meter.run('price alarm', () => this.priceAlarm())
    this.flushCosts()
  }

  private priceAlarm(): Promise<void> {
    return runPriceAlarm(
      this.db,
      priceClientFor(this.env),
      this.ctx.storage,
      () => new Date(),
      sweepClientFor(this.env),
      {
        pokemonDailyCalls: pokemonDailyCalls(this.env.POKEMON_SWEEP_DAILY_CALLS),
        onePieceDailyCalls: onePieceDailyCalls(this.env.ONEPIECE_SWEEP_DAILY_CALLS),
        rushDailyCalls: rushDailyCalls(this.env.RUSH_SWEEP_DAILY_CALLS),
        graded: gradedClientFor(this.env)
      }
    )
  }

  /** Writes the meter's totals about once a minute, outside any request so it isn't counted. */
  private flushCosts(): void {
    if (!this.meter.due()) return
    try {
      flushCosts(this.db, this.meter.take(), new Date())
    } catch (e) {
      // Counting must never fail a request; this minute's totals are dropped.
      console.error('request_costs flush failed', e)
    }
  }

  async fetch(req: Request): Promise<Response> {
    const res = await this.meter.run(areaOf(new URL(req.url).pathname), () => this.route(req))
    this.flushCosts()
    return res
  }

  private route(req: Request): Promise<Response> {
    return handle(req, {
      db: this.db,
      assets: this.env.ASSETS,
      images: this.env.IMAGES,
      training: this.env.IMAGES,
      traces: this.env.IMAGES,
      imageQuota: this.imageQuota,
      anonImageQuota: this.anonImageQuota,
      anonMisses: this.anonMisses,
      printingArt: this.printingArt,
      yugipediaArt: async (filePageId) =>
        (await this.yugipedia.imageUrlsByPageId([filePageId])).get(filePageId) ?? null,
      prices: this.prices,
      env: this.env,
      email: this.env.EMAIL ? bindingSender(this.env.EMAIL) : undefined,
      meter: this.meter,
      storageBytes: () => this.ctx.storage.sql.databaseSize,
      now: () => new Date(),
      fetch: (input, init) => fetch(input, init)
    })
  }
}

/** Cloudflare's per-colo cache; absent outside the Workers runtime (tests). */
const edgeCache = (): Cache | null =>
  typeof caches === 'undefined' ? null : (caches as unknown as { default: Cache }).default

// Created on the first site request, once env (and the optional GitHub token) is known.
let downloads: (() => Promise<Downloads>) | null = null

export default {
  async fetch(req, env, ctx) {
    const route = routeHost(new URL(req.url), env.SITE_URL)
    if (route.kind === 'site') {
      downloads ??= createReleaseSource({
        fetch: (i, n) => fetch(i, n),
        now: () => new Date(),
        token: env.GITHUB_TOKEN
      })
      return handleSite(req, {
        appUrl: env.PUBLIC_URL,
        assets: env.ASSETS,
        downloads,
        supporterNames: () => {
          const url = `${env.PUBLIC_URL}/api/supporters/names`
          return cachedSupporterNames(caches.default, url, () =>
            env.STORE.get(env.STORE.idFromName('main')).fetch(new Request(url))
          )
        }
      })
    }
    if (route.kind === 'redirect') return Response.redirect(route.location, 301)
    const path = new URL(req.url).pathname
    if (route.kind === 'app-asset') return withAssetCache(path, await env.ASSETS.fetch(req))
    if (route.kind === 'scan-asset')
      return withAssetCache(
        path,
        await env.ASSETS.fetch(new Request(new URL(route.asset, req.url), req))
      )
    const store = (r: Request): Promise<Response> =>
      env.STORE.get(env.STORE.idFromName('main')).fetch(r)
    // A donated trace's files go straight to R2, checked by their upload token alone.
    const traceFile = await traceUploadRoute(req, env.IMAGES, env.ADMIN_TOKEN, Date.now())
    if (traceFile) return traceFile
    const snapshot = await catalogSnapshotRoute(req, env.IMAGES, env.ADMIN_TOKEN)
    if (snapshot) return snapshot
    const bundles = await appBundlesRoute(req, env.IMAGES, env.ADMIN_TOKEN, edgeCache())
    if (bundles) return withAppCors(req, bundles)
    const rules = await rulesPackRoute(req, env.IMAGES, env.ADMIN_TOKEN, edgeCache())
    if (rules) return withAppCors(req, rules)
    const thumbs = await thumbsRoute(req, env.IMAGES, env.ADMIN_TOKEN)
    if (thumbs) return thumbs
    const opArt = await opArtRoute(req, env.IMAGES, env.ADMIN_TOKEN)
    if (opArt) return opArt
    const handArt = await handArtRoute(req, env.IMAGES, env.ADMIN_TOKEN)
    if (handArt) return handArt
    const art = await edgeImage(req, env.IMAGES, edgeCache(), (p) => ctx.waitUntil(p), store)
    // CORS after the cache, so the cached copy stays the same for every origin.
    if (art) return withAppCors(req, art)
    return store(req)
  }
} satisfies ExportedHandler<WorkerEnv>
