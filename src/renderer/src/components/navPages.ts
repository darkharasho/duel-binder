import {
  AwardIcon,
  BookOpenIcon,
  CircleDotIcon,
  HeartIcon,
  HistoryIcon,
  HouseIcon,
  LayersIcon,
  LayoutGridIcon,
  LibraryIcon,
  ScanLineIcon,
  SearchIcon,
  SettingsIcon,
  UsersIcon,
  type LucideIcon
} from 'lucide-react'
import type { GameDef } from '@shared/games/types'
import type { Page } from '@/components/AppShell'
import { pageInGame } from '@/lib/game'

export type NavPage = { page: Page; label: string; icon: LucideIcon }
export type NavGroup = {
  id: 'home' | 'cards' | 'catalog' | 'scanner' | 'social'
  heading?: string
  pages: readonly NavPage[]
}

// Pages in groups, so the list reads as a few places rather than one long run. Settings sits at the
// bottom with the other extras.
export const NAV_GROUPS: readonly NavGroup[] = [
  { id: 'home', pages: [{ page: 'dashboard', label: 'Dashboard', icon: HouseIcon }] },
  {
    id: 'cards',
    heading: 'My cards',
    pages: [
      { page: 'collection', label: 'Collection', icon: LibraryIcon },
      { page: 'graded', label: 'Graded', icon: AwardIcon },
      { page: 'binders', label: 'Binders', icon: BookOpenIcon },
      { page: 'decks', label: 'Decks', icon: LayersIcon },
      { page: 'pokedex', label: 'Pokédex', icon: CircleDotIcon },
      { page: 'wishlist', label: 'Wishlist', icon: HeartIcon }
    ]
  },
  {
    id: 'catalog',
    heading: 'Catalog',
    pages: [
      { page: 'sets', label: 'Sets', icon: LayoutGridIcon },
      { page: 'browse', label: 'Browse', icon: SearchIcon }
    ]
  },
  {
    id: 'scanner',
    heading: 'Scanner',
    pages: [
      { page: 'scan', label: 'Scan', icon: ScanLineIcon },
      { page: 'sessions', label: 'Sessions', icon: HistoryIcon }
    ]
  },
  {
    id: 'social',
    heading: 'Social',
    pages: [{ page: 'friends', label: 'Friends', icon: UsersIcon }]
  }
]

export const SETTINGS_PAGE: NavPage = { page: 'settings', label: 'Settings', icon: SettingsIcon }

/** The groups to show: the game's pages, Friends and the scanner only where there are any. */
export function navGroups({
  def,
  friends,
  scan
}: {
  def: GameDef
  friends: boolean
  scan: boolean
}): NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    ...group,
    pages: group.pages.filter(
      ({ page }) =>
        (page !== 'friends' || friends) &&
        ((page !== 'scan' && page !== 'sessions') || scan) &&
        pageInGame(page, def)
    )
  })).filter((group) => group.pages.length > 0)
}
