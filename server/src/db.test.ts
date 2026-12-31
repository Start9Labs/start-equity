import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import {
  cancellation,
  draftFieldProblems,
  emptyDraft,
  exercisable,
  isAwardCancellation,
  isDraftValue,
  isIssuance,
  isOption,
  issuanceOf,
  knownLastDay,
  reverseRemoval,
  reverseTermination,
  snapshot,
  terminate,
  withTransactions,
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

test('R-TERM-4: upgrading restores only expirations a logged termination shortened, once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'start-equity-'))
  const before = migratedThrough(dir, 19)
  let n = 0
  const depart = (
    pkg: Package,
    date: string,
    type: 'VOLUNTARY_OTHER' | 'INVOLUNTARY_WITH_CAUSE',
  ) =>
    terminate(
      pkg,
      'sh-dev',
      { date, type, relationship: '' },
      '2026-01-01',
      () => `t-${++n}`,
    ).package
  const withExpiration = (
    pkg: Package,
    id: string,
    expiration_date: string,
  ) => ({
    ...pkg,
    transactions: pkg.transactions.map(tx =>
      isIssuance(tx) && tx.security_id === id ? { ...tx, expiration_date } : tx,
    ),
  })
  const granted = issuanceOf(referenceCompany, 'sec-opt-1')!
  const legacy = withExpiration(referenceCompany, 'sec-opt-2', '2025-06-29')
  const first = withExpiration(
    depart(legacy, '2025-07-01', 'VOLUNTARY_OTHER'),
    'sec-opt-1',
    '2025-09-29',
  )
  const second = withExpiration(
    depart(first, '2025-08-01', 'INVOLUNTARY_WITH_CAUSE'),
    'sec-opt-1',
    '2025-08-01',
  )
  const version = before.prepare(
    'INSERT INTO package_version (seq, package, note, replaces) VALUES (?, ?, ?, ?)',
  )
  version.run(1, JSON.stringify(referenceCompany), 'imported', 1)
  version.run(2, JSON.stringify(legacy), 'terminated before status events', 0)
  version.run(3, JSON.stringify(first), 'terminated', 0)
  version.run(4, JSON.stringify(second), 'terminated again', 0)
  before.exec(`
    INSERT INTO termination (stakeholder_id, lineage, date, type, package_seq) VALUES
      ('sh-eve', 1, '2025-03-31', 'VOLUNTARY_OTHER', 2),
      ('sh-dev', 1, '2025-07-01', 'VOLUNTARY_OTHER', 3),
      ('sh-dev', 1, '2025-08-01', 'INVOLUNTARY_WITH_CAUSE', 4);
  `)
  const log = before.prepare(
    `INSERT INTO audit_log (action, subject, label, changes, before, after, package_seq)
     VALUES ('security.modified', ?, ?, ?, ?, ?, ?)`,
  )
  const window = (
    id: string,
    from: string | null,
    to: string,
    seq: number,
    changes?: unknown,
  ) => {
    const issuance = issuanceOf(referenceCompany, id)!
    log.run(
      id,
      issuance.custom_id,
      JSON.stringify(
        changes ?? [
          {
            key: 'expiration_date',
            label: 'Expires',
            before: from ?? '',
            after: to,
          },
        ],
      ),
      JSON.stringify({ ...issuance, expiration_date: from }),
      JSON.stringify({ ...issuance, expiration_date: to }),
      seq,
    )
  }
  window('sec-opt-2', '2033-10-01', '2025-06-29', 2)
  window('sec-opt-1', granted.expiration_date, '2025-09-29', 3)
  window('sec-opt-1', '2025-09-29', '2025-08-01', 4)
  window('sec-opt-3', '2035-03-31', '2025-06-29', 3, [{ key: 'quantity' }])
  before.close()

  const db = openDatabase(dir)
  const latest = () =>
    db
      .prepare(
        'SELECT seq, package, replaces FROM package_version ORDER BY seq DESC LIMIT 1',
      )
      .get() as { seq: number; package: string; replaces: number }
  const upgraded = latest()
  assert.equal(upgraded.seq, 5)
  assert.equal(upgraded.replaces, 0)
  const pkg = JSON.parse(upgraded.package) as Package
  const option = issuanceOf(pkg, 'sec-opt-1')
  assert.ok(option && isOption(option))
  assert.equal(option.expiration_date, '2033-07-01')
  assert.equal(
    knownLastDay(
      option,
      snapshot(pkg, '2026-01-01').securities.get('sec-opt-1')!.terminations,
    ),
    '2025-08-01',
    'the last day to exercise is the one the terminations set',
  )
  assert.deepEqual(
    issuanceOf(pkg, 'sec-opt-2'),
    issuanceOf(second, 'sec-opt-2'),
    'a termination without a status event still relies on its stored deadline',
  )
  assert.deepEqual(
    issuanceOf(pkg, 'sec-opt-3'),
    issuanceOf(second, 'sec-opt-3'),
  )
  const entries = () =>
    db
      .prepare(
        "SELECT subject, reason, effective_date, changes FROM audit_log WHERE package_seq >= 5 AND action = 'security.modified'",
      )
      .all()
      .map(row => ({ ...row, changes: JSON.parse(String(row['changes'])) }))
  assert.deepEqual(entries(), [
    {
      subject: 'sec-opt-1',
      reason: 'clerical',
      effective_date: '2023-07-01',
      changes: [
        {
          key: 'expiration_date',
          label: 'Expires',
          before: '2025-08-01',
          after: '2033-07-01',
        },
      ],
    },
  ])
  db.close()

  const rerun = mkdtempSync(join(tmpdir(), 'start-equity-'))
  const rewound = migratedThrough(rerun, 20)
  rewound
    .prepare('ATTACH DATABASE ? AS upgraded')
    .run(join(dir, 'start-equity.db'))
  for (const table of ['package_version', 'audit_log']) {
    rewound.exec(`INSERT INTO main.${table} SELECT * FROM upgraded.${table}`)
  }
  rewound.exec(`
    INSERT INTO main.termination
    SELECT id, stakeholder_id, lineage, date, type, package_seq, recorded_by, recorded_at
    FROM upgraded.termination;
  `)
  rewound.close()

  const again = openDatabase(rerun)
  assert.equal(
    (
      again.prepare('SELECT max(seq) AS seq FROM package_version').get() as {
        seq: number
      }
    ).seq,
    5,
    'a second run finds nothing left to restore',
  )
  assert.equal(
    again
      .prepare('SELECT count(*) AS n FROM audit_log WHERE package_seq >= 5')
      .get()?.['n'],
    1,
  )
  again.close()
})

