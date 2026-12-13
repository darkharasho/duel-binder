import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ScanHubProvider } from '@/features/scan/ScanHub'
import { cardImageSrc } from '@/lib/images'
import type { CardDetail, Printing } from '@shared/types'
import type { ScanPrinting } from '@shared/scan/types'
import type { TrainingLabel } from '@shared/training'
import { PhoneContext } from '../../src/phone/context'
import type { PhoneStore } from '../../src/phone/data/store'
import { deviceModel } from '../../src/phone/training/capture'
import { ContributeScreen } from '../../src/phone/training/ContributeScreen'
import {
  DROPPED,
  GRAB_FAILED,
  NOT_SYNCED,
  NO_VERSIONS,
  OFFLINE_WAIT,
  SNAP_MANY,
  SNAP_NONE,
  CAP_REACHED,
  MAGIC_WHAT_TO_SHOOT,
  RUSH_WHAT_TO_SHOOT,
  RUSH_SNAP_HINT,
  WHAT_TO_SHOOT
} from '../../src/phone/training/copy'
import {
  createOutbox,
  memoryOutboxStorage,
  type Outbox,
  type OutboxStorage
} from '../../src/phone/training/outbox'
import { renderWithProviders } from './mockApi'
import { SETO, fakeStore, installPhoneApi, setOnline } from './phoneFakes'
import type { SnapResult } from '../../src/phone/training/numberSnap'
import { fakeEngine, stubCamera, stubVideo } from './scanFakes'
import type { Mock } from 'vitest'
import type { EngineFactory } from '@/features/scan/engine'
import type { GameId } from '@shared/games'
import type { Me } from '@shared/cloud'

const CARD_ID = 2 ** 39 + 5
const NOW = new Date('2026-11-04T12:00:00.000Z')
const JPEG = (): ArrayBuffer => new Uint8Array([0xff, 0xd8, 0xff]).buffer

const printing = (o: Partial<Printing>): Printing => ({
  id: 501,
  cardId: CARD_ID,
  setName: 'Romance Dawn',
  setCode: 'OP01-001',
  setRarity: 'L',
  setRarityCode: 'L',
  setPrice: null,
  missingFromApi: false,
  language: 'en',
  ...o
})

const BASE = printing({})
const PARALLEL = printing({ id: 502, setRarity: 'L (Alternate Art)', artImageId: 7002 })
/** The same card in another product: not this number's. */
const PROMO = printing({ id: 503, setCode: 'P-001', setName: 'Promotion Cards', setRarity: 'P' })
/** Another number in the catalog, for the next card held up. */
const NEXT = printing({ id: 504, setCode: 'OP01-002', setRarity: 'C' })

const DETAIL: CardDetail = {
  card: { id: CARD_ID, name: 'Roronoa Zoro' } as CardDetail['card'],
  printings: [BASE, PARALLEL, PROMO, NEXT],
  images: [{ imageId: 7001, cardId: CARD_ID, sortOrder: 0 }]
}

const scanPrinting = (p: Printing): ScanPrinting =>
  ({ printingId: p.id, cardId: p.cardId, setCode: p.setCode, imageIds: [7001] }) as ScanPrinting

/** A store whose catalog has the one op card, with server ids as given. */
function opStore(
  o: {
    prefixes?: string[]
    serverIds?: Record<number, number>
    over?: Partial<PhoneStore>
  } = {}
): ReturnType<typeof fakeStore> {
  const { prefixes = ['OP01', 'OP02', 'ST01'], serverIds = { 501: 9000, 502: 9001 } } = o
  const store = fakeStore({
    printingPhotoIds: vi.fn(async (ids: number[]) =>
      ids
        .filter((id) => serverIds[id] !== undefined)
        .map((id): [number, number] => [id, serverIds[id]])
    ),
    trainingSummary: vi.fn(async () => ({ total: 0, today: 0, dailyCap: 500 })),
    ...o.over
  })
  const fallback = store.invoke
  store.invoke = vi.fn(async (channel: string, args: unknown[]) => {
    if (channel === 'scan:numberPrefixes') return prefixes
    if (channel === 'scan:printingsByCode')
      return args[0] === 'OP01-001'
        ? [scanPrinting(BASE), scanPrinting(PARALLEL)]
        : args[0] === 'OP01-002'
          ? [scanPrinting(NEXT)]
          : []
    if (channel === 'cards:get') return args[0] === CARD_ID ? DETAIL : null
    return fallback(channel as never, args)
  }) as PhoneStore['invoke']
  return store
}

let storage: OutboxStorage
let outbox: Outbox
let grab: ReturnType<typeof vi.fn>

