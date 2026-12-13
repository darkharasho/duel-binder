import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { FinishLock } from '@shared/scan/finish'
import type { GameId } from '@shared/games/types'
import type { LookModel } from '@shared/scan/look'
import type { TiltModel } from '@shared/scan/tilt'
import { pickByRead, TILT_READ_PAIRS } from '@shared/scan/tiltRead'
import { cuesOver, type RarityCues } from '@shared/scan/rarity'
import type { Language } from '@shared/languages'
import type { CardLanguage } from '@shared/scan/language'
import { tellPokemonLanguage, type PokemonTextLanguage } from '@shared/scan/pokemonLanguage'
import { SCAN_PROFILES, type ScanProfile } from '@shared/scan/profiles'
import { GAMES } from '@shared/games'
import { parseSlabLabel, type SlabRead } from '@shared/scan/slabLabel'
import { reverseRefStats } from '@shared/scan/reverseHolo'
import {
  ABSENT_MS,
  ART_MAX_DISTANCE,
  LANGUAGE_MAX_READS,
  LANGUAGE_RETRY_FRAMES,
  AUTO_PHOTO_MS,
  AUTO_PHOTO_TRIES,
  PHOTO_FRAMES,
  PHOTO_GAP_MS,
  PKM_PHOTO_REPRINT_LEAD,
  RARITY_MAX_READINGS,
  STABLE_FRAMES,
  TILT_MIN_FRAMES,
  TILT_MIN_MOTION,
  TILT_MS,
  TILT_READ_MS,
  TILT_RETRY_MS
} from '@shared/scan/thresholds'
import type { FingerprintStatus, OcrBand, ScanPrinting } from '@shared/scan/types'
import type { PokemonLanguage, ScanStatus } from '@shared/scanWindow'
import { api } from '@/lib/api'
import { isPhone } from '@/lib/platform'
import { ascPair } from './ascVersion'
import { centreCrop, type CropRect } from './crop'
import { shiftQuad } from './vision/framing'
import type { EngineFactory, FrameSignals, RawSignals, ScanEngine } from './engine'
import {
  describeLook,
  readChoicesFor,
  resolveSignals,
  withRarityByLook,
  withRarityByTilt,
  type ScanDraft,
  type ScanOutcome
} from './resolve'
import { createFrameTimes, type FrameTiming } from './frameTimes'
import { sameSpot } from './sameSpot'
import { createShowingTracker, showingKey } from './tracker'
import {
  createTraceSampler,
  newTraceSession,
  outcomeName,
  recordLookups,
  scanTraceOn,
  traceLine
} from './scanTrace'
import type { Quad } from './vision/detect'

/**
 * The least time from one frame's start to the next's: about five analyses a second. A frame that
 * takes longer is followed at once, not at the next multiple of it.
 */
const FRAME_MS = 200
/** Engine failures in a row before scanning stops; each waits twice as long as the last. */
const MAX_FAILURES = 5
const FIRST_BACKOFF_MS = 500
/**
 * Budgets for the main-process calls a frame waits on, so a call that never settles can't hold
 * the loop (which skips frames while one is in flight) forever. Telling a card's language reads
 * up to three models, each maybe starting cold, so it gets the most; past it the language counts
 * as unknown.
 */
const FINGERPRINTS_TIMEOUT_MS = 20_000
/** How often a running fingerprint download is asked how far along it is. */
const ART_PROGRESS_MS = 400
/** How often a game with no fingerprint file looks for one while scanning. */
const ART_RECHECK_MS = 60_000
/**
 * How often a game with a fingerprint file looks for a newer one while scanning, so a scanner left
 * open for a stream picks up a catalog run's new art. The check of an unchanged file is a 304.
 */
const ART_UPDATE_CHECK_MS = 60 * 60_000
const LOOKUP_TIMEOUT_MS = 30_000
const LANGUAGE_TIMEOUT_MS = 20_000
/** A live frame cuts a slab's label out at most this often: the cut costs about 10 ms. */
const SLAB_LABEL_EVERY_MS = 600
/** A label cut this long ago still goes with a slab counted now (the same slab, still held). */
const SLAB_LABEL_KEPT_MS = 3000
/** A card whose art was seen in a slab this lately counts as one (SLAB_SEEN_MS). */
const SLAB_SEEN_MS = 3000
/**
 * A shown camera whose picture hasn't moved for this long is taken as frozen (a stream the
 * system muted in the background, or one that died without ending) and handed to onStalled.
 */
const STALL_MS = 5000
/** Whether a card undecided since `since`, with `taken` photos already, is due another. */
/**
 * The profile a game's scan loop reads frames with; none while the game's scanner is off. Rush has
 * a profile for its nightly fingerprints before it has a resolver, and a frame of it read now
 * would fall into Yu-Gi-Oh!'s resolver.
 */
export function loopProfile(game: GameId): ScanProfile | undefined {
  return GAMES[game].features.scan ? SCAN_PROFILES[game] : undefined
}

export const autoPhotoDue = (since: number, taken: number, now: number): boolean =>
  now - since >= AUTO_PHOTO_MS && taken < AUTO_PHOTO_TRIES

/** How long a failed photo's message stays once nothing's in view. */
const PHOTO_FAILED_MS = 4000

/** p, or a rejection once ms pass. */
function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), ms)
  })
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer))
}

export type { ScanStatus }

export interface ScanLoopOptions {
  videoRef: RefObject<HTMLVideoElement | null>
  engineFactory: EngineFactory
  /**
   * The game whose cards are scanned. Changing it throws the engine away and starts one on the
   * other game's fingerprints, so no frame is ever matched against the wrong game's art.
   */
  game: GameId
  /** A camera stream is up and scanning isn't paused. */
  running: boolean
  /** Names the picked sets (or any set); changing it starts a fresh showing. */
  setKey: string
  /** The picked sets' printings, together; null for any set, undefined while they load. */
  setPrintings: ScanPrinting[] | null | undefined
  defaultRarity: string | null
  /** Magic only: the session's finish lock; 'auto' when left out. */
  finishLock?: FinishLock
  /**
   * The "All slabs" switch: cards count as graded slabs only while it's on. A slab the scanner
   * sees on its own isn't one until then (too many raw cards looked like slabs), though what it
   * saw still finds the label to read.
   */
  assumeSlab?: boolean
  /**
   * Pokémon only: the language live frames take every card to be in, so its art alone is searched
   * and no frame waits on reading its language. A photo still reads it, this being its fallback.
   */
  language?: PokemonLanguage | null
  /** The language a card with no code read is taken in (printedLanguage). */
  filterLanguage?: Language | null
  /**
   * The rarity look model, to read a rarity by after the name and frame rules can't, or null for
   * the rules alone. The phone scanner passes it; the desktop webcam, where it gains nothing,
   * doesn't. With it, the worker measures each frame's look features too. Yu-Gi-Oh's only: it's
   * never used on a game whose profile has no rarity look.
   */
  lookModel?: LookModel | null
  /**
   * Tilt models by game, for reading a counted card's rarity from the live frames while it stays
   * in view; a game without one, or a scanner without them (Stream), never reads one.
   */
  tiltModels?: Partial<Record<GameId, TiltModel>> | null
  /** Counts a card; returns the counted row's id, without which the row is never read. */
  onDraft: (d: ScanDraft) => string | void
  /**
   * A read of row `rowId`'s rarity picked another printing: the counted draft on it (still
   * flagged). Called at most once per row, never with the printing it counted on.
   */
  onRarityRead?: (rowId: string, draft: ScanDraft) => void
  /**
   * Row `rowId` was counted in a graded slab and its label read: what it says (grader, grade,
   * cert), only when it said something. Called at most once per row, after the count.
   */
  onSlabRead?: (rowId: string, read: SlabRead) => void
  /** The camera's picture stopped moving; reopening the camera is the cure. */
  onStalled?: () => void
  /**
   * Read the whole picture when the preview's centre crop keeps finding no card (framing.ts): a
   * desktop webcam, where a card is often held off to one side and the crop can't be aimed. The
   * phone, aimed at the card, reads the crop alone.
   */
  wholeFrame?: boolean
  /**
   * Live frames wider than this come shrunk to it (photos never are): the phone's 4K camera gives
   * frames over twice the desktop's, which cost the slower phone ~3x the time to look at, and a
   * card held up to the phone fills enough of a 1080-wide frame to read.
   */
  maxFrameWidth?: number
  /** Measure where each frame's time goes, for a timing readout (ScanLoop's timing). */
  timings?: boolean
}

