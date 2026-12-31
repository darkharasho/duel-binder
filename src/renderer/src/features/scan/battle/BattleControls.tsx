import { useState } from 'react'
import { Swords } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { useScanHub } from '../ScanHub'
import { BattleSetupDialog } from './BattleSetupDialog'
import { SIDE_COLORS } from './sideColors'
import { useSideKeys } from './useSideKeys'

/** The toolbar's "Rip battle": opens its setup, and is lit while one is on. */
export function BattleButton(): React.JSX.Element {
  const { battle } = useScanHub()
  const [open, setOpen] = useState(false)
  const running = battle.state !== null && !battle.state.over
  return (
    <>
      <Button
        variant={running ? 'default' : 'outline'}
        size="sm"
        title={running ? 'Change the rip battle’s rules' : 'Rip sides against each other'}
        onClick={() => setOpen(true)}
      >
        <Swords aria-hidden />
        Rip battle
      </Button>
      <BattleSetupDialog open={open} onOpenChange={setOpen} />
    </>
  )
}

/** The battle's own line: whose turn it is to rip, and ending or starting over. */
export function BattleControls(): React.JSX.Element | null {
  const { battle } = useScanHub()
  const { state, board } = battle
  const [asking, setAsking] = useState(false)
  const sides = board && board.active !== null ? board.sides : []
  useSideKeys(sides.length, (i) => battle.swap(sides[i].key))
  if (!state || !board) return null
  const scored = board.sides.some((s) => s.hits > 0)
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Rip battle">
      {sides.length > 0 && <span className="text-sm text-muted-foreground">Ripping now</span>}
      {sides.map((s, i) => (
        <Button
          key={s.key}
          variant="outline"
          size="sm"
          aria-pressed={s.key === board.active}
          title={`Press ${i + 1}`}
          onClick={() => battle.swap(s.key)}
          className={cn(
            'max-w-56',
            s.key === board.active
              ? 'border-transparent font-bold text-white ring-2 ring-white/70 [text-shadow:0_1px_3px_rgb(0_0_0/0.7)]'
              : 'opacity-70'
          )}
          style={
            s.key === board.active
              ? { backgroundImage: SIDE_COLORS[i % SIDE_COLORS.length] }
              : undefined
          }
        >
          <span className="truncate">{s.name}</span>
          <kbd className="text-xs font-normal opacity-70">{i + 1}</kbd>
        </Button>
      ))}
      {board.over && <span className="text-sm text-muted-foreground">Rip battle over</span>}
      <span className="ml-auto flex items-center gap-2">
        {board.over ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              title="Take the result off the summary screen"
              onClick={battle.dismiss}
            >
              Dismiss
            </Button>
            <Button variant="outline" size="sm" onClick={battle.resume}>
              Resume
            </Button>
          </>
        ) : (
          <Button variant="outline" size="sm" onClick={battle.end}>
            End battle
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={() => (scored ? setAsking(true) : battle.restart())}
        >
          New battle
        </Button>
      </span>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent showCloseButton={false} className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Start again from zero?</DialogTitle>
            <DialogDescription>
              The same sides and rules, with this battle’s score gone. Your scanned cards stay.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                battle.restart()
                setAsking(false)
              }}
            >
              New battle
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
