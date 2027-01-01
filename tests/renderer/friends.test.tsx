import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AppShell } from '@/components/AppShell'
import { FriendsPage } from '@/features/friends/FriendsPage'
import { FRIENDS_SIGNED_OUT, OFFLINE_MESSAGE } from '@shared/friends'
import type { AccountStatus, Friend, FriendRequest, FriendsOverview } from '@shared/types'
import { createMockApi, renderWithProviders, type DeepPartial } from './mockApi'
import type { Api } from '@shared/ipc'

const seto = { id: 1, username: 'seto', displayName: 'Seto', avatarUrl: null }
const signedOut: AccountStatus = {
  state: 'signed-out',
  user: null,
  localOwner: null,
  lastSyncedAt: null,
  error: null,
  pendingCount: 0,
  unsyncedCount: 0,
  signInRequired: true
}
const signedIn: AccountStatus = { ...signedOut, state: 'idle', user: seto }

const daysAgo = (n: number): string => new Date(Date.now() - n * 86_400_000).toISOString()
const bob: Friend = {
  id: 2,
  username: 'bob',
  displayName: 'Bob',
  avatarUrl: null,
  cardCount: 42,
  updatedAt: daysAgo(2)
}
const alice = (id = 3): FriendRequest => ({
  id,
  username: 'alice',
  displayName: 'Alice',
  avatarUrl: null,
  sentAt: daysAgo(1)
})

const make = (overview: FriendsOverview, over: DeepPartial<Api> = {}): Api =>
  createMockApi({
    window: { platform: 'web' },
    friends: { overview: vi.fn(async () => overview) },
    ...over
  })

afterEach(() => {
  window.api = undefined as never
  localStorage.clear()
})

const shell = (api: Api): void => {
  renderWithProviders(
    <AppShell page="dashboard" onNavigate={() => {}} onAddCard={() => {}}>
      x
    </AppShell>,
    { api }
  )
}

describe('friends nav', () => {
  it('is shown last in the main nav, after Browse, on web', () => {
    shell(make({ friends: [], incoming: [], blocked: [] }))
    const names = within(screen.getByRole('navigation', { name: 'Main' }))
      .getAllByRole('button')
      .map((b) => b.textContent)
    expect(names.slice(-2)).toEqual(['Browse', 'Friends'])
    expect(screen.getByRole('group', { name: 'Social' })).toContainElement(
      screen.getByRole('button', { name: 'Friends' })
    )
  })

  it('is hidden on desktop when signed out', async () => {
    const api = make(
      { friends: [], incoming: [], blocked: [] },
      {
        window: { platform: 'linux' },
        account: { status: vi.fn(async () => signedOut) }
      }
    )
    shell(api)
    await waitFor(() => expect(api.account.status).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: /^Friends/ })).not.toBeInTheDocument()
    expect(api.friends.overview).not.toHaveBeenCalled()
  })

  it('is shown on desktop when signed in', async () => {
    const api = make(
      { friends: [], incoming: [], blocked: [] },
      {
        window: { platform: 'linux' },
        account: { status: vi.fn(async () => signedIn) }
      }
    )
    shell(api)
    expect(await screen.findByRole('button', { name: 'Friends' })).toBeInTheDocument()
  })

  it('shows at once on desktop when the last status was signed in, before fetching', async () => {
    localStorage.setItem('friends.signedIn', '1')
    const api = make(
      { friends: [], incoming: [], blocked: [] },
      {
        window: { platform: 'linux' },
        account: { status: vi.fn(() => new Promise<AccountStatus>(() => {})) }
      }
    )
    shell(api)
    expect(screen.getByRole('button', { name: 'Friends' })).toBeInTheDocument()
    await waitFor(() => expect(api.account.status).toHaveBeenCalled())
    expect(api.friends.overview).not.toHaveBeenCalled()
  })

  it('remembers a signed-out status for the next start', async () => {
    const api = make(
      { friends: [], incoming: [], blocked: [] },
      { window: { platform: 'linux' }, account: { status: vi.fn(async () => signedOut) } }
    )
    shell(api)
    await waitFor(() => expect(localStorage.getItem('friends.signedIn')).toBe('0'))
  })

  it('badges incoming requests', async () => {
    shell(make({ friends: [], incoming: [alice(3), alice(4)], blocked: [] }))
    const btn = await screen.findByRole('button', { name: 'Friends, 2 requests' })
    expect(btn).toHaveTextContent('2')
  })

  it('has no number without requests', async () => {
    const api = make({ friends: [], incoming: [], blocked: [] })
    shell(api)
    await waitFor(() => expect(api.friends.overview).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: 'Friends' })).not.toHaveTextContent(/\d/)
  })
})

