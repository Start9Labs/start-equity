import type { DatabaseSync } from 'node:sqlite'
import type { RoundModel } from '@start-equity/engine/round'

interface RoundRow {
  id: number
  name: string
  model: string
  revision: number
  lineage: number
  closedSeq: number | null
  financingId: string | null
  updatedBy: string | null
  updatedAt: string
}

export function roundStore(db: DatabaseSync) {
  return {
    list() {
      return (
        db
          .prepare(
            `SELECT round_model.id, round_model.name, round_model.model,
                 round_model.revision, round_model.lineage,
                 round_model.closed_seq AS closedSeq,
                 round_model.financing_id AS financingId,
                 user.username AS updatedBy, round_model.updated_at AS updatedAt
             FROM round_model LEFT JOIN user ON user.id = round_model.updated_by
             ORDER BY round_model.updated_at DESC`,
          )
          .all() as unknown as RoundRow[]
      ).map(({ model, ...round }) => ({
        ...round,
        model: JSON.parse(model) as RoundModel,
      }))
    },
    create(name: string, model: RoundModel, lineage: number, user: number) {
      return Number(
        db
          .prepare(
            `INSERT INTO round_model (name, model, lineage, updated_by) VALUES (?, ?, ?, ?)`,
          )
          .run(name, JSON.stringify(model), lineage, user).lastInsertRowid,
      )
    },
    save(
      id: number,
      name: string,
      model: RoundModel,
      revision: number,
      lineage: number,
      user: number,
    ) {
      return db
        .prepare(
          `UPDATE round_model SET name = ?, model = ?, revision = revision + 1,
               updated_by = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ? AND revision = ? AND lineage = ? AND closed_seq IS NULL`,
        )
        .run(name, JSON.stringify(model), user, id, revision, lineage).changes
    },
    /** Marks an open pro forma at the observed revision closed by a ledger version. */
    close(
      id: number,
      revision: number,
      lineage: number,
      seq: number,
      financingId: string,
      user: number,
    ) {
      return db
        .prepare(
          `UPDATE round_model SET closed_seq = ?, financing_id = ?, revision = revision + 1,
               updated_by = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ? AND revision = ? AND lineage = ? AND closed_seq IS NULL`,
        )
        .run(seq, financingId, user, id, revision, lineage).changes
    },
    discard(id: number, revision: number) {
      return db
        .prepare('DELETE FROM round_model WHERE id = ? AND revision = ?')
        .run(id, revision).changes
    },
  }
}
