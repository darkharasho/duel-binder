import type { SqlDb } from '../../src/main/db/sql'
import { rushId } from '../../src/shared/games'

const PAGE_ID = 1001
const IMAGE_PAGE_IDS = [2001, 2002]
const SETS = [
  { code: 'RD/KP01', name: 'Rush Duel Kaiser Pack 01' },
  { code: 'RD/MRP1', name: 'Rush Duel Memorial Rare Pack 1' }
]

/**
 * One Rush Duel card (a monster) with two images and three printings: 'Rush Rare' and 'Over Rush
 * Rare' of RD/KP01-JP023, 'Secret Rare' of RD/MRP1-JP009, all Japanese, plus one `sets` row per
 * code prefix. Every row has game 'rush'. Needs the V54 schema; works on desktop and server.
 */
export function seedRush(db: SqlDb): {
  cardIds: number[]
  printingIds: number[]
  imageIds: number[]
} {
  const cardId = rushId(PAGE_ID)
  const imageIds = IMAGE_PAGE_IDS.map(rushId)
  const printingIds: number[] = []
  db.transaction(() => {
    db.prepare(
      `INSERT INTO cards (id, game, name, type, frame_type, race, "desc", updated_at)
       VALUES (?, 'rush', 'Sevens Road Magician', 'Monster', 'rush', 'Spellcaster', '',
         '2026-12-08')`
    ).run(cardId)
    db.prepare(
      `INSERT INTO rush_cards (card_id, page_id, ja_name, card_type, attribute, types, level, atk,
         def,
         legend, requirement, effect, archseries)
       VALUES (?, ?, 'Sevens Road Magician', 'Monster', 'DARK', '["Spellcaster","Effect"]', 7,
         2400, 1000,
         0, 'Discard 1 card.', 'Draw 1 card.', '["Sevens Road"]')`
    ).run(cardId, PAGE_ID)
    const image = db.prepare(
      "INSERT INTO card_images (image_id, game, card_id, sort_order) VALUES (?, 'rush', ?, ?)"
    )
    const rushImage = db.prepare('INSERT INTO rush_images (image_id, file, proof) VALUES (?, ?, ?)')
    imageIds.forEach((id, order) => {
      image.run(id, cardId, order)
      rushImage.run(
        id,
        order === 0
          ? 'SevensRoadMagician-RD-KP01-JP-OP.png'
          : 'SevensRoadMagician-RD-KP01-JP-C.png',
        order === 0 ? 1 : 0
      )
    })
    const set = db.prepare(
      "INSERT INTO sets (game, language, set_name, set_code) VALUES ('rush', 'ja', ?, ?)"
    )
    for (const s of SETS) set.run(s.name, s.code)
    const printing = db.prepare(
      `INSERT INTO card_printings (game, card_id, language, set_name, set_code, set_rarity)
       VALUES ('rush', ?, 'ja', ?, ?, ?)`
    )
    for (const [set_, code, rarity] of [
      [SETS[0].name, 'RD/KP01-JP023', 'Rush Rare'],
      [SETS[0].name, 'RD/KP01-JP023', 'Over Rush Rare'],
      [SETS[1].name, 'RD/MRP1-JP009', 'Secret Rare']
    ]) {
      printingIds.push(Number(printing.run(cardId, set_, code, rarity).lastInsertRowid))
    }
  })()
  return { cardIds: [cardId], printingIds, imageIds }
}
