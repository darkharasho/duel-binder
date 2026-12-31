import { useState } from 'react'
import { PlusIcon, XIcon } from 'lucide-react'
import {
  MAX_SIDES,
  MIN_SIDES,
  defaultRules,
  fitToSets,
  isHitPrice,
  setupError,
  sideName,
  sidesFromSets,
  splitABox,
  type BattleRules,
  type BattleSetup,
  type SideSetup
} from '@shared/battleSetup'
import type { GameId } from '@shared/games'
import { scanSetKey, type ScanSet } from '@shared/scanWindow'
import { englishSetName } from '@shared/setNames'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useGame } from '@/lib/game'
import { cn } from '@/lib/utils'
import { useScanHub } from '../ScanHub'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { BattleCards } from './BattleCards'
import { NumberInput } from './NumberInput'
import { RarityTable } from './RarityTable'
import { SIDE_COLORS } from './sideColors'
import { readPresets, readSetup, writePresets } from './store'

const NO_SIDE = 'none'
const SPLIT_A_BOX = 'split'
const presetValue = (name: string): string => `saved:${name}`

/** The setup to open with: the last one used, over the sets picked now. */
function firstSetup(game: GameId, picked: ScanSet[], hitPrice: number): BattleSetup {
  const last = readSetup(game)
  const rules = last?.rules ?? defaultRules(game, hitPrice)
  const setup = fitToSets(last ?? { assign: 'set', sides: sidesFromSets(picked), rules }, picked)
  return setup.sides.length >= MIN_SIDES ? setup : { ...splitABox(game, hitPrice), rules }
}

const freeId = (sides: SideSetup[]): string => {
  for (let n = 1; ; n++) if (!sides.some((s) => s.id === `s${n}`)) return `s${n}`
}
const withSide = (sides: SideSetup[]): SideSetup[] => [
  ...sides,
  { id: freeId(sides), name: '', sets: [] }
]

function Choice<T extends string>({
  label,
  value,
  options,
  disabled,
  onChange
}: {
  label: string
  value: T
  options: { value: T; text: string }[]
  disabled?: boolean
  onChange: (v: T) => void
}): React.JSX.Element {
  return (
    <fieldset className="flex items-center gap-4 text-sm" disabled={disabled}>
      <legend className="float-left w-16 text-muted-foreground">{label}</legend>
      {options.map((o) => (
        <label
          key={o.value}
          className={cn('flex items-center gap-1.5', disabled && 'text-muted-foreground')}
        >
          <input
            type="radio"
            name={`battle-${label}`}
            className="accent-primary"
            checked={value === o.value}
            onChange={() => onChange(o.value)}
          />
          {o.text}
        </label>
      ))}
    </fieldset>
  )
}

/** Sets up a rip battle, or changes the rules and names of the one on. */
export function BattleSetupDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const { battle } = useScanHub()
  const form = <SetupForm onDone={() => onOpenChange(false)} />
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Rip battle</DialogTitle>
          <DialogDescription>
            Sides compete on a scoreboard at the top of the scan window.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted with each opening, so it starts from the battle or the last setup. */}
        {battle.state === null ? (
          form
        ) : (
          <Tabs defaultValue="setup" className="min-h-0 flex-1">
            <TabsList>
              <TabsTrigger value="setup">Setup</TabsTrigger>
              <TabsTrigger value="cards">Battle cards</TabsTrigger>
            </TabsList>
            {/* Kept while the cards show, so changes not yet saved stay. */}
            <TabsContent
              forceMount
              value="setup"
              className="flex min-h-0 flex-col gap-4 data-[state=inactive]:hidden"
            >
              {form}
            </TabsContent>
            <TabsContent value="cards" className="min-h-0 overflow-y-auto pt-2">
              <BattleCards />
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  )
}

