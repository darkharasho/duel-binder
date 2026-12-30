import { Activity } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PKM_ID_MIN, type GameId } from '@shared/games'
import { CardArt } from '@/components/CardArt'
import { CardSheet } from '@/components/CardSheet'
import { PanelCardArt } from '@/components/PanelCardArt'
import { resetBorrowedArt } from '@/lib/borrowedArt'
import { resetPrintingPhotos } from '@/lib/printingPhotos'
import { GameProvider, useGame } from '@/lib/game'
import { createMockApi, renderWithProviders } from './mockApi'

describe('CardArt', () => {
  it('without a printing it is the plain default art', () => {
    render(<CardArt imageId={5} size="small" alt="Kuriboh" />)
    expect(screen.getByAltText('Kuriboh')).toHaveAttribute('src', 'ygo-img://small/5')
    expect(screen.queryByTestId('printing-scan')).not.toBeInTheDocument()
  })

  it('shimmers in the frame while the art downloads, then fades it in', () => {
    render(<CardArt imageId={5} size="small" alt="Kuriboh" />)
    const img = screen.getByAltText('Kuriboh')
    expect(img).toHaveClass('art-loading')
    fireEvent.load(img)
    expect(img).not.toHaveClass('art-loading')
    expect(img).toHaveClass('art-reveal')
  })

  it('does not fade in again when its page is hidden and shown', () => {
    const art = <CardArt imageId={77} size="small" alt="Kuriboh" />
    const view = render(<Activity mode="visible">{art}</Activity>)
    fireEvent.load(screen.getByAltText('Kuriboh'))
    expect(screen.getByAltText('Kuriboh')).toHaveClass('art-reveal')
    view.rerender(<Activity mode="hidden">{art}</Activity>)
    view.rerender(<Activity mode="visible">{art}</Activity>)
    // A CSS animation starts over as an element comes back from display: none.
    expect(screen.getByAltText('Kuriboh')).not.toHaveClass('art-reveal')
    expect(screen.getByAltText('Kuriboh')).not.toHaveClass('art-loading')
  })

  it("a clicked card's full art shows the grid's small art until it arrives, loading at once", () => {
    render(<CardArt imageId={5} size="full" priority alt="Kuriboh" />)
    const img = screen.getByAltText('Kuriboh')
    expect(img).toHaveAttribute('loading', 'eager')
    expect(img).not.toHaveClass('art-loading')
    expect(img.style.backgroundImage).toContain('ygo-img://small/5')
    fireEvent.load(img)
    expect(img.style.backgroundImage).toBe('')
    expect(img).not.toHaveClass('art-reveal')
  })

  it('with a printing, the frame shimmers until the default art loads', () => {
    const { container } = render(<CardArt imageId={5} printingId={9} size="small" alt="Kuriboh" />)
    const frame = container.firstElementChild!
    expect(frame).toHaveClass('art-loading')
    fireEvent.load(screen.getByAltText('Kuriboh'))
    expect(frame).not.toHaveClass('art-loading')
    expect(screen.getByAltText('Kuriboh')).toHaveClass('art-reveal')
  })

  it('fades the printing scan in over the default art once it loads', () => {
    render(<CardArt imageId={5} printingId={9} size="small" alt="Kuriboh" />)
    const scan = screen.getByTestId('printing-scan')
    expect(scan).toHaveAttribute('src', 'ygo-img://printing-small/9')
    expect(scan).toHaveClass('opacity-0')
    fireEvent.load(scan)
    expect(scan).toHaveClass('opacity-100')
    expect(screen.getByAltText('Kuriboh')).toHaveClass('opacity-0')
  })

  it('a revisit shows art loaded before at once: no shimmer, no fade, not lazy', () => {
    const first = render(<CardArt imageId={5} size="small" alt="Kuriboh" />)
    fireEvent.load(screen.getByAltText('Kuriboh'))
    first.unmount()
    render(<CardArt imageId={5} size="small" alt="Kuriboh" />)
    const img = screen.getByAltText('Kuriboh')
    expect(img).toHaveAttribute('loading', 'eager')
    expect(img).not.toHaveClass('art-loading')
    fireEvent.load(img)
    expect(img).not.toHaveClass('art-reveal')
  })

  it('a revisit shows a printing scan loaded before over the default art from the first frame', () => {
    const first = render(<CardArt imageId={5} printingId={9} size="small" alt="Kuriboh" />)
    fireEvent.load(screen.getByTestId('printing-scan'))
    first.unmount()
    const { container } = render(<CardArt imageId={5} printingId={9} size="small" alt="Kuriboh" />)
    const scan = screen.getByTestId('printing-scan')
    expect(scan).toHaveClass('opacity-100')
    expect(scan).not.toHaveClass('transition-opacity')
    expect(scan).toHaveAttribute('loading', 'eager')
    expect(screen.getByAltText('Kuriboh')).toHaveClass('opacity-0')
    expect(container.firstElementChild).not.toHaveClass('art-loading')
  })

  it('keeps the default art when the printing has no scan', () => {
    render(<CardArt imageId={5} printingId={9} size="small" alt="Kuriboh" />)
    fireEvent.error(screen.getByTestId('printing-scan'))
    expect(screen.queryByTestId('printing-scan')).not.toBeInTheDocument()
    expect(screen.getByAltText('Kuriboh')).not.toHaveClass('opacity-0')
  })

  it("on the phone it shows the printing's photo under the server's id", async () => {
    const saved = window.api
    resetPrintingPhotos()
    const photoIds = vi.fn(async (ids: number[]) =>
      ids.filter((i) => i === 9).map((i) => [i, 4321] as [number, number])
    )
    window.api = createMockApi({ window: { platform: 'phone' } })
    window.api.images.photoIds = photoIds
    try {
      render(
        <>
          <CardArt imageId={5} printingId={9} size="small" alt="Kuriboh" />
          <CardArt imageId={6} printingId={10} size="small" alt="Winged Kuriboh" />
        </>
      )
      expect(screen.getByAltText('Kuriboh')).toHaveAttribute('src', '/img/small/5')
      // A tile takes the photo's small copy.
      expect(await screen.findByTestId('printing-scan')).toHaveAttribute(
        'src',
        '/img/printing-small/4321'
      )
      // One batched lookup for both; the printing with no server id keeps its default art.
      expect(photoIds).toHaveBeenCalledTimes(1)
      expect(photoIds.mock.calls[0][0]).toEqual([9, 10])
      expect(screen.getAllByTestId('printing-scan')).toHaveLength(1)
      expect(screen.getByAltText('Winged Kuriboh')).toHaveAttribute('src', '/img/small/6')
    } finally {
      window.api = saved
      resetPrintingPhotos()
    }
  })

  it('on the phone a photo found while its page was hidden shows with the page', async () => {
    const saved = window.api
    resetPrintingPhotos()
    let answer!: (ids: [number, number][]) => void
    window.api = createMockApi({ window: { platform: 'phone' } })
    window.api.images.photoIds = vi.fn(() => new Promise<[number, number][]>((r) => (answer = r)))
    try {
      const art = <CardArt imageId={5} printingId={9} size="small" alt="Kuriboh" />
      const view = render(<Activity mode="visible">{art}</Activity>)
      await vi.waitFor(() => expect(window.api.images.photoIds).toHaveBeenCalled())
      view.rerender(<Activity mode="hidden">{art}</Activity>)
      await act(async () => answer([[9, 4321]]))
      view.rerender(<Activity mode="visible">{art}</Activity>)
      expect(await screen.findByTestId('printing-scan')).toHaveAttribute(
        'src',
        '/img/printing-small/4321'
      )
    } finally {
      window.api = saved
      resetPrintingPhotos()
    }
  })

  it("on the phone a card's full view takes the full photo", async () => {
    const saved = window.api
    resetPrintingPhotos()
    window.api = createMockApi({ window: { platform: 'phone' } })
    window.api.images.photoIds = vi.fn(async (ids: number[]) =>
      ids.map((i) => [i, 4321] as [number, number])
    )
    try {
      render(<CardArt imageId={5} printingId={9} size="full" alt="Kuriboh" />)
      expect(await screen.findByTestId('printing-scan')).toHaveAttribute(
        'src',
        '/img/printing/4321'
      )
    } finally {
      window.api = saved
      resetPrintingPhotos()
    }
  })

  it('on the phone a failed lookup leaves the default art', async () => {
    const saved = window.api
    resetPrintingPhotos()
    window.api = createMockApi({ window: { platform: 'phone' } })
    window.api.images.photoIds = vi.fn(async () => {
      throw new Error('offline')
    })
    try {
      render(<CardArt imageId={5} printingId={9} size="small" alt="Kuriboh" />)
      await vi.waitFor(() => expect(window.api.images.photoIds).toHaveBeenCalled())
      expect(screen.queryByTestId('printing-scan')).not.toBeInTheDocument()
      expect(screen.getByAltText('Kuriboh')).toHaveAttribute('src', '/img/small/5')
    } finally {
      window.api = saved
      resetPrintingPhotos()
    }
  })
})

