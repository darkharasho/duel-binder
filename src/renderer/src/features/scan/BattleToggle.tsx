import { Swords } from 'lucide-react'
import type { BattleMode } from '@shared/battle'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useScanHub } from './ScanHub'

const MODES: { value: BattleMode | 'off'; text: string }[] = [
  { value: 'off', text: 'Off' },
  { value: 'price', text: 'Price' },
  { value: 'rarity', text: 'Rarity' }
]

/**
 * The scan page's "Rip battle" switch: the picked sets compete on a scoreboard at the top of the
 * scan window, by their hits' price or rarity points. Needs two or more sets; never saved.
 */
export function BattleToggle(): React.JSX.Element {
  const { settings, setSettings } = useScanHub()
  const mode = settings.battle
  const ready = settings.sets.length >= 2
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={mode ? 'default' : 'outline'}
          size="sm"
          disabled={!ready}
          title={ready ? 'Pit the picked sets against each other' : 'Pick two or more sets'}
        >
          <Swords aria-hidden />
          {mode ? `Rip battle: ${mode === 'price' ? 'Price' : 'Rarity'}` : 'Rip battle'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={mode ?? 'off'}
          onValueChange={(v) =>
            setSettings({ battle: v === 'off' ? undefined : (v as BattleMode) })
          }
        >
          {MODES.map((m) => (
            <DropdownMenuRadioItem key={m.value} value={m.value}>
              {m.text}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
