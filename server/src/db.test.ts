import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import {
  draftFieldProblems,
  emptyDraft,
  isDraftValue,
  snapshot,
  type Package,
} from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { signIn, userForToken } from './auth.ts'
import { openDatabase } from './db.ts'

/** An empty database with the schema at the given version. */
const migratedThrough = (dir: string, version: number) => {
  const db = new DatabaseSync(join(dir, 'start-equity.db'))
  db.exec('PRAGMA foreign_keys = OFF')
  const migrations = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(migrations).sort()) {
    if (/^\d{3}-.+\.sql$/.test(file) && Number(file.slice(0, 3)) <= version) {
      db.exec(readFileSync(new URL(file, migrations), 'utf8'))
    }
  }
  db.exec(`PRAGMA user_version = ${version}`)
  return db
}

test('a cap table saved before returns were explicit keeps its pool', () => {
  const dir = mkdtempSync(join(tmpdir(), 'start-equity-'))
  const saved = {
    ...referenceCompany,
    transactions: referenceCompany.transactions.filter(
      t => t.object_type !== 'TX_STOCK_PLAN_RETURN_TO_POOL',
    ),
  }
  const before = migratedThrough(dir, 2)
  before
    .prepare('INSERT INTO package_version (package, note) VALUES (?, ?)')
    .run(JSON.stringify(saved), 'imported')
  before.close()

  const db = openDatabase(dir)
  const rows = db
    .prepare('SELECT package FROM package_version ORDER BY seq')
    .all() as { package: string }[]
  assert.equal(rows.length, 2)
  const latest = JSON.parse(rows[1]!.package) as Package
  const plan = snapshot(latest, '2025-06-30').stockPlans.get('plan-2023')!
  assert.equal(plan.available.toFixed(), '1271000')
  assert.deepEqual(latest.stockPlans, saved.stockPlans)
  db.close()
  assert.equal(
    openDatabase(dir)
      .prepare('SELECT count(*) AS n FROM package_version')
      .get()?.['n'],
    2,
  )
})

test('users, their sessions and what they saved survive the accounts migration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'start-equity-'))
  const before = migratedThrough(dir, 2)
  before.exec('PRAGMA user_version = 3')
  before
    .prepare(
      "INSERT INTO user (id, username, password_hash, role) VALUES (7, 'admin', ?, 'admin')",
    )
    .run('scrypt$16384$8$1$c2FsdA==$aGFzaA==')
  before
    .prepare(
      "INSERT INTO session (token_hash, user_id, expires_at) VALUES ('h', 7, '2999-01-01')",
    )
    .run()
  before
    .prepare(
      "INSERT INTO package_version (package, note, created_by) VALUES ('{}', 'saved', 7)",
    )
    .run()
  before.close()

  const db = openDatabase(dir)
  assert.deepEqual(
    {
      ...db
        .prepare('SELECT id, username, role, stakeholder_id FROM user')
        .get(),
    },
    { id: 7, username: 'admin', role: 'admin', stakeholder_id: null },
  )
  assert.equal(db.prepare('SELECT user_id FROM session').get()?.['user_id'], 7)
  assert.equal(
    db.prepare('SELECT created_by FROM package_version').get()?.['created_by'],
    7,
  )
  assert.equal(signIn(db, 'admin', 'wrong'), undefined)
  assert.equal(userForToken(db, 'nothing'), undefined)
  assert.throws(() =>
    db
      .prepare(
        "INSERT INTO user (username, role) VALUES ('h@example.com', 'holder')",
      )
      .run(),
  )
  db.exec('DELETE FROM user')
  assert.equal(db.prepare('SELECT count(*) AS n FROM session').get()?.['n'], 0)
})

