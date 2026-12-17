import { createElement, useEffect } from 'react'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Folder } from '@shared/folders'
import type { GameId } from '@shared/games'
import type { GradedDraft } from '@shared/graded'
import type { ScanPrinting } from '@shared/scan/types'
import { ScanHubProvider, useScanHub, type ScanHub } from '@/features/scan/ScanHub'
import { ScanRowItem, type ScanRowActions } from '@/features/scan/ScanRowItem'
import type { ScanDraft } from '@/features/scan/resolve'
import type { ScanRow } from '@/features/scan/session'
import { GameProvider } from '@/lib/game'
import { createMockApi, renderWithProviders } from './mockApi'
import { fakeBridge, printing } from './scanFakes'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() }, Toaster: () => null }))

const folder = (uid: string, name: string, game: Folder['game'] = 'ygo'): Folder => ({
  uid,
  game,
  name,
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z'
})
const dad = folder('dad-uid', 'Dad')

const opt = (printingId: number): ScanPrinting => ({
  printingId,
  cardId: printingId,
  name: `Card ${printingId}`,
  frameType: 'normal',
  setName: 'Set',
  setCode: `SET-EN00${printingId}`,
  rarity: 'Common',
  language: 'en',
  price: null,
  imageIds: [10]
})
const draft = (printingId: number): ScanDraft => ({
  cardId: printingId,
  name: `Card ${printingId}`,
  imageId: 10,
  printingId,
  setCode: `SET-EN00${printingId}`,
  rarity: 'Common',
  options: [opt(printingId)],
  flag: null,
  via: 'code'
})

function Probe({ onHub }: { onHub: (hub: ScanHub) => void }): null {
  const hub = useScanHub()
  useEffect(() => onHub(hub))
  return null
}

function mountHub(
  opts: { active?: string; add?: (input: never) => Promise<never>; folders?: Folder[] } = {}
): { hub: ScanHub; unmount: () => void } {
  const out: { hub?: ScanHub } = {}
  const view = renderWithProviders(
    createElement(
      GameProvider,
      null,
      createElement(
        ScanHubProvider,
        null,
        createElement(Probe, {
          onHub: (h) => {
            out.hub = h
          }
        })
      )
    ),
    {
      api: createMockApi({
        scanWindow: fakeBridge().scanWindow,
        games: {
          available: vi.fn(async () => ['ygo', 'pkm'] as GameId[]),
          active: vi.fn(async () => (opts.active ?? 'ygo') as GameId),
          setActive: vi.fn(async () => undefined)
        },
        folders: {
          list: vi.fn(async () => opts.folders ?? [dad]),
          save: vi.fn(),
          remove: vi.fn(),
          move: vi.fn(),
          summary: vi.fn(),
          forCard: vi.fn()
        } as never,
        collection: { add: opts.add ?? vi.fn(async () => ({}) as never) } as never
      })
    }
  )
  return Object.assign(out as { hub: ScanHub }, { unmount: view.unmount })
}

describe('scanning into a folder', () => {
  beforeEach(() => localStorage.clear())

  it('files every committed row into the chosen folder', async () => {
    const add = vi.fn(async (_input: Record<string, unknown>) => ({}) as never)
    const out = mountHub({ add })
    await act(async () => out.hub.setFolder('dad-uid'))
    act(() => void out.hub.session.add(draft(101)))
    act(() => void out.hub.session.add(draft(102)))
    await act(async () => void (await out.hub.session.commit()))
    expect(add).toHaveBeenCalledTimes(2)
    for (const call of add.mock.calls) expect(call[0]).toMatchObject({ folderUid: 'dad-uid' })
  })

  it('sends no folderUid when Unfiled is chosen', async () => {
    const add = vi.fn(async (_input: Record<string, unknown>) => ({}) as never)
    const out = mountHub({ add })
    act(() => void out.hub.session.add(draft(101)))
    await act(async () => void (await out.hub.session.commit()))
    expect(add).toHaveBeenCalledTimes(1)
    expect(add.mock.calls[0][0]).not.toHaveProperty('folderUid')
    expect(add.mock.calls[0][0]).toHaveProperty('requestId')
  })

  it('remembers the choice per game across a remount', async () => {
    const first = mountHub()
    await act(async () => first.hub.setFolder('dad-uid'))
    first.unmount()
    const again = mountHub()
    await waitFor(() => expect(again.hub.folder).toBe('dad-uid'))
    again.unmount()
    // Pokémon never picked one: Unfiled, whatever Yu-Gi-Oh! has.
    const pkm = mountHub({ active: 'pkm' })
    await waitFor(() => expect(localStorage.getItem('scan.folder.ygo')).toBe('dad-uid'))
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))))
    expect(pkm.hub.folder).toBeNull()
    await act(async () => pkm.hub.setFolder(null))
    expect(localStorage.getItem('scan.folder.pkm')).toBeNull()
    expect(localStorage.getItem('scan.folder.ygo')).toBe('dad-uid')
  })

  it('reads a remembered folder that is gone as Unfiled', async () => {
    localStorage.setItem('scan.folder.ygo', 'gone-uid')
    const out = mountHub()
    await waitFor(() => expect(out.hub.folder).toBeNull())
  })
})

describe('a scanned slab with a folder chosen', () => {
  const base = printing({
    printingId: 501,
    cardId: 7,
    name: 'Pikachu',
    setName: 'Base Set',
    setCode: 'BS',
    rarity: 'Holo Rare',
    language: 'en',
    imageIds: [70]
  })
  const row: ScanRow = {
    key: 'k',
    quantity: 1,
    addedAt: 0,
    cardId: 7,
    name: 'Pikachu',
    imageId: 70,
    printingId: 501,
    setCode: 'BS',
    rarity: 'Holo Rare',
    options: [base],
    flag: null,
    via: 'art',
    game: 'pkm',
    slab: true
  }
  const actions: ScanRowActions = {
    setPrinting: vi.fn(),
    setQuantity: vi.fn(),
    setSlab: vi.fn(),
    takeOne: vi.fn(),
    remove: vi.fn()
  }

  it('saves the graded copy into that folder', async () => {
    const user = userEvent.setup()
    const save = vi.fn(async (_draft: GradedDraft) => 'uid-1')
    renderWithProviders(
      <ScanRowItem row={row} actions={actions} language={null} scanned={1} folderUid="dad-uid" />,
      { api: createMockApi({ graded: { save } }) }
    )
    await user.click(screen.getByRole('button', { name: 'Add as slab' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Add graded copy' }))
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(expect.objectContaining({ folderUid: 'dad-uid' }))
    )
  })

  it('sends no folder with Unfiled chosen', async () => {
    const user = userEvent.setup()
    const save = vi.fn(async (_draft: GradedDraft) => 'uid-1')
    renderWithProviders(<ScanRowItem row={row} actions={actions} language={null} scanned={1} />, {
      api: createMockApi({ graded: { save } })
    })
    await user.click(screen.getByRole('button', { name: 'Add as slab' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Add graded copy' }))
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0]).not.toHaveProperty('folderUid')
  })
})
