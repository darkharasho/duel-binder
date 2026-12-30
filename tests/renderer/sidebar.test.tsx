import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Sidebar } from '@/components/Sidebar'
import type { AccountStatus } from '@shared/types'
import { createMockApi, renderWithProviders } from './mockApi'

// An admin with two friend requests waiting.
const status: AccountStatus = {
  state: 'idle',
  user: { id: 1, username: 'seto', displayName: 'Seto', avatarUrl: null, admin: true },
  localOwner: 'Seto',
  lastSyncedAt: null,
  error: null,
  pendingCount: 0,
  unsyncedCount: 0,
  signInRequired: true
}
const request = (id: number) => ({
  id,
  username: `u${id}`,
  displayName: null,
  avatarUrl: null,
  sentAt: '2026-12-01T00:00:00.000Z'
})

function renderSidebar(touch: boolean) {
  const onNavigate = vi.fn()
  const onAddCard = vi.fn()
  const api = createMockApi({
    account: { status: async () => status },
    friends: {
      overview: async () => ({ friends: [], incoming: [request(2), request(3)], blocked: [] })
    }
  })
  renderWithProviders(
    <Sidebar page="collection" onNavigate={onNavigate} onAddCard={onAddCard} touch={touch} />,
    { api }
  )
  return { onNavigate, onAddCard }
}

/** The sidebar's page rows, once the account and its requests have landed. */
async function rows(): Promise<HTMLElement[]> {
  const friends = await screen.findByRole('button', { name: 'Friends, 2 requests' })
  const nav = screen.getByRole('navigation', { name: 'Main' })
  expect(nav).toContainElement(friends)
  return [...within(nav).getAllByRole('button'), screen.getByRole('button', { name: 'Settings' })]
}

afterEach(() => {
  window.api = undefined as never
})

describe('Sidebar with touch', () => {
  it('has finger-sized rows and the friend count', async () => {
    renderSidebar(true)
    for (const row of await rows()) expect(row).toHaveClass('min-h-[34px]')
    expect(screen.getByRole('button', { name: 'Friends, 2 requests' })).toHaveTextContent('2')
    expect(screen.getByRole('button', { name: 'Collection' })).toHaveAttribute(
      'aria-current',
      'page'
    )
  })

  it('keeps Add card without the keyboard hint', async () => {
    const { onAddCard } = renderSidebar(true)
    await rows()
    expect(screen.queryByText(/Ctrl K|⌘K/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add card' }))
    expect(onAddCard).toHaveBeenCalled()
  })

  it('has no Admin row', async () => {
    renderSidebar(true)
    await rows()
    expect(screen.queryByRole('button', { name: 'Admin' })).not.toBeInTheDocument()
  })

  it('lists Scan and Sessions and navigates', async () => {
    const { onNavigate } = renderSidebar(true)
    await rows()
    expect(screen.getByRole('button', { name: 'Sessions' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Scan' }))
    expect(onNavigate).toHaveBeenCalledWith('scan')
  })
})

describe('Sidebar without touch', () => {
  it('keeps the desktop rows, hint and Admin', async () => {
    renderSidebar(false)
    for (const row of await rows()) expect(row).not.toHaveClass('min-h-[34px]')
    expect(screen.getByText(/Ctrl K|⌘K/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Admin' })).toBeInTheDocument()
  })
})
