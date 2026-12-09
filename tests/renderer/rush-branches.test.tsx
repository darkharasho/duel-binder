import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { RUSH_ID_MIN } from '@shared/games'
import { RUSH_RARITIES } from '@shared/games/rush'
import { chaseTier } from '@shared/chaseRarity'
import { setType } from '@shared/setTypes'
import { rarityColor } from '@/lib/rarityColors'
import { CardPlaceholder } from '@/components/CardPlaceholder'
import { CardArt } from '@/components/CardArt'
import { resetPrintingPhotos } from '@/lib/printingPhotos'

const GREY = '#9ca3af'

describe('rarityColor on Rush Duel', () => {
  it('gives Rush rarities, bracketed versions included, their own colours', () => {
    expect(rarityColor('Over Rush Rare', 'rush')).not.toBe(GREY)
    expect(rarityColor('Rush Rare (Special Red Version)', 'rush')).not.toBe(GREY)
    expect(rarityColor('Rush Rare', 'rush')).toBe('#e11d48')
    expect(rarityColor('Full Over Rush Rare', 'rush')).not.toBe(GREY)
    for (const r of RUSH_RARITIES) expect(rarityColor(r, 'rush')).not.toBe(GREY)
  })
})

describe('CardPlaceholder on Rush Duel', () => {
  it("draws the Rush placeholder for game 'rush'", () => {
    render(
      <CardPlaceholder
        game="rush"
        label="Sevens Road Magician"
        aspect={{ width: 421, height: 614 }}
      />
    )
    expect(screen.getByTestId('card-art-placeholder')).toHaveAttribute('data-game', 'rush')
  })
})

describe('CardArt printing photos on Rush Duel', () => {
  beforeEach(() => resetPrintingPhotos())
  it('requests no printing photo for a Rush image id, only for Yu-Gi-Oh!', () => {
    const { unmount } = render(
      <CardArt
        imageId={RUSH_ID_MIN + 2001}
        printingId={9}
        size="small"
        alt="Sevens Road Magician"
      />
    )
    expect(screen.queryByTestId('printing-scan')).not.toBeInTheDocument()
    unmount()
    render(<CardArt imageId={5} printingId={9} size="small" alt="Kuriboh" />)
    expect(screen.getByTestId('printing-scan')).toBeInTheDocument()
  })
})

describe('chaseTier on Rush Duel', () => {
  it('takes Over Rush, Gold Rush and Secret Rares for chases, by its own words', () => {
    expect(chaseTier('rush', 'Gold Rush Rare')).toBeGreaterThan(0)
    expect(chaseTier('rush', 'Full Over Rush Rare')).toBe(2)
    expect(chaseTier('rush', 'Over Rush Rare')).toBeGreaterThan(0)
    expect(chaseTier('rush', 'Secret Rare')).toBeGreaterThan(0)
    expect(chaseTier('rush', 'Over Rush Rare (Special Red Version)')).toBeGreaterThan(0)
    expect(chaseTier('rush', 'Secret Rare (Special Blue Version)')).toBeGreaterThan(0)
    expect(chaseTier('rush', 'Rare')).toBe(0)
    expect(chaseTier('rush', 'Rush Rare')).toBe(0)
    expect(chaseTier('rush', 'Super Rare')).toBe(0)
    // A Yu-Gi-Oh! word means nothing on Rush.
    expect(chaseTier('rush', 'Starlight Rare')).toBe(0)
  })
})

describe('setType on Rush Duel', () => {
  it('is a booster for every set in step 1, never a Yu-Gi-Oh! name rule', () => {
    expect(setType({ setName: 'Rush Duel Starter Deck Yuga', setCode: 'RD/ST01' }, 'rush')).toBe(
      'booster'
    )
  })
})
