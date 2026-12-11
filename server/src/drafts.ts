import type { DatabaseSync } from 'node:sqlite'
import type { DraftValue } from '@start-equity/engine'

interface DraftRow {
  id: string
  fields: string
  revision: number
  lineage: number
  updatedBy: string | null
  updatedAt: string
}

export const isDraftRevision = (revision: unknown): revision is number =>
  typeof revision === 'number' && Number.isSafeInteger(revision) && revision > 0

export function draftStore(db: DatabaseSync) {
  return {
    list() {
      return (
        db
          .prepare(
            `SELECT draft.id, draft.fields, draft.revision, draft.lineage,
                 user.username AS updatedBy, draft.updated_at AS updatedAt
             FROM draft LEFT JOIN user ON user.id = draft.updated_by
             ORDER BY draft.updated_at`,
          )
          .all() as unknown as DraftRow[]
      ).map(({ fields, ...draft }) => ({
        ...draft,
        fields: JSON.parse(fields) as DraftValue,
      }))
    },
    current(id: string) {
      return db
        .prepare('SELECT revision, lineage FROM draft WHERE id = ?')
        .get(id) as Pick<DraftRow, 'revision' | 'lineage'> | undefined
    },
    save(
      id: string,
      fields: DraftValue,
      lineage: number,
      revision: number | null,
      user: number,
    ) {
      const json = JSON.stringify(fields)
      if (revision === null) {
        return db
          .prepare(
            `INSERT INTO draft (id, fields, lineage, updated_by) VALUES (?, ?, ?, ?)
             ON CONFLICT (id) DO NOTHING`,
          )
          .run(id, json, lineage, user).changes
      }
      return db
        .prepare(
          `UPDATE draft SET fields = ?, revision = revision + 1, updated_by = ?,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ? AND revision = ? AND lineage = ?`,
        )
        .run(json, user, id, revision, lineage).changes
    },
    discard(id: string, revision: number) {
      return db
        .prepare('DELETE FROM draft WHERE id = ? AND revision = ?')
        .run(id, revision).changes
    },
  }
}
