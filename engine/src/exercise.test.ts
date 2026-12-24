import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { agreementValues } from './agreement-fields.ts'
import { classSplit } from './events.ts'
import { exercisable, exercise } from './exercise.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { holderEquity } from './holder.ts'
import { snapshot, validateAppendedVesting, validateLedger } from './ledger.ts'
import { modifyIssuance } from './modify.ts'
import { isEquityCompensationExercise, type VestingTerms } from './ocf/index.ts'
import type { Package } from './package.ts'
import { terminate } from './termination.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { EngineError, issuanceOf, withTransactions } from './package.ts'
import {
  repurchase,
  transferStock,
  vestingAcceleration,
  vestingTrigger,
} from './record.ts'

const clerical = {
  reason: 'clerical',
  today: '2026-01-01',
  effective: '',
} as const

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

/** The reference company with sec-opt-1 (120,000, 4 years monthly after a 1-year cliff) early exercisable. */
const earlyExercisable: Package = {
  ...referenceCompany,
  transactions: referenceCompany.transactions.map(tx =>
    tx.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE' &&
    tx.security_id === 'sec-opt-1'
      ? { ...tx, early_exercisable: true }
      : tx,
  ),
}

describe('early exercise', () => {
  let n = 0
  const early = (pkg: Package, date: string, quantity: string) =>
    withTransactions(
      pkg,
      exercise(
        pkg,
        'sec-opt-1',
        { ...input, date, quantity, customId: `CS-${date}` },
        () => `early-${++n}`,
      ).transactions,
    )
  const stockOf = (pkg: Package, date: string) => {
    const tx = pkg.transactions.find(
      tx => tx.object_type === 'TX_STOCK_ISSUANCE' && tx.date === date,
    )
    return tx && 'security_id' in tx ? tx.security_id : ''
  }

  test('an early exercisable option offers its unvested shares too', () => {
    const available = exercisable(earlyExercisable, 'sec-opt-1', '2025-07-01')
    assert.ok('quantity' in available)
    assert.equal(available.quantity.toFixed(), '120000')
    assert.equal(available.vested.toFixed(), '60000')
    const plain = exercisable(referenceCompany, 'sec-opt-1', '2025-07-01')
    assert.ok('quantity' in plain)
    assert.equal(plain.quantity.toFixed(), '60000')
    const before = exercisable(earlyExercisable, 'sec-opt-1', '2024-01-01')
    assert.ok('quantity' in before)
    assert.equal(before.vested.toFixed(), '0')
  })

  test('the stock carries no schedule: the grant’s vesting decides what is unvested', () => {
    const pkg = early(earlyExercisable, '2025-07-01', '70000')
    validateLedger(pkg, '2027-12-31')
    assertValidOcf(pkg)
    const id = stockOf(pkg, '2025-07-01')
    const issued = pkg.transactions.find(
      tx => 'security_id' in tx && tx.security_id === id,
    )!
    assert.equal('vestings' in issued, false)
    const sept = snapshot(pkg, '2025-09-15')
    assert.equal(sept.securities.get(id)!.unvested.toFixed(), '5000')
    assert.equal(sept.securities.get(id)!.vested.toFixed(), '65000')
    const option = sept.securities.get('sec-opt-1')!
    assert.equal(option.outstanding.toFixed(), '50000')
    assert.equal(option.vested.toFixed(), '0')
    const dec1 = snapshot(pkg, '2025-12-01')
    assert.equal(dec1.securities.get(id)!.unvested.toFixed(), '0')
    assert.equal(dec1.securities.get('sec-opt-1')!.vested.toFixed(), '2500')
  })

  test('R-EARLY-2: linked stock names its grant’s fixed-date schedule', () => {
    const date = '2025-07-01'
    const fixedDates: Package = {
      ...earlyExercisable,
      transactions: earlyExercisable.transactions.map(tx =>
        tx.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE' &&
        tx.security_id === 'sec-opt-1'
          ? {
              ...tx,
              vestings: [{ date: '2027-07-01', amount: tx.quantity }],
            }
          : tx,
      ),
    }
    const pkg = early(fixedDates, date, '10000')
    const view = holderEquity(pkg, 'sh-dev', date)!
    const stock = view.securities.find(s => s.id === stockOf(pkg, date))!
    assert.equal(stock.unvested, '10000')
    assert.equal(stock.vestingSchedule?.name, 'Fixed dates')
    const issuance = issuanceOf(pkg, stock.id)!
    assert.equal(agreementValues(pkg, issuance).has('vesting_schedule'), false)
  })

  test('an acceleration of the grant vests the exercised shares first', () => {
    const exercised = early(earlyExercisable, '2025-07-01', '70000')
    const pkg = withTransactions(exercised, [
      vestingAcceleration(
        exercised,
        'sec-opt-1',
        { date: '2025-08-15', quantity: '1000', reason: 'Bonus' },
        () => 'accelerate',
      ),
    ])
    const id = stockOf(pkg, '2025-07-01')
    assert.equal(
      snapshot(pkg, '2025-08-15').securities.get(id)!.unvested.toFixed(),
      '6500',
    )
  })

  test('a backdated exercise cannot add restrictions to recorded stock', () => {
    const july = early(earlyExercisable, '2025-07-01', '70000')
    refuses(
      () => early(july, '2025-06-01', '5000'),
      /CS-2025-07-01 would have 15000 unvested shares on 2025-07-01, more than the 10000 its holder agreed to. To keep those terms, accelerate OPT-1 first/,
    )
    const accelerated = withTransactions(july, [
      vestingAcceleration(
        july,
        'sec-opt-1',
        { date: '2025-06-01', quantity: '5000', reason: 'Clerical error' },
        () => 'accelerate',
      ),
    ])
    const pkg = early(accelerated, '2025-06-01', '5000')
    validateLedger(pkg, '2027-12-31')
    const s = snapshot(pkg, '2025-07-01')
    assert.equal(
      s.securities.get(stockOf(pkg, '2025-06-01'))!.unvested.toFixed(),
      '0',
    )
    assert.equal(
      s.securities.get(stockOf(pkg, '2025-07-01'))!.unvested.toFixed(),
      '10000',
    )
  })

  test('a same-day split changes the units, not the agreed restriction', () => {
    const date = '2025-07-01'
    const pkg = early(earlyExercisable, date, '70000')
    const split = classSplit(
      pkg,
      'cls-common',
      { date, numerator: '2', denominator: '1' },
      () => 'split',
    )
    const next = withTransactions(pkg, [split])
    validateAppendedVesting(pkg, next, [split])
    assert.equal(
      snapshot(next, date)
        .securities.get(stockOf(pkg, date))!
        .unvested.toFixed(),
      '20000',
    )
  })

  test('a later vesting start cannot put more of the issued stock at risk', () => {
    const pkg = early(
      {
        ...earlyExercisable,
        transactions: earlyExercisable.transactions.filter(
          tx => tx.id !== 'tx-sec-opt-1-vesting-start',
        ),
      },
      '2025-07-01',
      '70000',
    )
    refuses(
      () =>
        vestingTrigger(
          pkg,
          'sec-opt-1',
          { conditionId: 'start', date: '2025-07-02' },
          ids(),
        ),
      /would have 70000 unvested shares on 2025-07-02, more than the 10000/,
    )
  })

  test('a grant’s vesting cannot be modified to restrict exercised stock further', () => {
    const monthly: Package = {
      ...earlyExercisable,
      transactions: earlyExercisable.transactions.map(tx =>
        tx.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE' &&
        tx.security_id === 'sec-opt-1'
          ? { ...tx, vesting_terms_id: 'vt-2y-monthly' }
          : tx,
      ),
    }
    const pkg = early(monthly, '2024-07-01', '70000')
    assert.equal(
      snapshot(pkg, '2024-07-01')
        .securities.get(stockOf(pkg, '2024-07-01'))!
        .unvested.toFixed(),
      '10000',
    )
    refuses(
      () =>
        modifyIssuance(
          pkg,
          'sec-opt-1',
          { vesting_terms_id: 'vt-4y-1y' },
          clerical,
        ),
      /CS-2024-07-01 would have 40000 unvested shares on 2024-07-01, more than the 10000 its holder agreed to/,
    )
  })

  test('early-exercised stock is accelerated through its grant, even once fully exercised', () => {
    const pkg = early(earlyExercisable, '2025-07-01', '120000')
    const id = stockOf(pkg, '2025-07-01')
    const input = { date: '2025-08-15', quantity: '1000', reason: 'Bonus' }
    refuses(
      () => vestingAcceleration(pkg, id, input, ids()),
      /CS-2025-07-01 vests with OPT-1: accelerate that grant/,
    )
    refuses(
      () =>
        validateLedger(
          withTransactions(pkg, [
            {
              id: 'stock-acceleration',
              object_type: 'TX_VESTING_ACCELERATION',
              security_id: id,
              date: input.date,
              quantity: input.quantity,
              reason_text: input.reason,
            },
          ]),
          input.date,
        ),
      /CS-2025-07-01 vests with OPT-1: accelerate that grant/,
    )
    refuses(
      () =>
        vestingAcceleration(
          pkg,
          'sec-opt-1',
          { ...input, quantity: '57501' },
          ids(),
        ),
      /Only 57500 is unvested/,
    )
    const next = withTransactions(pkg, [
      vestingAcceleration(pkg, 'sec-opt-1', input, () => 'accelerate'),
    ])
    assert.equal(
      snapshot(next, '2025-08-15').securities.get(id)!.unvested.toFixed(),
      '56500',
    )
  })

  test('termination stops a fully exercised grant’s vesting', () => {
    const pkg = early(earlyExercisable, '2025-07-01', '120000')
    const id = stockOf(pkg, '2025-07-01')
    const done = terminate(
      pkg,
      'sh-dev',
      { date: '2025-09-15', type: 'VOLUNTARY_OTHER', relationship: '' },
      '2026-01-01',
      ids(),
    )
    assert.deepEqual(
      done.effects.flatMap(e =>
        e.kind === 'repurchase' ? [[e.securityId, e.quantity]] : [],
      ),
      [[id, '55000']],
    )
    validateAppendedVesting(pkg, done.package, done.transactions)
    assertValidOcf(done.package)
    assert.equal(
      snapshot(done.package, '2026-07-01')
        .securities.get(id)!
        .unvested.toFixed(),
      '55000',
    )
  })

  const transfer = (pkg: Package, id: string, date: string, quantity: string) =>
    transferStock(
      pkg,
      id,
      {
        date,
        quantity,
        stakeholderId: 'sh-ira',
        price: '0.10',
        customId: 'CS-T',
        consideration: '',
      },
      () => `transfer-${++n}`,
    )

  test('another exercise cannot reuse the same resulting certificate', () => {
    const date = '2025-07-01'
    const pkg = early(earlyExercisable, date, '10000')
    const exercised = pkg.transactions.find(
      tx => tx.date === date && isEquityCompensationExercise(tx),
    )!
    refuses(
      () =>
        validateLedger(
          withTransactions(pkg, [{ ...exercised, id: 'duplicate-exercise' }]),
          date,
        ),
      /already resulted from/,
    )
  })

  test('a backdated termination cannot invalidate a transfer of early exercised stock', () => {
    const exercised = early(earlyExercisable, '2025-07-01', '120000')
    const moved = transfer(
      exercised,
      stockOf(exercised, '2025-07-01'),
      '2025-12-01',
      '70000',
    )
    const pkg = withTransactions(exercised, moved)
    refuses(
      () =>
        terminate(
          pkg,
          'sh-dev',
          { date: '2025-09-15', type: 'VOLUNTARY_OTHER', relationship: '' },
          '2026-01-01',
          ids(),
        ),
      /must stay with the stock/,
    )
  })

  test('a direct transfer cannot move a newer certificate’s restrictions onto an older one', () => {
    const first = early(earlyExercisable, '2025-07-01', '60000')
    const pkg = early(first, '2025-07-15', '10000')
    const newStock = stockOf(pkg, '2025-07-15')
    const transactions = transfer(pkg, newStock, '2025-12-01', '10000').map(
      tx => ({ ...tx, date: '2025-07-15' }),
    )
    refuses(
      () =>
        validateAppendedVesting(
          pkg,
          withTransactions(pkg, transactions),
          transactions,
        ),
      /must stay with the stock/,
    )
  })

  test('repurchasing vested stock does not clear restrictions on other stock', () => {
    const first = early(earlyExercisable, '2025-07-01', '60000')
    const pkg = early(first, '2025-07-15', '10000')
    const date = '2025-07-15'
    const next = withTransactions(
      pkg,
      repurchase(
        pkg,
        stockOf(pkg, '2025-07-01'),
        {
          date,
          quantity: '10000',
          price: { amount: '0.10', currency: 'USD' },
          consideration: '',
          returnToPool: false,
        },
        ids(),
      ),
    )
    assert.equal(
      snapshot(next, date)
        .securities.get(stockOf(pkg, date))!
        .unvested.toFixed(),
      '10000',
    )
  })

  test('directly recorded stock must match the number of options exercised', () => {
    const { transactions } = exercise(
      earlyExercisable,
      'sec-opt-1',
      { ...input, quantity: '70000' },
      ids(),
    )
    const miscounted = transactions.map(tx =>
      tx.object_type === 'TX_STOCK_ISSUANCE'
        ? { ...tx, quantity: '69999' }
        : tx,
    )
    refuses(
      () =>
        validateLedger(
          withTransactions(earlyExercisable, miscounted),
          input.date,
        ),
      /stock must match the option quantity/,
    )
  })

  test('turning off early exercise cannot erase issued stock restrictions', () => {
    const pkg = early(earlyExercisable, '2025-07-01', '70000')
    refuses(
      () =>
        modifyIssuance(pkg, 'sec-opt-1', { early_exercisable: 'no' }, clerical),
      /determines vesting for an early exercise/,
    )
  })

  test('a backdated exercise cannot invalidate a recorded transfer', () => {
    const july = early(earlyExercisable, '2025-07-01', '60000')
    const pkg = withTransactions(
      july,
      transfer(july, stockOf(july, '2025-07-01'), '2025-07-15', '60000'),
    )
    refuses(
      () => early(pkg, '2025-06-01', '2500'),
      /would have 2500 unvested shares on 2025-07-01/,
    )
  })

  test('unvested exercised shares stay with the stock until they vest or are repurchased', () => {
    const pkg = early(earlyExercisable, '2025-07-01', '70000')
    const id = stockOf(pkg, '2025-07-01')
    refuses(
      () => transfer(pkg, id, '2025-07-15', '70000'),
      /Only 60000 vested shares/,
    )
    const backdated = transfer(pkg, id, '2025-12-01', '70000').map(tx => ({
      ...tx,
      date: '2025-07-15',
    }))
    const invalid = withTransactions(pkg, backdated)
    refuses(
      () => validateAppendedVesting(pkg, invalid, backdated),
      /must stay with the stock/,
    )
    refuses(() => snapshot(invalid, '2025-07-15'), /must stay with the stock/)
    const done = terminate(
      pkg,
      'sh-dev',
      {
        date: '2025-09-15',
        type: 'VOLUNTARY_OTHER',
        relationship: 'EX_EMPLOYEE',
      },
      '2026-01-01',
      ids(),
    )
    assert.deepEqual(
      done.effects.flatMap(e =>
        e.kind === 'repurchase' ? [[e.securityId, e.quantity]] : [],
      ),
      [[id, '5000']],
    )
  })
})
