import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Folder } from '@shared/folders'
import type { GradedCopy } from '@shared/graded'
import type { CardRow, EntryView, Printing } from '@shared/types'
import { CollectionPage } from '@/features/collection/CollectionPage'
import { GradedPage } from '@/features/graded/GradedPage'
import { createMockApi, renderWithProviders } from './mockApi'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() }, Toaster: () => null }))

const card: CardRow = {
  id: 101,
  name: 'Dark Magician',
  type: 'Normal Monster',
  frameType: 'normal',
  race: 'Spellcaster',
  attribute: 'DARK',
  level: 7,
  linkval: null,
  atk: 2500,
  def: 2100,
  archetype: null,
  desc: 'A wizard.',
  tcgplayerPrice: 1
}
const printing: Printing = {
  id: 1,
  cardId: 101,
  setName: 'Legend of Blue Eyes',
  setCode: 'LOB-EN001',
  setRarity: 'Ultra Rare',
  setRarityCode: '(UR)',
  language: 'en',
  setPrice: 10,
  missingFromApi: false
}
const dm: EntryView = {
  id: 1,
  quantity: 2,
  notes: '',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  card,
  printing,
  imageId: 101,
  printingScan: true,
  unitPrice: 10,
  priceApproximate: false,
  priceSource: 'ygoprodeck',
  priceCheckedAt: null,
  priceListingCount: null,
  noPriceReason: null,
  totalValue: 20
}
const folder = (uid: string, name: string): Folder => ({
  uid,
  game: 'ygo',
  name,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z'
})
const dad = folder('dad-uid', 'Dad')

function setup(folders: Folder[] = [dad]): {
  list: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
} {
  let current = folders
  const list = vi.fn(async () => [dm])
  const remove = vi.fn(async (uid: string) => {
    current = current.filter((f) => f.uid !== uid)
  })
  const api = createMockApi({
    collection: { list },
    folders: {
      list: async () => current,
      remove,
      summary: async () => ({
        totalCards: 2,
        uniqueCards: 1,
        totalValue: 20,
        slabs: 0,
        slabValue: 0
      })
    }
  })
  api.collection.list = list
  renderWithProviders(<CollectionPage />, { api })
  return { list, remove }
}

const pick = async (name: string): Promise<void> => {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('combobox', { name: 'Folder' }))
  await user.click(await screen.findByRole('option', { name }))
}

describe('folders on the Collection page', () => {
  beforeEach(() => localStorage.clear())

  it('filters by the picked folder and shows its summary', async () => {
    const { list } = setup()
    await pick('Dad')
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ folder: 'dad-uid' }))
    )
    expect(await screen.findByText(/Dad · 2 cards · 1 unique/)).toBeInTheDocument()
  })

  it('shows no header on All', async () => {
    setup()
    await screen.findByRole('combobox', { name: 'Folder' })
    expect(screen.queryByText(/📁/)).not.toBeInTheDocument()
  })

  it('confirms a delete, removes the folder and falls back to All', async () => {
    const user = userEvent.setup()
    const { list, remove } = setup()
    await pick('Dad')
    await screen.findByText(/Dad · 2 cards/)
    await user.click(screen.getByRole('button', { name: 'More folder actions' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText('Delete folder "Dad"? Its cards stay in your collection as Unfiled.')
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith('dad-uid'))
    await waitFor(() => expect(screen.queryByText(/📁/)).not.toBeInTheDocument())
    expect(list).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ folder: expect.anything() })
    )
  })

  it('reads a stored choice of a deleted folder as All', async () => {
    localStorage.setItem('collection.folder.ygo', 'gone-uid')
    const { list } = setup()
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Folder' })).toHaveTextContent('All')
    )
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        expect.not.objectContaining({ folder: expect.anything() })
      )
    )
    expect(screen.queryByText(/📁/)).not.toBeInTheDocument()
  })
})

describe('folders on the Graded page', () => {
  beforeEach(() => localStorage.clear())

  it('filters graded:list by the picked folder', async () => {
    const slab: GradedCopy = {
      uid: 's1',
      game: 'ygo',
      folderUid: null,
      pkey: 'pk',
      card,
      printing,
      imageId: 101,
      printingScan: true,
      company: 'PSA',
      grade: '10',
      label: '',
      cert: '1',
      subgrades: '',
      value: 5,
      paid: null,
      notes: '',
      rawPrice: 1,
      market: null,
      createdAt: '2026-11-01T00:00:00Z'
    }
    const list = vi.fn(async () => [slab])
    const api = createMockApi({ graded: { list }, folders: { list: async () => [dad] } })
    api.graded.list = list
    renderWithProviders(<GradedPage />, { api })
    await pick('Dad')
    await waitFor(() => expect(list).toHaveBeenLastCalledWith('dad-uid'))
  })
})