test('R-TERM-4: upgrading leaves a legacy termination without a status event shortened and closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'start-equity-'))
  const before = migratedThrough(dir, 19)
  let n = 0
  const departed = terminate(
    referenceCompany,
    'sh-dev',
    { date: '2025-07-01', type: 'VOLUNTARY_OTHER', relationship: '' },
    '2026-01-01',
    () => `legacy-${++n}`,
  ).package
  const granted = issuanceOf(referenceCompany, 'sec-opt-1')!
  const shortened = { ...granted, expiration_date: '2025-09-29' }
  const legacy = {
    ...departed,
    transactions: departed.transactions
      .filter(tx => tx.object_type !== 'CE_STAKEHOLDER_STATUS')
      .map(tx => (tx.id === granted.id ? shortened : tx)),
  }
  const version = before.prepare(
    'INSERT INTO package_version (seq, package, note, replaces) VALUES (?, ?, ?, ?)',
  )
  version.run(1, JSON.stringify(referenceCompany), 'imported', 1)
  version.run(2, JSON.stringify(legacy), 'terminated before status events', 0)
  before.exec(`
    INSERT INTO termination (stakeholder_id, lineage, date, type, package_seq)
      VALUES ('sh-dev', 1, '2025-07-01', 'VOLUNTARY_OTHER', 2);
  `)
  before
    .prepare(
      `INSERT INTO audit_log (action, subject, label, changes, before, after, package_seq)
       VALUES ('security.modified', 'sec-opt-1', 'OPT-1', ?, ?, ?, 2)`,
    )
    .run(
      JSON.stringify([
        {
          key: 'expiration_date',
          label: 'Expires',
          before: '2033-07-01',
          after: '2025-09-29',
        },
      ]),
      JSON.stringify(granted),
      JSON.stringify(shortened),
    )
  before.close()

  const db = openDatabase(dir)
  const latest = db
    .prepare(
      'SELECT seq, package FROM package_version ORDER BY seq DESC LIMIT 1',
    )
    .get() as { seq: number; package: string }
  assert.equal(latest.seq, 2, 'nothing is restored')
  const pkg = JSON.parse(latest.package) as Package
  const option = issuanceOf(pkg, 'sec-opt-1')
  assert.ok(option && isOption(option))
  assert.equal(option.expiration_date, '2025-09-29')
  const state = snapshot(pkg, '2026-01-01').securities.get('sec-opt-1')!
  assert.equal(state.outstanding.toFixed(), '60000')
  assert.equal(state.vested.toFixed(), '60000')
  assert.deepEqual(exercisable(pkg, 'sec-opt-1', '2026-01-01'), {
    reason: 'It expired on 2025-09-29',
  })
  db.close()
})

