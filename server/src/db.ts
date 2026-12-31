import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import {
  draftDayWindows,
  holderTerminations,
  isIsoDate,
  isIssuance,
  isoGrantTermsChanged,
  isOption,
  isTerminationType,
  knownLastDay,
  linkTerminationBatch,
  recordedTerminations,
  returnToPool,
  type EquityCompensationIssuance,
  type Package,
  type SecurityIssuance,
} from '@start-equity/engine'

const migrations = fileURLToPath(new URL('../migrations/', import.meta.url))

/** Expirations shortened by automatic exercise windows, newest first. */
export function shortenedExpirations(
  db: DatabaseSync,
  lineage: number,
  stakeholderId?: string,
) {
  return db
    .prepare(
      `SELECT a.subject AS securityId, t.date, t.type,
         json_extract(a."before", '$.expiration_date') AS granted,
         json_extract(a."after", '$.expiration_date') AS windowed
       FROM termination t JOIN audit_log a ON a.package_seq = t.package_seq
       WHERE t.lineage = ? AND t.stakeholder_id = coalesce(?, t.stakeholder_id)
         AND a.action = 'security.modified'
         AND json_array_length(a.changes) = 1
         AND json_extract(a.changes, '$[0].key') = 'expiration_date'
         AND json_type(a."before", '$.expiration_date') IN ('null', 'text')
       ORDER BY a.id DESC`,
    )
    .all(lineage, stakeholderId ?? null)
    .flatMap(({ securityId, date, type, granted, windowed }) =>
      typeof securityId === 'string' &&
      isIsoDate(date) &&
      isTerminationType(type) &&
      (granted === null || isIsoDate(granted)) &&
      isIsoDate(windowed)
        ? [{ securityId, date, type, granted, windowed }]
        : [],
    )
}

/** Securities whose ISO grant terms were amended in this lineage (R-ISO-12). */
export function amendedIsoGrantTerms(db: DatabaseSync, lineage: number) {
  const rows = db
    .prepare(
      `SELECT subject, "before", "after" FROM audit_log
       WHERE action = 'security.modified' AND reason = 'amendment' AND package_seq >= ?`,
    )
    .all(lineage)
  const amended = new Set<string>()
  for (const { subject, before, after } of rows) {
    if (typeof subject !== 'string' || amended.has(subject)) continue
    if (
      typeof before !== 'string' ||
      typeof after !== 'string' ||
      isoGrantTermsChanged(
        JSON.parse(before) as SecurityIssuance,
        JSON.parse(after) as SecurityIssuance,
      )
    ) {
      amended.add(subject)
    }
  }
  return amended
}

