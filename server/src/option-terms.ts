import type { DatabaseSync } from 'node:sqlite'
import type {
  OptionTerms,
  OptionTermsBook,
} from '@start-equity/engine/option-terms'

export function optionTermsStore(db: DatabaseSync) {
  return {
    book(lineage: number): OptionTermsBook {
      const rows = db
        .prepare(
          'SELECT plan_id AS id, terms FROM option_terms WHERE lineage = ?',
        )
        .all(lineage) as unknown as { id: string; terms: string }[]
      const plans: OptionTermsBook['plans'] = Object.create(null)
      for (const { id, terms } of rows) {
        plans[id] = JSON.parse(terms) as OptionTerms
      }
      return { plans }
    },
    /** Saves the terms, or clears them with null. */
    set(lineage: number, id: string, terms: OptionTerms | null, user: number) {
      if (terms === null) {
        db.prepare(
          'DELETE FROM option_terms WHERE lineage = ? AND plan_id = ?',
        ).run(lineage, id)
        return
      }
      db.prepare(
        `INSERT INTO option_terms (lineage, plan_id, terms, updated_by)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (lineage, plan_id) DO UPDATE SET
           terms = excluded.terms, updated_by = excluded.updated_by,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      ).run(lineage, id, JSON.stringify(terms), user)
    },
  }
}
