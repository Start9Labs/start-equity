import assert from 'node:assert/strict'
import { test } from 'node:test'
import { referenceCompany } from './fixture/reference-company.ts'
import { holderEquity } from './holder.ts'
import type { Package } from './package.ts'

const plannedTransfer: Package = {
  ...referenceCompany,
  stockPlans: referenceCompany.stockPlans.map(plan => ({
    ...plan,
    board_approval_date: '2023-01-01',
  })),
  transactions: referenceCompany.transactions.map(tx =>
    tx.object_type === 'TX_STOCK_ISSUANCE' && tx.security_id === 'sec-cs-1'
      ? { ...tx, stock_plan_id: 'plan-2023' }
      : tx,
  ),
}

test('holders see inherited plans and historical balances on incoming transfers', () => {
  const before = holderEquity(plannedTransfer, 'sh-ira', '2024-08-31')!
  assert.deepEqual(before.securities, [])
  assert.equal(before.holding.fullyDiluted, '0')

  const after = holderEquity(plannedTransfer, 'sh-ira', '2024-09-01')!
  const [stock] = after.securities
  assert.equal(after.securities.length, 1)
  assert.equal(stock?.id, 'sec-cs-4')
  assert.equal(stock?.stockPlanId, 'plan-2023')
  assert.equal(stock?.outstanding, '50000')
  assert.deepEqual(after.holding.stock, [['cls-common', '50000']])
})

test('holder history links only to their own certificates', () => {
  const view = holderEquity(plannedTransfer, 'sh-ada', '2024-09-01')!
  const original = view.securities.find(security => security.id === 'sec-cs-1')!
  assert.equal(original.transferred, '50000')
  const transfer = original.history.find(
    event => event.objectType === 'TX_STOCK_TRANSFER',
  )!
  assert.deepEqual(transfer.relatedIds, ['sec-cs-5'])
  assert.deepEqual(transfer.amount, { quantity: '50000' })
  const json = JSON.stringify(view)
  assert.ok(!json.includes('sec-cs-4'))
  assert.ok(!json.includes('$50,000.00 in cash'))
  assert.ok(!json.includes('ownership'))
  assert.ok(!json.includes('tax_ids'))
})

test('a holder keeps the schedule and exact quantities after a split', () => {
  const pkg: Package = {
    ...referenceCompany,
    transactions: [
      ...referenceCompany.transactions,
      {
        id: 'tx-split',
        object_type: 'TX_STOCK_CLASS_SPLIT',
        stock_class_id: 'cls-common',
        date: '2025-07-01',
        split_ratio: { numerator: '2', denominator: '1' },
      },
    ],
  }
  const [award] = holderEquity(pkg, 'sh-dev', '2025-07-01')!.securities
  assert.equal(award?.quantity, '240000')
  assert.equal(award?.schedule[0]?.quantity, '60000')
  assert.equal(holderEquity(pkg, 'sh-zed', '2025-07-01'), null)
})

test('a security names its vesting schedule and describes it', () => {
  const dev = holderEquity(referenceCompany, 'sh-dev', '2025-01-01')!
  assert.deepEqual(
    dev.securities.find(s => s.id === 'sec-opt-1')?.vestingSchedule,
    {
      name: '4 years, 1 year cliff',
      description:
        '1/4 (25%) after 12 months, then 3/4 (75%) in 36 equal monthly installments.',
    },
  )
})
