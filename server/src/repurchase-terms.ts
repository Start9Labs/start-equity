import type { DatabaseSync } from 'node:sqlite'
import type {
  RepurchaseTerms,
  RepurchaseTermsBook,
  RepurchaseTermsSubject,
} from '@start-equity/engine/repurchase'

export function repurchaseTermsStore(db: DatabaseSync) {
  return {
    book(lineage: number): RepurchaseTermsBook {
      const rows = db
        .prepare(
          'SELECT subject, subject_id AS id, terms FROM repurchase_terms WHERE lineage = ?',
        )
        .all(lineage) as unknown as {
        subject: RepurchaseTermsSubject
        id: string
        terms: string
      }[]
      const book: RepurchaseTermsBook = {
        plans: Object.create(null),
        securities: Object.create(null),
      }
      for (const { subject, id, terms } of rows) {
        book[subject === 'plan' ? 'plans' : 'securities'][id] = JSON.parse(
          terms,
        ) as RepurchaseTerms
      }
      return book
    },
    /** Saves the terms, or clears them with null. */
    set(
      lineage: number,
      subject: RepurchaseTermsSubject,
      id: string,
      terms: RepurchaseTerms | null,
      user: number,
    ) {
      if (terms === null) {
        db.prepare(
          'DELETE FROM repurchase_terms WHERE lineage = ? AND subject = ? AND subject_id = ?',
        ).run(lineage, subject, id)
        return
      }
      db.prepare(
        `INSERT INTO repurchase_terms (lineage, subject, subject_id, terms, updated_by)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (lineage, subject, subject_id) DO UPDATE SET
           terms = excluded.terms, updated_by = excluded.updated_by,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      ).run(lineage, subject, id, JSON.stringify(terms), user)
    },
  }
}
