import type { DatabaseSync } from 'node:sqlite'
import type { ExerciseRequest, ExerciseTerms } from '@start-equity/engine'

const SELECT = `SELECT r.id, r.security_id AS securityId, r.stakeholder_id AS stakeholderId,
    r.quantity, r.terms, r.payment, q.username AS requestedBy, r.requested_at AS requestedAt, r.status,
    d.username AS decidedBy, r.decided_at AS decidedAt, r.reason, r.package_seq AS packageSeq
  FROM exercise_request r
  LEFT JOIN user q ON q.id = r.requested_by
  LEFT JOIN user d ON d.id = r.decided_by`

type ExerciseRow = Omit<ExerciseRequest, 'terms'> & { terms: string }

const requestFrom = ({ terms, ...row }: ExerciseRow): ExerciseRequest => ({
  ...row,
  terms: JSON.parse(terms) as ExerciseTerms,
})

/** Holders' exercise requests, each bound to the cap table it was made against. */
export function exerciseStore(db: DatabaseSync) {
  return {
    /** The lineage's requests, pending first, then newest first; a holder's own only when named. */
    list(lineage: number, stakeholderId?: string): ExerciseRequest[] {
      const holder = stakeholderId ?? null
      const rows = db
        .prepare(
          `${SELECT} WHERE r.lineage = ? AND (? IS NULL OR r.stakeholder_id = ?)
           ORDER BY r.status = 'pending' DESC, r.id DESC`,
        )
        .all(lineage, holder, holder) as unknown as ExerciseRow[]
      return rows.map(requestFrom)
    },
    get(id: number, lineage: number): ExerciseRequest | undefined {
      const row = db
        .prepare(`${SELECT} WHERE r.id = ? AND r.lineage = ?`)
        .get(id, lineage) as unknown as ExerciseRow | undefined
      return row && requestFrom(row)
    },
    /** Undefined when the security already has a pending request in this lineage. */
    create(request: {
      securityId: string
      stakeholderId: string
      lineage: number
      quantity: string
      terms: ExerciseTerms
      payment: string
      userId: number
    }): number | undefined {
      const { changes, lastInsertRowid } = db
        .prepare(
          `INSERT INTO exercise_request
             (security_id, stakeholder_id, lineage, quantity, terms, payment, requested_by)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT DO NOTHING`,
        )
        .run(
          request.securityId,
          request.stakeholderId,
          request.lineage,
          request.quantity,
          JSON.stringify(request.terms),
          request.payment,
          request.userId,
        )
      return changes ? Number(lastInsertRowid) : undefined
    },
    /** An approval and its ledger version commit together. */
    decide(
      id: number,
      decision:
        | { status: 'approved'; userId: number; packageSeq: number }
        | { status: 'rejected'; userId: number; reason: string },
    ): boolean {
      return !!db
        .prepare(
          `UPDATE exercise_request
           SET status = ?, decided_by = ?, reason = ?, package_seq = ?,
             decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ? AND status = 'pending'`,
        )
        .run(
          decision.status,
          decision.userId,
          decision.status === 'rejected' ? decision.reason : null,
          decision.status === 'approved' ? decision.packageSeq : null,
          id,
        ).changes
    },
  }
}