function SetupForm({ onDone }: { onDone: () => void }): React.JSX.Element {
  const { battle, settings, setSettings } = useScanHub()
  const { game } = useGame()
  const running = battle.state !== null && !battle.state.over
  const picked = settings.sets
  const [setup, setSetup] = useState<BattleSetup>(() =>
    running ? battle.state!.setup : firstSetup(game, picked, settings.hitPrice)
  )
  const [presets, setPresets] = useState(() => readPresets(game))
  const [preset, setPreset] = useState('')
  const [presetName, setPresetName] = useState('')
  const { assign, sides, rules } = setup
  const manual = assign === 'manual'
  const error = setupError(setup)

  const setRules = (patch: Partial<BattleRules>): void =>
    setSetup((s) => ({ ...s, rules: { ...s.rules, ...patch } }))
  const setSides = (fn: (sides: SideSetup[]) => SideSetup[]): void =>
    setSetup((s) => ({ ...s, sides: fn(s.sides) }))

  const setAssign = (to: BattleSetup['assign']): void =>
    setSetup((s) => {
      if (to === s.assign) return s
      if (to === 'manual')
        // The sides stay, going by the names they showed.
        return {
          ...s,
          assign: to,
          sides: s.sides.map((x, i) => ({ ...x, name: sideName(x, i), sets: [] }))
        }
      let next = sidesFromSets(picked)
      while (next.length < MIN_SIDES) next = withSide(next)
      return { ...s, assign: to, sides: next }
    })

  /** Puts a set on one side only, or on none. */
  const place = (set: ScanSet, side: string): void =>
    setSides((all) =>
      all.map((s) => {
        const others = s.sets.filter((x) => scanSetKey(x) !== scanSetKey(set))
        return { ...s, sets: s.id === side ? [...others, set] : others }
      })
    )

  const loadPreset = (value: string): void => {
    setPreset(value)
    if (value === SPLIT_A_BOX) {
      setPresetName('')
      setSetup((s) => ({
        ...splitABox(game, s.rules.hitPrice),
        // The points are the game's, whichever preset is on.
        rules: { ...s.rules, score: 'price', count: 'hits', byPrice: true, byRarity: true }
      }))
      return
    }
    const found = presets.find((p) => presetValue(p.name) === value)
    if (!found) return
    setPresetName(found.name)
    setSetup(found.setup)
    const sets = found.setup.sides.flatMap((s) => s.sets)
    if (found.setup.assign === 'set') setSettings({ sets })
  }
  const keepPresets = (next: typeof presets): void => {
    writePresets(game, next)
    setPresets(next)
  }
  const savePreset = (): void => {
    const name = presetName.trim()
    const has = presets.some((p) => p.name === name)
    keepPresets(
      has
        ? presets.map((p) => (p.name === name ? { name, setup } : p))
        : [...presets, { name, setup }]
    )
    setPreset(presetValue(name))
  }

  const submit = (): void => {
    if (running) battle.edit(rules, Object.fromEntries(sides.map((s) => [s.id, s.name])))
    else battle.start(setup)
    onDone()
  }

  return (
    <>
      <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1">
        <div className="flex flex-wrap items-center gap-2">
          {!running && (
            <Select value={preset} onValueChange={loadPreset}>
              <SelectTrigger size="sm" aria-label="Preset" className="w-40">
                <SelectValue placeholder="Preset" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SPLIT_A_BOX}>Split a box</SelectItem>
                {presets.map((p) => (
                  <SelectItem key={p.name} value={presetValue(p.name)}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {preset.startsWith(presetValue('')) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                keepPresets(presets.filter((p) => presetValue(p.name) !== preset))
                setPreset('')
              }}
            >
              Delete preset
            </Button>
          )}
          <Input
            aria-label="Preset name"
            placeholder="Preset name"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            className="ml-auto h-8 w-36"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={!presetName.trim() || error !== null}
            onClick={savePreset}
          >
            Save preset
          </Button>
        </div>

        <Choice
          label="Assign"
          value={assign}
          disabled={running}
          options={[
            { value: 'set', text: 'By set' },
            { value: 'manual', text: 'Manual swap' }
          ]}
          onChange={setAssign}
        />

        <section aria-label="Sides" className="flex flex-col gap-2">
          {sides.map((s, i) => (
            <div key={s.id} className="flex items-center gap-2">
              <span
                aria-hidden
                className="size-4 shrink-0 rounded-full"
                style={{ backgroundImage: SIDE_COLORS[i % SIDE_COLORS.length] }}
              />
              <Input
                aria-label={`Side ${i + 1} name`}
                value={s.name}
                maxLength={40}
                placeholder={sideName({ ...s, name: '' }, i)}
                onChange={(e) => {
                  const name = e.target.value
                  setSides((all) => all.map((x) => (x.id === s.id ? { ...x, name } : x)))
                }}
                className="h-8"
              />
              {!running && sides.length > MIN_SIDES && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove side ${i + 1}`}
                  onClick={() => setSides((all) => all.filter((x) => x.id !== s.id))}
                >
                  <XIcon aria-hidden />
                </Button>
              )}
            </div>
          ))}
          {!running && sides.length < MAX_SIDES && (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => setSides(withSide)}
            >
              <PlusIcon aria-hidden />
              Add a side
            </Button>
          )}
        </section>

        {!manual && !running && (
          <section aria-label="Sets" className="flex flex-col gap-2 text-sm">
            {picked.length === 0 && (
              <p className="text-muted-foreground">
                Pick the sets you’re ripping on the Scan page first.
              </p>
            )}
            {picked.map((set) => {
              const key = scanSetKey(set)
              const side = sides.find((s) => s.sets.some((x) => scanSetKey(x) === key))
              const name = englishSetName(set.setName)
              return (
                <div key={key} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate" title={name}>
                    {name}
                  </span>
                  <Select value={side?.id ?? NO_SIDE} onValueChange={(v) => place(set, v)}>
                    <SelectTrigger size="sm" aria-label={`Side for ${name}`} className="w-52">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {sides.map((s, i) => (
                        <SelectItem key={s.id} value={s.id}>
                          {sideName(s, i)}
                        </SelectItem>
                      ))}
                      <SelectItem value={NO_SIDE}>Not in the battle</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )
            })}
          </section>
        )}

        <Choice
          label="Score"
          value={rules.score}
          options={[
            { value: 'price', text: 'Price' },
            { value: 'points', text: 'Points' }
          ]}
          onChange={(score) => setRules({ score })}
        />
        <Choice
          label="Count"
          value={rules.count}
          options={[
            { value: 'hits', text: 'Hits only' },
            { value: 'all', text: 'Every card' }
          ]}
          onChange={(count) => setRules({ count })}
        />
        {rules.count === 'hits' && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <span className="w-14 text-muted-foreground">Hits</span>
            <span className="flex items-center gap-2">
              <Checkbox
                aria-label="A price or more"
                checked={rules.byPrice}
                onCheckedChange={(v) => setRules({ byPrice: v === true })}
              />
              <span aria-hidden>$</span>
              <NumberInput
                label="Lowest hit price"
                value={rules.hitPrice}
                valid={isHitPrice}
                disabled={!rules.byPrice}
                onCommit={(hitPrice) => setRules({ hitPrice })}
              />
              <span aria-hidden>or more</span>
            </span>
            <label className="flex items-center gap-2">
              <Checkbox
                checked={rules.byRarity}
                onCheckedChange={(v) => setRules({ byRarity: v === true })}
              />
              By rarity
            </label>
          </div>
        )}
        {((rules.count === 'hits' && rules.byRarity) || rules.score === 'points') && (
          <RarityTable
            game={game}
            rules={rules.rarities}
            hits={rules.count === 'hits' && rules.byRarity}
            points={rules.score === 'points'}
            onChange={(rarities) => setRules({ rarities })}
          />
        )}
      </div>
      <DialogFooter className="items-center">
        {error && (
          <p role="alert" className="mr-auto text-sm text-amber-300">
            {error}
          </p>
        )}
        <Button disabled={error !== null} onClick={submit}>
          {running ? 'Save changes' : 'Start battle'}
        </Button>
      </DialogFooter>
    </>
  )
}
