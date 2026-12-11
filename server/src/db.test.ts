import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { snapshot, type Package } from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { openDatabase } from './db.ts'

test('a cap table saved before returns were explicit keeps its pool', () => {
  const dir = mkdtempSync(join(tmpdir(), 'start-equity-'))
  const saved = {
    ...referenceCompany,
    transactions: referenceCompany.transactions.filter(
      t => t.object_type !== 'TX_STOCK_PLAN_RETURN_TO_POOL',
    ),
  }
  const before = openDatabase(dir)
  before
    .prepare('INSERT INTO package_version (package, note) VALUES (?, ?)')
    .run(JSON.stringify(saved), 'imported')
  before.exec('PRAGMA user_version = 2')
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
