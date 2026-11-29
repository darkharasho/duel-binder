import { render, screen } from '@testing-library/react'
import { SlabArt } from '@/features/graded/SlabArt'

vi.mock('@/components/CardArt', () => ({ CardArt: () => <img alt="" /> }))

const slab = (company: string, grade: string, extra: Record<string, string> = {}) =>
  ({
    game: 'ygo',
    imageId: 1,
    company,
    grade,
    label: '',
    cert: '',
    subgrades: '',
    card: { name: 'Chaos Angel' },
    printing: {
      id: 1,
      setName: 'Limit Over Special Pack Vol.2',
      setCode: 'LOSP-JP017',
      setRarity: 'Prismatic Secret Rare',
      releaseDate: '2026-01-10'
    },
    ...extra
  }) as never

describe('the PGS, ADA and PCG slabs', () => {
  it('draws PGS’s gold label: the grade over GEM MINT, subgrades as the label pairs them', () => {
    const { container } = render(
      <SlabArt slab={slab('PGS', '9.5', { subgrades: '9 9.5 8.5 10' })} />
    )
    expect(screen.getByTestId('slab')).toHaveAttribute('data-grader', 'PGS')
    expect(screen.getByText('GEM MINT')).toBeInTheDocument()
    const subs = [...container.querySelectorAll('.slab-subs > span > span')].map(
      (e) => e.textContent
    )
    expect(subs).toEqual(['Centering', 'Corners', 'Surface', 'Edges'])
  })

  it('draws ADA’s black label with the cert under its QR', () => {
    render(<SlabArt slab={slab('ADA', '10', { cert: '10002004' })} />)
    expect(screen.getByTestId('slab')).toHaveAttribute('data-grader', 'ADA')
    expect(screen.getByText('GEM-MT')).toBeInTheDocument()
    expect(screen.getByText('10002004')).toBeInTheDocument()
  })

  it('puts PCG’s plate under the card, with year, grade, number and cert', () => {
    const { container } = render(<SlabArt slab={slab('PCG', '10', { cert: '11158859' })} />)
    const look = container.querySelector('.slab-pcg')!
    expect(look.firstElementChild).toHaveClass('slab-well')
    expect(look.lastElementChild).toHaveClass('slab-label')
    expect(screen.getByText('2026 / GEM MT 10 / LOSP-JP017')).toBeInTheDocument()
    expect(screen.getByText('Number: 11158859')).toBeInTheDocument()
  })

  it('puts the PCG thumbnail’s grade strip under the card too', () => {
    const { container } = render(<SlabArt slab={slab('PCG', '10')} thumb />)
    expect(container.querySelector('.slab-pcg')!.lastElementChild).toHaveClass('slab-strip')
  })

  it('makes PCG’s plate gold when the label says Gold, silver otherwise, without printing it', () => {
    const { container, unmount } = render(<SlabArt slab={slab('PCG', '10', { label: 'Gold' })} />)
    expect(container.querySelector('.slab-pcg')).toHaveClass('slab-plate-gold')
    expect(screen.getByText('2026 / GEM MT 10 / LOSP-JP017')).toBeInTheDocument()
    unmount()
    const silver = render(<SlabArt slab={slab('PCG', '10', { label: 'Silver' })} thumb />)
    expect(silver.container.querySelector('.slab-pcg')).not.toHaveClass('slab-plate-gold')
  })
})
