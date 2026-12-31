import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** A number that commits on blur or Enter, going back to the last good one when it isn't valid. */
export function NumberInput({
  label,
  value,
  valid,
  onCommit,
  disabled,
  className
}: {
  label: string
  value: number
  valid: (n: unknown) => boolean
  onCommit: (n: number) => void
  disabled?: boolean
  className?: string
}): React.JSX.Element {
  // Null while it isn't being typed in, so a reset or a preset shows.
  const [text, setText] = useState<string | null>(null)
  return (
    <Input
      type="number"
      min={0}
      step="any"
      aria-label={label}
      disabled={disabled}
      value={text ?? String(value)}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        const n = Number(text)
        if (text?.trim() && valid(n)) onCommit(n)
        setText(null)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      className={cn('h-8 w-20 tabular-nums', className)}
    />
  )
}