function renderScreen(
  store: PhoneStore,
  onClose: () => void = () => {},
  o: {
    engineFactory?: EngineFactory
    game?: GameId
    snap?: (v: HTMLVideoElement) => Promise<SnapResult>
    user?: Me
  } = {}
): ReturnType<typeof renderWithProviders> {
  installPhoneApi(store)
  return renderWithProviders(
    <PhoneContext.Provider value={{ store, user: o.user ?? SETO, signedOut: () => {} }}>
      <ScanHubProvider>
        <ContributeScreen
          game={o.game ?? 'op'}
          onClose={onClose}
          outbox={outbox}
          grab={grab as (v: HTMLVideoElement) => Promise<ArrayBuffer>}
          now={() => NOW}
          engineFactory={o.engineFactory ?? (() => fakeEngine())}
          readPauseMs={5}
          snap={o.snap}
        />
      </ScanHubProvider>
    </PhoneContext.Provider>,
    { api: window.api }
  )
}

const numberBox = (): HTMLElement => screen.getByRole('textbox', { name: 'Card number' })
const shutter = (): HTMLElement => screen.getByRole('button', { name: 'Take photo' })

/** Types the number and picks the version labelled `rarity`. */
async function choose(
  user: ReturnType<typeof userEvent.setup>,
  rarity: string,
  typed = 'op01001'
): Promise<void> {
  if ((numberBox() as HTMLInputElement).value === '') await user.type(numberBox(), typed)
  await user.click(await screen.findByRole('button', { name: rarity }))
}

async function uploads(): Promise<{ id: string; label: TrainingLabel }[]> {
  return (await storage.all())
    .filter((i) => i.kind === 'upload')
    .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt))
    .map((i) => ({ id: i.id, label: i.label! }))
}

beforeEach(() => {
  localStorage.clear()
  stubVideo()
  stubCamera()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  setOnline(true)
  vi.stubGlobal('__APP_VERSION__', '0.53.0')
  storage = memoryOutboxStorage()
  // Distinct, ordered queue times, so the stack and the queue agree.
  let tick = 0
  outbox = createOutbox(storage, () => new Date(NOW.getTime() + tick++))
  grab = vi.fn(async () => JPEG())
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.api = undefined as never
})