/** Migrations that need the engine, numbered in the same sequence as the `.sql` files. */
const steps: Record<string, (db: DatabaseSync) => void> = {
  '003-pool-returns': db => {
    const row = db
      .prepare('SELECT package FROM package_version ORDER BY seq DESC LIMIT 1')
      .get() as { package: string } | undefined
    if (!row) return
    const pkg = JSON.parse(row.package) as Package
    // The fold read a plan with no default as returning to the pool.
    const returned = {
      ...returnToPool(
        {
          ...pkg,
          stockPlans: pkg.stockPlans.map(p => ({
            ...p,
            default_cancellation_behavior:
              p.default_cancellation_behavior ?? 'RETURN_TO_POOL',
          })),
        },
        new Date().toISOString().slice(0, 10),
      ),
      stockPlans: pkg.stockPlans,
    }
    if (returned.transactions.length === pkg.transactions.length) return
    db.prepare('INSERT INTO package_version (package, note) VALUES (?, ?)').run(
      JSON.stringify(returned),
      "Recorded each return to a plan's pool that its default behaviour implied",
    )
  },
  '009-backfill-terminations': db => {
    const types = new Map([
      ['voluntary', 'VOLUNTARY_OTHER'],
      ['voluntary, for good reason', 'VOLUNTARY_GOOD_CAUSE'],
      ['retirement', 'VOLUNTARY_RETIREMENT'],
      ['involuntary', 'INVOLUNTARY_OTHER'],
      ['death', 'INVOLUNTARY_DEATH'],
      ['disability', 'INVOLUNTARY_DISABILITY'],
      ['for cause', 'INVOLUNTARY_WITH_CAUSE'],
    ])
    const legacy = db
      .prepare(
        `SELECT id, subject, note, package_seq, user_id, at FROM audit_log
         WHERE action = 'stakeholder.terminated' ORDER BY id`,
      )
      .all()
    const insert = db.prepare(
      `INSERT INTO termination (stakeholder_id, lineage, date, type, package_seq, recorded_by, recorded_at)
       SELECT ?, MAX(seq), ?, ?, ?, ?, ? FROM package_version WHERE replaces = 1 AND seq <= ?`,
    )
    for (const row of legacy) {
      const subject = String(row['subject'])
      const [, date, label] =
        / on (\d{4}-\d{2}-\d{2}) \(([^()]+)\)$/.exec(String(row['note'])) ?? []
      const type = label && types.get(label)
      const seq = row['package_seq']
      if (
        !subject.startsWith('stakeholder:') ||
        !isIsoDate(date) ||
        !type ||
        typeof seq !== 'number'
      ) {
        throw new Error(`Unrecognized termination audit entry ${row['id']}`)
      }
      insert.run(
        subject.slice('stakeholder:'.length),
        date,
        type,
        seq,
        row['user_id'] ?? null,
        row['at']!,
        seq,
      )
    }
  },
  '018-draft-windows': db => {
    const update = db.prepare('UPDATE draft SET fields = ? WHERE id = ?')
    for (const { id, fields } of db
      .prepare('SELECT id, fields FROM draft')
      .all() as { id: string; fields: string }[]) {
      const { window_days, ...rest } = JSON.parse(fields)
      const windows = draftDayWindows(String(window_days ?? ''))
      update.run(JSON.stringify({ ...rest, windows }), id)
    }
  },
  '021-unshorten-expirations': db => {
    const row = db
      .prepare(
        `SELECT package, (SELECT MAX(seq) FROM package_version WHERE replaces = 1) AS lineage
         FROM package_version ORDER BY seq DESC LIMIT 1`,
      )
      .get() as { package: string; lineage: number | null } | undefined
    if (!row || row.lineage === null) return
    const pkg = JSON.parse(row.package) as Package
    const restored = new Map<
      string,
      { before: EquityCompensationIssuance; after: EquityCompensationIssuance }
    >()
    const shortened = shortenedExpirations(db, row.lineage)
    for (const { securityId, date, type, granted, windowed } of shortened) {
      const index = pkg.transactions.findIndex(
        tx => isIssuance(tx) && tx.security_id === securityId,
      )
      const current = pkg.transactions[index]
      if (
        !current ||
        !isIssuance(current) ||
        !isOption(current) ||
        current.expiration_date !== windowed
      ) {
        continue
      }
      const before = restored.get(securityId)?.before ?? current
      const after = { ...current, expiration_date: granted }
      const terminations = holderTerminations(
        pkg.transactions,
        after.stakeholder_id,
        after.date,
      )
      if (
        !terminations.some(t => t.date === date && t.type === type) ||
        knownLastDay(after, terminations) !== before.expiration_date
      ) {
        continue
      }
      pkg.transactions[index] = after
      restored.set(securityId, { before, after })
    }
    if (!restored.size) return
    const note =
      'Restored the expiration a termination shortened; the last day to exercise follows from the termination and the exercise windows'
    const seq = Number(
      db
        .prepare(
          'INSERT INTO package_version (package, note, replaces) VALUES (?, ?, 0)',
        )
        .run(JSON.stringify(pkg), note).lastInsertRowid,
    )
    const audit = db.prepare(
      `INSERT INTO audit_log (action, subject, label, reason, effective_date, note, changes, before, after, package_seq)
       VALUES ('security.modified', ?, ?, 'clerical', ?, ?, ?, ?, ?, ?)`,
    )
    for (const [id, { before, after }] of restored) {
      audit.run(
        id,
        before.custom_id,
        before.date,
        note,
        JSON.stringify([
          {
            key: 'expiration_date',
            label: 'Expires',
            before: before.expiration_date ?? '',
            after: after.expiration_date ?? '',
          },
        ]),
        JSON.stringify(before),
        JSON.stringify(after),
        seq,
      )
    }
  },
  '029-link-termination-batches': db => {
    const latest = db
      .prepare(
        `WITH head AS (
           SELECT package, (SELECT MAX(seq) FROM package_version WHERE replaces = 1) AS lineage
           FROM package_version ORDER BY seq DESC LIMIT 1
         )
         SELECT package, lineage FROM head
         WHERE EXISTS (SELECT 1 FROM termination WHERE lineage = head.lineage)`,
      )
      .get() as { package: string; lineage: number } | undefined
    if (!latest) return
    const lastReversal = new Map(
      db
        .prepare(
          `SELECT json_extract(removed.value, '$.id') AS id, MAX(a.package_seq) AS seq
           FROM audit_log a, json_each(a."before") removed
           WHERE a.action = 'security.reversed' AND a.package_seq >= ? AND removed.type = 'object'
           GROUP BY 1`,
        )
        .all(latest.lineage)
        .flatMap(({ id, seq }) =>
          typeof id === 'string' && typeof seq === 'number'
            ? [[id, seq] as const]
            : [],
        ),
    )
    const versions = db
      .prepare(
        `SELECT t.id, t.stakeholder_id, t.date, t.type, t.package_seq, p.package,
           (SELECT previous.package FROM package_version previous
            WHERE previous.seq >= t.lineage AND previous.seq < p.seq
            ORDER BY previous.seq DESC LIMIT 1) AS previous
         FROM termination t JOIN package_version p ON p.seq = t.package_seq
         WHERE t.lineage = ?`,
      )
      .iterate(latest.lineage) as unknown as Iterable<{
      id: number
      stakeholder_id: string
      date: string
      type: string
      package_seq: number
      package: string
      previous: string | null
    }>
    const pkg = JSON.parse(latest.package) as Package
    const current = new Map(pkg.transactions.map(tx => [tx.id, tx] as const))
    const eventIds = new Map<number, string>()
    let changed = false
    for (const version of versions) {
      if (version.previous === null) continue
      const before = JSON.parse(version.previous) as Package
      const after = JSON.parse(version.package) as Package
      const existing = new Set(before.transactions.map(tx => tx.id))
      const added = after.transactions.filter(tx => !existing.has(tx.id))
      const recorded = recordedTerminations(added, version.stakeholder_id).find(
        t => t.date === version.date && t.type === version.type,
      )
      if (!recorded) continue
      const status = current.get(recorded.id)
      if (status?.object_type !== 'CE_STAKEHOLDER_STATUS') continue
      const own = added.flatMap(tx => {
        if ((lastReversal.get(tx.id) ?? 0) > version.package_seq) return []
        const remaining = current.get(tx.id)
        return remaining && remaining !== status ? [remaining] : []
      })
      for (const tx of linkTerminationBatch([status, ...own])) {
        if (tx === current.get(tx.id)) continue
        current.set(tx.id, tx)
        changed = true
      }
      eventIds.set(version.id, status.id)
    }
    const update = db.prepare(
      'UPDATE termination SET event_id = ? WHERE id = ?',
    )
    for (const [id, eventId] of eventIds) update.run(eventId, id)
    if (!changed) return
    db.prepare(
      'INSERT INTO package_version (package, note, replaces) VALUES (?, ?, 0)',
    ).run(
      JSON.stringify({ ...pkg, transactions: [...current.values()] }),
      'Linked recorded terminations to their cancellations',
    )
  },
}

