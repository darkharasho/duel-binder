import { navGroups, SETTINGS_PAGE } from '@/components/navPages'
import { GAMES } from '@shared/games'

const names = (o: Partial<Parameters<typeof navGroups>[0]> = {}): string[] =>
  navGroups({ def: GAMES.ygo, friends: true, scan: true, ...o }).flatMap((g) =>
    g.pages.map((p) => p.label)
  )

describe('navGroups', () => {
  it('lists every page in the desktop order', () => {
    expect(names({ def: GAMES.pkm })).toEqual([
      'Dashboard',
      'Collection',
      'Graded',
      'Binders',
      'Decks',
      'Pokédex',
      'Wishlist',
      'Sets',
      'Browse',
      'Scan',
      'Sessions',
      'Friends'
    ])
  })

  it('leaves out what the game or build lacks', () => {
    expect(names()).not.toContain('Pokédex')
    expect(names({ friends: false })).not.toContain('Friends')
    expect(
      navGroups({ def: GAMES.ygo, friends: true, scan: false }).map((g) => g.id)
    ).not.toContain('scanner')
  })

  it('drops a group left empty', () => {
    expect(navGroups({ def: GAMES.ygo, friends: false, scan: true }).map((g) => g.id)).toEqual([
      'home',
      'cards',
      'catalog',
      'scanner'
    ])
  })

  it('keeps Settings apart from the groups', () => {
    expect(SETTINGS_PAGE.page).toBe('settings')
    expect(names()).not.toContain('Settings')
  })
})
