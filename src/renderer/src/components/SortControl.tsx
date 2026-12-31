import { ArrowUpDown } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { SortOption } from '@/lib/filters'
import { useCompactLayout } from '@/lib/phoneFrame'
import { isPhone } from '@/lib/platform'
import { cn } from '@/lib/utils'

/** The one sort control: each choice carries its direction. An icon alone in a narrow FilterBar. */
export function SortControl<T extends string>({
  options,
  value,
  dir,
  onChange,
  crowded = false
}: {
  options: readonly SortOption<T>[]
  value: T
  dir: 'asc' | 'desc'
  onChange: (value: T, dir: 'asc' | 'desc') => void
  /** Beside a toggle, which on the phone leaves the search too little room until the bar is wider. */
  crowded?: boolean
}): React.JSX.Element {
  const keyOf = (o: { value: T; dir: 'asc' | 'desc' }): string => `${o.value}:${o.dir}`
  // Laid over its button, the list reaches past the page and into the strip beside an open iPhone
  // Duo's; there it hangs below, ending where the button does.
  const below = !useCompactLayout() && isPhone()
  const early = crowded && isPhone()
  return (
    <Select
      value={keyOf({ value, dir })}
      onValueChange={(k) => {
        const o = options.find((x) => keyOf(x) === k)
        if (o) onChange(o.value, o.dir)
      }}
    >
      <SelectTrigger
        aria-label="Sort by"
        className={cn(
          'w-56 shrink-0 @max-[50rem]:w-44 @max-lg:w-9 @max-lg:justify-center @max-lg:px-0 @max-lg:[&>svg:last-child]:hidden @max-lg:[&>[data-slot=select-value]]:hidden!',
          early &&
            '@max-[43rem]:w-9 @max-[43rem]:justify-center @max-[43rem]:px-0 @max-[43rem]:[&>svg:last-child]:hidden @max-[43rem]:[&>[data-slot=select-value]]:hidden!'
        )}
      >
        <ArrowUpDown aria-hidden className={early ? '@[43rem]:hidden' : '@lg:hidden'} />
        <SelectValue />
      </SelectTrigger>
      <SelectContent {...(below && { position: 'popper', align: 'end' })}>
        {options.map((o) => (
          <SelectItem key={keyOf(o)} value={keyOf(o)}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
