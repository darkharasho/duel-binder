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

/** The one sort control: each choice carries its direction. An icon alone in a narrow FilterBar. */
export function SortControl<T extends string>({
  options,
  value,
  dir,
  onChange
}: {
  options: readonly SortOption<T>[]
  value: T
  dir: 'asc' | 'desc'
  onChange: (value: T, dir: 'asc' | 'desc') => void
}): React.JSX.Element {
  const keyOf = (o: { value: T; dir: 'asc' | 'desc' }): string => `${o.value}:${o.dir}`
  // Laid over its button, the list reaches past the page and into the strip beside an open iPhone
  // Duo's; there it hangs below, ending where the button does.
  const below = !useCompactLayout() && isPhone()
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
        className="w-56 shrink-0 @max-[50rem]:w-44 @max-lg:w-9 @max-lg:justify-center @max-lg:px-0 @max-lg:[&>svg:last-child]:hidden @max-lg:[&>[data-slot=select-value]]:hidden!"
      >
        <ArrowUpDown aria-hidden className="@lg:hidden" />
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