export interface ScanLoop {
  status: ScanStatus
  /** After scanning stopped on errors: starts over with a fresh init. */
  retry: () => void
  /** Looks hard at what's in view for a few seconds, and counts the card it names. */
  takePhoto: () => void
  /** The card's outline in the scanned crop's pixels, and the crop's size, for drawing over the preview. */
  outline: { quad: Quad; width: number; height: number } | null
  /** null until the engine has been given the fingerprint file (or found there is none). */
  artReady: boolean | null
  /** Where the fingerprint file stands, once checked. */
  artData: FingerprintStatus | null
  /** With the timings option: the latest frames' median times; null before the first. */
  timing: FrameTiming | null
}

const sameStatus = (a: ScanStatus, b: ScanStatus): boolean =>
  a.kind === b.kind &&
  (a.kind !== 'added' ||
    (b.kind === 'added' && a.name === b.name && a.setCode === b.setCode && a.guess === b.guess)) &&
  (a.kind !== 'counted-already' || (b.kind === 'counted-already' && a.name === b.name))

/**
 * A counted card whose rarity was unsure, read from the live frames while it stays in view. The
 * loop never waits on it: frames carry `tilt` for the worker to keep, and a reading is asked for
 * now and then; a usable pick updates the counted row once (onRarityRead).
 */
interface RarityRead {
  rowId: string
  /** The draft as counted. */
  draft: ScanDraft
  finishes: string[]
  model: TiltModel
  pairs: readonly (readonly [string, string])[]
  game: GameId
  /** The engine keeping its frames, which a later game's engine never has. */
  engine: ScanEngine
  /** The card's artworks (the draft's and its card's printings'): a frame matching one is the card. */
  imageIds: number[]
  /** The card's outline when last kept (or counted): one elsewhere is another card. */
  quad: Quad | null
  /** When its row counted, on the loop's clock. */
  since: number
  /** When the first of the frames since one was last kept was grabbed. */
  missSince: number | null
  /** When the worker may next be asked for a reading. */
  nextRead: number
  /** A reading is in flight: the worker is serial, so one at a time. */
  reading: boolean
}

/**
 * A counted Pokémon card flagged to pick its printing (a Gem Pack card on its stand-in version,
 * its foil's pattern not yet seen), while it stays in view: the frames that go on naming it for
 * sure, on one printing, STABLE_FRAMES in a row, settle its row on that printing (onRarityRead).
 */
interface VersionRead {
  rowId: string
  /** The card's showingKey: a frame of it on any of its versions is the card. */
  key: string
  /** The printing the latest frames named it on for sure, and in how many in a row. */
  printingId: number | null
  frames: number
}

/**
 * The part of the video's current frame the preview shows (its centre crop), at full camera
 * resolution, as a bitmap for the engine to hand to its worker: the pixels are never copied on
 * the UI thread.
 */
/** Dev builds of the app, not their tests, keep frames for replaying a live failure. */
const KEEP_FRAMES = import.meta.env.DEV && import.meta.env.MODE !== 'test'

/** Every DEBUG_EVERY-th frame is kept in a dev build: encoding a 4K frame isn't free. */
const DEBUG_EVERY = 3

/** What's known of a Pokémon card's language before any read of it. */
const NO_POKEMON_LANGUAGE = {
  quad: null as Quad | null,
  reads: 0,
  // Frames since the last read, once they're down to LANGUAGE_RETRY_FRAMES apart.
  since: 0,
  read: null as PokemonTextLanguage
}

const NO_POKEMON_NAMES = { quad: null as Quad | null, reads: [] as string[][] }

/** One frame's ms in the worker and in resolving it, with what it came to, for timing a scan. */
type FrameTime = [
  analyzeMs: number,
  resolveMs: number,
  outcome: ScanOutcome['kind'],
  counted: boolean
]

/** The frame as a JPEG, drawn before the engine takes it; null on the frames skipped. */
function debugShot(
  frame: ImageBitmap,
  width: number,
  height: number,
  l: { debugFrames: number }
): Promise<Blob> | null {
  if (l.debugFrames++ % DEBUG_EVERY !== 0) return null
  const canvas = new OffscreenCanvas(width, height)
  canvas.getContext('2d')?.drawImage(frame, 0, 0)
  return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
}

/** The widest frame the admin scan trace keeps. */
const TRACE_MAX_WIDTH = 1920

/**
 * The frame drawn for the admin scan trace before the engine takes it (cheap: no encode); null
 * where there's no OffscreenCanvas. Encoded only if the trace keeps its picture.
 */
export function traceSnapshot(frame: ImageBitmap): OffscreenCanvas | null {
  if (typeof OffscreenCanvas === 'undefined') return null
  // At most 1080p, as the photo tests read: a 4K frame drawn whole costs 4x the memory and time.
  const scale = Math.min(1, TRACE_MAX_WIDTH / frame.width)
  const width = Math.round(frame.width * scale)
  const height = Math.round(frame.height * scale)
  const canvas = new OffscreenCanvas(width, height)
  canvas.getContext('2d')?.drawImage(frame, 0, 0, width, height)
  return canvas
}

/** The camera's name, for the trace. */
function cameraLabel(video: HTMLVideoElement): string {
  const stream = video.srcObject as MediaStream | null
  return typeof stream?.getVideoTracks === 'function'
    ? (stream.getVideoTracks()[0]?.label ?? '')
    : ''
}

/** Hands the JPEG to main with what the scanner made of it. */
async function keepDebugShot(
  shot: Promise<Blob>,
  game: GameId,
  raw: FrameSignals,
  outcome: ScanOutcome,
  counted: boolean,
  times: FrameTime[]
): Promise<void> {
  const jpeg = await (await shot).arrayBuffer()
  const note = JSON.stringify({
    game,
    found: raw.found,
    quad: raw.quad,
    via: raw.artVia ?? null,
    top: raw.art.slice(0, 3).map((a) => [a.imageId, a.distance]),
    outcome: outcome.kind,
    far: outcome.kind === 'none' ? (outcome.far ?? false) : undefined,
    card: outcome.kind === 'recognized' ? outcome.item.cardId : undefined,
    guess: outcome.kind === 'recognized' ? (outcome.item.guess ?? false) : undefined,
    counted,
    times
  })
  await api.scan.debugFrame(jpeg, note).catch(() => undefined)
}

