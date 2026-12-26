import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type {
  FieldChange,
  ModificationReason,
  SecurityIssuance,
} from '@start-equity/engine'
import { transact } from './db.ts'

interface AuditEntry {
  action: string
  subject?: string
  label?: string
  reason?: ModificationReason
  effectiveDate?: string
  note?: string
  changes?: FieldChange[]
  before?: unknown
  after?: unknown
  packageSeq?: number
}

interface AuditRow {
  id: number
  at: string
  username: string | null
  action: string
  subject: string | null
  label: string | null
  reason: ModificationReason | null
  effectiveDate: string | null
  note: string | null
  changes: string | null
  packageSeq: number | null
}

const json = (value: unknown) =>
  value === undefined ? null : JSON.stringify(value)

export const userSubject = (id: number) => `user:${id}`

/** Records a change in its transaction. Unauthenticated actions have no actor. */
export type AuditRecord = (
  actor: { id: number; username: string } | null,
  entry: AuditEntry,
) => void

export function auditLog(db: DatabaseSync) {
  const record: AuditRecord = (actor, entry) => {
    db.prepare(
      `INSERT INTO audit_log (user_id, username, action, subject, label, reason, effective_date, note, changes, before, after, package_seq)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      actor?.id ?? null,
      actor?.username ?? null,
      entry.action,
      entry.subject ?? null,
      entry.label ?? null,
      entry.reason ?? null,
      entry.effectiveDate ?? null,
      entry.note ?? null,
      json(entry.changes),
      json(entry.before),
      json(entry.after),
      entry.packageSeq ?? null,
    )
  }

  const list = (where: string, bindings: SQLInputValue[], limit = -1) =>
    db
      .prepare(
        `SELECT id, at, username, action, subject, label, reason, effective_date AS effectiveDate, note, changes, package_seq AS packageSeq
         FROM audit_log ${where} ORDER BY id DESC LIMIT ?`,
      )
      .all(...bindings, limit)
      .map(row => {
        const { changes, ...entry } = row as unknown as AuditRow
        return {
          ...entry,
          changes:
            changes === null ? [] : (JSON.parse(changes) as FieldChange[]),
        }
      })

  return {
    /** A mutation and its audit entries commit or roll back together. */
    write<T>(operation: (recordEntry: typeof record) => T): T {
      return transact(db, () => operation(record))
    },
    activity: () => list('', [], 500),
    /** A security's modifications as issuances before and after, newest first. */
    modifications: (id: string, lineage: number) =>
      db
        .prepare(
          `SELECT "before", "after", effective_date AS effectiveDate FROM audit_log
           WHERE action = 'security.modified' AND subject = ? AND package_seq >= ?
             AND "before" IS NOT NULL AND "after" IS NOT NULL
           ORDER BY id DESC`,
        )
        .all(id, lineage)
        .map(row => ({
          before: JSON.parse(String(row['before'])) as SecurityIssuance,
          after: JSON.parse(String(row['after'])) as SecurityIssuance,
          effectiveDate: row['effectiveDate'] as string | null,
        })),
    /** Holders see changes within their ownership, without free-text details. */
    securityChanges(id: string, lineage: number, holder?: string) {
      const stakeholder = holder ?? null
      const entries = list(
        `WHERE action IN ('security.modified', 'security.reversed') AND subject = ? AND package_seq >= ?
           AND (? IS NULL OR (
             json_extract("before", '$.stakeholder_id') = ? AND
             json_extract("after", '$.stakeholder_id') = ?
           ))`,
        [id, lineage, stakeholder, stakeholder, stakeholder],
      )
      if (holder === undefined) return entries
      return entries.map(entry => ({
        ...entry,
        note: null,
        changes: entry.changes.filter(
          change => change.key !== 'consideration_text',
        ),
      }))
    },
  }
}