export function transact<T>(db: DatabaseSync, operation: () => T): T {
  db.exec('BEGIN')
  try {
    const result = operation()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** Opens the database in `dir` (`:memory:` for tests) and applies every migration it has not seen. */
export function openDatabase(dir: string): DatabaseSync {
  if (dir !== ':memory:') mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(
    dir === ':memory:' ? dir : join(dir, 'start-equity.db'),
  )
  // Off while migrating, so a migration can rebuild a table others reference.
  db.exec(
    'PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = OFF',
  )
  const applied = Number(
    (db.prepare('PRAGMA user_version').get() as { user_version: number })
      .user_version,
  )
  const all = [
    ...readdirSync(migrations)
      .filter(f => /^\d{3}-.+\.sql$/.test(f))
      .map(f => ({
        name: f,
        run: () => db.exec(readFileSync(join(migrations, f), 'utf8')),
      })),
    ...Object.entries(steps).map(([name, step]) => ({
      name,
      run: () => step(db),
    })),
  ].sort((a, b) => a.name.localeCompare(b.name))
  for (const { name, run } of all.slice(applied)) {
    transact(db, () => {
      run()
      if (db.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error(`${name} broke a foreign key`)
      }
      db.exec(`PRAGMA user_version = ${Number(name.slice(0, 3))}`)
    })
  }
  db.exec('PRAGMA foreign_keys = ON')
  return db
}
