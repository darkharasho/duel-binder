import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, render, screen, within } from '@testing-library/react'
import { isToScanWindow } from '@shared/scanWindow'
import { listValue } from '@/features/scan/scanLook'
import type { ScanRow } from '@/features/scan/session'
import { launch } from '@/features/scan/window/confettiPieces'
import { sessionSummary } from '@/features/scan/window/summary'
import {
  PAGE_MS,
  PAGE_ROWS,
  SUMMARY_OUT_MS,
  SummaryOverlay,
  SummaryScreen
} from '@/features/scan/window/SummaryScreen'
import { createMockApi, renderWithProviders } from './mockApi'

let id = 0
const row = (price: number | null, over: Partial<ScanRow> = {}): ScanRow => {
  id++
  return {
    key: `k${id}`,
    cardId: id,
    name: `Card ${id}`,
    imageId: id,
    printingId: id,
    setCode: 'X',
    rarity: 'R',
    flag: null,
    via: 'code',
    quantity: 1,
    addedAt: 0,
    options: [{ printingId: id, cardId: id, price, imageIds: [id] } as ScanRow['options'][number]],
    ...over
  } as ScanRow
}

describe('sessionSummary', () => {
  it('agrees with the Review list on value and unpriced copies', () => {
    const rows = [row(10, { quantity: 3 }), row(null, { quantity: 2 }), row(1.5)]
    const s = sessionSummary(rows, 20)
    expect(s).toMatchObject({ value: listValue(rows).value, unpriced: 2, cards: 6 })
    expect(s.value).toBe(31.5)
  })

  it('stands up the top three pulls, dearest first, with no guess or unpriced card among them', () => {
    const rows = [row(4), row(30), row(null), row(90, { guess: true }), row(12), row(50), row(8)]
    expect(sessionSummary(rows, 20).top?.map((c) => c.price)).toEqual([50, 30, 12])
    expect(sessionSummary([row(5)], 20).top?.map((c) => c.price)).toEqual([5])
    expect(sessionSummary([], 20).top).toEqual([])
  })

  it('counts hit copies, but never a best guess', () => {
    const s = sessionSummary([row(25, { quantity: 2 }), row(90, { guess: true }), row(19.99)], 20)
    expect(s.hits).toBe(2)
  })

  it('names no rarity for a Rush card whose printing is still to pick', () => {
    const open = row(null, { game: 'rush', flag: 'pick-printing', setCode: 'RD/KP16-JP025' })
    const [c] = sessionSummary([open], 20).list
    expect(c).toMatchObject({ rarity: null, detail: 'RD/KP16-JP025' })
  })

  it('names the rarity of a Rush card whose rarity is only to check', () => {
    const check = row(5, { game: 'rush', flag: 'check-rarity', setCode: 'RD/KP16-JP025' })
    const [c] = sessionSummary([check], 20).list
    expect(c.rarity).not.toBeNull()
  })

  it('leaves a version still to pick out of the value and the hit, as the list does', () => {
    const open = row(500, { game: 'pkm', flag: 'pick-printing' })
    const s = sessionSummary([open, row(5)], 20)
    expect(s).toMatchObject({ value: 5, unpriced: 1 })
    expect(s.hit?.price).toBe(5)
  })

  it("carries each row's printing photo, none while the printing is still to pick", () => {
    const sure = row(5)
    const open = row(6, { flag: 'pick-printing' })
    const s = sessionSummary([sure, open], 20)
    expect(s.list.map((c) => c.photoId)).toEqual([null, sure.printingId])
  })

  it('carries the photo of an overframe whose art a scan told while its rarity is checked', () => {
    const overframe = row(169, { flag: 'check-rarity' })
    const told = { ...overframe, artPrintings: [overframe.printingId!] }
    expect(sessionSummary([overframe], 20).list[0].photoId).toBeNull()
    expect(sessionSummary([told], 20).list[0].photoId).toBe(told.printingId)
  })

  it('lists every row dearest first, no price last', () => {
    const rows = [row(null), row(3), row(50, { guess: true, slab: true }), row(9, { quantity: 2 })]
    const s = sessionSummary(rows, 20)
    expect(s.list.map((c) => c.price)).toEqual([50, 9, 3, null])
    expect(s.list[0]).toMatchObject({ guess: true, raw: true, detail: 'X · R' })
    // The set code and rarity on their own too, for a Pokémon reverse's look.
    expect(s.list[0]).toMatchObject({ cardId: rows[2].cardId, setCode: 'X', rarity: 'R' })
    expect(s.list[1]).toMatchObject({ quantity: 2, guess: false, raw: false })
  })

  it('the hit of the session is the dearest known card, over a dearer best guess', () => {
    const s = sessionSummary([row(90, { guess: true }), row(12), row(4)], 20)
    expect(s.hit?.price).toBe(12)
  })

  it('always has a hit: a known card with no price, then the best guess', () => {
    const known = row(null)
    expect(sessionSummary([row(90, { guess: true }), known], 20).hit?.key).toBe(known.key)
    expect(sessionSummary([row(5, { guess: true }), row(90, { guess: true })], 20).hit?.price).toBe(
      90
    )
    expect(sessionSummary([], 20).hit).toBeNull()
  })
})

