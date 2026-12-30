import { Undo2 } from 'lucide-react'
import { reverseLook } from '@shared/reverseHolo'
import { CardArt } from '@/components/CardArt'
import { Button } from '@/components/ui/button'
import { isPhone } from '@/lib/platform'

export interface AddedItem {
  id: number
  cardId: number
  printingId: number
  name: string
  rarity: string
  setCode: string
  imageId: number
  /** The card's category, Energy types and stage, for a reverse printing's look. */
  category?: string
  types?: string[]
  stage?: string | null
}

const SHOWN = 8

/** The cards added this bulk session, newest first, each with an undo. */
export function JustAdded({
  items,
  onUndo
}: {
  items: AddedItem[]
  onUndo: (id: number) => void
}): React.JSX.Element | null {
  if (items.length === 0) return null
  const shown = items.slice(-SHOWN).reverse()
  return (
    <ul aria-label="Just added" className="space-y-1">
      {shown.map((item) => (
        <li key={item.id} className="flex items-center gap-2 rounded-md p-1 pr-1.5 text-xs">
          <CardArt
            imageId={item.imageId}
            size="small"
            alt={item.name}
            printingId={item.printingId}
            className="w-7 shrink-0"
            reverse={reverseLook(item.rarity, item.setCode, item)}
          />
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">{item.name}</div>
            <div className="truncate text-muted-foreground">
              {item.rarity} · <span className="tabular-nums">{item.setCode}</span>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            className={isPhone() ? 'touch-target' : undefined}
            aria-label={`Undo ${item.name} ${item.rarity}`}
            title="Undo"
            onClick={() => onUndo(item.id)}
          >
            <Undo2 />
          </Button>
        </li>
      ))}
    </ul>
  )
}
