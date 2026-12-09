import type { CardRow, Printing } from '@shared/types'
import { useGame } from '@/lib/game'

/** A fact's text: lists joined, numbers as digits, empty and missing as ''. */
function factText(v: unknown): string {
  if (Array.isArray(v)) return v.join(', ')
  if (typeof v === 'boolean') return v ? 'Yes' : ''
  return v === null || v === undefined ? '' : String(v)
}

/**
 * A card's facts and rules text, shown under its art in the side panels. Yu-Gi-Oh! shows its
 * stats line; Pokémon lists the card's own facts (HP, stage, types, …) and then the printing being
 * viewed in the game's words (its number and version). One Piece does the same with its facts.
 */
export function CardDetails({
  card,
  printing
}: {
  card: CardRow | undefined
  printing?: Pick<Printing, 'setCode' | 'setRarity'>
}): React.JSX.Element | null {
  const { def } = useGame()
  if (!card) return null
  // 'op' and 'mtg' take the def.details path below, like Pokémon, and get the printing facts.
  const stats =
    def.id === 'ygo'
      ? [
          card.atk !== null && `ATK ${card.atk}`,
          card.def !== null && `DEF ${card.def}`,
          card.level !== null && `Level ${card.level}`,
          card.linkval !== null && `Link ${card.linkval}`
        ].filter(Boolean)
      : []
  // Only a Leader has a life, and an unset fact (a null block icon) is empty, so neither shows.
  const gameFacts = (card.pokemon ?? card.onePiece ?? card.magic ?? card.rush) as object | undefined
  const own = def.details
    .map(({ key, label }) => ({ label, value: factText(gameFacts?.[key as never]) }))
    .filter((f) => f.value)
  // A fact the card already lists (One Piece's card number) isn't repeated for the printing.
  const printed =
    def.id !== 'ygo' && printing
      ? [
          { label: def.vocab.printingCode, value: printing.setCode },
          { label: def.vocab.rarity, value: printing.setRarity }
        ].filter((f) => f.value && !own.some((o) => o.label === f.label))
      : []
  const facts = [...own, ...printed]
  return (
    <div className="space-y-2">
      {stats.length > 0 && (
        <div className="text-sm tabular-nums text-muted-foreground">{stats.join(' · ')}</div>
      )}
      {facts.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {facts.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-muted-foreground">{f.label}</dt>
              <dd className="tabular-nums">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {card.desc && <p className="whitespace-pre-line text-sm">{card.desc}</p>}
    </div>
  )
}
