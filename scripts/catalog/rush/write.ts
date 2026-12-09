import type Database from 'better-sqlite3'
import { deleteOrFlag } from '../../../src/main/sync/intl'
import { rushPrintingImageId } from '../../../src/shared/games/rush'
import type { RushRows } from './rows'

export interface RushSetStat {
  setCode: string
  printings: number
}

export interface RushReport {
  /** Cards written (those in changedCardIds that have rows). */
  cards: number
  /** Their printings: with a scan of their own, with only a proof, with neither. */
  printings: number
  ownArt: number
  proofArt: number
  noArt: number
  /** Every Rush set's stored printings. */
  perSet: RushSetStat[]
  /** Cards and images rushRows left out (page id out of range), each with its reason. */
  skipped: string[]
}

/**
 * Upserts the given cards' rows and drops (or flags, if owned) the printings and images those
 * cards no longer have. A changed card id with no row in `rows` is a card that left Yugipedia: it is
 * removed (or, while a collection entry holds one of its printings or images, flagged missing).
 * One transaction; a card not in `changedCardIds` is never touched.
 */
export function writeRush(
  work: Database.Database,
  rows: RushRows,
  changedCardIds: Set<number>,
  o: { nowIso: string }
): RushReport {
  const report: RushReport = {
    cards: 0,
    printings: 0,
    ownArt: 0,
    proofArt: 0,
    noArt: 0,
    perSet: [],
    skipped: [...rows.skipped]
  }
  const imageById = new Map(rows.images.map((i) => [i.imageId, i]))
  const cards = rows.cards.filter((c) => changedCardIds.has(c.id))

  const cardRow = work.prepare(
    `SELECT name, type, frame_type, race, attribute, level, atk, def, "desc" FROM cards WHERE game = 'rush' AND id = ?`
  )
  const insertCard = work.prepare(
    `INSERT INTO cards (id, name, type, frame_type, race, attribute, level, atk, def, "desc", updated_at, game)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rush')`
  )
  const updateCard = work.prepare(
    `UPDATE cards SET name = ?, type = ?, frame_type = ?, race = ?, attribute = ?, level = ?, atk = ?, def = ?,
       "desc" = ?, updated_at = ? WHERE game = 'rush' AND id = ?`
  )
  const upsertDetails = work.prepare(
    `INSERT INTO rush_cards (card_id, page_id, ja_name, card_type, property, attribute, types, level, atk, def,
       maximum_atk, legend, requirement, effect, archseries)
     VALUES (@id, @pageId, @jaName, @cardType, @property, @attribute, @types, @level, @atk, @def, @maximumAtk,
       @legend, @requirement, @effect, @archseries)
     ON CONFLICT(card_id) DO UPDATE SET page_id = excluded.page_id, ja_name = excluded.ja_name,
       card_type = excluded.card_type, property = excluded.property, attribute = excluded.attribute,
       types = excluded.types, level = excluded.level, atk = excluded.atk, def = excluded.def,
       maximum_atk = excluded.maximum_atk, legend = excluded.legend, requirement = excluded.requirement,
       effect = excluded.effect, archseries = excluded.archseries
     WHERE rush_cards.page_id IS NOT excluded.page_id OR rush_cards.ja_name IS NOT excluded.ja_name
       OR rush_cards.card_type IS NOT excluded.card_type OR rush_cards.property IS NOT excluded.property
       OR rush_cards.attribute IS NOT excluded.attribute OR rush_cards.types IS NOT excluded.types
       OR rush_cards.level IS NOT excluded.level OR rush_cards.atk IS NOT excluded.atk
       OR rush_cards.def IS NOT excluded.def OR rush_cards.maximum_atk IS NOT excluded.maximum_atk
       OR rush_cards.legend IS NOT excluded.legend OR rush_cards.requirement IS NOT excluded.requirement
       OR rush_cards.effect IS NOT excluded.effect OR rush_cards.archseries IS NOT excluded.archseries`
  )
  const upsertImage = work.prepare(
    `INSERT INTO card_images (image_id, card_id, sort_order, missing_from_api, game) VALUES (?, ?, ?, 0, 'rush')
     ON CONFLICT(image_id) DO UPDATE SET card_id = excluded.card_id, sort_order = excluded.sort_order,
       missing_from_api = 0
     WHERE card_images.game = 'rush' AND (card_images.card_id IS NOT excluded.card_id
       OR card_images.sort_order IS NOT excluded.sort_order OR card_images.missing_from_api <> 0)`
  )
  const upsertFile = work.prepare(
    `INSERT INTO rush_images (image_id, file, proof) VALUES (?, ?, ?)
     ON CONFLICT(image_id) DO UPDATE SET file = excluded.file, proof = excluded.proof
     WHERE rush_images.file IS NOT excluded.file OR rush_images.proof IS NOT excluded.proof`
  )
  const insertSet = work.prepare(
    `INSERT INTO sets (game, language, set_name, set_code) VALUES ('rush', 'ja', ?, ?)
     ON CONFLICT(game, language, set_name) DO NOTHING`
  )
  const storedPrintings = work.prepare(
    `SELECT id, set_name, set_code, set_rarity, set_rarity_code, missing_from_api FROM card_printings
     WHERE game = 'rush' AND language = 'ja' AND contributed = 0 AND card_id = ?`
  )
  const insertPrinting = work.prepare(
    `INSERT INTO card_printings (card_id, set_name, set_code, set_rarity, set_rarity_code, set_price,
       missing_from_api, language, game)
     VALUES (?, ?, ?, ?, ?, NULL, 0, 'ja', 'rush')`
  )
  const updatePrinting = work.prepare(
    "UPDATE card_printings SET set_rarity_code = ?, missing_from_api = 0 WHERE game = 'rush' AND id = ?"
  )
  const storedImages = work.prepare(
    "SELECT image_id FROM card_images WHERE game = 'rush' AND card_id = ?"
  )
  const imageHeld = work.prepare('SELECT 1 FROM collection_entries WHERE image_id = ? LIMIT 1')
  const deleteFile = work.prepare('DELETE FROM rush_images WHERE image_id = ?')
  const deleteImage = work.prepare("DELETE FROM card_images WHERE game = 'rush' AND image_id = ?")
  const flagImage = work.prepare(
    "UPDATE card_images SET missing_from_api = 1 WHERE game = 'rush' AND image_id = ? AND missing_from_api = 0"
  )

  const removed = [...changedCardIds].filter((id) => !rows.cards.some((c) => c.id === id))
  const printingsOf = work.prepare(
    "SELECT id FROM card_printings WHERE game = 'rush' AND card_id = ?"
  )
  const imagesLeft = work.prepare(
    "SELECT 1 FROM card_images WHERE game = 'rush' AND card_id = ? LIMIT 1"
  )
  const printingsLeft = work.prepare(
    "SELECT 1 FROM card_printings WHERE game = 'rush' AND card_id = ? LIMIT 1"
  )
  const deleteDetails = work.prepare('DELETE FROM rush_cards WHERE card_id = ?')
  const deleteCard = work.prepare("DELETE FROM cards WHERE game = 'rush' AND id = ?")

  let cardsChanged = false
  work.transaction(() => {
    // A card whose page left the category: its printings and images go (or are flagged when a
    // collection entry holds them), and the card with them unless something still holds it.
    for (const id of removed) {
      deleteOrFlag(work, printingsOf.pluck().all(id) as number[])
      for (const imageId of storedImages.pluck().all(id) as number[]) {
        if (imageHeld.get(imageId)) flagImage.run(imageId)
        else {
          deleteFile.run(imageId)
          deleteImage.run(imageId)
        }
      }
      if (!printingsLeft.get(id) && !imagesLeft.get(id)) {
        deleteDetails.run(id)
        deleteCard.run(id)
        cardsChanged = true
      }
    }

    for (const s of rows.sets) insertSet.run(s.setName, s.setCode)

    for (const c of cards) {
      const old = cardRow.get(c.id) as
        | {
            name: string
            type: string
            frame_type: string
            race: string
            attribute: string | null
            level: number | null
            atk: number | null
            def: number | null
            desc: string
          }
        | undefined
      if (!old) {
        insertCard.run(
          c.id,
          c.name,
          c.type,
          c.frameType,
          c.race,
          c.attribute,
          c.level,
          c.atk,
          c.def,
          c.desc,
          o.nowIso
        )
        cardsChanged = true
      } else if (
        old.name !== c.name ||
        old.type !== c.type ||
        old.frame_type !== c.frameType ||
        old.race !== c.race ||
        old.attribute !== c.attribute ||
        old.level !== c.level ||
        old.atk !== c.atk ||
        old.def !== c.def ||
        old.desc !== c.desc
      ) {
        updateCard.run(
          c.name,
          c.type,
          c.frameType,
          c.race,
          c.attribute,
          c.level,
          c.atk,
          c.def,
          c.desc,
          o.nowIso,
          c.id
        )
        cardsChanged = true
      }
      upsertDetails.run({ id: c.id, ...c.rush })
      report.cards++

      // Images first (a printing's code names one), then printings.
      const images = rows.images.filter((i) => i.cardId === c.id)
      for (const i of images) {
        upsertImage.run(i.imageId, c.id, i.sortOrder)
        upsertFile.run(i.imageId, i.file, i.proof)
      }
      const keepImages = new Set(images.map((i) => i.imageId))
      for (const id of storedImages.pluck().all(c.id) as number[]) {
        if (keepImages.has(id)) continue
        if (imageHeld.get(id)) flagImage.run(id)
        else {
          deleteFile.run(id)
          deleteImage.run(id)
        }
      }

      const stored = new Map(
        (
          storedPrintings.all(c.id) as {
            id: number
            set_name: string
            set_code: string
            set_rarity: string
            set_rarity_code: string
            missing_from_api: number
          }[]
        ).map((p) => [`${p.set_name}|${p.set_code}|${p.set_rarity}`, p])
      )
      const keep = new Set<string>()
      for (const p of rows.printings.filter((p) => p.cardId === c.id)) {
        const key = `${p.setName}|${p.setCode}|${p.setRarity}`
        keep.add(key)
        const old = stored.get(key)
        if (!old) insertPrinting.run(c.id, p.setName, p.setCode, p.setRarity, p.setRarityCode)
        else if (old.set_rarity_code !== p.setRarityCode || old.missing_from_api !== 0) {
          updatePrinting.run(p.setRarityCode, old.id)
        }
        report.printings++
        const imageId = rushPrintingImageId(p.setRarityCode)
        const image = imageId === null ? undefined : imageById.get(imageId)
        if (!image) report.noArt++
        else if (image.proof) report.proofArt++
        else report.ownArt++
      }
      deleteOrFlag(
        work,
        [...stored].filter(([k]) => !keep.has(k)).map(([, p]) => p.id)
      )
    }

    if (cardsChanged) work.exec(`INSERT INTO cards_fts(cards_fts) VALUES('rebuild')`)
  })()

  report.perSet = work
    .prepare(
      `SELECT s.set_code AS setCode, COUNT(*) AS printings
       FROM card_printings p JOIN sets s ON s.game = 'rush' AND s.language = p.language AND s.set_name = p.set_name
       WHERE p.game = 'rush' GROUP BY s.set_code ORDER BY s.set_code`
    )
    .all() as RushSetStat[]
  return report
}