describe('SummaryScreen', () => {
  afterEach(() => vi.useRealTimers())

  it('shows the numbers, and says when a card has no price', () => {
    window.api = createMockApi() as typeof window.api
    renderWithProviders(<SummaryScreen summary={sessionSummary([row(25), row(null)], 20)} />)
    const s = screen.getByRole('status', { name: 'Summary' })
    expect(s).toHaveTextContent('$25.00')
    expect(s).toHaveTextContent('2cards')
    expect(s).toHaveTextContent('1hit')
    expect(s).toHaveTextContent('1 card with no price')
  })

  it('shows the hit and prices each row for all its copies', () => {
    window.api = createMockApi() as typeof window.api
    const rows = [row(25, { name: 'Pikachu' }), row(2, { name: 'Bulbasaur', quantity: 3 })]
    renderWithProviders(<SummaryScreen summary={sessionSummary(rows, 20)} />)
    expect(screen.getByRole('region', { name: 'Hit of the session' })).toHaveTextContent('Pikachu')
    const list = within(screen.getByRole('region', { name: 'Every card' }))
    expect(list.getByText('×3')).toBeInTheDocument()
    expect(list.getByText('$6.00')).toBeInTheDocument()
  })

  it('puts the 2nd pull left of the hit and the 3rd right of it', () => {
    window.api = createMockApi() as typeof window.api
    const rows = [row(5, { name: 'Third' }), row(40, { name: 'First' }), row(9, { name: 'Second' })]
    renderWithProviders(<SummaryScreen summary={sessionSummary(rows, 20)} />)
    const podium = within(screen.getByRole('group', { name: 'Top pulls' }))
    expect(podium.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual([
      '2nd pull',
      'Hit of the session',
      '3rd pull'
    ])
    expect(podium.getByRole('region', { name: 'Hit of the session' })).toHaveTextContent('$40.00')
    expect(podium.getByRole('region', { name: '2nd pull' })).toHaveTextContent('Second')
    expect(podium.getByRole('region', { name: '3rd pull' })).toHaveTextContent('Third')
  })

  it('a summary from before the podium still shows its hit', () => {
    window.api = createMockApi() as typeof window.api
    const { top: _top, ...old } = sessionSummary([row(40, { name: 'First' }), row(9)], 20)
    renderWithProviders(<SummaryScreen summary={old} />)
    expect(screen.getByRole('region', { name: 'Hit of the session' })).toHaveTextContent('First')
    expect(screen.queryByRole('region', { name: '2nd pull' })).not.toBeInTheDocument()
  })

  it('a row and a hit with no price say so instead of $0', () => {
    window.api = createMockApi() as typeof window.api
    renderWithProviders(<SummaryScreen summary={sessionSummary([row(null)], 20)} />)
    const hit = within(screen.getByRole('region', { name: 'Hit of the session' }))
    expect(hit.getByText('No price')).toBeInTheDocument()
    expect(
      within(screen.getByRole('region', { name: 'Every card' })).getByText('No price')
    ).toBeInTheDocument()
  })

  it('a hit that is only a best guess says so', () => {
    window.api = createMockApi() as typeof window.api
    renderWithProviders(<SummaryScreen summary={sessionSummary([row(90, { guess: true })], 20)} />)
    const hit = within(screen.getByRole('region', { name: 'Hit of the session' }))
    expect(hit.getByText('Best guess')).toBeInTheDocument()
    expect(hit.getByText('$90.00')).toBeInTheDocument()
  })

  it('leaves the camera to show through, blurred', () => {
    window.api = createMockApi() as typeof window.api
    renderWithProviders(<SummaryScreen summary={sessionSummary([row(5)], 20)} />)
    expect(screen.getByRole('status', { name: 'Summary' })).toHaveClass(
      'backdrop-blur-[2vw]',
      'bg-neutral-950/65'
    )
  })

  it('a long list turns its own pages and comes back round', () => {
    vi.useFakeTimers()
    window.api = createMockApi() as typeof window.api
    const rows = Array.from({ length: PAGE_ROWS + 1 }, (_, i) => row(100 - i))
    renderWithProviders(<SummaryScreen summary={sessionSummary(rows, 20)} />)
    const shown = (): number =>
      within(screen.getByRole('region', { name: 'Every card' })).getAllByRole('listitem').length
    expect(shown()).toBe(PAGE_ROWS)
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(PAGE_MS))
    expect(shown()).toBe(1)
    act(() => vi.advanceTimersByTime(PAGE_MS))
    expect(shown()).toBe(PAGE_ROWS)
  })

  it('an empty list says so instead of $0', () => {
    render(<SummaryScreen summary={sessionSummary([], 20)} />)
    expect(screen.getByText('No cards yet')).toBeInTheDocument()
    expect(screen.queryByText('$0.00')).not.toBeInTheDocument()
  })
})

