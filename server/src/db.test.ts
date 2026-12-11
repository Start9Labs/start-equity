import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { snapshot, type Package } from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { signIn, userForToken } from './auth.ts'
import { openDatabase } from './db.ts'

/** A database in `dir` migrated only through `version`. */
const migratedThrough = (dir: string, version: number) => {
  const db = new DatabaseSync(join(dir, 'start-equity.db'))
  for (const file of ['001-initial.sql', '002-import.sql'].slice(0, version)) {
    db.exec(
      readFileSync(new URL(`../migrations/${file}`, import.meta.url), 'utf8'),
    )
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
