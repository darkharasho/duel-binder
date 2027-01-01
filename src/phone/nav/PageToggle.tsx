import { useLayoutEffect, useRef } from 'react'
import type { Page } from '@/components/AppShell'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { pageInGame } from '@/lib/game'
import type { GameDef } from '@shared/games/types'
import { noteTapped, takeTapped } from './tapped'

/** The pages with no icon on the rail, each switched to from the one it's most like. */
const SWITCHES: { name: string; parts: { page: Page; label: string }[] }[] = [
  {
    name: 'Cards or graded',
    parts: [
      { page: 'collection', label: 'Cards' },
      { page: 'graded', label: 'Graded' }
    ]
  },
  {
    name: 'Sets or Pokédex',
    parts: [
      { page: 'sets', label: 'Sets' },
      { page: 'pokedex', label: 'Pokédex' }
    ]
  }
]

/**
 * The rail frame's way to the pages its icons leave out: Cards / Graded on the Collection, and
 * Sets / Pokédex on Sets. Nothing on other pages, or where the game has only one of the two.
 */
export function PageToggle({
  page,
  onNavigate,
  def
}: {
  page: Page
  onNavigate: (page: Page) => void
  def: GameDef
}): React.JSX.Element | null {
  const group = useRef<HTMLDivElement>(null)
  // Every page draws its own switch, so the next one takes the focus.
  useLayoutEffect(() => {
    if (takeTapped(page))
      group.current?.querySelector<HTMLElement>('[data-state="on"]')?.focus({ preventScroll: true })
  }, [page])
  const shown = SWITCHES.find(({ parts }) => parts.some((p) => p.page === page))
  if (!shown?.parts.every((p) => pageInGame(p.page, def))) return null
  return (
    <ToggleGroup
      ref={group}
      type="single"
      aria-label={shown.name}
      data-page-toggle
      value={page}
      // Tapping the part shown clears the value, which changes nothing.
      onValueChange={(next) => {
        if (!next) return
        noteTapped(next as Page)
        onNavigate(next as Page)
      }}
      className="bg-chip"
    >
      {shown.parts.map(({ page: p, label }) => (
        <ToggleGroupItem key={p} value={p} className="h-[44px] bg-transparent px-3">
          {label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
