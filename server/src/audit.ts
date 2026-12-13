import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type {
  FieldChange,
  IsoHistory,
  ModificationReason,
} from '@start-equity/engine'
import { transact } from './db.ts'

interface AuditEntry {
  action: string
  subject?: string
  label?: string
  reason?: ModificationReason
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
  note: string | null
  changes: string | null
  packageSeq: number | null
}

const json = (value: unknown) =>
  value === undefined ? null : JSON.stringify(value)

export const userSubject = (id: number) => `user:${id}`

/** Records one change in the change log, inside the write that makes it. */
export type AuditRecord = (
  user: { id: number; username: string },
  entry: AuditEntry,
) => void

export function auditLog(db: DatabaseSync) {
  const record = (
    user: { id: number; username: string },
    entry: AuditEntry,
  ) => {
    db.prepare(
      `INSERT INTO audit_log (user_id, username, action, subject, label, reason, note, changes, before, after, package_seq)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      user.id,
      user.username,
      entry.action,
      entry.subject ?? null,
      entry.label ?? null,
      entry.reason ?? null,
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
        `SELECT id, at, username, action, subject, label, reason, note, changes, package_seq AS packageSeq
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
    preTerminationExpirations(lineage: number, stakeholderId: string) {
      return db
        .prepare(
          `SELECT a.subject AS securityId, t.date, json_extract(a."before", '$.expiration_date') AS expires
           FROM termination t JOIN audit_log a ON a.package_seq = t.package_seq
           WHERE t.lineage = ? AND t.stakeholder_id = ? AND a.action = 'security.modified'
           ORDER BY a.id`,
        )
        .all(lineage, stakeholderId) as unknown as NonNullable<
        IsoHistory['preTerminationExpirations']
      >
    },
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
