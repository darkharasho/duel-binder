import { fireEvent, render, screen } from '@testing-library/react'
import { FoilToggle } from '@/features/scan/FoilToggle'
import { rarityTwin } from '@/features/scan/rarityTwin'
import { rarityShort } from '@shared/rarityAbbr'
import { printing } from './scanFakes'

const yg = (printingId: number, rarity: string, o: Partial<Parameters<typeof printing>[0]> = {}) =>
  printing({ printingId, cardId: 9, name: 'Dark Magician', setCode: 'MAMA-EN001', rarity, ...o })
const SUPER = yg(1, 'Super Rare')
const SECRET = yg(2, 'Secret Rare')
const rd = (printingId: number, rarity: string) =>
  printing({
    printingId,
    cardId: 7,
    name: 'Celeb Rose',
    setCode: 'RD/AP01-JP041',
    rarity,
    language: 'ja'
  })

describe('rarityShort', () => {
  it("names a rarity by Yugipedia's short form", () => {
    expect(rarityShort('Secret Rare')).toBe('ScR')
    expect(rarityShort('Super Rare')).toBe('SR')
    expect(rarityShort('Quarter Century Secret Rare')).toBe('QCScR')
    expect(rarityShort('Super Parallel Rare')).toBe('SPR')
    expect(rarityShort('Over Rush Rare')).toBe('ORR')
  })

  it('a variant takes its base rarity, and an unknown one its initials', () => {
    expect(rarityShort('Ultra Rare (Overframe)')).toBe('UR')
    expect(rarityShort('Over Rush Rare (Premium Black Version)')).toBe('ORRBlack')
    expect(rarityShort('Fancy Foil Rare')).toBe('FFR')
  })
})

describe('rarityTwin', () => {
  it("pairs a code's two rarities, either way, and says which is higher", () => {
    expect(rarityTwin(SUPER, [SUPER, SECRET])).toEqual({ twin: SECRET, higher: SECRET })
    expect(rarityTwin(SECRET, [SECRET, SUPER])).toEqual({ twin: SUPER, higher: SECRET })
  })

  it('ranks Rush rarities: Common under Super Parallel, Ultra under Over Rush', () => {
    const c = rd(1, 'Common')
    const spr = rd(2, 'Super Parallel Rare')
    expect(rarityTwin(c, [c, spr])?.higher).toBe(spr)
    const ur = rd(3, 'Ultra Rare')
    const orr = rd(4, 'Over Rush Rare')
    expect(rarityTwin(orr, [ur, orr])).toEqual({ twin: ur, higher: orr })
  })

  it('has none for one rarity, or three', () => {
    expect(rarityTwin(SUPER, [SUPER])).toBeNull()
    expect(rarityTwin(SUPER, [SUPER, SECRET, yg(3, 'Ultra Rare')])).toBeNull()
  })

  it("looks past the top chase rarities to the code's usual two", () => {
    const ultra = yg(3, 'Ultra Rare')
    const starlight = yg(4, 'Starlight Rare')
    const prismatic = yg(5, 'Prismatic Secret Rare')
    const qcsr = yg(6, 'Quarter Century Secret Rare')
    const all = [ultra, SECRET, starlight, prismatic, qcsr]
    expect(rarityTwin(ultra, all)).toEqual({ twin: SECRET, higher: SECRET })
    expect(rarityTwin(SECRET, all)).toEqual({ twin: ultra, higher: SECRET })
    // On the chase itself there's no one other rarity to switch to: the printing list does it.
    expect(rarityTwin(starlight, all)).toBeNull()
    // Two plain rarities are still needed once the chases are set aside.
    expect(rarityTwin(ultra, [ultra, starlight, qcsr])).toBeNull()
    // Three plain rarities stay too many.
    expect(rarityTwin(SUPER, [SUPER, SECRET, ultra, starlight])).toBeNull()
  })

  it("looks past Rush's top chases too", () => {
    const c = rd(1, 'Common')
    const sr = rd(2, 'Super Rare')
    const orr = rd(3, 'Over Rush Rare')
    expect(rarityTwin(c, [c, sr, orr])).toEqual({ twin: sr, higher: sr })
  })

  it('needs the same card, code and language, and matches the variant', () => {
    expect(rarityTwin(SUPER, [SUPER, yg(5, 'Secret Rare', { cardId: 10 })])).toBeNull()
    expect(rarityTwin(SUPER, [SUPER, yg(5, 'Secret Rare', { setCode: 'MAMA-EN002' })])).toBeNull()
    expect(rarityTwin(SUPER, [SUPER, yg(5, 'Secret Rare', { language: 'fr' })])).toBeNull()
    const of = yg(6, 'Secret Rare', { variant: 'Overframe' })
    expect(rarityTwin(SUPER, [SUPER, SECRET, of])?.twin).toBe(SECRET)
  })

  it('leaves alone a code whose two "rarities" are one rarity in two variants', () => {
    expect(rarityTwin(SUPER, [SUPER, yg(7, 'Super Rare (Alternate art)')])).toBeNull()
  })
})

describe('the rarity toggle', () => {
  const row = (game: 'ygo' | 'rush', printingId: number, options = [SUPER, SECRET]) => ({
    game: game === 'ygo' ? undefined : ('rush' as const),
    printingId,
    options
  })

  it('switches a Yu-Gi-Oh! row to the higher rarity and back, with pressed state', () => {
    const onPick = vi.fn()
    const { rerender } = render(<FoilToggle row={row('ygo', 1)} onPick={onPick} />)
    const button = screen.getByRole('button', { name: 'Secret Rare' })
    expect(button).toHaveTextContent('ScR')
    expect(button).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(button)
    expect(onPick).toHaveBeenLastCalledWith(2)
    rerender(<FoilToggle row={row('ygo', 2)} onPick={onPick} />)
    expect(screen.getByRole('button', { name: 'Secret Rare' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Secret Rare' }))
    expect(onPick).toHaveBeenLastCalledWith(1)
  })

  it('names the Rush twin by its short form', () => {
    const c = rd(1, 'Common')
    const spr = rd(2, 'Super Parallel Rare')
    render(<FoilToggle row={row('rush', 1, [c, spr])} onPick={() => {}} />)
    expect(screen.getByRole('button', { name: 'Super Parallel Rare' })).toHaveTextContent('SPR')
  })

  it('a Yu-Gi-Oh! row has no toggle without a twin, or before a printing', () => {
    const { container, rerender } = render(
      <FoilToggle row={row('ygo', 1, [SUPER])} onPick={() => {}} />
    )
    expect(container).toBeEmptyDOMElement()
    rerender(
      <FoilToggle
        row={{ game: undefined, printingId: null, options: [SUPER, SECRET] }}
        onPick={() => {}}
      />
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('a row with no game is Yu-Gi-Oh!', () => {
    render(
      <FoilToggle
        row={{ game: undefined, printingId: 1, options: [SUPER, SECRET] }}
        onPick={() => {}}
      />
    )
    expect(screen.getByRole('button', { name: 'Secret Rare' })).toBeInTheDocument()
  })
})
