import type { DatabaseSync } from 'node:sqlite'
import type { FieldChange } from '@start-equity/engine'

export type Reason = 'clerical' | 'amendment'

export interface AuditEntry {
  action: string
  subject?: string
  label?: string
  reason?: Reason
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
  reason: Reason | null
  note: string | null
  changes: string | null
  packageSeq: number | null
}

const json = (value: unknown) =>
  value === undefined ? null : JSON.stringify(value)

/** The record of every change admins and holders make; written beside the change it records. */
export function auditLog(db: DatabaseSync) {
  return {
    record(user: { id: number; username: string }, entry: AuditEntry) {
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
    },
    /** Newest first; for one subject when given. */
    list({ subject, limit = 500 }: { subject?: string; limit?: number } = {}) {
      return db
        .prepare(
          `SELECT id, at, username, action, subject, label, reason, note, changes, package_seq AS packageSeq
           FROM audit_log WHERE ? IS NULL OR subject = ? ORDER BY id DESC LIMIT ?`,
        )
        .all(subject ?? null, subject ?? null, limit)
        .map(row => {
          const { changes, ...entry } = row as unknown as AuditRow
          return {
            ...entry,
            changes:
              changes === null ? [] : (JSON.parse(changes) as FieldChange[]),
          }
        })
    },
  }
}