it('confetti fires up and inwards from both sides, evenly', () => {
  const pieces = launch(1280, 720, () => 0.5)
  const left = pieces.filter((p) => p.x === 0)
  const right = pieces.filter((p) => p.x === 1280)
  expect(left.length).toBeGreaterThan(0)
  expect(right).toHaveLength(left.length)
  expect(left.every((p) => p.vx > 0 && p.vy < 0)).toBe(true)
  expect(right.every((p) => p.vx < 0 && p.vy < 0)).toBe(true)
})

it('main relays the summary message', () => {
  expect(isToScanWindow({ kind: 'summary', summary: null })).toBe(true)
})

describe('SummaryOverlay', () => {
  afterEach(() => vi.useRealTimers())

  it('stays up while it animates out, then goes', () => {
    vi.useFakeTimers()
    window.api = createMockApi() as typeof window.api
    const summary = sessionSummary([row(5)], 20)
    const { rerender } = renderWithProviders(<SummaryOverlay summary={summary} />)
    rerender(<SummaryOverlay summary={null} />)
    expect(screen.getByRole('status', { name: 'Summary' })).toHaveClass('animate-out')
    act(() => {
      vi.advanceTimersByTime(SUMMARY_OUT_MS)
    })
    expect(screen.queryByRole('status', { name: 'Summary' })).not.toBeInTheDocument()
  })
})