/**
 * A live frame: the preview's centre crop, or with whole the whole picture and that crop as its
 * region, for the worker to read the crop first and the whole when the crop keeps missing
 * (framing.ts). width and height are the crop's, as the preview shows it, in the frame's pixels.
 * With maxWidth, a wider crop comes shrunk to it (the GPU's shrink, as it's grabbed), the whole
 * picture by the same scale.
 */
export async function grab(
  video: HTMLVideoElement,
  whole = false,
  maxWidth?: number
): Promise<{ frame: ImageBitmap; width: number; height: number; region?: CropRect } | null> {
  const { videoWidth, videoHeight } = video
  if (!videoWidth || !videoHeight) return null
  const crop = centreCrop(videoWidth, videoHeight)
  const scale = maxWidth && crop.width > maxWidth ? maxWidth / crop.width : 1
  if (whole) {
    const frame =
      scale === 1
        ? await createImageBitmap(video)
        : await shrunk(video, 0, 0, videoWidth, videoHeight, scale)
    // As shrunk, which may not be quite the scale asked for.
    const s = frame.width / videoWidth
    const region = {
      x: Math.round(crop.x * s),
      y: Math.round(crop.y * s),
      width: Math.min(Math.round(crop.width * s), frame.width),
      height: Math.min(Math.round(crop.height * s), frame.height)
    }
    return { frame, width: region.width, height: region.height, region }
  }
  const frame = await shrunk(video, crop.x, crop.y, crop.width, crop.height, scale)
  return { frame, width: frame.width, height: frame.height }
}

/** Part of the video as a bitmap, shrunk by scale (the browser's resize, else a canvas's). */
async function shrunk(
  video: HTMLVideoElement,
  x: number,
  y: number,
  width: number,
  height: number,
  scale: number
): Promise<ImageBitmap> {
  if (scale === 1) return createImageBitmap(video, x, y, width, height)
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const bitmap = await createImageBitmap(video, x, y, width, height, {
    resizeWidth: w,
    resizeHeight: h,
    resizeQuality: 'medium'
  })
  if (bitmap.width === w && bitmap.height === h) return bitmap
  // A browser that ignored the resize: drawn smaller instead.
  bitmap.close()
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d')
  if (!ctx) return createImageBitmap(video, x, y, width, height)
  ctx.drawImage(video, x, y, width, height, 0, 0, w, h)
  return canvas.transferToImageBitmap()
}

/**
 * The outline to draw as soon as the worker answers, before the card's text is read and looked
 * up: only a card whose art matched outright (not on the holder search's second look, and not
 * near a card back), which is a card whatever its text says. Anything else waits for the lookup.
 */
export function earlyOutline(seen: FrameSignals): Quad | null {
  const top = seen.art[0]
  if (!seen.found || !seen.quad || !top || top.distance > ART_MAX_DISTANCE) return null
  if (seen.artVia || seen.artBack !== undefined) return null
  return seen.quad
}

/** A quad in the whole frame, in the crop's pixels for drawing over the preview. */
const inPreview = (quad: Quad, region: CropRect | undefined): Quad =>
  region ? shiftQuad(quad, -region.x, -region.y) : quad

/**
 * The art a frame is matched against with sets picked: the picked printings' artworks; null for
 * all of it. A Chinese set's cards mostly have none to match: their twins' art is found among all
 * of it. A Magic set's art records are its looks' representatives (mostly English rows, and back
 * faces no card lists), so a Japanese set or a card shown back up would find nothing; Magic
 * searches all art and leaves the set to the resolver.
 */
export function artCandidates(
  setPrintings: ScanPrinting[] | null | undefined,
  game: GameId
): number[] | null {
  if (!setPrintings || game === 'mtg' || setPrintings.some((p) => p.language === 'zh-hans'))
    return null
  return [...new Set(setPrintings.flatMap((p) => p.imageIds))]
}

/**
 * Runs the scan engine over the camera, one frame at a time, and turns what it sees into counted
 * cards (onDraft) and the status bar's state. The engine is made on mount and disposed on
 * unmount. When an analysis fails (say the worker crashed), the engine is given the fingerprints
 * again before the next frame, after a growing pause; after MAX_FAILURES in a row it stops.
 */