describe('contribute photos screen', () => {
  it('typed number lists its versions', async () => {
    const user = userEvent.setup()
    renderScreen(opStore())
    expect(numberBox()).toHaveAttribute('placeholder', 'OP05-119')
    expect(numberBox()).toHaveAttribute('autocapitalize', 'characters')
    expect(numberBox()).toHaveAttribute('inputmode', 'text')
    await user.type(numberBox(), 'op01001')

    const base = await screen.findByRole('button', { name: 'L' })
    const parallel = screen.getByRole('button', { name: 'L (Alternate Art)' })
    expect(screen.queryByRole('button', { name: 'P' })).not.toBeInTheDocument()
    expect(base.querySelector('img')).toHaveAttribute('src', cardImageSrc('small', 7001))
    expect(parallel.querySelector('img')).toHaveAttribute('src', cardImageSrc('small', 7002))
    expect(within(base).getByText('Romance Dawn')).toBeInTheDocument()
  })

  it('a number with no card says so', async () => {
    const user = userEvent.setup()
    renderScreen(opStore())
    await user.type(numberBox(), 'OP09-999')
    expect(await screen.findByText(NO_VERSIONS)).toBeInTheDocument()
  })

  it('set-code chips complete the prefix', async () => {
    const user = userEvent.setup()
    renderScreen(opStore())
    await user.type(numberBox(), 'op')
    const one = await screen.findByRole('button', { name: 'OP01-' })
    expect(screen.getByRole('button', { name: 'OP02-' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'ST01-' })).not.toBeInTheDocument()
    await user.click(one)
    expect(numberBox()).toHaveValue('OP01-')
  })

  it('shutter waits for a synced version', async () => {
    const user = userEvent.setup()
    renderScreen(opStore({ serverIds: {} }))
    expect(shutter()).toBeDisabled()
    await choose(user, 'L')
    expect(await screen.findByText(NOT_SYNCED)).toBeInTheDocument()
    expect(shutter()).toBeDisabled()
  })

  it('each shot carries its own label', async () => {
    const user = userEvent.setup()
    const store = opStore({
      over: {
        trainingUpload: vi.fn(async () => ({ ok: false, retry: true, reason: 'offline' }) as const)
      }
    })
    renderScreen(store)
    await choose(user, 'L (Alternate Art)')
    await user.click(screen.getByRole('button', { name: 'Sleeve' }))
    await waitFor(() => expect(shutter()).toBeEnabled())
    await user.click(shutter())
    expect(await screen.findByText('Saved')).toBeInTheDocument()
    await waitFor(async () => expect(await uploads()).toHaveLength(1))
    await user.click(shutter())
    await waitFor(async () => expect(await uploads()).toHaveLength(2))

    const label: TrainingLabel = {
      game: 'op',
      cardId: CARD_ID,
      printingId: 9001,
      holder: 'sleeve',
      device: await deviceModel(),
      appVersion: '0.53.0',
      takenAt: NOW.toISOString()
    }
    const [a, b] = await uploads()
    expect(a.label).toEqual(label)
    expect(b.label).toEqual(label)
    expect(a.id).not.toBe(b.id)

    await user.click(screen.getByRole('button', { name: 'Top loader' }))
    await user.click(shutter())
    await waitFor(async () => expect(await uploads()).toHaveLength(3))
    const all = await uploads()
    expect(all[2].label).toEqual({ ...label, holder: 'toploader' })
    expect(all[0].label).toEqual(label)
    expect(all[1].label).toEqual(label)
  })

  it('a grab that fails says so and queues nothing', async () => {
    const user = userEvent.setup()
    grab.mockRejectedValueOnce(new Error('no-frame'))
    renderScreen(opStore())
    await choose(user, 'L')
    await waitFor(() => expect(shutter()).toBeEnabled())
    await user.click(shutter())
    expect(await screen.findByText(GRAB_FAILED)).toBeInTheDocument()
    expect(await uploads()).toHaveLength(0)
  })

  it('holder sticks across a remount', async () => {
    const user = userEvent.setup()
    const first = renderScreen(opStore())
    expect(screen.getByRole('button', { name: 'Bare' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('button', { name: 'Slab' }))
    first.unmount()
    renderScreen(opStore())
    expect(screen.getByRole('button', { name: 'Slab' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Bare' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('a stored holder that is not one falls back to bare', () => {
    localStorage.setItem('training.holder', 'binder')
    renderScreen(opStore())
    expect(screen.getByRole('button', { name: 'Bare' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('delete last photo forgets the newest shot', async () => {
    const user = userEvent.setup()
    const store = opStore({
      over: {
        trainingUpload: vi.fn(async () => ({ ok: false, retry: true, reason: 'offline' }) as const)
      }
    })
    renderScreen(store)
    const forget = vi.spyOn(outbox, 'forget')
    const count = (): HTMLElement => screen.getByRole('status', { name: 'Photo count' })
    const del = (): HTMLElement => screen.getByRole('button', { name: 'Delete last photo' })
    expect(del()).toBeDisabled()
    await choose(user, 'L')
    await waitFor(() => expect(shutter()).toBeEnabled())
    await user.click(shutter())
    await user.click(shutter())
    await waitFor(() => expect(count()).toHaveTextContent('2 waiting to upload'))
    const [first, second] = await uploads()

    await user.click(del())
    await waitFor(() => expect(count()).toHaveTextContent('1 waiting to upload'))
    expect(forget).toHaveBeenLastCalledWith(SETO.id, second.id)
    await user.click(del())
    await waitFor(() => expect(count()).not.toHaveTextContent('waiting'))
    expect(forget).toHaveBeenLastCalledWith(SETO.id, first.id)
    expect(del()).toBeDisabled()
  })

  it('count shows server total and waiting', async () => {
    await outbox.addUpload(SETO.id, crypto.randomUUID(), {} as TrainingLabel, JPEG())
    const store = opStore({
      over: { trainingSummary: vi.fn(async () => ({ total: 12, today: 3, dailyCap: 500 })) }
    })
    renderScreen(store)
    await waitFor(() =>
      expect(screen.getByRole('status', { name: 'Photo count' })).toHaveTextContent(
        '12 photos · 1 waiting to upload · 3/500 today'
      )
    )
    expect(store.trainingSummary).toHaveBeenCalledWith('op')
  })

  it('daily cap message', async () => {
    const user = userEvent.setup()
    const store = opStore({
      over: {
        trainingUpload: vi.fn(
          async () => ({ ok: false, retry: true, reason: 'daily-cap' }) as const
        )
      }
    })
    renderScreen(store)
    await choose(user, 'L')
    await waitFor(() => expect(shutter()).toBeEnabled())
    await user.click(shutter())
    expect(await screen.findByText(CAP_REACHED)).toBeInTheDocument()
  })

  it('offline says the photos wait', async () => {
    const user = userEvent.setup()
    const store = opStore({
      over: {
        trainingUpload: vi.fn(async () => ({ ok: false, retry: true, reason: 'offline' }) as const)
      }
    })
    renderScreen(store)
    await choose(user, 'L')
    await waitFor(() => expect(shutter()).toBeEnabled())
    await user.click(shutter())
    expect(await screen.findByText(OFFLINE_WAIT)).toBeInTheDocument()
  })

  it('a photo the server refuses is reported', async () => {
    const user = userEvent.setup()
    const store = opStore({
      over: {
        trainingUpload: vi.fn(
          async () => ({ ok: false, retry: false, reason: 'rejected' }) as const
        )
      }
    })
    renderScreen(store)
    await choose(user, 'L')
    await waitFor(() => expect(shutter()).toBeEnabled())
    await user.click(shutter())
    expect(await screen.findByText(DROPPED)).toBeInTheDocument()
  })

  it('drains again every 30 s while something waits', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await outbox.addUpload(SETO.id, crypto.randomUUID(), {} as TrainingLabel, JPEG())
    const upload = vi.fn(async () => ({ ok: false, retry: true, reason: 'offline' }) as const)
    renderScreen(opStore({ over: { trainingUpload: upload } }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    const before = upload.mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })
    expect(upload.mock.calls.length).toBe(before + 1)
  })

  it('next card clears the number and the version, and keeps the holder', async () => {
    const user = userEvent.setup()
    renderScreen(opStore())
    await user.click(screen.getByRole('button', { name: 'Magnetic case' }))
    await choose(user, 'L')
    await waitFor(() => expect(shutter()).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Next card' }))
    expect(numberBox()).toHaveValue('')
    expect(shutter()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Magnetic case' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('shows what to shoot, and Close closes', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    renderScreen(opStore(), onClose)
    for (const line of WHAT_TO_SHOOT) expect(screen.getByText(line)).toBeInTheDocument()
    expect(WHAT_TO_SHOOT).toEqual([
      'A spread of sets and rarities: Leaders, Characters, Events, Stages and DON!!.',
      'Every version you have of the same number, side by side: alternate arts and the base card, plain Parallel foils, SP, manga, Treasure Rare.',
      "Sleeves and top loaders too, since that's how you'll stream.",
      'A few angles of each: straight on, tilted, under a light.'
    ])
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('copy is the brief’s', () => {
    expect(NO_VERSIONS).toBe('No card with that number in your card data.')
    expect(NOT_SYNCED).toBe("This version isn't synced yet. Sync, then try again.")
    expect(GRAB_FAILED).toBe("Couldn't take the photo. Try again.")
    expect(CAP_REACHED).toBe('Daily limit reached. The rest upload tomorrow.')
    expect(OFFLINE_WAIT).toBe("Offline: photos upload when you're back online.")
    expect(DROPPED).toBe('A photo was refused by the server and removed.')
  })
})

/** A guide-box reader that reads whatever `card()` says is held up (null: nothing). */
function holding(card: () => string | null): Mock<(v: HTMLVideoElement) => Promise<SnapResult>> {
  return vi.fn(async (): Promise<SnapResult> => {
    const n = card()
    return n === null ? { problem: 'none' } : { number: n }
  })
}

describe('reading the number off the camera', () => {
  it('the phone runs only the guide box reader, not the whole-frame one', async () => {
    const factory = vi.fn<EngineFactory>(() => fakeEngine())
    const snap = holding(() => null)
    renderScreen(opStore(), undefined, { engineFactory: factory, snap })
    await waitFor(() => expect(snap.mock.calls.length).toBeGreaterThan(3))
    expect(factory).not.toHaveBeenCalled()
  })

  it('never touches what the tester typed, and stops reading while there is text', async () => {
    const user = userEvent.setup()
    let card: string | null = null
    const snap = holding(() => card)
    renderScreen(opStore(), undefined, { snap })
    await user.type(numberBox(), 'OP0')
    card = 'OP01-001'
    const calls = snap.mock.calls.length
    await new Promise((r) => setTimeout(r, 60))
    expect(snap.mock.calls.length).toBeLessThanOrEqual(calls + 1)
    expect(numberBox()).toHaveValue('OP0')
  })

  it('keeps reading after a number it read: the next card replaces it, and shots go on between', async () => {
    const user = userEvent.setup()
    let card = 'OP01-001'
    renderScreen(opStore(), undefined, { snap: holding(() => card) })
    await waitFor(() => expect(numberBox()).toHaveValue('OP01-001'))
    await user.click(await screen.findByRole('button', { name: 'L' }))
    await waitFor(() => expect(shutter()).toBeEnabled())
    await user.click(shutter())
    // The same card still in front of the camera keeps its number and version.
    await new Promise((r) => setTimeout(r, 40))
    expect(numberBox()).toHaveValue('OP01-001')
    expect(screen.getByRole('button', { name: 'L' })).toHaveAttribute('aria-pressed', 'true')
    card = 'OP01-002'
    await waitFor(() => expect(numberBox()).toHaveValue('OP01-002'))
    // Its one version is picked without a tap.
    expect(await screen.findByRole('button', { name: 'C' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('keeps the number it read once the card has gone', async () => {
    let card: string | null = 'OP01-001'
    const snap = holding(() => card)
    renderScreen(opStore(), undefined, { snap })
    await waitFor(() => expect(numberBox()).toHaveValue('OP01-001'))
    card = null
    const calls = snap.mock.calls.length
    await waitFor(() => expect(snap.mock.calls.length).toBeGreaterThan(calls + 6))
    expect(numberBox()).toHaveValue('OP01-001')
  })

  it('after Next card, the card just done is not read again until another is seen', async () => {
    const user = userEvent.setup()
    let card: string | null = 'OP01-001'
    const snap = holding(() => card)
    renderScreen(opStore(), undefined, { snap })
    await waitFor(() => expect(numberBox()).toHaveValue('OP01-001'))
    await user.click(screen.getByRole('button', { name: 'Next card' }))
    expect(numberBox()).toHaveValue('')
    const calls = snap.mock.calls.length
    await waitFor(() => expect(snap.mock.calls.length).toBeGreaterThan(calls + 4))
    expect(numberBox()).toHaveValue('')
    // Another card in the frame (not in the catalog: the reader finds nothing), then the first
    // one back again.
    card = 'OP02-024'
    const switched = snap.mock.calls.length
    await waitFor(() => expect(snap.mock.calls.length).toBeGreaterThan(switched + 2))
    card = 'OP01-001'
    await waitFor(() => expect(numberBox()).toHaveValue('OP01-001'))
  })

  it("other games' contribute screens don't read numbers", async () => {
    const factory = vi.fn<EngineFactory>(() => fakeEngine())
    const snap = holding(() => 'OP01-001')
    renderScreen(opStore(), undefined, { engineFactory: factory, game: 'pkm', snap })
    await new Promise((r) => setTimeout(r, 30))
    expect(factory).not.toHaveBeenCalled()
    expect(snap).not.toHaveBeenCalled()
  })
})

describe('the guide box reads by itself', () => {
  it('fills in a number two reads agree on, with no button to press', async () => {
    const snap = vi.fn(async (): Promise<SnapResult> => ({ number: 'OP01-001' }))
    renderScreen(opStore(), () => {}, { snap })
    await waitFor(() => expect(numberBox()).toHaveValue('OP01-001'))
    expect(snap.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(await screen.findByRole('button', { name: 'L' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Read number' })).not.toBeInTheDocument()
  })

  it('a miss between two reads does not start the count over', async () => {
    const results: SnapResult[] = [{ number: 'OP01-001' }, { problem: 'none' }]
    let n = 0
    const snap = vi.fn(async (): Promise<SnapResult> => results[n++ % results.length])
    renderScreen(opStore(), () => {}, { snap })
    await waitFor(() => expect(numberBox()).toHaveValue('OP01-001'))
  })

  it('one read among misses is not enough', async () => {
    let n = 0
    const snap = vi.fn(async (): Promise<SnapResult> =>
      n++ % 3 === 0 ? { number: 'OP01-001' } : { problem: 'none' }
    )
    renderScreen(opStore(), () => {}, { snap })
    await waitFor(() => expect(snap.mock.calls.length).toBeGreaterThan(9))
    expect(numberBox()).toHaveValue('')
  })

  it('blurred frames are skipped, not counted as misses', async () => {
    // Counted as misses these would never put two reads among three.
    const results: SnapResult[] = [
      { number: 'OP01-001' },
      { problem: 'blurry' },
      { problem: 'blurry' },
      { problem: 'none' }
    ]
    let n = 0
    const snap = vi.fn(async (): Promise<SnapResult> => results[n++ % results.length])
    renderScreen(opStore(), () => {}, { snap })
    await waitFor(() => expect(numberBox()).toHaveValue('OP01-001'))
  })

  it('nothing, several numbers, or a read that throws stay quiet', async () => {
    const results: (SnapResult | Error)[] = [
      { problem: 'none' },
      { problem: 'many' },
      { problem: 'blurry' },
      new Error('ocr down')
    ]
    let n = 0
    const snap = vi.fn(async (): Promise<SnapResult> => {
      const r = results[n++ % results.length]
      if (r instanceof Error) throw r
      return r
    })
    renderScreen(opStore(), () => {}, { snap })
    await waitFor(() => expect(snap.mock.calls.length).toBeGreaterThan(6))
    expect(numberBox()).toHaveValue('')
    expect(screen.queryByText(SNAP_NONE)).not.toBeInTheDocument()
    expect(screen.queryByText(SNAP_MANY)).not.toBeInTheDocument()
  })

  it("other games' screens have no Read number", async () => {
    renderScreen(opStore(), () => {}, { game: 'pkm' })
    await screen.findByRole('textbox', { name: 'Card number' })
    expect(screen.queryByRole('button', { name: 'Read number' })).not.toBeInTheDocument()
  })

  it('admins see how fast it reads; others see nothing', async () => {
    const results: SnapResult[] = [
      { problem: 'blurry' },
      { number: 'OP01-001' },
      { number: 'OP01-001' }
    ]
    let n = 0
    const snap = vi.fn(async (): Promise<SnapResult> => results[Math.min(n++, 2)])
    const view = renderScreen(opStore(), () => {}, { snap, user: { ...SETO, admin: true } })
    await waitFor(() => expect(numberBox()).toHaveValue('OP01-001'))
    const timing = await screen.findByLabelText('Read timing')
    await waitFor(() => expect(timing).toHaveTextContent(/filled in \d+\.\d s/))
    expect(timing).toHaveTextContent(/read \d+ ms avg/)
    expect(timing).toHaveTextContent('1 blurry skipped')
    view.unmount()

    renderScreen(opStore(), () => {}, { snap: holding(() => 'OP01-001') })
    await waitFor(() => expect(numberBox()).toHaveValue('OP01-001'))
    expect(screen.queryByLabelText('Read timing')).not.toBeInTheDocument()
  })
})

describe('shot feedback', () => {
  it('counts the shots of the chosen version and shows the last one in the tray', async () => {
    const user = userEvent.setup()
    let n = 0
    // jsdom has no object URLs; the class gets them for this test only.
    const made = vi.fn(() => `blob:shot-${++n}`)
    const revoked = vi.fn()
    Object.assign(URL, { createObjectURL: made, revokeObjectURL: revoked })
    onTestFinished(() => {
      delete (URL as Partial<typeof URL>).createObjectURL
      delete (URL as Partial<typeof URL>).revokeObjectURL
    })
    renderScreen(opStore())
    await choose(user, 'L')
    await waitFor(() => expect(shutter()).toBeEnabled())
    await user.click(shutter())
    expect(await screen.findByText('1 shot of this version')).toBeInTheDocument()
    await waitFor(() => expect(shutter()).toBeEnabled())
    await user.click(shutter())
    expect(await screen.findByText('2 shots of this version')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Last photo' })).toHaveAttribute('src', 'blob:shot-2')

    await user.click(screen.getByRole('button', { name: 'Delete last photo' }))
    expect(await screen.findByText('1 shot of this version')).toBeInTheDocument()
    expect(revoked).toHaveBeenCalledWith('blob:shot-2')
    expect(screen.getByRole('img', { name: 'Last photo' })).toHaveAttribute('src', 'blob:shot-1')
  })
})

describe('Magic', () => {
  const MTG_CARD = 2 ** 38 + 1005
  const mtgPrinting = (o: Partial<Printing>): Printing =>
    printing({
      id: 601,
      cardId: MTG_CARD,
      setName: 'Modern Horizons 3',
      setCode: 'MH3 123',
      setRarity: 'Rare',
      setRarityCode: 'scryfall-id',
      ...o
    })
  const RARE = mtgPrinting({})
  const FOIL = mtgPrinting({ id: 602, setRarity: 'Rare (Foil)' })
  /** A code the catalog writes with a capital suffix. */
  const PROMO = mtgPrinting({ id: 603, setCode: 'OLGC 2018NA', setName: 'Legacy Championship', setRarity: 'Promo' })
  /** One code in two languages, Japanese first as the catalog may list it. */
  const JA = mtgPrinting({ id: 604, setCode: 'MH3 124', language: 'ja' })
  const EN = mtgPrinting({ id: 605, setCode: 'MH3 124' })
  const MTG_DETAIL: CardDetail = {
    card: { id: MTG_CARD, name: 'Siren Lookout' } as CardDetail['card'],
    printings: [RARE, FOIL, PROMO, JA, EN],
    images: [{ imageId: 8001, cardId: MTG_CARD, sortOrder: 0 }]
  }
  const asked: unknown[] = []
  const mtgStore = (): ReturnType<typeof fakeStore> => {
    const store = opStore({
      serverIds: { 601: 9100, 602: 9101 },
      // Offline, so shots stay in the outbox to be read back.
      over: {
        trainingUpload: vi.fn(async () => ({ ok: false, retry: true, reason: 'offline' }) as const)
      }
    })
    const fallback = store.invoke
    store.invoke = vi.fn(async (channel: string, args: unknown[]) => {
      if (channel === 'scan:numberPrefixes') return ['MH1', 'MH2', 'MH3', 'NEO']
      if (channel === 'scan:printingsByCode') {
        asked.push(args[0])
        const code = String(args[0]).toUpperCase()
        return code === 'MH3 123'
          ? [scanPrinting(RARE), scanPrinting(FOIL)]
          : code === 'OLGC 2018NA'
            ? [scanPrinting(PROMO)]
            : code === 'MH3 124'
              ? [scanPrinting(JA), scanPrinting(EN)]
              : []
      }
      if (channel === 'cards:get') return args[0] === MTG_CARD ? MTG_DETAIL : null
      return fallback(channel as never, args)
    }) as PhoneStore['invoke']
    return store
  }

  it('a typed Magic code lists each finish as its own version, none picked until tapped', async () => {
    const user = userEvent.setup()
    asked.length = 0
    renderScreen(mtgStore(), undefined, { game: 'mtg' })
    expect(numberBox()).toHaveAttribute('placeholder', 'MH3 123')
    await user.type(numberBox(), 'mh3-0123')
    const rare = await screen.findByRole('button', { name: 'Rare' })
    const foil = screen.getByRole('button', { name: 'Rare (Foil)' })
    expect(asked).toContain('MH3 123')
    expect(rare).toHaveAttribute('aria-pressed', 'false')
    expect(foil).toHaveAttribute('aria-pressed', 'false')
    expect(shutter()).toBeDisabled()

    await user.click(foil)
    await waitFor(() => expect(shutter()).toBeEnabled())
    await user.click(shutter())
    await waitFor(async () => expect(await uploads()).toHaveLength(1))
    const [shot] = await uploads()
    expect(shot.label).toMatchObject({ game: 'mtg', cardId: MTG_CARD, printingId: 9101 })
  })

  it('finds a code whatever its case', async () => {
    const user = userEvent.setup()
    renderScreen(mtgStore(), undefined, { game: 'mtg' })
    await user.type(numberBox(), 'olgc 2018na')
    expect(await screen.findByRole('button', { name: 'Promo' })).toBeInTheDocument()
  })

  it('names the language when a code has versions in several, English first', async () => {
    const user = userEvent.setup()
    renderScreen(mtgStore(), undefined, { game: 'mtg' })
    await user.type(numberBox(), 'mh3 124')
    const en = await screen.findByRole('button', { name: 'Rare, English' })
    const ja = screen.getByRole('button', { name: 'Rare, Japanese' })
    expect(en.compareDocumentPosition(ja) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(ja).getByText(/Japanese/)).toBeInTheDocument()
  })

  it('Magic set-code chips end in a space', async () => {
    const user = userEvent.setup()
    renderScreen(mtgStore(), undefined, { game: 'mtg' })
    await user.type(numberBox(), 'mh')
    await user.click(await screen.findByRole('button', { name: 'MH3' }))
    expect(numberBox()).toHaveValue('MH3 ')
    expect(screen.queryByRole('button', { name: 'MH1' })).not.toBeInTheDocument()
  })

  it('runs no number reader and shows no guide box or Read number', async () => {
    const factory = vi.fn<EngineFactory>(() => fakeEngine())
    const snap = holding(() => 'OP01-001')
    renderScreen(mtgStore(), undefined, { engineFactory: factory, game: 'mtg', snap })
    await screen.findByRole('textbox', { name: 'Card number' })
    await new Promise((r) => setTimeout(r, 30))
    expect(factory).not.toHaveBeenCalled()
    expect(snap).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Read number' })).not.toBeInTheDocument()
    expect(screen.queryByText(/in the box/)).not.toBeInTheDocument()
  })

  it("shows Magic's what to shoot", async () => {
    renderScreen(mtgStore(), undefined, { game: 'mtg' })
    for (const line of MAGIC_WHAT_TO_SHOOT) expect(screen.getByText(line)).toBeInTheDocument()
    expect(screen.queryByText(WHAT_TO_SHOOT[0])).not.toBeInTheDocument()
  })
})

describe('Rush', () => {
  const RUSH_CARD = 2 ** 37 + 4242
  const rushPrinting = (o: Partial<Printing>): Printing =>
    printing({
      id: 701,
      cardId: RUSH_CARD,
      setName: 'Deck Modification Pack: Fierce Thunder Storm!!',
      setCode: 'RD/KP16-JP025',
      setRarity: 'Super Rare',
      setRarityCode: 'SR:100',
      language: 'ja',
      ...o
    })
  const SUPER = rushPrinting({})
  const SECRET = rushPrinting({ id: 702, setRarity: 'Secret Rare', setRarityCode: 'ScR:101' })
  const RUSH_DETAIL: CardDetail = {
    card: { id: RUSH_CARD, name: 'Sevens Road Magician' } as CardDetail['card'],
    printings: [SUPER, SECRET],
    images: [{ imageId: 9001, cardId: RUSH_CARD, sortOrder: 0 }]
  }
  const asked: unknown[] = []
  const rushStore = (): ReturnType<typeof fakeStore> => {
    const store = opStore({
      serverIds: { 701: 9200, 702: 9201 },
      over: {
        trainingUpload: vi.fn(async () => ({ ok: false, retry: true, reason: 'offline' }) as const)
      }
    })
    const fallback = store.invoke
    store.invoke = vi.fn(async (channel: string, args: unknown[]) => {
      if (channel === 'scan:numberPrefixes') return ['RD/KP16', 'RD/KP17', 'RD/ORP4']
      if (channel === 'scan:printingsByCode') {
        asked.push(args[0])
        return args[0] === 'RD/KP16-JP025' ? [scanPrinting(SUPER), scanPrinting(SECRET)] : []
      }
      if (channel === 'cards:get') return args[0] === RUSH_CARD ? RUSH_DETAIL : null
      return fallback(channel as never, args)
    }) as PhoneStore['invoke']
    return store
  }

  it('typing kp16 jp025 lists both rarities and picks neither', async () => {
    const user = userEvent.setup()
    asked.length = 0
    renderScreen(rushStore(), undefined, { game: 'rush' })
    expect(numberBox()).toHaveAttribute('placeholder', 'KP16-JP025')
    await user.type(numberBox(), 'kp16 jp025')
    const sr = await screen.findByRole('button', { name: 'Super Rare' })
    const scr = screen.getByRole('button', { name: 'Secret Rare' })
    expect(asked).toContain('RD/KP16-JP025')
    expect(sr).toHaveAttribute('aria-pressed', 'false')
    expect(scr).toHaveAttribute('aria-pressed', 'false')
    expect(shutter()).toBeDisabled()

    await user.click(scr)
    await waitFor(() => expect(shutter()).toBeEnabled())
    await user.click(shutter())
    await waitFor(async () => expect(await uploads()).toHaveLength(1))
    const [shot] = await uploads()
    expect(shot.label).toMatchObject({ game: 'rush', cardId: RUSH_CARD, printingId: 9201 })
  })

  it('offers KP16- for kp1, without RD/', async () => {
    const user = userEvent.setup()
    renderScreen(rushStore(), undefined, { game: 'rush' })
    await user.type(numberBox(), 'kp1')
    expect(await screen.findByRole('button', { name: 'KP16-' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'KP17-' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /RD\// })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'KP16-' }))
    expect(numberBox()).toHaveValue('KP16-')
  })

  it('a Yu-Gi-Oh! code lists nothing on Rush', async () => {
    const user = userEvent.setup()
    asked.length = 0
    renderScreen(rushStore(), undefined, { game: 'rush' })
    await user.type(numberBox(), 'LOB-EN001')
    await new Promise((r) => setTimeout(r, 30))
    expect(asked).toEqual([])
    expect(screen.queryByRole('button', { name: 'Super Rare' })).not.toBeInTheDocument()
  })

  it('reads the code in the guide box, not with the whole-frame reader', async () => {
    const factory = vi.fn<EngineFactory>(() => fakeEngine())
    const snap = holding(() => 'RD/KP16-JP025')
    renderScreen(rushStore(), undefined, { engineFactory: factory, game: 'rush', snap })
    await waitFor(() => expect(numberBox()).toHaveValue('RD/KP16-JP025'))
    expect(factory).not.toHaveBeenCalled()
    expect(await screen.findByRole('button', { name: 'Super Rare' })).toBeInTheDocument()
  })

  it("shows Rush's what to shoot", async () => {
    renderScreen(rushStore(), undefined, { game: 'rush' })
    for (const line of RUSH_WHAT_TO_SHOOT) expect(screen.getByText(line)).toBeInTheDocument()
    expect(screen.queryByText(WHAT_TO_SHOOT[0])).not.toBeInTheDocument()
  })

  it('the guide box hint names a Rush code', () => {
    expect(RUSH_SNAP_HINT).toContain('RD/KP16-JP025')
  })
})
