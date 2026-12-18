import { act, render, screen, within } from '@testing-library/react'
import type { Battle, BattleSide } from '@shared/battle'
import { BattleBar } from '@/features/scan/window/BattleBar'
import { battleEvent } from '@/features/scan/window/battleEvents'

const side = (key: string, score: number, hits = 1, o: Partial<BattleSide> = {}): BattleSide => ({
  key,
  setName: key,
  code: null,
  score,
  hits,
  best: null,
  ...o
})

const battle = (
  sides: BattleSide[],
  leader: string | null,
  mode: Battle['mode'] = 'price'
): Battle => ({
  mode,
  hitPrice: 10,
  sides,
  leader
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
    const a = battle([side('A', 0, 0), side('B', 0, 0)], null, 'rarity')
    const b = battle([side('A', 0, 1), side('B', 0, 0)], null, 'rarity')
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

  it('stays quiet when the mode or the hit price changes', () => {
    const a = battle([side('A', 10), side('B', 5)], 'A', 'price')
    const b = battle([side('A', 5), side('B', 30)], 'B', 'rarity')
    expect(battleEvent(a, b, { key: 'A', n: 1 })).toMatchObject({ gainer: null, leadChange: false })
    const c = { ...battle([side('A', 10), side('B', 25, 2)], 'B'), hitPrice: 5 }
    expect(battleEvent({ ...a, hitPrice: 10 }, c, { key: 'A', n: 1 })).toMatchObject({
      gainer: null,
      leadChange: false
    })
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
      <BattleBar battle={battle([side('A', 30), side('B', 0, 0)], 'A', 'rarity')} />
    )
    expect(screen.getByText('30 pts')).toBeInTheDocument()
    expect(screen.getByText('1 hit')).toBeInTheDocument()
    unmount()
    render(<BattleBar battle={battle([side('A', 0, 1), side('B', 0, 0)], null)} />)
    expect(screen.getAllByText('$0.00')).toHaveLength(2)
    expect(screen.queryByText('👑')).toBeNull()
  })

  it('splits one bar by share with three or more sets, with no VS', () => {
    render(<BattleBar battle={battle([side('A', 10), side('B', 30), side('C', 0, 0)], 'B')} />)
    expect(screen.queryByText('VS')).toBeNull()
    const widths = ['A', 'B', 'C'].map((k) => screen.getByTestId(`slice-${k}`).style.width)
    expect(widths).toEqual(['25%', '75%', '0%'])
  })

  it('shares the bar equally before anything scores', () => {
    render(<BattleBar battle={battle([side('A', 0, 0), side('B', 0, 0), side('C', 0, 0)], null)} />)
    const widths = ['A', 'B', 'C'].map((k) => screen.getByTestId(`slice-${k}`).style.width)
    expect(new Set(widths).size).toBe(1)
  })

  it('labels five or more sets by their codes', () => {
    const sides = ['A', 'B', 'C', 'D', 'E'].map((k) =>
      side(k, 1, 1, { setName: `Set ${k}`, code: `S${k}` })
    )
    render(<BattleBar battle={battle(sides, null)} />)
    expect(screen.getByText(/SA/)).toBeInTheDocument()
    expect(screen.queryByText(/Set A/)).toBeNull()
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