function terminationBeforeLinkMigration() {
  const dir = mkdtempSync(join(tmpdir(), 'start-equity-'))
  const before = migratedThrough(dir, 27)
  const date = '2025-07-01'
  const stakeholder = 'sh-dev'
  let n = 0
  const done = terminate(
    referenceCompany,
    stakeholder,
    { date, type: 'VOLUNTARY_OTHER', relationship: '' },
    '2026-01-01',
    () => `saved-${++n}`,
  )
  const [status] = done.transactions
  const unlinked = withTransactions(
    referenceCompany,
    done.transactions.map(tx => {
      const copy = { ...tx }
      delete copy.comments
      return copy
    }),
  )
  const version = before.prepare(
    'INSERT INTO package_version (seq, package, note, replaces) VALUES (?, ?, ?, ?)',
  )
  version.run(1, JSON.stringify(referenceCompany), 'Imported', 1)
  version.run(2, JSON.stringify(unlinked), 'Terminated', 0)
  before
    .prepare(
      'INSERT INTO termination (stakeholder_id, lineage, date, type, package_seq) VALUES (?, 1, ?, ?, 2)',
    )
    .run(stakeholder, date, 'VOLUNTARY_OTHER')
  return { dir, before, version, date, stakeholder, status, unlinked }
}

test('R-TERM-8: upgrading links only the cancellations in the termination version', () => {
  const { dir, before, version, date, stakeholder, status, unlinked } =
    terminationBeforeLinkMigration()
  const independent = cancellation(
    unlinked,
    'sec-opt-1',
    {
      date,
      quantity: '1',
      reason: 'Unvested at termination (voluntary)',
      returnToPool: true,
    },
    () => 'later-cancellation',
  )
  version.run(
    3,
    JSON.stringify(withTransactions(unlinked, independent)),
    'Cancelled one more option',
    0,
  )
  before.close()

  const db = openDatabase(dir)
  assert.equal(
    db.prepare('SELECT event_id FROM termination').get()?.['event_id'],
    status.id,
  )
  const latest = db
    .prepare('SELECT package FROM package_version ORDER BY seq DESC LIMIT 1')
    .get() as { package: string }
  db.close()
  const pkg = JSON.parse(latest.package) as Package
  assert.throws(
    () => reverseTermination(pkg, stakeholder, status.id),
    /Reverse the cancellation of OPT-1 on 2025-07-01 first/,
  )
  const { package: onlyTermination } = reverseRemoval(pkg, independent[0]!.id)
  assert.deepEqual(
    reverseTermination(onlyTermination, stakeholder, status.id).package,
    referenceCompany,
  )
})

test('R-TERM-8: upgrading does not relink a reversed cancellation whose ID was reused', () => {
  const { dir, before, version, date, stakeholder, status, unlinked } =
    terminationBeforeLinkMigration()
  const original = unlinked.transactions.find(
    tx => isAwardCancellation(tx) && tx.security_id === 'sec-opt-1',
  )!
  const reversed = reverseRemoval(unlinked, original.id)
  version.run(3, JSON.stringify(reversed.package), 'Reversed cancellation', 0)
  before
    .prepare(
      `INSERT INTO audit_log (action, subject, "before", package_seq)
       VALUES ('security.reversed', 'sec-opt-1', ?, 3)`,
    )
    .run(JSON.stringify(reversed.removed))
  const independent = cancellation(
    reversed.package,
    'sec-opt-1',
    {
      date,
      quantity: '60001',
      reason: 'Separate cancellation',
      returnToPool: true,
    },
    () => original.id,
  )
  version.run(
    4,
    JSON.stringify(withTransactions(reversed.package, independent)),
    'Recorded a separate cancellation',
    0,
  )
  before.close()

  const db = openDatabase(dir)
  const latest = db
    .prepare('SELECT package FROM package_version ORDER BY seq DESC LIMIT 1')
    .get() as { package: string }
  db.close()
  const pkg = JSON.parse(latest.package) as Package
  assert.throws(
    () => reverseTermination(pkg, stakeholder, status.id),
    /Reverse the cancellation of OPT-1 on 2025-07-01 first/,
  )
})
