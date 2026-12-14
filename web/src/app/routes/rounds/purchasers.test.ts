import assert from 'node:assert/strict'
import { test } from 'node:test'
import { snapshot } from '@start-equity/engine'
import type { RoundConvertible } from '@start-equity/engine/round'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { purchaserRows } from './purchasers.ts'

const holder = (id: string) => id

test('an invalid round still exposes both recorded terms and unfinished convertible inputs', () => {
  const state = snapshot(referenceCompany, '2024-05-01')
  const added: RoundConvertible = { include: true, terms: 'NOTE' }
  const rows = purchaserRows([added], holder, { pkg: referenceCompany, state })
  const recorded = rows.find(row => row.edit?.securityId === 'sec-safe-1')
  assert.equal(recorded?.edit?.include, true)
  assert.deepEqual(recorded?.amount, { currency: 'USD', amount: '500000' })
  assert.equal(recorded?.shares, undefined)
  assert.strictEqual(rows.find(row => row.modelIndex === 0)?.edit, added)
})

test('an override remains removable when its security has already converted', () => {
  const state = snapshot(referenceCompany, '2024-06-01')
  const override = { securityId: 'sec-safe-1', include: false }
  const [row] = purchaserRows([override], holder, {
    pkg: referenceCompany,
    state,
  })
  assert.equal(row?.stale, true)
  assert.equal(row?.modelIndex, 0)
  assert.strictEqual(row?.edit, override)
})

test('prior models keep their saved inputs without resolving IDs against another ledger', () => {
  const recorded: RoundConvertible = {
    securityId: 'sec-safe-1',
    include: false,
    terms: 'NOTE',
    amount: '100000',
    cap: '800000',
    discount: '10',
  }
  const added: RoundConvertible = {
    name: 'Bridge',
    stakeholderId: 'sh-fern',
    include: true,
  }
  const [saved, bridge] = purchaserRows([recorded, added], () =>
    assert.fail('must not resolve historical IDs'),
  )
  assert.equal(saved?.name, 'sec-safe-1')
  assert.equal(saved?.terms, 'NOTE')
  assert.equal(saved?.left, true)
  assert.equal(saved?.price, undefined)
  assert.strictEqual(saved?.edit, recorded)
  assert.equal(bridge?.holder, 'sh-fern')
  assert.strictEqual(bridge?.edit, added)
})
