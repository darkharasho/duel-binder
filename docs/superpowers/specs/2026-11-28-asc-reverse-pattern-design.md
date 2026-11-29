# Ascended Heroes reverse patterns: design

## Why

Ascended Heroes (ASC) prints each common and uncommon in two reverse holos: an energy-symbol pattern and a second pattern. For most cards the second one is a ball; for Team Rocket cards it's an R. The scanner can't tell these apart today, so every ASC reverse is left for the owner to pick. The owner wants these cards to just scan, on the phone and on the desktop. Grimmeister sent 33 cards filmed in both patterns (66 phone clips, in `~/scan-capture/ah-rh-grimm`, private).

## What the catalog holds

An ASC common has these versions:
- Normal.
- Energy Symbol Pattern.
- Exactly one ball pattern: Poke, Friend, Love, Quick or Dusk Ball Pattern.
- A "Reverse Holofoil" row with no TCGplayer product and no price. This row is a leftover, not a real version.

A Team Rocket card has Normal, Energy Symbol Pattern and a "Reverse Holofoil" that does have a product. That row is the R pattern. Some cards also have a Cosmos Holo or a Holofoil.

So the scanner never has to tell one ball from another: each card has at most one ball.

## Approaches

1. **Extend the Gem Pack symbol check (picked).** `gemPattern.ts` already scores every Pokémon card against an energy template and a ball template in the text box (normalised cross-correlation). We add ASC templates, averaged from Grimmeister's crops: energy, ball and R, at ASC's position. The scanner then picks between the card's two reverse versions on whichever template wins clearly.
   - It's small, fast and easy to explain.
   - Glare will leave some cards for the owner to pick.
2. **Train a small model on the text-box crop.** It might cope with glare better. With 33 cards it's easy to overfit, and it's harder to debug and ship.
3. **Compare against the catalog art for each version.** Ruled out: the catalog shows every version of a card with the same picture.

The owner picked 1.

## Design

- **Templates.** A script crops each usable frame with the scanner's own crop, then shrinks it to the upright card. It averages ASC templates: `ascEnergy`, `ascBall` (all five balls together, since their outlines match) and `ascRocket`. The script is like `scripts/scan/gem-patterns.ts`, and its output goes in a JSON beside `gemPatterns.json`. The window and slide are found from the frames; they may differ from the Gem Pack's.
- **Scores.** `pokemonVersion` adds the ASC scores next to the gem scores it computes today. They are computed only when the card is in an ASC printing list, so other cards pay nothing.
- **Pick.** A new step in `resolvePokemon` runs when a draft is English ASC and its options include Energy Symbol Pattern plus one other pattern version. The other version is the ball pattern, or the Team Rocket "Reverse Holofoil" with a product.
  - The step names that pair only when the winning template clears a minimum and beats the other by a margin. Otherwise it leaves the draft as today.
  - The body-brightness check still settles Normal against reverse where it runs (desktop). With no brightness cue (phone), the step names a reverse only on a clear symbol match.
- **Leftover row.** The ASC "Reverse Holofoil" row with no product is never picked or offered, on any card in the set.
- **Phone.** The pattern step runs on the phone too, as long as the gate below passes on Grimmeister's phone frames.

## Gate

The test runs on held-out cards: templates are averaged without the card being tested, leave one card out.

- **Grimmeister's frames.** At least 90% of the usable frames name the right version, and 0 frames name the wrong one. A frame left for the owner to pick is allowed; a wrong version is not.
- **Normals.** There are no ASC Normal photos. The catalog's flat art (Normal, no pattern) and any ASC Normals in the private corpus must name no pattern. If a phone or Facecam set of ASC Normals is wanted, that's a follow-up.
- **The existing scan corpus gate stays where it is.**

## Not in scope

- Telling the balls apart. The catalog already knows which one each card has.
- Pattern reverses in other sets (Prismatic Evolutions, SV special sets).
- Trainers. ASC Trainers have only the plain reverse.

## Left to the builder

- Template window size, threshold and margin. These come from the frames.
- Whether glare frames are skipped by the existing glare cue or scored anyway.
