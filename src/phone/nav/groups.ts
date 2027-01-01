import type { Page } from '@/components/AppShell'
import { NAV_GROUPS, type NavPage } from '@/components/navPages'
import { pageInGame } from '@/lib/game'
import type { GameDef } from '@shared/games/types'

/** The two tabs that hold several pages. */
export type TabGroup = 'cards' | 'catalog'

const listed = (id: TabGroup): readonly NavPage[] =>
  NAV_GROUPS.find((g) => g.id === id)?.pages ?? []
// The desktop lists the Pokédex with My cards; here it's beside Sets, which it's most like.
const GROUPS: Record<TabGroup, readonly NavPage[]> = {
  cards: listed('cards').filter((p) => p.page !== 'pokedex'),
  catalog: [...listed('catalog'), ...listed('cards').filter((p) => p.page === 'pokedex')]
}

/** A group's pages, in order, leaving out those the game lacks. */
export function groupPages(group: TabGroup, def: GameDef): NavPage[] {
  return GROUPS[group].filter((p) => pageInGame(p.page, def))
}

/** The page a group opens on: the last one used in it if the game has it, else its first. */
export function groupPage(
  group: TabGroup,
  last: Partial<Record<TabGroup, Page>>,
  def: GameDef
): Page {
  const pages = groupPages(group, def)
  return (pages.find((p) => p.page === last[group]) ?? pages[0]).page
}

/** The group a page is in, if any. */
export function groupOf(page: Page): TabGroup | null {
  if (GROUPS.cards.some((p) => p.page === page)) return 'cards'
  return GROUPS.catalog.some((p) => p.page === page) ? 'catalog' : null
}