export function useScanLoop(opts: ScanLoopOptions): ScanLoop {
  const [status, setStatusState] = useState<ScanStatus>({ kind: 'idle' })
  const [outline, setOutline] = useState<ScanLoop['outline']>(null)
  const [artReady, setArtReady] = useState<boolean | null>(null)
  const [artData, setArtData] = useState<FingerprintStatus | null>(null)
  const [timing, setTiming] = useState<FrameTiming | null>(null)

  // The picked sets' artworks, worked out once per pick rather than per frame.
  const candidates = useMemo(
    () => artCandidates(opts.setPrintings, opts.game),
    [opts.setPrintings, opts.game]
  )
  const latest = useRef({ ...opts, candidates })
  useEffect(() => {
    latest.current = { ...opts, candidates }
  })

  const engineRef = useRef<ScanEngine | null>(null)
  const readyRef = useRef(false)
  const reinit = useRef<(() => Promise<void>) | null>(null)
  const tracker = useRef(createShowingTracker())
  const loop = useRef({
    busy: false,
    // Live frames are numbered as grabbed; drawnSeq is the latest one whose outline is drawn, and
    // seenSeq the latest one the worker has answered (an engine with lanes may answer out of order).
    frameSeq: 0,
    drawnSeq: 0,
    seenSeq: 0,
    // The latest frame still being read and looked up after its art was matched, as the promise of
    // its finishing; and the finishing the next frame waits for (the engine's lanes + 1 back).
    finishing: Promise.resolve() as Promise<void>,
    behind: Promise.resolve() as Promise<void>,
    // The latest frames' finishings and art matches, oldest first: lanes + 1 and lanes of them.
    finishes: [] as Promise<void>[],
    visions: [] as Promise<void>[],
    needsInit: false,
    failures: 0,
    debugFrames: 0,
    debugTimes: [] as FrameTime[],
    /** The last timed frame's grab start, for the readout's `every`. */
    lastGrab: null as number | null,
    retryAt: 0,
    stopped: false,
    photoWanted: false,
    // Taken unasked, so one that finds nothing says nothing.
    photoQuiet: false,
    unsureSince: null as number | null,
    autoPhotos: 0,
    photoFailedUntil: 0,
    lastFound: false,
    // When a live frame last asked for a slab's label (SLAB_LABEL_EVERY_MS), and the latest label
    // cut, for the slab counted next.
    slabAskedAt: -Infinity,
    slabBand: null as { band: OcrBand; at: number } | null,
    /** When each card's art was last seen in a TAG slab (its clear label's frame), by imageId. */
    slabTag: new Map<number, number>(),
    shown: null as number | null,
    absentSince: null as number | null,
    // When the video's picture last moved, to tell a frozen camera.
    videoTime: -1,
    movedAt: 0,
    // What the card in view has shown of its foil in its latest frames, and their look features.
    looks: { cardId: null as number | null, cues: [] as RarityCues[], frames: [] as number[][] },
    // In development, the look model's last reading logged, so each change is logged once.
    lookLogged: '',
    // What the card in view's text has read as, and how many times it has been read.
    language: { cardId: null as number | null, reads: 0, read: null as CardLanguage | null },
    // The same for a Pokémon card, by where it is in the frame: its card isn't known yet, and the
    // artwork it matches best changes frame to frame on a card that's hard to see.
    pokemonLanguage: { ...NO_POKEMON_LANGUAGE },
    // A Pokémon card's name band as the Japanese model reads it, every read so far, likewise.
    pokemonNames: { ...NO_POKEMON_NAMES, reads: [] as string[][] },
    // The counted card whose rarity is being read, if one is.
    read: null as RarityRead | null,
    // The counted Pokémon card still in view whose printing is to pick, if one is.
    version: null as VersionRead | null,
    status: { kind: 'idle' } as ScanStatus
  })

  /**
   * Ends read r (any read when left out), once, forgetting its kept frames: a late reading or a
   * later end finds nothing to end.
   */
  // Only refs, so made once.
  const endRead = useCallback((r?: RarityRead): void => {
    const l = loop.current
    const read = r ?? l.read
    if (!read || l.read !== read) return
    l.read = null
    read.engine.tiltReset?.()
  }, [])

  /**
   * Live frames search only the language's art; on trouble, all of it, which is just slower.
   * Simplified Chinese searches all of it: most of its cards are matched by their twins' art.
   */
  const narrow = async (engine: ScanEngine): Promise<void> => {
    const { language } = latest.current
    const ids =
      language && language !== 'zh-hans'
        ? await within(
            Promise.resolve().then(() => api.scan.imagesForLanguage(language)),
            LOOKUP_TIMEOUT_MS
          ).catch(() => null)
        : null
    if (engineRef.current === engine) engine.scope(ids?.length ? ids : null)
  }

  const setStatus = (next: ScanStatus): void => {
    if (sameStatus(loop.current.status, next)) return
    loop.current.status = next
    setStatusState(next)
  }

  /** Shows a card as counted, the one in view until it's lowered. */
  // Only refs and state, like setStatus, so made once.
  const showCounted = useCallback((draft: ScanDraft): void => {
    loop.current.absentSince = null
    loop.current.shown = draft.cardId
    setStatus({
      kind: 'added',
      name: draft.name,
      setCode: draft.setCode,
      ...(draft.guess ? { guess: true as const } : {})
    })
  }, [])

  // The engine for the game, and the game's fingerprints it matches art against; a new game
  // gets a new engine, with nothing of the old one's frames or init carried over.
  const { game } = opts
  useEffect(() => {
    let live = true
    const showings = tracker.current
    const engine = latest.current.engineFactory(game)
    engineRef.current = engine
    readyRef.current = false
    loop.current.needsInit = false
    loop.current.lastFound = false
    const init = async (): Promise<void> => {
      // Only a hang fails the init (and is retried); a file that can't be read means no art.
      const fp = await within(
        api.scan.fingerprints(game).catch(() => null),
        FINGERPRINTS_TIMEOUT_MS
      )
      if (!live) return
      // Extras: without them (an older portal, a phone build without them, Pokémon, which has no
      // printing scans) art matches as before.
      const refs =
        fp && game === 'ygo'
          ? await within(
              Promise.resolve().then(() => api.scan.fingerprintRefs()),
              FINGERPRINTS_TIMEOUT_MS
            ).catch(() => [])
          : []
      if (!live) return
      setArtReady(fp !== null)
      await engine.init(fp, refs)
      await narrow(engine)
    }
    reinit.current = init
    let progressTimer: ReturnType<typeof setInterval> | undefined
    let recheckTimer: ReturnType<typeof setTimeout> | undefined
    void (async () => {
      // Scanning starts at once with whatever file is on disk: set codes and names need no
      // network, and a slow download mustn't hold them up.
      try {
        await init()
      } catch {
        if (live) loop.current.needsInit = true
      }
      if (!live) return
      readyRef.current = true
      // A newer file, once downloaded, goes to the engine between frames. Keep looking while the
      // scanner is open: every minute with none yet, hourly for a newer one.
      const refresh = async (): Promise<void> => {
        progressTimer = setInterval(() => {
          api.scan.fingerprintStatus(game).then(
            (s) => {
              if (live) setArtData(s)
            },
            () => {
              // Unreadable: the notice stays as it was.
            }
          )
        }, ART_PROGRESS_MS)
        const refreshed = await api.scan.refreshFingerprints(game).catch(() => null)
        clearInterval(progressTimer)
        if (!live) return
        setArtData(refreshed)
        if (refreshed?.updated) loop.current.needsInit = true
        recheckTimer = setTimeout(
          refresh,
          refreshed?.state === 'ready' ? ART_UPDATE_CHECK_MS : ART_RECHECK_MS
        )
      }
      await refresh()
    })()
    return () => {
      live = false
      clearInterval(progressTimer)
      clearTimeout(recheckTimer)
      readyRef.current = false
      reinit.current = null
      engineRef.current = null
      showings.reset()
      engine.dispose()
      setOutline(null)
    }
  }, [game])

  // Another language's art to search; the engine's init does it for the first.
  const { language } = opts
  useEffect(() => {
    const engine = engineRef.current
    if (engine && readyRef.current) void narrow(engine)
  }, [language])

  // A new set, game or language is a new start: nothing counted yet, nothing in view.
  useEffect(() => {
    const l = loop.current
    endRead()
    tracker.current.reset()
    l.lastFound = false
    l.shown = null
    l.version = null
    l.absentSince = null
    l.looks = { cardId: null, cues: [], frames: [] }
    l.language = { cardId: null, reads: 0, read: null }
    l.pokemonLanguage = { ...NO_POKEMON_LANGUAGE }
    l.pokemonNames = { ...NO_POKEMON_NAMES, reads: [] }
    // Stopped stays stopped until Retry.
    if (l.stopped) return
    l.status = { kind: 'idle' }
    setStatusState(l.status)
  }, [opts.setKey, game, language, endRead])

  // Another default rarity: a read started under the old one updates nothing.
  const { defaultRarity } = opts
  useEffect(() => endRead(), [defaultRarity, endRead])

  const takePhoto = useCallback(() => {
    if (!latest.current.running || loop.current.stopped) return
    loop.current.photoWanted = true
    loop.current.photoQuiet = false
    setStatus({ kind: 'reading' })
    // setStatus only touches refs and state.
  }, [])

  const retry = useCallback(() => {
    const l = loop.current
    l.stopped = false
    l.failures = 0
    l.needsInit = true
    l.retryAt = 0
    l.status = { kind: 'idle' }
    setStatusState(l.status)
  }, [])

  useEffect(() => {
    if (!opts.running) return
    let live = true
    const l = loop.current
    // The admin scan trace, when switched on: one session (folder) per start of the loop.
    const trace = scanTraceOn()
      ? {
          session: newTraceSession(),
          sampler: createTraceSampler(),
          fpCount: {} as Partial<Record<GameId, number>>,
          // Main refused a line (not an admin now, say): nothing more is traced this session.
          stopped: false
        }
      : null

    /**
     * Counts a failed frame. An engine failure gives the engine its fingerprints again first; a
     * failed lookup only counts, so a main process that keeps failing stops scanning visibly
     * rather than leaving a live camera that never finds anything.
     */
    const fail = ({ reinit = true } = {}): void => {
      l.failures++
      if (reinit) {
        l.needsInit = true
        l.lastFound = false
      }
      if (l.failures >= MAX_FAILURES) {
        l.stopped = true
        setStatus({ kind: 'stopped' })
      } else {
        l.retryAt = Date.now() + FIRST_BACKOFF_MS * 2 ** (l.failures - 1)
      }
    }

    const show = (outcome: ScanOutcome, draft: ScanDraft | null): void => {
      const now = performance.now()
      if (outcome.kind === 'none') {
        l.absentSince ??= now
        if (now - l.absentSince >= ABSENT_MS) {
          l.shown = null
          l.version = null
          l.unsureSince = null
          l.autoPhotos = 0
          // Time to read that a photo failed, with the card already lowered.
          if (now >= l.photoFailedUntil) setStatus({ kind: 'idle' })
        }
        return
      }
      l.absentSince = null
      if (draft) {
        showCounted(draft)
      } else if (
        outcome.kind === 'unsure' &&
        l.shown === null &&
        performance.now() >= l.photoFailedUntil
      ) {
        setStatus({ kind: 'unsure' })
      }
    }

    /**
     * Whether a live frame grabbed at `at` cuts a slab's label: one every SLAB_LABEL_EVERY_MS at
     * most (it costs about 10 ms a frame).
     */
    const wantSlabLabel = (at: number): boolean => {
      if (at - l.slabAskedAt < SLAB_LABEL_EVERY_MS) return false
      l.slabAskedAt = at
      return true
    }
    /** The label cut lately, for a slab counted on a frame that didn't cut one. */
    const recentSlabBand = (): OcrBand | undefined =>
      l.slabBand && performance.now() - l.slabBand.at < SLAB_LABEL_KEPT_MS
        ? l.slabBand.band
        : undefined

    /**
     * Reads a counted slab's label in the background (it never holds up the count) and hands
     * what it says to onSlabRead. A failed or empty read says nothing: the user fills in the form.
     */
    const readSlab = (rowId: string, band: OcrBand, company?: 'TAG'): void => {
      void within(api.scan.readText([band], 'eng'), LANGUAGE_TIMEOUT_MS)
        .then(([text = '']) => {
          const parsed = parseSlabLabel(text)
          if (Object.keys(parsed).length === 0) return
          // The grader its label's look gave away, unless the text names one.
          const read = company && !parsed.company ? { ...parsed, company } : parsed
          if (live) latest.current.onSlabRead?.(rowId, read)
        })
        .catch(() => undefined)
    }

    /**
     * Counts `draft`, the one way live frames and photos both count a card: any read in progress
     * ends, the card shows as counted and goes to onDraft, and when its rarity is one a tilt may
     * read, and onDraft gave its row's id, a read of it starts on the frames that follow; a
     * Pokémon card's printing to pick is watched for likewise (versionFrame). `quad` is its
     * outline in the frame that counted it, if any. Nothing here waits.
     */
    const counted = (
      draft: ScanDraft,
      engine: ScanEngine,
      o: typeof latest.current,
      quad: Quad | null,
      slabBand?: OcrBand
    ): void => {
      endRead()
      // A slab only by the "All slabs" switch: what the scanner sees only says where its label is.
      if (o.assumeSlab === true) draft = { ...draft, slab: true }
      else if (draft.slab) {
        const { slab: _seen, ...raw } = draft
        draft = raw
      }
      // Its art seen lately in a clear label's frame: a TAG slab, said before its label is read.
      const seenInTag = performance.now() - (l.slabTag.get(draft.imageId) ?? -Infinity)
      const company = draft.slab && seenInTag < SLAB_SEEN_MS ? ('TAG' as const) : undefined
      showCounted(draft)
      const rowId = latest.current.onDraft(draft)
      if (typeof rowId === 'string' && company) latest.current.onSlabRead?.(rowId, { company })
      if (typeof rowId === 'string' && draft.slab && slabBand) {
        readSlab(rowId, slabBand, company)
        // Read once: the next slab counted waits for a label of its own.
        l.slabBand = null
      }
      l.version =
        typeof rowId === 'string' &&
        draft.game === 'pkm' &&
        (draft.flag === 'pick-printing' ||
          // An Ascended Heroes card counted on its Normal: later frames may name its pattern.
          (draft.flag === 'check-rarity' && ascPair(draft.cardId, draft.options) !== null))
          ? { rowId, key: showingKey(draft), printingId: null, frames: 0 }
          : null
      if (typeof rowId !== 'string' || !engine.tiltReading) return
      // Options that changed since the frame was taken: a read under them would be the old ones'.
      const cur = latest.current
      if (
        cur.game !== o.game ||
        cur.setKey !== o.setKey ||
        cur.language !== o.language ||
        cur.defaultRarity !== o.defaultRarity
      )
        return
      const model = o.tiltModels?.[o.game]
      const pairs = TILT_READ_PAIRS[o.game]
      const finishes = readChoicesFor(draft, o.defaultRarity, model)
      if (!model || !pairs || !finishes) return
      const at = performance.now()
      const ofCard = draft.options.filter((p) => p.cardId === draft.cardId)
      l.read = {
        rowId,
        draft,
        finishes,
        model,
        pairs,
        game: o.game,
        engine,
        imageIds: [...new Set([draft.imageId, ...ofCard.flatMap((p) => p.imageIds)])],
        quad,
        since: at,
        missSince: null,
        nextRead: at + TILT_MS,
        reading: false
      }
    }

    /**
     * Asks the worker for r's reading, without waiting on it. A usable one with a pick ends the
     * read and, when it picks another printing, updates the row; one without is asked for again
     * TILT_RETRY_MS after its reply; a failed one ends the read. A reply after the read ended is
     * ignored.
     */
    const askRead = (r: RarityRead): void => {
      r.reading = true
      const asked = performance.now()
      Promise.resolve()
        .then(() => r.engine.tiltReading!(r.game, asked))
        .then((reading) => {
          const usable =
            !!reading && reading.frames >= TILT_MIN_FRAMES && reading.motion >= TILT_MIN_MOTION
          const pick = usable ? pickByRead(r.model, reading.features, r.finishes, r.pairs) : null
          if (import.meta.env.DEV) {
            const ms = Math.round(performance.now() - asked)
            const frames = reading?.frames ?? 0
            const motion = reading?.motion ?? 0
            console.debug('[scan] rarity read', JSON.stringify({ ms, frames, motion, pick }))
          }
          if (l.read !== r) return
          if (pick) {
            const read = withRarityByTilt(r.draft, pick)
            endRead(r)
            if (read.printingId !== r.draft.printingId) latest.current.onRarityRead?.(r.rowId, read)
            return
          }
          r.reading = false
          r.nextRead = performance.now() + TILT_RETRY_MS
        })
        // A failed reading, or a throw while applying one (onRarityRead's included), ends the read
        // with nothing applied; after endRead, this one finds nothing left to end.
        .catch(() => endRead(r))
    }

    /**
     * One live frame, grabbed at `at`, of read r: it ends when another card's art is close, when
     * a kept frame's outline is elsewhere, when no frame has been kept for ABSENT_MS, or when
     * TILT_READ_MS have passed since its card counted; else a reading is asked for when due.
     */
    const readFrame = (r: RarityRead, raw: FrameSignals, at: number): void => {
      if (l.read !== r) return
      const top = raw.art[0]
      const other = !!top && top.distance <= ART_MAX_DISTANCE && !r.imageIds.includes(top.imageId)
      if (raw.tiltKept) {
        r.missSince = null
        if (raw.quad && r.quad && !sameSpot(r.quad, raw.quad)) return endRead(r)
        r.quad = raw.quad ?? r.quad
      } else {
        // Gone is measured between frames looked at, as show() does: a frame that waited behind a
        // reading in the worker is late, not a lowered card.
        r.missSince ??= at
      }
      if (other || at - (r.missSince ?? at) >= ABSENT_MS || at - r.since >= TILT_READ_MS)
        return endRead(r)
      if (!r.reading && at >= r.nextRead) askRead(r)
    }

    /**
     * One live frame's outcome for the counted card whose printing is to pick (l.version): a sure
     * naming of it builds a run on its printing, and STABLE_FRAMES of one settle the row on it,
     * ending any tilt read of it; another card named ends it.
     */
    const versionFrame = (outcome: ScanOutcome): void => {
      const v = l.version
      if (!v || outcome.kind !== 'recognized') return
      const { item } = outcome
      if (showingKey(item) !== v.key) {
        l.version = null
        return
      }
      if (item.flag !== null || item.guess || item.printingId === null) return
      v.frames = item.printingId === v.printingId ? v.frames + 1 : 1
      v.printingId = item.printingId
      if (v.frames < STABLE_FRAMES) return
      l.version = null
      endRead()
      latest.current.onRarityRead?.(v.rowId, item)
    }

    /**
     * The outcome with the rarity its card's look picks over the latest frames it has been
     * recognized in, so the draft that counts carries what all of them saw.
     */
    const withLook = (
      outcome: ScanOutcome,
      cues: RarityCues | null,
      features: number[] | null
    ): ScanOutcome => {
      if (outcome.kind === 'none') l.looks = { cardId: null, cues: [], frames: [] }
      if (outcome.kind !== 'recognized') return outcome
      const { cardId } = outcome.item
      if (l.looks.cardId !== cardId) l.looks = { cardId, cues: [], frames: [] }
      if (cues) l.looks.cues = [...l.looks.cues, cues].slice(-RARITY_MAX_READINGS)
      if (features) l.looks.frames = [...l.looks.frames, features].slice(-RARITY_MAX_READINGS)
      const over = cuesOver(l.looks.cues)
      const { lookModel, defaultRarity } = latest.current
      const look = lookModel ? { model: lookModel, frames: l.looks.frames } : null
      if (import.meta.env.DEV && look && defaultRarity === null) {
        const reading = JSON.stringify(describeLook(outcome.item, over, look))
        if (reading !== l.lookLogged) {
          l.lookLogged = reading
          console.debug('[scan] rarity look', reading)
        }
      }
      return {
        ...outcome,
        item: withRarityByLook(outcome.item, over, defaultRarity, look)
      }
    }

    /**
     * The language the card's text reads as. Reading it is slow, so a card's answer is kept while
     * it stays in view, and a card whose text can't be told is tried on LANGUAGE_MAX_READS frames.
     */
    const languageOf = async (cardId: number, bands: OcrBand[]): Promise<CardLanguage | null> => {
      if (l.language.cardId !== cardId) l.language = { cardId, reads: 0, read: null }
      const known = l.language
      if (known.read || known.reads >= LANGUAGE_MAX_READS || !bands.length) return known.read
      known.reads++
      known.read = await within(api.scan.language(bands), LANGUAGE_TIMEOUT_MS).catch(() => null)
      return known.read
    }

    /**
     * A Pokémon card's language (tellPokemonLanguage). Kept, like languageOf, while the card stays
     * where it is, and tried on LANGUAGE_MAX_READS frames when it can't be told, then on every
     * LANGUAGE_RETRY_FRAMES'th: a card held still may yet turn to where it can be read. A failed
     * read counts as not told.
     */
    const pokemonLanguageOf = async (
      quad: Quad | null,
      bands: OcrBand[]
    ): Promise<PokemonTextLanguage> => {
      if (!sameSpot(l.pokemonLanguage.quad, quad)) l.pokemonLanguage = { ...NO_POKEMON_LANGUAGE }
      const known = l.pokemonLanguage
      known.quad = quad
      if (known.read || !bands.length) return known.read
      const spare = known.reads >= LANGUAGE_MAX_READS
      if (spare && ++known.since < LANGUAGE_RETRY_FRAMES) return null
      known.since = 0
      known.reads++
      try {
        known.read = await tellPokemonLanguage(bands, (b, model) =>
          within(api.scan.readText(b, model), LANGUAGE_TIMEOUT_MS)
        )
      } catch {
        known.read = null
      }
      return known.read
    }

    /**
     * A Pokémon card's name band read with the Japanese model, for its printed name when its text
     * can't be told: on LANGUAGE_MAX_READS frames at most while the card stays where it is,
     * every read so far given, since any one may show the name. A failed read is nothing read.
     */
    const pokemonNamesOf = async (quad: Quad | null, bands: OcrBand[]): Promise<string[]> => {
      if (!sameSpot(l.pokemonNames.quad, quad)) l.pokemonNames = { ...NO_POKEMON_NAMES, reads: [] }
      const known = l.pokemonNames
      known.quad = quad
      if (known.reads.length < LANGUAGE_MAX_READS && bands.length)
        known.reads.push(
          await within(api.scan.readText(bands, 'jpn'), LANGUAGE_TIMEOUT_MS).catch(() => [])
        )
      return known.reads.flat()
    }

    /**
     * A photo of what's in view: up to PHOTO_FRAMES frames, each given every language's art, the
     * whole holder search and a fresh read of its text, until one names a card for certain, else
     * the first guess. The same outcome the live frames work towards, so a card can be counted
     * from one look; the live scan then leaves it be (ShowingTracker.settle).
     */
    const photo = async (
      engine: ScanEngine,
      video: HTMLVideoElement,
      o: typeof latest.current,
      quiet: boolean
    ): Promise<void> => {
      const stale = (): boolean =>
        !live || latest.current.setKey !== o.setKey || engineRef.current !== engine
      const profile = loopProfile(o.game)
      if (!profile) return
      setOutline(null)
      let best: ScanOutcome | null = null
      // The label of the frame `best` came from, when it's a slab.
      let bestBand: OcrBand | undefined
      for (let i = 0; i < PHOTO_FRAMES && !stale(); i++) {
        if (i) await new Promise((done) => setTimeout(done, PHOTO_GAP_MS))
        const grabbed = await grab(video).catch(() => null)
        if (!grabbed) continue
        const raw = await engine
          .analyze(grabbed.frame, {
            candidates: o.candidates,
            wantText: true,
            wantLook: !!o.lookModel && profile.rarityLook,
            photo: true
          })
          .catch(() => null)
        if (!raw || stale()) continue
        if (raw.slabCompany === 'TAG' && raw.art[0])
          l.slabTag.set(raw.art[0].imageId, performance.now())
        const outcome = await within(
          resolveSignals(raw, {
            game: o.game,
            reprintLead: PKM_PHOTO_REPRINT_LEAD,
            setPrintings: o.setPrintings ?? null,
            defaultRarity: o.defaultRarity,
            finishLock: o.finishLock,
            cardLanguage: (cardId) => languageOf(cardId, raw.textBands),
            filterLanguage: o.filterLanguage,
            artDistance: (x, y) => engine.artDistance?.(x, y) ?? Promise.resolve(null),
            // Simplified Chinese can't be read off the text, so a photo takes it as said.
            readLanguage: () =>
              o.language === 'zh-hans'
                ? Promise.resolve(o.language)
                : tellPokemonLanguage(raw.textBands, (b, model) =>
                    within(api.scan.readText(b, model), LANGUAGE_TIMEOUT_MS)
                  )
                    .catch(() => null)
                    .then((read) => read ?? o.language ?? null),
            readLocalName: async () => {
              const reads = api.scan.readText(raw.nameBands ?? [], 'jpn')
              return within(reads, LANGUAGE_TIMEOUT_MS).catch(() => [] as string[])
            },
            lookups: api.scan,
            reverseRefs: o.game === 'pkm' && !isPhone() ? reverseRefStats : undefined
          }),
          LOOKUP_TIMEOUT_MS
        ).catch(() => null)
        if (outcome?.kind !== 'recognized' || stale()) continue
        const looked = profile.rarityLook ? withLook(outcome, raw.cues, raw.look) : outcome
        if (looked.kind !== 'recognized') continue
        if (!looked.item.guess) {
          best = looked
          bestBand = raw.slabBand
          break
        }
        if (!best) {
          best = looked
          bestBand = raw.slabBand
        }
      }
      if (stale() || (quiet && best === null)) return
      tracker.current.settle(performance.now(), best?.kind === 'recognized' ? best.item : null)
      if (best?.kind === 'recognized') {
        counted(best.item, engine, o, null, bestBand)
      } else {
        l.photoFailedUntil = performance.now() + PHOTO_FAILED_MS
        setStatus({ kind: 'photo-failed' })
      }
    }

    /** Calls onStalled when the shown camera's picture hasn't moved for STALL_MS. */
    const watch = (video: HTMLVideoElement | null): void => {
      const now = Date.now()
      // Hidden, the picture may rightly stand still; the clock starts again once shown.
      if (!video || document.visibilityState !== 'visible' || video.currentTime !== l.videoTime) {
        l.videoTime = video?.currentTime ?? -1
        l.movedAt = now
      } else if (now - l.movedAt >= STALL_MS) {
        l.movedAt = now
        latest.current.onStalled?.()
      }
    }

    const tick = async (): Promise<void> => {
      const engine = engineRef.current
      const o = latest.current
      const video = o.videoRef.current
      watch(video)
      // Not skipped while document.hidden: the scan window is often covered while streaming.
      if (l.busy || l.stopped || !engine || !readyRef.current) return
      if (Date.now() < l.retryAt || o.setPrintings === undefined) return
      if (!video || video.readyState < 2) return
      // A game without a scan profile, or whose scanner is off, has nothing to scan: the loop idles.
      const profile = loopProfile(o.game)
      if (!profile) return
      l.busy = true
      try {
        // At most one frame is read while the next one's art is matched.
        await l.behind
        if (l.needsInit || l.photoWanted) await l.finishing
        if (!live) return
        if (l.needsInit) {
          // Cleared first, so a newer file that arrives mid-init asks again.
          l.needsInit = false
          try {
            await reinit.current?.()
          } catch {
            fail()
            return
          }
        }
        if (l.photoWanted) {
          l.photoWanted = false
          await photo(engine, video, o, l.photoQuiet)
          return
        }
        const grabFrom = performance.now()
        const grabbed = await grab(video, !!o.wholeFrame, o.maxFrameWidth).catch(() => null)
        if (!grabbed) return
        if (!live) {
          grabbed.frame.close()
          return
        }
        const { frame, width, height, region } = grabbed
        const setPrintings = o.setPrintings
        const candidates = o.candidates
        const shot = KEEP_FRAMES ? debugShot(frame, frame.width, frame.height, l) : null
        const tracing = !!trace && !trace.stopped
        const traceShot = tracing ? traceSnapshot(frame) : null
        const frameSize: [number, number] = [frame.width, frame.height]
        const started = performance.now()
        // A counted card being read: its frames are kept for the reading, as grabbed.
        const read = l.read
        const seq = ++l.frameSeq
        // When the outline was drawn early, off the art alone (earlyOutline).
        let drawnAt: number | null = null
        let analyzed = 0
        let visionSeen = (): void => {}
        const vision = new Promise<void>((done) => (visionSeen = done))
        const analysis = engine
          .analyze(frame, {
            candidates,
            wantText: l.lastFound,
            wantLook: !!o.lookModel && profile.rarityLook,
            wantSlabLabel: wantSlabLabel(started),
            ...(read ? { tilt: read.imageIds, at: started } : {}),
            ...(region ? { region } : {}),
            onVision: (seen) => {
              visionSeen()
              if (!live || engineRef.current !== engine) return
              // A newer frame answered first (another lane): it is the one to go by.
              if (seq < l.seenSeq) return
              l.seenSeq = seq
              l.lastFound = seen.found
              const quad = earlyOutline(seen)
              if (!quad || latest.current.setKey !== o.setKey) return
              setOutline({ quad: inPreview(quad, region), width, height })
              l.drawnSeq = seq
              drawnAt = performance.now()
            }
          })
          .then(
            (raw) => {
              analyzed = performance.now()
              if (raw.slabCompany === 'TAG' && raw.art[0])
                l.slabTag.set(raw.art[0].imageId, analyzed)
              if (raw.slabBand) l.slabBand = { band: raw.slabBand, at: analyzed }
              // The worker's whole frame comes back (timings and all), as the read and readout use.
              return raw as RawSignals & FrameSignals
            },
            () => null
          )

        // What's left of the frame once the worker has answered: its text read, looked up and
        // counted.
        const finish = async (): Promise<void> => {
          const raw = await analysis
          if (raw === null) {
            // An engine thrown away for another game owes nothing.
            if (live && engineRef.current === engine) {
              if (read) endRead(read)
              fail()
            }
            return
          }
          // Another game's engine took over mid-frame: this frame is the old game's.
          if (!live || engineRef.current !== engine) return
          if (read) readFrame(read, raw, started)
          l.lastFound = raw.found
          // A card that left the view takes its language with it.
          if (!raw.found) {
            l.pokemonLanguage = { ...NO_POKEMON_LANGUAGE }
            l.pokemonNames = { ...NO_POKEMON_NAMES, reads: [] }
          }
          // With the trace on, the lookups and reads are recorded for the frame's line.
          const recorded = tracing ? recordLookups(api.scan) : null
          const reads: Record<string, unknown> = {}
          const noted =
            <A extends unknown[], R>(key: string, fn: (...a: A) => Promise<R>) =>
            async (...a: A): Promise<R> => {
              const out = await fn(...a)
              reads[key] = out
              return out
            }
          if (tracing && trace && trace.fpCount[o.game] === undefined) {
            const game = o.game
            trace.fpCount[game] = 0
            api.scan.fingerprintStatus(game).then(
              (s) => (trace.fpCount[game] = s.count),
              () => undefined
            )
          }
          // The frame's trace line, sent with its picture when the sampler keeps one. The trace
          // never costs the frame: whatever goes wrong in it is dropped.
          const traceFrame = (outcome: ScanOutcome, counted: boolean, error?: string): void => {
            if (!trace || !tracing || trace.stopped) return
            try {
              const take = trace.sampler.take(raw.found, error ? 'error' : outcomeName(outcome))
              if (!take.line) return
              const { pixels = 0, vision = 0, ocr = 0 } = raw.ms ?? {}
              const line = traceLine({
                seq,
                game: o.game,
                setKey: o.setKey,
                sets: [...new Set((setPrintings ?? []).map((p) => p.setName))].slice(0, 10),
                filterLanguage: o.filterLanguage ?? null,
                finishLock: o.finishLock ?? 'auto',
                camera: cameraLabel(video),
                size: frameSize,
                raw,
                outcome,
                counted,
                calls: recorded?.calls ?? [],
                reads,
                fpCount: trace.fpCount[o.game] ?? 0,
                ms: {
                  pixels: Math.round(pixels),
                  vision: Math.round(vision),
                  ocr: Math.round(ocr),
                  analyze: Math.round(analyzed - started),
                  lookup: Math.round(performance.now() - analyzed)
                },
                ...(error !== undefined && { error })
              })
              const session = trace.session
              void (async () => {
                const jpeg =
                  take.jpeg && traceShot
                    ? await (
                        await traceShot.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
                      ).arrayBuffer()
                    : undefined
                await api.scan.trace(session, line, jpeg).catch(() => {
                  trace.stopped = true
                })
              })().catch(() => undefined)
            } catch {
              // Nothing traced for this frame.
            }
          }
          let outcome: ScanOutcome
          try {
            const readLanguage = o.language
              ? async () => o.language ?? null
              : () => pokemonLanguageOf(raw.quad, raw.textBands)
            const readLocalName = (): Promise<string[]> =>
              pokemonNamesOf(raw.quad, raw.nameBands ?? [])
            outcome = await within(
              resolveSignals(raw, {
                game: o.game,
                setPrintings,
                defaultRarity: o.defaultRarity,
                finishLock: o.finishLock,
                cardLanguage: tracing
                  ? noted('cardLanguage', (cardId: number) => languageOf(cardId, raw.textBands))
                  : (cardId) => languageOf(cardId, raw.textBands),
                filterLanguage: o.filterLanguage,
                artDistance: (x, y) => engine.artDistance?.(x, y) ?? Promise.resolve(null),
                readLanguage: tracing ? noted('language', readLanguage) : readLanguage,
                readLocalName: tracing ? noted('localName', readLocalName) : readLocalName,
                lookups: recorded?.lookups ?? api.scan,
                reverseRefs: o.game === 'pkm' && !isPhone() ? reverseRefStats : undefined
              }),
              LOOKUP_TIMEOUT_MS
            )
          } catch (e) {
            // An engine thrown away for another game owes nothing.
            if (live && engineRef.current === engine) {
              traceFrame({ kind: 'none' }, false, e instanceof Error ? e.message : String(e))
              fail({ reinit: false })
            }
            return
          }
          l.failures = 0
          // The set or game changed mid-frame: this frame belongs to the old one.
          if (!live || latest.current.setKey !== o.setKey || engineRef.current !== engine) return
          // Something card-shaped that is no card gets no outline either. A later frame that has
          // drawn its own outline already is newer than this one.
          if (seq >= l.drawnSeq)
            setOutline(
              raw.found && raw.quad && outcome.kind !== 'none'
                ? { quad: inPreview(raw.quad, region), width, height }
                : null
            )
          if (o.timings) {
            const resolved = performance.now()
            const { pixels = 0, vision = 0, ocr = 0 } = raw.ms ?? {}
            setTiming(
              frameTimes.push({
                grab: started - grabFrom,
                pixels,
                vision,
                ocr,
                wait: Math.max(0, analyzed - started - pixels - vision - ocr),
                lookup: resolved - analyzed,
                outline: (drawnAt ?? resolved) - grabFrom,
                every: l.lastGrab === null ? 0 : grabFrom - l.lastGrab
              })
            )
            l.lastGrab = grabFrom
          }
          // Only Yu-Gi-Oh's rarities are read by the look of the card.
          const looked = profile.rarityLook ? withLook(outcome, raw.cues, raw.look) : outcome
          const draft = tracker.current.push(performance.now(), looked)
          // A card that stays undecided gets the photo the user would otherwise have to ask for.
          if (looked.kind === 'unsure' && !draft && l.shown === null) {
            const at = performance.now()
            l.unsureSince ??= at
            if (autoPhotoDue(l.unsureSince, l.autoPhotos, at)) {
              l.autoPhotos++
              l.unsureSince = null
              l.photoWanted = true
              l.photoQuiet = true
            }
          }
          if (KEEP_FRAMES) {
            l.debugTimes.push([
              Math.round(analyzed - started),
              Math.round(performance.now() - analyzed),
              outcome.kind,
              draft !== null
            ])
          }
          if (shot) {
            void keepDebugShot(shot, o.game, raw, outcome, draft !== null, l.debugTimes)
            l.debugTimes = []
          }
          traceFrame(outcome, draft !== null)
          if (!draft) versionFrame(looked)
          if (draft) {
            // A photo asked for on its own while this frame was read is no longer needed.
            if (l.photoQuiet) l.photoWanted = false
            counted(draft, engine, o, raw.quad, raw.slabBand ?? recentSlabBand())
          } else {
            // A card counted lately, back in view: say why it wasn't counted again.
            const held = tracker.current.heldBack()
            if (held) setStatus({ kind: 'counted-already', name: held.name })
            show(outcome, null)
          }
        }

        // A worker is free once it has answered (or the frame failed): the next frame's art is
        // matched while this one's text is read and looked up. Frames finish in order. With one
        // lane, a new frame waits for this one's art and for the frame two back to finish, so at
        // most one is ever still being read; an engine with more lanes (the phone's two workers)
        // keeps that many frames' art being matched, and that many more being read.
        const lanes = Math.max(1, engine.lanes ?? 1)
        l.finishing = l.finishing
          .then(finish)
          .catch((e: unknown) => console.error('Scan frame failed:', e))
        l.finishes = [...l.finishes, l.finishing].slice(-(lanes + 1))
        l.behind = l.finishes.length > lanes ? l.finishes[0] : Promise.resolve()
        l.visions = [...l.visions, Promise.race([vision, analysis]).then(() => {})].slice(-lanes)
        if (l.visions.length === lanes) await l.visions[0]
      } finally {
        l.busy = false
      }
    }

    l.movedAt = Date.now()
    l.lastGrab = null
    l.finishing = Promise.resolve()
    l.behind = Promise.resolve()
    l.finishes = []
    l.visions = []
    const frameTimes = createFrameTimes()
    // Each tick is timed from the last one's start, so a frame slower than FRAME_MS is followed at
    // once. A photo runs inside a tick, so the next waits for it.
    let timer: ReturnType<typeof setTimeout> | undefined
    const next = (): void => {
      const from = performance.now()
      void tick().finally(() => {
        if (live) timer = setTimeout(next, Math.max(0, FRAME_MS - (performance.now() - from)))
      })
    }
    timer = setTimeout(next, FRAME_MS)
    return () => {
      live = false
      clearTimeout(timer)
      // Paused or the camera gone: a read in progress ends with nothing applied.
      endRead()
      l.lastFound = false
      setOutline(null)
    }
  }, [opts.running, showCounted, endRead])

  return { status, retry, takePhoto, outline, artReady, artData, timing }
}