describe('friends page', () => {
  it('sends a request', async () => {
    const user = userEvent.setup()
    const api = make({ friends: [], incoming: [], blocked: [] })
    renderWithProviders(<FriendsPage />, { api })
    const send = await screen.findByRole('button', { name: 'Send request' })
    expect(send).toBeDisabled()
    await user.type(screen.getByRole('textbox', { name: 'Username' }), 'bob')
    await user.click(send)
    expect(api.friends.request).toHaveBeenCalledWith('bob')
    expect(await screen.findByText('Request sent')).toBeInTheDocument()
  })

  it('reports an accepted request', async () => {
    const user = userEvent.setup()
    const api = make(
      { friends: [], incoming: [], blocked: [] },
      {
        friends: { request: vi.fn(async () => ({ status: 'accepted' as const, friend: bob })) }
      }
    )
    renderWithProviders(<FriendsPage />, { api })
    await user.type(await screen.findByRole('textbox', { name: 'Username' }), 'bob')
    await user.click(screen.getByRole('button', { name: 'Send request' }))
    expect(await screen.findByText("You're now friends with Bob")).toBeInTheDocument()
  })

  it('shows a request error inline', async () => {
    const user = userEvent.setup()
    const api = make(
      { friends: [], incoming: [], blocked: [] },
      {
        friends: {
          request: vi.fn(async () => {
            throw new Error('No Duel Binder user called "bob"')
          })
        }
      }
    )
    renderWithProviders(<FriendsPage />, { api })
    await user.type(await screen.findByRole('textbox', { name: 'Username' }), 'bob')
    await user.click(screen.getByRole('button', { name: 'Send request' }))
    expect(await screen.findByText('No Duel Binder user called "bob"')).toBeInTheDocument()
  })

  it('puts a heart beside supporting friends only', async () => {
    const api = make({
      friends: [
        { ...bob, supporter: true },
        { ...bob, id: 5, username: 'joey', displayName: 'Joey' }
      ],
      incoming: [],
      blocked: []
    })
    renderWithProviders(<FriendsPage />, { api })
    await screen.findByText('Joey')
    expect(screen.getAllByLabelText('Supporter')).toHaveLength(1)
    expect(screen.getByText('Bob').parentElement).toContainElement(
      screen.getByLabelText('Supporter')
    )
  })

  it('reports a friend with a reason and note, blocking them by default', async () => {
    const user = userEvent.setup()
    const api = make({ friends: [bob], incoming: [], blocked: [] })
    renderWithProviders(<FriendsPage />, { api })
    await screen.findByText('Bob')
    await user.click(screen.getByRole('button', { name: 'Report' }))
    const dialog = await screen.findByRole('dialog')
    const send = within(dialog).getByRole('button', { name: 'Send report' })
    // A reason has to be picked first.
    expect(send).toBeDisabled()
    await user.click(within(dialog).getByLabelText('Inappropriate photos'))
    await user.type(within(dialog).getByLabelText('More detail (optional)'), ' rude ')
    expect(within(dialog).getByRole('checkbox', { name: 'Also block Bob' })).toBeChecked()
    await user.click(send)
    expect(api.friends.report).toHaveBeenCalledWith(2, {
      reason: 'photo',
      note: 'rude',
      block: true
    })
    expect(await screen.findByText('Thanks for reporting')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('reports without blocking when the box is cleared, and offers no block for blocked users', async () => {
    const user = userEvent.setup()
    const api = make({ friends: [bob], incoming: [], blocked: [alice(3)] })
    renderWithProviders(<FriendsPage />, { api })
    await screen.findByText('Bob')
    const [friendReport, blockedReport] = screen.getAllByRole('button', { name: 'Report' })
    await user.click(friendReport)
    let dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByLabelText('Harassment or spam'))
    const alsoBlock = within(dialog).getByRole('checkbox', { name: 'Also block Bob' })
    // Beside its label, not in it: in a form, a tap would reach the label and tick it again on iPhone.
    expect(alsoBlock.closest('label')).toBeNull()
    await user.click(within(dialog).getByText('Also block Bob'))
    expect(alsoBlock).not.toBeChecked()
    await user.click(within(dialog).getByRole('button', { name: 'Send report' }))
    expect(api.friends.report).toHaveBeenLastCalledWith(2, {
      reason: 'harassment',
      note: '',
      block: false
    })
    await user.click(await screen.findByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(blockedReport)
    dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
    await user.click(within(dialog).getByLabelText('Offensive name or picture'))
    await user.click(within(dialog).getByRole('button', { name: 'Send report' }))
    expect(api.friends.report).toHaveBeenLastCalledWith(3, {
      reason: 'name',
      note: '',
      block: false
    })
  })

  it.each(['phone', 'web'] as const)(
    'the buttons of a row go under the name where they do not fit, on the phone only (%s)',
    async (platform) => {
      const api = make(
        {
          friends: [bob],
          incoming: [alice(3)],
          outgoing: [{ ...alice(4), username: 'carl', displayName: 'Carl' }],
          blocked: [{ ...alice(5), username: 'dan', displayName: 'Dan' }]
        },
        { window: { platform } }
      )
      renderWithProviders(<FriendsPage />, { api })
      await screen.findByText('Alice')
      for (const name of ['Alice', 'Bob', 'Carl', 'Dan']) {
        const li = screen.getByText(name).closest('li')!
        const buttons = within(li).getByRole('button', { name: 'Report' }).parentElement!
        const wraps = (el: Element): boolean => el.classList.contains('flex-wrap')
        expect([name, wraps(li), wraps(buttons)]).toEqual([
          name,
          platform === 'phone',
          platform === 'phone'
        ])
        // Room kept for the name, or the buttons would squash it instead.
        expect(!!li.querySelector('[class*="basis-["]')).toBe(platform === 'phone')
        // Elsewhere the group isn't a box, so the row is as it was.
        expect(buttons.classList.contains('contents')).toBe(platform === 'web')
      }
    }
  )

  it.each(['phone', 'web'] as const)(
    'its buttons take a finger, on the phone only (%s)',
    async (platform) => {
      const api = make(
        {
          friends: [bob],
          incoming: [alice(3)],
          outgoing: [{ ...alice(4), username: 'carl', displayName: 'Carl' }],
          blocked: [{ ...alice(5), username: 'dan', displayName: 'Dan' }]
        },
        { window: { platform } }
      )
      renderWithProviders(<FriendsPage />, { api })
      await screen.findByText('Alice')
      const check = (): void => {
        for (const button of screen
          .getAllByRole('listitem')
          .flatMap((li) => within(li).getAllByRole('button')))
          expect([button.textContent, button.classList.contains('touch-target')]).toEqual([
            button.textContent,
            platform === 'phone'
          ])
      }
      check()
      const group = screen.getAllByRole('button', { name: 'Report' })[0].parentElement!
      // Two lines of 32 px buttons, each reaching 6 px past its box, need 12 between them.
      expect(group.classList.contains('gap-y-3')).toBe(platform === 'phone')
      // Between the 36 px name, reaching 4 past its box, and buttons under it: 10.
      expect(group.closest('li')!.classList.contains('gap-y-2.5')).toBe(platform === 'phone')
      // The same between a wrapped row's last buttons (6 past) and the next row's name (4 past).
      for (const li of screen.getAllByRole('listitem'))
        expect(li.parentElement).toHaveClass(platform === 'phone' ? 'space-y-2.5' : 'space-y-2')
      await userEvent.click(screen.getByRole('button', { name: 'Unfriend' }))
      expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument()
      check()
    }
  )

  it('accepts and ignores incoming requests, then refetches', async () => {
    const user = userEvent.setup()
    const api = make({
      friends: [],
      incoming: [alice(3), { ...alice(4), displayName: 'Carl', username: 'carl' }],
      blocked: []
    })
    renderWithProviders(<FriendsPage />, { api })
    await screen.findByText('Alice')
    expect(api.friends.overview).toHaveBeenCalledTimes(1)
    await user.click(screen.getAllByRole('button', { name: 'Accept' })[0])
    expect(api.friends.accept).toHaveBeenCalledWith(3)
    await waitFor(() => expect(api.friends.overview).toHaveBeenCalledTimes(2))
    await user.click(screen.getAllByRole('button', { name: 'Ignore' })[1])
    expect(api.friends.ignore).toHaveBeenCalledWith(4)
    await waitFor(() => expect(api.friends.overview).toHaveBeenCalledTimes(3))
  })

  it('shows a failed accept and clears it on the next action', async () => {
    const user = userEvent.setup()
    const accept = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(`Error invoking remote method 'friends:accept': Error: ${OFFLINE_MESSAGE}`)
      )
      .mockResolvedValue(undefined)
    const api = make(
      { friends: [], incoming: [alice(3)], blocked: [] },
      {
        friends: {
          accept,
          overview: vi.fn(async () => ({ friends: [], incoming: [alice(3)], blocked: [] }))
        }
      }
    )
    renderWithProviders(<FriendsPage />, { api })
    await user.click(await screen.findByRole('button', { name: 'Accept' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(OFFLINE_MESSAGE)
    await user.click(screen.getByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('lists friends and unfriends after confirming', async () => {
    const user = userEvent.setup()
    const api = make({ friends: [bob], incoming: [], blocked: [] })
    renderWithProviders(<FriendsPage />, { api })
    expect(await screen.findByText('Bob')).toBeInTheDocument()
    expect(screen.getByText('@bob')).toBeInTheDocument()
    expect(screen.getByText('42 cards · Updated 2 days ago')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Unfriend' }))
    expect(screen.getByText('Unfriend Bob?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(api.friends.remove).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Unfriend' }))
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(api.friends.remove).toHaveBeenCalledWith(2)
  })

  it('blocks a friend after confirming', async () => {
    const user = userEvent.setup()
    const api = make({ friends: [bob], incoming: [], blocked: [] })
    renderWithProviders(<FriendsPage />, { api })
    await user.click(await screen.findByRole('button', { name: 'Block' }))
    expect(screen.getByText('Block Bob?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(api.friends.block).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Block' }))
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(api.friends.block).toHaveBeenCalledWith(2)
    expect(api.friends.remove).not.toHaveBeenCalled()
    await waitFor(() => expect(api.friends.overview).toHaveBeenCalledTimes(2))
  })

  it('blocks someone from their request', async () => {
    const user = userEvent.setup()
    const api = make({ friends: [], incoming: [alice(3)], blocked: [] })
    renderWithProviders(<FriendsPage />, { api })
    await user.click(await screen.findByRole('button', { name: 'Block' }))
    expect(screen.getByText('Block Alice?')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(api.friends.block).toHaveBeenCalledWith(3)
    expect(api.friends.ignore).not.toHaveBeenCalled()
  })

  it('lists blocked people with Unblock', async () => {
    const user = userEvent.setup()
    const carl = { id: 5, username: 'carl', displayName: 'Carl', avatarUrl: null }
    const api = make({ friends: [], incoming: [], blocked: [carl] })
    renderWithProviders(<FriendsPage />, { api })
    const blocked = await screen.findByRole('region', { name: 'Blocked' })
    expect(blocked).toHaveTextContent('Carl')
    await user.click(screen.getByRole('button', { name: 'Unblock' }))
    expect(api.friends.unblock).toHaveBeenCalledWith(5)
  })

  it('says "1 card" for a single card', async () => {
    renderWithProviders(<FriendsPage />, {
      api: make({ friends: [{ ...bob, cardCount: 1 }], incoming: [], blocked: [] })
    })
    expect(await screen.findByText('1 card · Updated 2 days ago')).toBeInTheDocument()
  })

  it('shows the empty state, with the add form and your username', async () => {
    renderWithProviders(<FriendsPage />, {
      api: make(
        { friends: [], incoming: [], blocked: [] },
        { window: { platform: 'linux' }, account: { status: vi.fn(async () => signedIn) } }
      )
    })
    // Signed-out shows the same heading until the account status loads, so wait for the form.
    const input = await screen.findByRole('textbox', { name: 'Username' })
    const hero = screen.getByRole('region', { name: 'Collect with friends' })
    expect(hero).toContainElement(input)
    expect(await within(hero).findByText('@seto')).toBeInTheDocument()
    // Only the one form.
    expect(screen.getAllByRole('button', { name: 'Send request' })).toHaveLength(1)
  })

  it('lists sent requests under the empty state, and cancels one', async () => {
    const user = userEvent.setup()
    const api = make({ friends: [], incoming: [], outgoing: [alice(3)], blocked: [] })
    renderWithProviders(<FriendsPage />, { api })
    const sent = await screen.findByRole('region', { name: 'Sent requests' })
    expect(within(sent).getByText('Alice')).toBeInTheDocument()
    expect(within(sent).getByText('@alice · Sent 1 day ago')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Collect with friends' })).toBeInTheDocument()
    await user.click(within(sent).getByRole('button', { name: 'Cancel request' }))
    expect(api.friends.cancel).toHaveBeenCalledWith(3)
    await waitFor(() => expect(api.friends.overview).toHaveBeenCalledTimes(2))
  })

  it('lists sent requests alongside friends, with the form at the top', async () => {
    renderWithProviders(<FriendsPage />, {
      api: make({ friends: [bob], incoming: [], outgoing: [alice(3)], blocked: [] })
    })
    expect(await screen.findByRole('region', { name: 'Sent requests' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Collect with friends' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send request' })).toBeInTheDocument()
  })

  it('copes with a portal that leaves out sent requests', async () => {
    renderWithProviders(<FriendsPage />, {
      api: make({ friends: [bob], incoming: [], blocked: [] })
    })
    expect(await screen.findByText('Bob')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Sent requests' })).not.toBeInTheDocument()
  })

  it('shows offline with Retry', async () => {
    const user = userEvent.setup()
    const overview = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(`Error invoking remote method 'friends:overview': Error: ${OFFLINE_MESSAGE}`)
      )
      .mockResolvedValue({ friends: [], incoming: [], blocked: [] })
    const api = make({ friends: [], incoming: [], blocked: [] }, { friends: { overview } })
    renderWithProviders(<FriendsPage />, { api })
    expect(await screen.findByText(OFFLINE_MESSAGE)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('region', { name: 'Collect with friends' })).toBeInTheDocument()
  })

  it('shows the signed-out message on desktop', async () => {
    const api = make(
      { friends: [], incoming: [], blocked: [] },
      {
        window: { platform: 'linux' },
        account: { status: vi.fn(async () => signedOut) }
      }
    )
    renderWithProviders(<FriendsPage />, { api })
    expect(await screen.findByText(FRIENDS_SIGNED_OUT)).toBeInTheDocument()
    expect(api.friends.overview).not.toHaveBeenCalled()
  })
})

describe('friends cache across accounts', () => {
  it('drops the cached friends when the signed-in user changes', async () => {
    let emit: (s: AccountStatus) => void = () => {}
    const api = make(
      { friends: [bob], incoming: [], blocked: [] },
      {
        window: { platform: 'linux' },
        account: {
          status: vi.fn(async () => signedIn),
          onChange: vi.fn((cb: (s: AccountStatus) => void) => {
            emit = cb
            return () => {}
          })
        }
      }
    )
    const { client } = renderWithProviders(<FriendsPage />, { api })
    expect(await screen.findByText('Bob')).toBeInTheDocument()
    expect(client.getQueryData(['friends'])).toBeDefined()

    // The same user pushing a status update keeps the cache.
    act(() => emit({ ...signedIn, state: 'syncing' }))
    expect(client.getQueryData(['friends'])).toBeDefined()

    act(() => emit({ ...signedIn, user: { ...seto, id: 99, username: 'other' } }))
    await waitFor(() => expect(client.getQueryData(['friends'])).toBeUndefined())
  })

  it('fetches the overview once at startup', async () => {
    const api = make(
      { friends: [bob], incoming: [], blocked: [] },
      { window: { platform: 'linux' }, account: { status: vi.fn(async () => signedIn) } }
    )
    renderWithProviders(<FriendsPage />, { api })
    expect(await screen.findByText('Bob')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 50))
    expect(api.friends.overview).toHaveBeenCalledTimes(1)
  })

  it('drops the cached friends on sign-out', async () => {
    let emit: (s: AccountStatus) => void = () => {}
    const api = make(
      { friends: [bob], incoming: [], blocked: [] },
      {
        window: { platform: 'linux' },
        account: {
          status: vi.fn(async () => signedIn),
          onChange: vi.fn((cb: (s: AccountStatus) => void) => {
            emit = cb
            return () => {}
          })
        }
      }
    )
    const { client } = renderWithProviders(<FriendsPage />, { api })
    expect(await screen.findByText('Bob')).toBeInTheDocument()
    act(() => emit(signedOut))
    await waitFor(() => expect(client.getQueryData(['friends'])).toBeUndefined())
  })
})