describe('the rip battle on the summary', () => {
  const side = (key: string, score: number, hits: number, best: string | null) => ({
    key,
    name: key,
    score,
    hits,
    best: best ? { name: best, value: score / 2 } : null
  })
  const show = (battle: Parameters<typeof SummaryScreen>[0]['battle']) => {
    window.api = createMockApi() as typeof window.api
    renderWithProviders(<SummaryScreen summary={sessionSummary([row(25)], 20)} battle={battle} />)
    return screen.getByRole('region', { name: 'Rip battle result' })
  }

  it('crowns the winner, with each set’s score, hits and best pull', () => {
    const r = show({
      score: 'price',
      count: 'hits',
      active: null,
      chase: null,
      over: false,
      id: 'one',
      rev: 1,
      sides: [
        side('Black Bolt', 198.1, 4, 'Zekrom ex'),
        side('White Flare', 312.4, 6, 'Reshiram ex')
      ],
      leader: 'White Flare'
    })
    expect(r).toHaveTextContent('👑 WHITE FLARE WINS 👑')
    expect(r).toHaveTextContent('$312.40 · 6 hits')
    expect(r).toHaveTextContent('$198.10 · 4 hits')
    expect(r).toHaveTextContent('Reshiram ex')
    expect(r).toHaveTextContent('$156.20')
  })

  it('scores in points in rarity mode, and calls a tie a draw', () => {
    const r = show({
      score: 'points',
      count: 'hits',
      active: null,
      chase: null,
      over: false,
      id: 'one',
      rev: 1,
      sides: [side('A', 30, 1, 'X'), side('B', 30, 2, 'Y')],
      leader: null
    })
    expect(r).toHaveTextContent('DRAW')
    expect(r).toHaveTextContent('30 pts · 2 hits')
    expect(r).toHaveTextContent('15 pts')
  })

  it('has no result before anything scores, or with no battle', () => {
    window.api = createMockApi() as typeof window.api
    const { unmount } = renderWithProviders(
      <SummaryScreen
        summary={sessionSummary([row(25)], 20)}
        battle={{
          score: 'price',
          count: 'hits',
          active: null,
          chase: null,
          over: false,
          id: 'one',
          rev: 1,
          sides: [side('A', 0, 0, null), side('B', 0, 0, null)],
          leader: null
        }}
      />
    )
    expect(screen.queryByRole('region', { name: 'Rip battle result' })).toBeNull()
    unmount()
    renderWithProviders(<SummaryScreen summary={sessionSummary([row(25)], 20)} />)
    expect(screen.queryByRole('region', { name: 'Rip battle result' })).toBeNull()
  })

  it('stands alone once every card has been added to the collection', () => {
    window.api = createMockApi() as typeof window.api
    const board = (score: number) => ({
      score: 'price' as const,
      count: 'all' as const,
      active: null,
      chase: null,
      over: true,
      id: 'one',
      rev: 1,
      sides: [side('Left half', score, 2, null), side('Right half', 0, 0, null)],
      leader: score ? 'Left half' : null
    })
    const { unmount } = renderWithProviders(
      <SummaryScreen summary={sessionSummary([], 20)} battle={board(9)} />
    )
    expect(screen.getByText('👑 LEFT HALF WINS 👑')).toBeInTheDocument()
    expect(screen.getByText('$9.00 · 2 cards')).toBeInTheDocument()
    expect(screen.queryByText('No cards yet')).toBeNull()
    unmount()
    renderWithProviders(<SummaryScreen summary={sessionSummary([], 20)} battle={board(0)} />)
    expect(screen.getByText('No cards yet')).toBeInTheDocument()
  })

  it('lists fewer cards to a page, so the last ones stay on screen', () => {
    window.api = createMockApi() as typeof window.api
    const rows = Array.from({ length: 9 }, (_, i) => ({ ...row(25), key: `r${i}` }))
    const battle = {
      score: 'price' as const,
      count: 'hits' as const,
      active: null,
      chase: null,
      over: false,
      id: 'one',
      rev: 1,
      sides: [side('A', 9, 1, null), side('B', 0, 0, null)],
      leader: 'A'
    }
    const { unmount } = renderWithProviders(<SummaryScreen summary={sessionSummary(rows, 20)} />)
    const listed = (): number =>
      within(screen.getByRole('region', { name: 'Every card' })).getAllByRole('listitem').length
    expect(listed()).toBe(9)
    unmount()
    renderWithProviders(<SummaryScreen summary={sessionSummary(rows, 20)} battle={battle} />)
    expect(listed()).toBe(7)
    expect(screen.getByText(/Page 1 of 2/)).toBeInTheDocument()
  })
})