describe('CardArt gaps', () => {
  it('requests no printing scan for a Pokémon card', () => {
    render(<CardArt imageId={PKM_ID_MIN + 7} printingId={9} size="small" alt="Pikachu" />)
    expect(screen.queryByTestId('printing-scan')).not.toBeInTheDocument()
  })

  it('asks for priority only when told to', () => {
    const { rerender } = render(<CardArt imageId={5} size="full" alt="K" />)
    expect(screen.getByAltText('K')).toHaveAttribute('src', 'ygo-img://full/5')
    rerender(<CardArt imageId={5} size="full" alt="K" priority />)
    expect(screen.getByAltText('K')).toHaveAttribute('src', 'ygo-img://full/5?now')
  })

  it("the panel's large card downloads ahead of the queue", () => {
    renderWithProviders(
      <CardSheet onClose={() => {}}>
        <PanelCardArt imageId={5} alt="Card" />
      </CardSheet>
    )
    for (const img of screen.getAllByRole('img')) {
      expect(img).toHaveAttribute('src', 'ygo-img://full/5?now')
    }
  })

  it('a failed card does not leave the next card as a card back', () => {
    const { rerender } = render(<CardArt imageId={5} size="full" alt="A" />)
    fireEvent.error(screen.getByAltText('A'))
    expect(screen.getByTestId('card-art-placeholder')).toBeInTheDocument()
    rerender(<CardArt imageId={6} size="full" alt="B" />)
    expect(screen.queryByTestId('card-art-placeholder')).not.toBeInTheDocument()
    expect(screen.getByAltText('B')).toHaveAttribute('src', 'ygo-img://full/6')
  })
})

