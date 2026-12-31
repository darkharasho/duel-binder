import { act, render, screen, within } from '@testing-library/react'
import type { BattleBoard, BoardSide } from '@shared/battle'
import { BattleBar } from '@/features/scan/window/BattleBar'
import { battleEvent } from '@/features/scan/window/battleEvents'

const side = (key: string, score: number, hits = 1, o: Partial<BoardSide> = {}): BoardSide => ({
  key,
  name: key,
  score,
  hits,
  best: null,
  ...o
})

const battle = (
  sides: BoardSide[],
  leader: string | null,
  score: BattleBoard['score'] = 'price',
  o: Partial<BattleBoard> = {}
): BattleBoard => ({
  score,
  count: 'hits',
  sides,
  leader,
  active: null,
  chase: null,
  over: false,
  id: 'one',
  rev: 1,
  ...o
})

describe('battleEvent', () => {
  const none = { key: null, n: 0 }

  it('is silent for the first battle a window sees', () => {
    expect(battleEvent(null, battle([side('A', 5), side('B', 0)], 'A'), none)).toEqual({
      gainer: null,
      gain: 0,
      streak: 0,
      leadChange: false
    })
  })

  it('names the side that scored and counts its streak', () => {
    const a = battle([side('A', 0, 0), side('B', 0, 0)], null)
    const b = battle([side('A', 10), side('B', 0, 0)], 'A')
    const first = battleEvent(a, b, none)
    expect(first).toEqual({ gainer: 'A', gain: 10, streak: 1, leadChange: false })
    const c = battle([side('A', 15, 2), side('B', 0, 0)], 'A')
    expect(battleEvent(b, c, { key: 'A', n: 1 }).streak).toBe(2)
    const d = battle([side('A', 15, 2), side('B', 30)], 'B')
    expect(battleEvent(c, d, { key: 'A', n: 2 })).toEqual({
      gainer: 'B',
      gain: 30,
      streak: 1,
      leadChange: true
    })
  })

  it('counts a price-only hit (no score) as scoring', () => {
    const a = battle([side('A', 0, 0), side('B', 0, 0)], null, 'points')
    const b = battle([side('A', 0, 1), side('B', 0, 0)], null, 'points')
    expect(battleEvent(a, b, none)).toMatchObject({ gainer: 'A', gain: 0, streak: 1 })
  })

  it('takes a price that arrives later as no new hit', () => {
    const a = battle([side('A', 0, 1), side('B', 5)], 'B')
    const b = battle([side('A', 40, 1), side('B', 5)], 'A')
    expect(battleEvent(a, b, { key: 'A', n: 1 })).toEqual({
      gainer: null,
      gain: 0,
      streak: 1,
      leadChange: false
    })
  })

  it('stays quiet when the streamer changed the score by hand', () => {
    const a = battle([side('A', 10), side('B', 5)], 'A')
    const b = battle([side('A', 10), side('B', 30, 2)], 'B', 'price', { rev: 2 })
    expect(battleEvent(a, b, { key: 'A', n: 1 })).toEqual({
      gainer: null,
      gain: 0,
      streak: 1,
      leadChange: false
    })
  })

  it('takes a card changing sides as no hit', () => {
    const a = battle([side('A', 10), side('B', 0, 0)], 'A')
    const b = battle([side('A', 0, 0), side('B', 10)], 'B')
    expect(battleEvent(a, b, none)).toMatchObject({ gainer: null, leadChange: false })
  })

  it('passes over a card worth nothing when every card counts', () => {
    const a = battle([side('A', 0, 0), side('B', 0, 0)], null, 'points', { count: 'all' })
    const b = battle([side('A', 0, 1), side('B', 0, 0)], null, 'points', { count: 'all' })
    expect(battleEvent(a, b, { key: 'A', n: 3 })).toMatchObject({ gainer: null, streak: 3 })
  })

  it('never celebrates a removal, and a tie is no lead change', () => {
    const a = battle([side('A', 20, 2), side('B', 10)], 'A')
    const b = battle([side('A', 10, 1), side('B', 10)], null)
    expect(battleEvent(a, b, { key: 'A', n: 2 })).toEqual({
      gainer: null,
      gain: 0,
      streak: 2,
      leadChange: false
    })
  })
})

