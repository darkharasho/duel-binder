import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Folder } from '@shared/folders'
import type { GradedCopy } from '@shared/graded'
import type { AddEntryInput, CardDetail, CardRow, EntryView, Printing } from '@shared/types'
import { AddCardDialog } from '@/features/add-card/AddCardDialog'
import { CardFolders } from '@/features/folders/CardFolders'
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

describe('folders on the card panel', () => {
  beforeEach(() => localStorage.clear())

  const forCard = async (): Promise<{
    entries: {
      entryId: number
      shares: { folderUid: string; quantity: number }[]
      unfiled: number
    }[]
    slabs: { uid: string; folderUid: string | null }[]
  }> => ({
    entries: [{ entryId: 1, shares: [{ folderUid: 'dad-uid', quantity: 2 }], unfiled: 1 }],
    slabs: []
  })

  it('shows where the copies are filed', async () => {
    const api = createMockApi({
      collection: { forCard: async () => [dm] },
      folders: { list: async () => [dad], forCard }
    })
    renderWithProviders(<CardFolders cardId={101} game="ygo" />, { api })
    expect(await screen.findByText('In folders: 2 in Dad · 1 Unfiled')).toBeInTheDocument()
  })

  it('shows nothing when the game has no folders', async () => {
    const list = vi.fn(async () => [])
    const api = createMockApi({
      collection: { forCard: async () => [dm] },
      folders: { list, forCard }
    })
    renderWithProviders(<CardFolders cardId={101} game="ygo" />, { api })
    await waitFor(() => expect(list).toHaveBeenCalled())
    expect(screen.queryByText(/In folders/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Move to…' })).not.toBeInTheDocument()
  })

  it('moves one Unfiled copy into a folder', async () => {
    const user = userEvent.setup()
    const move = vi.fn(async () => undefined)
    const api = createMockApi({
      collection: { forCard: async () => [dm] },
      folders: { list: async () => [dad], forCard, move }
    })
    renderWithProviders(<CardFolders cardId={101} game="ygo" />, { api })
    await user.click(await screen.findByRole('button', { name: 'Move to…' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('combobox', { name: 'From' }))
    await user.click(await screen.findByRole('option', { name: /Unfiled/ }))
    await user.click(within(dialog).getByRole('combobox', { name: 'To' }))
    await user.click(await screen.findByRole('option', { name: 'Dad' }))
    await user.click(within(dialog).getByRole('button', { name: 'Move' }))
    await waitFor(() =>
      expect(move).toHaveBeenCalledWith({
        printingId: 1,
        imageId: 101,
        from: null,
        to: 'dad-uid',
        quantity: 1
      })
    )
  })

  it('files a slab with graded:save', async () => {
    const user = userEvent.setup()
    const save = vi.fn(async () => 's1')
    const slab = {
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
    } as GradedCopy
    const api = createMockApi({
      collection: { forCard: async () => [] },
      graded: { forCard: async () => [slab], save },
      folders: {
        list: async () => [dad],
        forCard: async () => ({ entries: [], slabs: [{ uid: 's1', folderUid: null }] })
      }
    })
    renderWithProviders(<CardFolders cardId={101} game="ygo" />, { api })
    await user.click(await screen.findByRole('combobox', { name: 'Folder for PSA 10' }))
    await user.click(await screen.findByRole('option', { name: 'Dad' }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        expect.objectContaining({ uid: 's1', printingId: 1, folderUid: 'dad-uid' })
      )
    )
  })
})

describe('File into on the add dialog', () => {
  beforeEach(() => localStorage.clear())

  const detail: CardDetail = {
    card,
    printings: [printing],
    images: [{ imageId: 101, cardId: 101, sortOrder: 0 }]
  }
  const open = async (
    add: ReturnType<typeof vi.fn<(i: AddEntryInput) => Promise<never>>>
  ): Promise<ReturnType<typeof userEvent.setup>> => {
    const user = userEvent.setup()
    const api = createMockApi({
      cards: {
        search: async () => [
          {
            id: 101,
            name: 'Dark Magician',
            type: 'Normal Monster',
            defaultImageId: 101,
            matchedSetCode: null
          }
        ],
        get: async () => detail
      },
      collection: { add },
      folders: { list: async () => [dad] }
    })
    renderWithProviders(<AddCardDialog open onOpenChange={() => {}} />, { api })
    await user.type(await screen.findByPlaceholderText(/Search cards/), 'dark')
    await user.click(await screen.findByText('Dark Magician'))
    await user.click(await screen.findByText('LOB-EN001'))
    return user
  }

  it('sends the picked folder', async () => {
    const add = vi.fn(async (_input: AddEntryInput) => ({}) as never)
    const user = await open(add)
    await user.click(await screen.findByRole('combobox', { name: 'File into' }))
    await user.click(await screen.findByRole('option', { name: 'Dad' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(add).toHaveBeenCalledWith(expect.objectContaining({ folderUid: 'dad-uid' }))
    )
  })

  it('files nothing by default', async () => {
    const add = vi.fn(async (_input: AddEntryInput) => ({}) as never)
    const user = await open(add)
    await user.click(await screen.findByRole('button', { name: 'Save' }))
    await waitFor(() => expect(add).toHaveBeenCalled())
    expect(add.mock.calls[0][0]).not.toHaveProperty('folderUid')
  })
})
