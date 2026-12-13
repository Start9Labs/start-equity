import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { classSplit } from './events.ts'
import { exercisable, exercise } from './exercise.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { snapshot, validateLedger } from './ledger.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { EngineError, withTransactions } from './package.ts'

const ids = () => {
  let n = 0
  return () => `new-${++n}`
}

const refuses = (run: () => unknown, message: RegExp) =>
  assert.throws(
    run,
    (e: unknown) => e instanceof EngineError && message.test(e.message),
  )

const input = {
  date: '2025-07-01',
  quantity: '10000',
  customId: 'CS-8',
  consideration: '$1,000.00 by wire',
}

describe('exercising options', () => {
  test('vested options become shares of their class from the plan', () => {
    const available = exercisable(referenceCompany, 'sec-opt-1', '2025-07-01')
    assert.ok('quantity' in available)
    assert.equal(available.quantity.toFixed(), '60000')
    assert.equal(available.terms.stockClassId, 'cls-common')
    const before = snapshot(referenceCompany, '2025-07-01')
    const pkg = withTransactions(
      referenceCompany,
      exercise(referenceCompany, 'sec-opt-1', input, ids()).transactions,
    )
    validateLedger(pkg, '2026-01-01')
    assertValidOcf(pkg)
    const after = snapshot(pkg, '2025-07-01')
    const option = after.securities.get('sec-opt-1')!
    assert.equal(option.outstanding.toFixed(), '110000')
    assert.equal(option.vested.toFixed(), '50000')
    const shares = after.securities.get('new-1')!
    assert.equal(shares.stockClassId, 'cls-common')
    assert.equal(shares.stockPlanId, 'plan-2023')
    assert.equal(shares.stakeholderId, 'sh-dev')
    assert.equal(shares.outstanding.toFixed(), '10000')
    const plan = after.stockPlans.get('plan-2023')!
    const was = before.stockPlans.get('plan-2023')!
    assert.equal(plan.awards.toFixed(), was.awards.minus(10000).toFixed())
    assert.equal(plan.issued.toFixed(), was.issued.plus(10000).toFixed())
    assert.equal(plan.available.toFixed(), was.available.toFixed())
  })

  test('only vested, unexpired options of an outstanding grant', () => {
    const exercising = (overrides: Partial<typeof input>, id = 'sec-opt-1') =>
      exercise(referenceCompany, id, { ...input, ...overrides }, ids())
    refuses(() => exercising({ quantity: '60001' }), /Only 60000 can be/)
    refuses(() => exercising({ quantity: '0.00000000001' }), /decimal places/)
    refuses(() => exercising({ date: '2024-01-01' }), /None of it is vested/)
    refuses(() => exercising({ date: '2033-07-02' }), /expired on 2033-07-01/)
    refuses(() => exercising({}, 'sec-cs-1'), /Only an option/)
    refuses(() => exercising({}, 'sec-opt-3'), /Nothing of it is outstanding/)
    refuses(() => exercising({ customId: 'CS-1' }), /CS-1 is already in use/)
  })

  test('a negative imported strike cannot be quoted or written as a purchase', () => {
    const pkg = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.map(tx =>
        tx.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE' &&
        tx.security_id === 'sec-opt-1'
          ? { ...tx, exercise_price: { amount: '-0.1', currency: 'USD' } }
          : tx,
      ),
    }
    assertValidOcf(pkg)
    assert.deepEqual(exercisable(pkg, 'sec-opt-1', input.date), {
      reason: 'Its exercise price is negative',
    })
    refuses(
      () => exercise(pkg, 'sec-opt-1', input, ids()),
      /exercise price is negative/,
    )
  })

  test('a split preserves the strike cost for the equivalent options', () => {
    const split = (numerator: string) =>
      withTransactions(referenceCompany, [
        classSplit(
          referenceCompany,
          'cls-common',
          { date: input.date, numerator, denominator: '1' },
          () => 'split',
        ),
      ])
    const doubled = split('2')
    const available = exercisable(doubled, 'sec-opt-1', input.date)
    assert.ok('quantity' in available)
    assert.equal(available.quantity.toFixed(), '120000')
    assert.equal(available.terms.price.amount, '0.05')
    const { transactions } = exercise(doubled, 'sec-opt-1', input, ids())
    assert.deepEqual(
      transactions.find(tx => tx.object_type === 'TX_STOCK_ISSUANCE')
        ?.share_price,
      { amount: '0.05', currency: 'USD' },
    )
    refuses(
      () => exercise(split('3'), 'sec-opt-1', input, ids()),
      /not an exact OCF amount/,
    )
  })

  test('a backdated exercise cannot consume shares a later exercise used', () => {
    const newId = ids()
    const later = exercise(
      referenceCompany,
      'sec-opt-1',
      { ...input, quantity: '60000' },
      newId,
    ).transactions
    const pkg = withTransactions(referenceCompany, later)
    refuses(
      () =>
        exercise(
          pkg,
          'sec-opt-1',
          { ...input, date: '2025-06-01', quantity: '1000', customId: 'CS-9' },
          newId,
        ),
      /Option exercises exceed vested shares on 2025-07-01/,
    )
  })
})