describe('BattleBar', () => {
  it('draws nothing with no battle', () => {
    const { container } = render(<BattleBar battle={null} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('pits two sets against each other, crowning the leader', () => {
    render(
      <BattleBar
        battle={battle(
          [side('Black Bolt', 84.2, 4), side('White Flare', 121.55, 5)].slice(0, 2),
          'White Flare'
        )}
      />
    )
    const bar = screen.getByRole('status', { name: 'Rip battle' })
    expect(within(bar).getByText('VS')).toBeInTheDocument()
    expect(within(bar).getByText('Black Bolt')).toBeInTheDocument()
    expect(within(bar).getByText('$84.20')).toBeInTheDocument()
    expect(within(bar).getByText('$121.55')).toBeInTheDocument()
    expect(within(bar).getByText('5 hits')).toBeInTheDocument()
    expect(within(bar).getAllByText('👑')).toHaveLength(1)
    expect(within(bar).getByTestId('side-White Flare')).toContainElement(
      within(bar).getByText('👑')
    )
  })

  it('shows points in rarity mode, and $0.00 for a side with nothing', () => {
    const { unmount } = render(
      <BattleBar battle={battle([side('A', 30), side('B', 0, 0)], 'A', 'points')} />
    )
    expect(screen.getByText('30 pts')).toBeInTheDocument()
    expect(screen.getByText('1 hit')).toBeInTheDocument()
    unmount()
    render(<BattleBar battle={battle([side('A', 0, 1), side('B', 0, 0)], null)} />)
    expect(screen.getAllByText('$0.00')).toHaveLength(2)
    expect(screen.queryByText('👑')).toBeNull()
  })

  it('gives three or more sides a bar each against the leader’s, with a VS between', () => {
    const { rerender } = render(
      <BattleBar battle={battle([side('A', 0, 0), side('B', 0, 0), side('C', 0, 0)], null)} />
    )
    const widths = (): number[] =>
      ['A', 'B', 'C'].map((k) =>
        Math.round(parseFloat(screen.getByTestId(`fill-${k}`).style.width))
      )
    expect(widths()).toEqual([0, 0, 0])
    rerender(<BattleBar battle={battle([side('A', 10), side('B', 30), side('C', 0, 0)], 'B')} />)
    expect(widths()).toEqual([33, 100, 0])
    expect(screen.getAllByText('VS')).toHaveLength(2)
  })

  it('has room for six sides', () => {
    const keys = ['A', 'B', 'C', 'D', 'E', 'F']
    render(
      <BattleBar
        battle={battle(
          keys.map((k) => side(`Side ${k}`, 1)),
          null
        )}
      />
    )
    for (const k of keys) expect(screen.getByText(`Side ${k}`)).toBeInTheDocument()
    expect(screen.getAllByText('VS')).toHaveLength(5)
  })

  it('marks the side ripping, and flashes its name on a swap', () => {
    const sides = [side('Left half', 142), side('Right half', 61)]
    const at = (active: string | null): BattleBoard =>
      battle(sides, 'Left half', 'price', { active })
    const { rerender } = render(<BattleBar battle={at(null)} />)
    expect(screen.queryByText('RIPPING NOW')).toBeNull()
    rerender(<BattleBar battle={null} />)
    rerender(<BattleBar battle={at('Left half')} />)
    expect(screen.getByTestId('side-Left half')).toHaveTextContent('RIPPING NOW')
    expect(screen.queryByTestId('swap-flash')).toBeNull()
    rerender(<BattleBar battle={at('Right half')} />)
    expect(screen.getByTestId('side-Right half')).toHaveTextContent('RIPPING NOW')
    expect(screen.getByTestId('swap-flash')).toHaveTextContent('RIGHT HALF')
  })

  it('says what the side ripping needs to win', () => {
    const sides = [side('Left half', 142), side('Right half', 61)]
    const o = { active: 'Right half', chase: { key: 'Right half', need: 81.01 } }
    const { rerender } = render(<BattleBar battle={battle(sides, 'Left half', 'price', o)} />)
    expect(screen.getByText('RIGHT HALF NEEDS $81.01 TO WIN')).toBeInTheDocument()
    const points = { ...o, chase: { key: 'Right half', need: 19 } }
    rerender(<BattleBar battle={battle(sides, 'Left half', 'points', points)} />)
    expect(screen.getByText('RIGHT HALF NEEDS 19 PTS TO WIN')).toBeInTheDocument()
    rerender(<BattleBar battle={battle(sides, 'Left half', 'price', { ...o, chase: null })} />)
    expect(screen.queryByText(/NEEDS/)).toBeNull()
  })

  it('speaks of cards, not hits, when every card counts', () => {
    const all = (n: number): BattleBoard =>
      battle([side('A', n, n), side('B', 0, 0)], 'A', 'price', { count: 'all' })
    const { rerender } = render(<BattleBar battle={all(5)} />)
    rerender(<BattleBar battle={all(6)} />)
    rerender(<BattleBar battle={all(7)} />)
    expect(screen.getByText('7 cards')).toBeInTheDocument()
    expect(screen.getByText('2 IN A ROW')).toBeInTheDocument()
    expect(screen.queryByText(/HIT|hit/)).toBeNull()
  })

  it('starts a new battle without the last one’s streak or fanfare', () => {
    const at = (n: number, o = {}): BattleBoard =>
      battle([side('A', n * 10, n), side('B', 0, 0)], n ? 'A' : null, 'price', o)
    const { rerender } = render(<BattleBar battle={at(1)} />)
    for (const n of [2, 3]) rerender(<BattleBar battle={at(n)} />)
    expect(screen.getByText(/2 HIT/)).toBeInTheDocument()
    rerender(<BattleBar battle={at(0, { id: 'two' })} />)
    expect(screen.queryByText(/HIT/)).toBeNull()
    rerender(<BattleBar battle={at(1, { id: 'two' })} />)
    expect(screen.getByText('+$10.00')).toBeInTheDocument()
    expect(screen.queryByText(/HIT/)).toBeNull()
    // Another game's battle, with more on it already.
    rerender(<BattleBar battle={at(2, { id: 'three', active: 'B' })} />)
    expect(screen.queryByText(/^\+/)).toBeNull()
    expect(screen.queryByTestId('swap-flash')).toBeNull()
  })

  it('changes quietly when the streamer moved a card', () => {
    const { rerender } = render(<BattleBar battle={battle([side('A', 5), side('B', 0, 0)], 'A')} />)
    rerender(<BattleBar battle={battle([side('A', 5), side('B', 38)], 'B', 'price', { rev: 2 })} />)
    expect(screen.queryByText(/^\+/)).toBeNull()
    expect(screen.queryByText('LEAD CHANGE!')).toBeNull()
    expect(screen.getByText('$38.00')).toBeInTheDocument()
  })

  it('celebrates a hit, a streak and a lead change as the scores arrive', () => {
    const a = battle([side('A', 0, 0), side('B', 5)], 'B')
    const { rerender } = render(<BattleBar battle={a} />)
    expect(screen.queryByText(/^\+/)).toBeNull()
    const b = battle([side('A', 38), side('B', 5)], 'A')
    rerender(<BattleBar battle={b} />)
    expect(screen.getByText('+$38.00')).toBeInTheDocument()
    expect(screen.getByText('LEAD CHANGE!')).toBeInTheDocument()
    const c = battle([side('A', 50, 2), side('B', 5)], 'A')
    rerender(<BattleBar battle={c} />)
    expect(screen.getByText(/2 HIT/)).toBeInTheDocument()
    expect(screen.getByText(/STREAK/)).toBeInTheDocument()
  })

  it('takes the streak away on time even when the same scores are sent again', () => {
    vi.useFakeTimers()
    try {
      const a = battle([side('A', 0, 0), side('B', 0, 0)], null)
      const { rerender } = render(<BattleBar battle={a} />)
      rerender(<BattleBar battle={battle([side('A', 5), side('B', 0, 0)], 'A')} />)
      rerender(<BattleBar battle={battle([side('A', 10, 2), side('B', 0, 0)], 'A')} />)
      expect(screen.getByText(/2 HIT/)).toBeInTheDocument()
      // A settings change re-sends the same battle as a new object.
      rerender(<BattleBar battle={battle([side('A', 10, 2), side('B', 0, 0)], 'A')} />)
      act(() => vi.advanceTimersByTime(3000))
      expect(screen.queryByText(/2 HIT/)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps every set named with three or more, and floats a hit there too', () => {
    const a = battle([side('A', 0, 0), side('B', 0, 0), side('C', 0, 0)], null)
    const { rerender } = render(<BattleBar battle={a} />)
    rerender(<BattleBar battle={battle([side('A', 0, 0), side('B', 38), side('C', 0, 0)], 'B')} />)
    expect(screen.getByText('+$38.00')).toBeInTheDocument()
    for (const k of ['A', 'C']) {
      const label = screen.getByTestId(`side-${k}`)
      expect(label).toHaveTextContent(k)
      expect(label.style.width).toBe('')
      expect(label.className).not.toMatch(/overflow-hidden/)
    }
  })
})
