import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { ClearCollection } from '@/features/settings/ClearCollection'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { GameProvider } from '@/lib/game'
import type { GameId } from '@shared/games'
import { createMockApi, renderWithProviders } from './mockApi'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() }, Toaster: () => null }))

const pokemon = (over: object = {}): ReturnType<typeof createMockApi> =>
  createMockApi({
    games: {
      available: vi.fn(async (): Promise<GameId[]> => ['ygo', 'pkm']),
      active: vi.fn(async (): Promise<GameId> => 'pkm')
    },
    collection: {
      size: vi.fn(async () => ({ cards: 1204, slabs: 1 })),
      clear: vi.fn(async () => ({ cards: 1204, slabs: 1 })),
      ...over
    }
  })

const show = (api: ReturnType<typeof createMockApi>, onBackup?: () => void): void => {
  renderWithProviders(
    <GameProvider>
      <ClearCollection onBackup={onBackup} />
    </GameProvider>,
    { api }
  )
}

describe('ClearCollection', () => {
  it('says what goes, and clears the game shown only once its name is typed', async () => {
    const user = userEvent.setup()
    const api = pokemon()
    show(api)
    await user.click(await screen.findByRole('button', { name: 'Clear Pokémon collection…' }))
    expect(await screen.findByText(/removes 1,204 cards and 1 graded slab/)).toBeInTheDocument()
    const confirm = screen.getByRole('button', { name: 'Clear collection' })
    expect(confirm).toBeDisabled()
    await user.type(screen.getByLabelText(/Type Pokémon to confirm/), 'magic{Enter}')
    expect(confirm).toBeDisabled()
    expect(api.collection.clear).not.toHaveBeenCalled()
    await user.clear(screen.getByLabelText(/to confirm/))
    await user.type(screen.getByLabelText(/to confirm/), 'pokemon')
    await user.click(confirm)
    expect(api.collection.clear).toHaveBeenCalledExactlyOnceWith('pkm')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(toast.success).toHaveBeenCalledWith(
      'Removed 1,204 cards and 1 graded slab from your Pokémon collection'
    )
  })

  it('keeps the dialog open with the reason when it fails', async () => {
    const user = userEvent.setup()
    show(
      pokemon({
        clear: vi.fn(async () => {
          throw new Error('No connection')
        })
      })
    )
    await user.click(await screen.findByRole('button', { name: 'Clear Pokémon collection…' }))
    await screen.findByText(/removes 1,204 cards/)
    await user.type(screen.getByLabelText(/to confirm/), 'Pokémon{Enter}')
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection')
  })

  it('has nothing to confirm when the collection is empty', async () => {
    const user = userEvent.setup()
    show(pokemon({ size: vi.fn(async () => ({ cards: 0, slabs: 0 })) }))
    await user.click(await screen.findByRole('button', { name: 'Clear Pokémon collection…' }))
    expect(await screen.findByText(/already empty/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear collection' })).not.toBeInTheDocument()
  })

  it('is in Settings on desktop, with a backup, and on the web, without', async () => {
    const user = userEvent.setup()
    const size = vi.fn(async () => ({ cards: 3, slabs: 0 }))
    for (const web of [false, true]) {
      const api = createMockApi({
        collection: { size },
        ...(web ? { window: { platform: 'web' } } : {})
      })
      const { unmount } = renderWithProviders(<SettingsPage />, { api })
      await user.click(await screen.findByRole('button', { name: 'Clear Yu-Gi-Oh! collection…' }))
      await screen.findByText(/removes 3 cards here/)
      const backup = screen.queryByRole('button', { name: 'Back up first…' })
      if (web) expect(backup).not.toBeInTheDocument()
      else {
        await user.click(backup!)
        expect(api.app.backupDatabase).toHaveBeenCalledTimes(1)
      }
      unmount()
    }
  })
})