describe('CardArt aspect', () => {
  const PKM_CARD = PKM_ID_MIN + 7

  /** Renders under a game provider showing `game`, once the provider has read it. */
  async function renderInGame(game: GameId, ui: React.ReactElement): Promise<void> {
    renderWithProviders(<GameProvider fallback={null}>{ui}</GameProvider>, {
      api: createMockApi({
        games: { available: async () => ['ygo', 'pkm'], active: async () => game }
      })
    })
    await screen.findAllByRole('img')
  }

  it("keeps Yu-Gi-Oh!'s 421×614 frame", () => {
    render(<CardArt imageId={5} size="small" alt="Kuriboh" />)
    expect(screen.getByAltText('Kuriboh').style.aspectRatio).toBe('421 / 614')
  })

  it("frames a Pokémon card at TCGdex's 600×825 from its id, whatever the game shown", () => {
    render(<CardArt imageId={PKM_CARD} size="small" alt="Pikachu" />)
    expect(screen.getByAltText('Pikachu').style.aspectRatio).toBe('600 / 825')
  })

  it('frames a Yu-Gi-Oh! card at 421×614 while Pokémon shows (a friend’s binder)', async () => {
    await renderInGame('pkm', <CardArt imageId={5} printingId={9} size="small" alt="Kuriboh" />)
    expect(screen.getByAltText('Kuriboh').parentElement!.style.aspectRatio).toBe('421 / 614')
  })

  it('without a card id it takes the game shown', async () => {
    await renderInGame('pkm', <CardArt imageId={0} size="small" alt="Unknown" />)
    expect(screen.getByAltText('Unknown').style.aspectRatio).toBe('600 / 825')
  })

  it("draws the placeholder card back at the card's game's aspect", () => {
    const { unmount } = render(<CardArt imageId={5} size="small" alt="Kuriboh" />)
    fireEvent.error(screen.getByAltText('Kuriboh'))
    const ygo = screen.getByTestId('card-art-placeholder')
    expect(ygo).toHaveAttribute('viewBox', '0 0 421 614')
    expect(ygo.style.aspectRatio).toBe('421 / 614')
    unmount()

    render(<CardArt imageId={PKM_CARD} size="small" alt="Pikachu" />)
    fireEvent.error(screen.getByAltText('Pikachu'))
    const pkm = screen.getByTestId('card-art-placeholder')
    expect(pkm).toHaveAttribute('viewBox', '0 0 600 825')
    expect(pkm.style.aspectRatio).toBe('600 / 825')
  })

  it("picks the placeholder by the card's game", () => {
    const { unmount } = render(<CardArt imageId={5} size="small" alt="Kuriboh" />)
    fireEvent.error(screen.getByAltText('Kuriboh'))
    expect(screen.getByTestId('card-art-placeholder')).toHaveAttribute('data-game', 'ygo')
    unmount()
    render(<CardArt imageId={PKM_CARD} size="small" alt="Pikachu" />)
    fireEvent.error(screen.getByAltText('Pikachu'))
    expect(screen.getByTestId('card-art-placeholder')).toHaveAttribute('data-game', 'pkm')
  })

  it("caps the panel's large card by the window height at the card's aspect", () => {
    for (const [imageId, ratio] of [
      [5, 'calc(421 / 614)'],
      [PKM_CARD, 'calc(600 / 825)']
    ] as const) {
      const { unmount } = renderWithProviders(
        <CardSheet onClose={() => {}}>
          <PanelCardArt imageId={imageId} alt="Card" />
        </CardSheet>
      )
      const large = document.querySelector<HTMLElement>('[class*="var(--card-aspect)"]')!
      expect(large.parentElement!.style.getPropertyValue('--card-aspect')).toBe(ratio)
      unmount()
    }
  })
})