test('upgrading stakeholder links keeps their lineage and never reuses account IDs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'start-equity-'))
  const before = migratedThrough(dir, 13)
  before.exec(`
    INSERT INTO package_version (seq, package, note, replaces) VALUES
      (1, '{}', 'imported', 1), (2, '{}', 'appended', 0),
      (3, '{}', 'replaced', 1), (4, '{}', 'appended', 0);
    INSERT INTO user (id, username, role, stakeholder_id, holder_package_seq) VALUES
      (7, 'old@example.com', 'holder', 'sh-dev', 2),
      (8, 'current@example.com', 'holder', 'sh-dev', 4);
    INSERT INTO user (id, username, role) VALUES (10, 'retired', 'viewer');
    DELETE FROM user WHERE id = 10;
  `)
  before.close()

  const db = openDatabase(dir)
  assert.deepEqual(
    db
      .prepare('SELECT stakeholder_lineage FROM user ORDER BY id')
      .all()
      .map(row => row['stakeholder_lineage']),
    [1, 3],
  )
  assert.throws(() =>
    db
      .prepare(
        "INSERT INTO user (username, role, stakeholder_id, stakeholder_lineage) VALUES ('duplicate', 'viewer', 'sh-dev', 3)",
      )
      .run(),
  )
  const { lastInsertRowid } = db
    .prepare("INSERT INTO user (username, role) VALUES ('new', 'viewer')")
    .run()
  assert.ok(Number(lastInsertRowid) > 10)
  db.close()
})

test('a recorded termination keeps its effective date and original lineage on upgrade', () => {
  const dir = mkdtempSync(join(tmpdir(), 'start-equity-'))
  const before = migratedThrough(dir, 7)
  before.exec(`
    INSERT INTO package_version (seq, package, note, replaces) VALUES
      (1, '{}', 'imported', 1), (2, '{}', 'terminated', 0), (3, '{}', 'replaced', 1);
    INSERT INTO audit_log (action, subject, note, package_seq) VALUES
      ('stakeholder.terminated', 'stakeholder:sh-dev',
       'Terminated Dev on 2025-07-01 (voluntary, for good reason)', 2);
  `)
  before.close()

  const db = openDatabase(dir)
  assert.deepEqual(
    {
      ...db
        .prepare(
          'SELECT stakeholder_id, lineage, date, type, package_seq FROM termination',
        )
        .get(),
    },
    {
      stakeholder_id: 'sh-dev',
      lineage: 1,
      date: '2025-07-01',
      type: 'VOLUNTARY_GOOD_CAUSE',
      package_seq: 2,
    },
  )
  db.close()
})

test('R-PLAN-9: a migrated grant draft stays issuable above the plan default’s window cap', () => {
  const dir = mkdtempSync(join(tmpdir(), 'start-equity-'))
  const before = migratedThrough(dir, 17)
  const { windows: _, ...draft } = {
    ...emptyDraft('equity_compensation', 'USD'),
    stakeholder_id: 'sh-dev',
    stock_plan_id: 'plan-2023',
    date: '2026-01-15',
    expiration_date: '2036-01-14',
    quantity: '1000',
    price: '0.10',
  }
  before.exec(`
    INSERT INTO package_version (seq, package, note, replaces) VALUES (1, '{}', 'imported', 1);
  `)
  before
    .prepare("INSERT INTO draft (id, fields, lineage) VALUES ('d1', ?, 1)")
    .run(JSON.stringify({ ...draft, window_days: '36526' }))
  before.close()

  const db = openDatabase(dir)
  const row = db.prepare('SELECT fields FROM draft').get() as { fields: string }
  const migrated: unknown = JSON.parse(row.fields)
  assert.deepEqual(migrated, {
    ...draft,
    windows: [
      { reason: 'VOLUNTARY_OTHER', period: '36526', period_type: 'DAYS' },
      { reason: 'INVOLUNTARY_OTHER', period: '36526', period_type: 'DAYS' },
      { reason: 'INVOLUNTARY_WITH_CAUSE', period: '0', period_type: 'DAYS' },
    ],
  })
  assert.ok(isDraftValue(migrated))
  assert.deepEqual(draftFieldProblems(referenceCompany, migrated), {})
  db.close()
})

test('upgrading drops an import in progress', () => {
  const dir = mkdtempSync(join(tmpdir(), 'start-equity-'))
  const before = migratedThrough(dir, 18)
  before.exec(`UPDATE import_draft SET draft = '{"step":2}', revision = 1`)
  before.close()

  const db = openDatabase(dir)
  assert.equal(
    db
      .prepare(
        "SELECT count(*) AS n FROM sqlite_schema WHERE name = 'import_draft'",
      )
      .get()?.['n'],
    0,
  )
  db.close()
})