describe('CardArt with borrowed art', () => {
  const own = PKM_ID_MIN + 1
  const twin = PKM_ID_MIN + 2
  const load = (
    pairs: [number, number][],
    traditional: [number, number][] = [],
    japanese: [number, number][] = []
  ): ReturnType<typeof vi.fn> => {
    const borrowedArt = vi.fn(async () => pairs)
    const traditionalArt = vi.fn(async () => traditional)
    const japaneseArt = vi.fn(async () => japanese)
    const mock = createMockApi()
    window.api = { ...mock, cards: { ...mock.cards, borrowedArt, traditionalArt, japaneseArt } }
    return borrowedArt
  }
  beforeEach(resetBorrowedArt)
  afterEach(resetBorrowedArt)

  it("shows the twin's image with the label, never asking for its own missing art", async () => {
    load([[own, twin]])
    render(<CardArt imageId={own} size="full" alt="Oddish" className="w-40" />)
    expect(screen.queryByRole('img', { name: 'Oddish' })?.tagName).not.toBe('IMG')
    const img = await screen.findByAltText('Oddish (English art)')
    expect(img).toHaveAttribute('src', `ygo-img://full/${twin}`)
    expect(screen.getByTestId('borrowed-art-label')).toHaveTextContent('English art')
    expect(img.closest('[title="English art"]')).toHaveClass('w-40')
  })

  it('Traditional art wins over the English twin, and says so', async () => {
    const hant = PKM_ID_MIN + 3
    load([[own, twin]], [[own, hant]])
    render(<CardArt imageId={own} size="full" alt="Oddish" className="w-40" />)
    const img = await screen.findByAltText('Oddish (Traditional Chinese art)')
    expect(img).toHaveAttribute('src', `ygo-img://full/${hant}`)
    const label = screen.getByTestId('borrowed-art-label')
    expect(label).toHaveTextContent('Traditional Chinese art')
    expect(label).toHaveTextContent('TC')
    expect(label).not.toHaveTextContent('English')
    expect(img.closest('[title="Traditional Chinese art"]')).toHaveClass('w-40')
  })

  it("a twin that is the card's Japanese print says Japanese art", async () => {
    load([[own, twin]], [], [[own, twin]])
    render(<CardArt imageId={own} size="full" alt="Pikachu" />)
    const img = await screen.findByAltText('Pikachu (Japanese art)')
    expect(img).toHaveAttribute('src', `ygo-img://full/${twin}`)
    const label = screen.getByTestId('borrowed-art-label')
    expect(label).toHaveTextContent('Japanese art')
    expect(label).toHaveTextContent('JP')
    expect(label).not.toHaveTextContent('English')
  })

  it('a card with only Traditional art shows it', async () => {
    const hant = PKM_ID_MIN + 3
    load([], [[own, hant]])
    render(<CardArt imageId={own} size="full" alt="Oddish" />)
    expect(await screen.findByAltText('Oddish (Traditional Chinese art)')).toHaveAttribute(
      'src',
      `ygo-img://full/${hant}`
    )
  })

  it('a Worker without the Traditional channel still shows the English twin', async () => {
    load([[own, twin]])
    const mock = window.api
    window.api = {
      ...mock,
      cards: {
        ...mock.cards,
        traditionalArt: vi.fn(async () => Promise.reject(new Error('Unknown')))
      }
    }
    render(<CardArt imageId={own} size="full" alt="Oddish" />)
    expect(await screen.findByAltText('Oddish (English art)')).toHaveAttribute(
      'src',
      `ygo-img://full/${twin}`
    )
  })

  it('a card with its own art has no label', async () => {
    load([[twin, own]])
    render(<CardArt imageId={own} size="full" alt="Oddish" />)
    expect((await screen.findByAltText('Oddish')).getAttribute('src')).toBe(`ygo-img://full/${own}`)
    expect(screen.queryByTestId('borrowed-art-label')).not.toBeInTheDocument()
  })

  it('a twin whose image fails falls to the placeholder, keeping the label off nothing else', async () => {
    load([[own, twin]])
    render(<CardArt imageId={own} size="small" alt="Oddish" />)
    fireEvent.error(await screen.findByAltText('Oddish (English art)'))
    expect(screen.getByTestId('card-art-placeholder')).toBeInTheDocument()
  })

  /** An api whose data-change listeners the test fires, and whose game switch fires them as main does. */
  function watched(): {
    asked: ReturnType<typeof vi.fn>
    japanese: ReturnType<typeof vi.fn>
    traditional: ReturnType<typeof vi.fn>
    dataChanged: () => void
    api: ReturnType<typeof createMockApi>
  } {
    const listeners: (() => void)[] = []
    const dataChanged = (): void => listeners.forEach((l) => l())
    const asked = vi.fn(async () => [[own, twin]] as [number, number][])
    const japanese = vi.fn(async () => [] as [number, number][])
    const traditional = vi.fn(async () => [] as [number, number][])
    let active: GameId = 'pkm'
    const mock = createMockApi({
      games: {
        available: async () => ['ygo', 'pkm'],
        active: async () => active,
        setActive: async (g: GameId) => {
          active = g
          dataChanged()
        }
      }
    })
    const api = {
      ...mock,
      app: {
        ...mock.app,
        onDataChanged: (cb: () => void) => {
          listeners.push(cb)
          return () => listeners.splice(listeners.indexOf(cb), 1)
        }
      },
      cards: {
        ...mock.cards,
        borrowedArt: asked,
        japaneseArt: japanese,
        traditionalArt: traditional
      }
    }
    return { asked, japanese, traditional, dataChanged, api }
  }

  let switchTo: (g: GameId) => Promise<void> = async () => {}
  function Switcher(): null {
    const { setGame } = useGame()
    switchTo = setGame
    return null
  }

  it('a game switch does not read the art lists again; a real data change does', async () => {
    const { asked, japanese, traditional, dataChanged, api } = watched()
    renderWithProviders(
      <GameProvider fallback={null}>
        <Switcher />
        <CardArt imageId={own} size="small" alt="Oddish" />
      </GameProvider>,
      { api }
    )
    await screen.findByAltText('Oddish (English art)')
    expect(asked).toHaveBeenCalledTimes(1)
    await act(() => switchTo('ygo'))
    await act(() => switchTo('pkm'))
    expect(asked).toHaveBeenCalledTimes(1)
    expect(japanese).toHaveBeenCalledTimes(1)
    expect(traditional).toHaveBeenCalledTimes(1)
    act(() => dataChanged())
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(2))
    expect(japanese).toHaveBeenCalledTimes(2)
    expect(traditional).toHaveBeenCalledTimes(2)
  })

  it('a data change with no Pokémon card showing reads the lists when one next shows', async () => {
    const { asked, dataChanged, api } = watched()
    window.api = api
    const { unmount } = render(<CardArt imageId={own} size="small" alt="Oddish" />)
    await screen.findByAltText('Oddish (English art)')
    unmount()
    act(() => dataChanged())
    act(() => dataChanged())
    expect(asked).toHaveBeenCalledTimes(1)
    render(<CardArt imageId={own} size="small" alt="Oddish" />)
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(2))
  })

  it('never asks about a Yu-Gi-Oh! card', () => {
    const asked = load([])
    render(<CardArt imageId={5} size="small" alt="Kuriboh" />)
    expect(screen.getByAltText('Kuriboh')).toHaveAttribute('src', 'ygo-img://small/5')
    expect(asked).not.toHaveBeenCalled()
  })
})
