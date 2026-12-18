import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  classAuthorization,
  classConversionRatio,
  EVENT_NUMBERS,
  eventHistory,
  issuerAuthorization,
  classSplit,
  poolAdjustment,
  poolReturn,
  retiredShares,
  type EventSubject,
} from './events.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { snapshot, validateLedger } from './ledger.ts'
import type { Transaction } from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { EngineError, type Package } from './package.ts'
import {
  cancellation,
  conversionTarget,
  convertibleConversion,
  stockConversion,
  transferStock,
} from './record.ts'

const ids = () => {
  let n = 0
  return () => `new-${++n}`
}

const withTransactions = (...transactions: Transaction[]): Package => ({
  ...referenceCompany,
  transactions: [...referenceCompany.transactions, ...transactions],
})

const refuses = (run: () => unknown, message: RegExp) =>
  assert.throws(
    run,
    (e: unknown) => e instanceof EngineError && message.test(e.message),
  )

const valid = (pkg: Package) => {
  validateLedger(pkg, '2026-01-01')
  assertValidOcf(pkg)
  return pkg
}

const approvals = { boardApproval: '', stockholderApproval: '' }

test('event fields refuse invalid values by their own labels', () => {
  assert.equal(
    EVENT_NUMBERS.split.numerator.problem(''),
    'Shares after is required',
  )
  assert.equal(EVENT_NUMBERS.split.numerator.problem('1.5'), undefined)
  assert.equal(
    EVENT_NUMBERS.split.denominator.problem('0'),
    'Shares before must be a positive number',
  )
  assert.equal(
    EVENT_NUMBERS.ratio.numerator.problem('many'),
    'Converts into must be a positive number',
  )
  assert.equal(
    EVENT_NUMBERS.reserved.shares.problem('1.5'),
    'Reserved shares must be a whole number',
  )
  assert.equal(EVENT_NUMBERS.return.shares.problem('1.5'), undefined)
})

describe('stock class events', () => {
  test('a split scales the class, its plan and every security in it', () => {
    const pkg = valid(
      withTransactions(
        classSplit(
          referenceCompany,
          'cls-common',
          { date: '2025-07-01', numerator: '2', denominator: '1' },
          ids(),
        ),
      ),
    )
    const after = snapshot(pkg, '2025-07-01')
    assert.equal(
      after.securities.get('sec-cs-2')!.outstanding.toFixed(),
      '8000000',
    )
    assert.equal(
      after.stockPlans.get('plan-2023')!.reserved.toFixed(),
      '3000000',
    )
    assert.equal(
      String(after.stockClasses.get('cls-common')!.authorized),
      '20000000',
    )
  })

  test('an exact 1-for-3 split stays whole', () => {
    const date = '2025-07-01'
    const split = classSplit(
      referenceCompany,
      'cls-seed',
      { date, numerator: '1', denominator: '3' },
      ids(),
    )
    const after = snapshot(valid(withTransactions(split)), date)
    assert.equal(
      after.securities.get('sec-ps-1')!.outstanding.toFixed(),
      '500000',
    )
    assert.equal(
      String(after.stockClasses.get('cls-seed')!.authorized),
      '500000',
    )
  })

  test('a split cannot change a plan approved after it', () => {
    const date = '2025-07-01'
    const pkg: Package = {
      ...referenceCompany,
      stockPlans: [
        ...referenceCompany.stockPlans,
        {
          ...referenceCompany.stockPlans[0]!,
          id: 'later-plan',
          board_approval_date: '2026-02-01',
          initial_shares_reserved: '600000',
        },
      ],
    }
    const split = classSplit(
      pkg,
      'cls-common',
      { date, numerator: '2', denominator: '1' },
      ids(),
    )
    const next = valid({ ...pkg, transactions: [...pkg.transactions, split] })
    assert.equal(snapshot(next, date).stockPlans.has('later-plan'), false)
    assert.equal(
      snapshot(next, '2026-02-01')
        .stockPlans.get('later-plan')!
        .reserved.toFixed(),
      '600000',
    )
  })

  test('a split must change the count and leave no fractions', () => {
    const split = (
      numerator: string,
      denominator: string,
      date = '2025-07-01',
    ) =>
      classSplit(
        referenceCompany,
        'cls-common',
        { date, numerator, denominator },
        ids(),
      )
    refuses(() => split('1', '1'), /changes the number of shares/)
    refuses(() => split('1', '3'), /a fraction of a share on .*CS-4/)
    refuses(() => split('0', '1'), /positive number/)
    refuses(
      () => split('2', '1', '2024-01-01'),
      /transactions up to 2025-06-15/,
    )
    refuses(
      () =>
        classSplit(
          referenceCompany,
          'cls-seed',
          { date: '2024-01-01', numerator: '2', denominator: '1' },
          ids(),
        ),
      /approved on 2024-06-01/,
    )
  })

  test('authorized shares never go below what is outstanding', () => {
    const authorize = (shares: string) =>
      classAuthorization(
        referenceCompany,
        'cls-seed',
        {
          date: '2025-07-01',
          shares,
          ...approvals,
          boardApproval: '2025-06-30',
        },
        ids(),
      )
    refuses(() => authorize('1000000'), /1500000 are outstanding/)
    const tx = authorize('2000000')
    assert.equal(
      'board_approval_date' in tx && tx.board_approval_date,
      '2025-06-30',
    )
    const after = snapshot(valid(withTransactions(tx)), '2025-07-01')
    assert.equal(
      String(after.stockClasses.get('cls-seed')!.authorized),
      '2000000',
    )
  })

  test('the company’s authorized shares never go below what is outstanding', () => {
    const authorize = (shares: string) =>
      issuerAuthorization(
        referenceCompany,
        { date: '2025-07-01', shares, ...approvals },
        ids(),
      )
    refuses(() => authorize('1000000'), /shares outstanding on 2025-07-01/)
    const tx = authorize('20000000')
    const after = snapshot(valid(withTransactions(tx)), '2025-07-01')
    assert.equal(String(after.issuerAuthorized), '20000000')
    assert.equal(
      String(snapshot(referenceCompany, '2025-07-01').issuerAuthorized),
      referenceCompany.issuer.initial_shares_authorized,
    )
  })

  test('a conversion ratio replaces the single ratio right', () => {
    const tx = classConversionRatio(
      referenceCompany,
      'cls-seed-1',
      { date: '2025-07-01', numerator: '2', denominator: '1' },
      ids(),
    )
    const after = snapshot(valid(withTransactions(tx)), '2025-07-01')
    assert.equal(
      after.stockClasses.get('cls-seed-1')!.asConverted.toFixed(),
      '2000000',
    )
    refuses(
      () =>
        classConversionRatio(
          referenceCompany,
          'cls-common',
          { date: '2025-07-01', numerator: '2', denominator: '1' },
          ids(),
        ),
      /no single ratio conversion right/,
    )
  })
})

describe('plan events', () => {
  test('a backdated reserve cannot undercut a later grant already on the ledger', () => {
    refuses(
      () =>
        poolAdjustment(
          referenceCompany,
          'plan-2023',
          { date: '2023-03-15', shares: '50000', ...approvals },
          ids(),
        ),
      /100000 are granted, issued or retired on 2023-04-01/,
    )
  })

  test('a pool adjustment sets the reserve, never below what is used', () => {
    const before = snapshot(referenceCompany, '2025-07-01').stockPlans.get(
      'plan-2023',
    )!
    const used = before.reserved.minus(before.available).toFixed()
    refuses(
      () =>
        poolAdjustment(
          referenceCompany,
          'plan-2023',
          { date: '2025-07-01', shares: '1', ...approvals },
          ids(),
        ),
      new RegExp(`${used} are granted, issued or retired`),
    )
    const tx = poolAdjustment(
      referenceCompany,
      'plan-2023',
      { date: '2025-07-01', shares: '2000000', ...approvals },
      ids(),
    )
    const after = snapshot(valid(withTransactions(tx)), '2025-07-01')
    assert.equal(
      after.stockPlans.get('plan-2023')!.available.toFixed(),
      before.available.plus(500000).toFixed(),
    )
  })

  test('retired shares return to the pool later', () => {
    const retired = withTransactions(
      ...cancellation(
        referenceCompany,
        'sec-opt-1',
        {
          date: '2025-07-01',
          quantity: '60000',
          reason: 'Left',
          returnToPool: false,
        },
        ids(),
      ),
    )
    assert.deepEqual(
      retiredShares(snapshot(retired, '2025-08-01'), 'plan-2023'),
      [{ securityId: 'sec-opt-1', customId: 'OPT-1', shares: '60000' }],
    )
    const back = (quantity: string) =>
      poolReturn(
        retired,
        'plan-2023',
        { date: '2025-08-01', securityId: 'sec-opt-1', quantity },
        () => 'return',
      )
    refuses(() => back('60001'), /Only 60000 of OPT-1 are retired/)
    const pkg = valid({
      ...retired,
      transactions: [...retired.transactions, back('60000')],
    })
    assert.deepEqual(
      retiredShares(snapshot(pkg, '2025-08-01'), 'plan-2023'),
      [],
    )
  })
})

test('a class, plan or the company lists its own events through the date, oldest first', () => {
  const next = ids()
  const authorized = classAuthorization(
    referenceCompany,
    'cls-seed',
    { date: '2025-07-01', shares: '2000000', ...approvals },
    next,
  )
  const ratio = classConversionRatio(
    referenceCompany,
    'cls-seed-1',
    { date: '2025-05-01', numerator: '2', denominator: '1' },
    next,
  )
  const reserve = poolAdjustment(
    referenceCompany,
    'plan-2023',
    { date: '2025-06-01', shares: '2000000', ...approvals },
    next,
  )
  const company = issuerAuthorization(
    referenceCompany,
    { date: '2025-06-15', shares: '20000000', ...approvals },
    next,
  )
  const pkg = withTransactions(authorized, ratio, reserve, company)
  const history = (subject: EventSubject, asOf = '2026-01-01') =>
    eventHistory(pkg, subject, asOf).map(tx => tx.id)
  assert.deepEqual(history({ kind: 'stockClass', stockClassId: 'cls-seed' }), [
    authorized.id,
  ])
  assert.deepEqual(
    history({ kind: 'stockClass', stockClassId: 'cls-seed-1' }),
    [ratio.id],
  )
  assert.deepEqual(history({ kind: 'plan', planId: 'plan-2023' }), [
    'tx-sec-cs-3-return',
    'tx-sec-opt-2-return',
    reserve.id,
  ])
  assert.deepEqual(
    history({ kind: 'plan', planId: 'plan-2023' }, '2025-02-28'),
    ['tx-sec-cs-3-return'],
  )
  assert.deepEqual(history({ kind: 'issuer' }), [company.id])
  assert.deepEqual(history({ kind: 'issuer' }, '2025-06-14'), [])
})

describe('conversions', () => {
  test('preferred converts into common at the class ratio', () => {
    assert.deepEqual(
      conversionTarget(
        referenceCompany,
        'sec-cs-2',
        snapshot(referenceCompany, '2025-07-01'),
      ),
      undefined,
    )
    const input = {
      date: '2025-07-01',
      quantity: '500000',
      price: '1.00',
      customId: 'CS-8',
    }
    const added = stockConversion(referenceCompany, 'sec-ps-1', input, ids())
    const after = snapshot(valid(withTransactions(...added)), '2025-07-01')
    assert.equal(
      after.securities.get('sec-ps-1')!.outstanding.toFixed(),
      '1000000',
    )
    assert.equal(after.securities.get('new-1')!.stockClassId, 'cls-common')
    assert.equal(after.securities.get('new-1')!.outstanding.toFixed(), '500000')
    refuses(
      () => stockConversion(referenceCompany, 'sec-cs-2', input, ids()),
      /does not convert/,
    )
    refuses(
      () =>
        stockConversion(
          referenceCompany,
          'sec-ps-1',
          { ...input, customId: 'CS-1' },
          ids(),
        ),
      /CS-1 is already in use/,
    )
  })

  test('conversions use the exact effective ratio', () => {
    const date = '2025-07-01'
    const newId = ids()
    const ratio = classConversionRatio(
      referenceCompany,
      'cls-seed',
      { date, numerator: '1', denominator: '3' },
      newId,
    )
    const pkg = withTransactions(ratio)
    const [issued] = stockConversion(
      pkg,
      'sec-ps-1',
      { date, quantity: '300', price: '1', customId: 'CS-8' },
      newId,
    )
    assert.equal(issued.quantity, '100')
  })

  test('a conversion spends vested shares, including when backdated before a transfer', () => {
    const date = '2025-07-01'
    const pkg: Package = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.map(tx =>
        tx.object_type === 'TX_STOCK_ISSUANCE' && tx.security_id === 'sec-ps-1'
          ? {
              ...tx,
              vestings: [
                { date, amount: '750000' },
                { date: '2025-09-01', amount: '750000' },
              ],
            }
          : tx,
      ),
    }
    const newId = ids()
    const input = { date, quantity: '750000', price: '1', customId: 'CS-8' }
    const added = stockConversion(pkg, 'sec-ps-1', input, newId)
    const converted = valid({
      ...pkg,
      transactions: [...pkg.transactions, ...added],
    })
    const remaining = snapshot(converted, date).securities.get('sec-ps-1')!
    assert.equal(remaining.vested.toFixed(), '0')
    assert.equal(remaining.unvested.toFixed(), '750000')
    refuses(
      () =>
        stockConversion(
          converted,
          'sec-ps-1',
          { ...input, customId: 'CS-9' },
          newId,
        ),
      /Only 0 vested shares/,
    )

    const later = transferStock(
      pkg,
      'sec-ps-1',
      {
        ...input,
        date: '2025-08-01',
        customId: 'PS-8',
        stakeholderId: 'sh-ada',
        consideration: '',
      },
      newId,
    )
    const withTransfer = {
      ...pkg,
      transactions: [...pkg.transactions, ...later],
    }
    refuses(
      () => stockConversion(withTransfer, 'sec-ps-1', input, newId),
      /Stock transactions exceed vested shares on 2025-08-01/,
    )
  })

  test('a SAFE converts in full into the shares its financing set', () => {
    const unconverted: Package = {
      ...referenceCompany,
      financings: referenceCompany.financings.map(f => ({
        ...f,
        issuance_ids: f.issuance_ids.filter(id => id !== 'tx-sec-ps2-1') as [
          string,
          ...string[],
        ],
      })),
      transactions: referenceCompany.transactions.flatMap<Transaction>(tx => {
        if (tx.id === 'tx-sec-safe-2-conversion' || tx.id === 'tx-sec-ps2-1')
          return []
        if (
          tx.object_type !== 'TX_CONVERTIBLE_ISSUANCE' ||
          tx.security_id !== 'sec-safe-2'
        )
          return [tx]
        const [trigger] = tx.conversion_triggers
        return [
          {
            ...tx,
            investment_amount: { ...tx.investment_amount, currency: 'EUR' },
            conversion_triggers: [
              {
                ...trigger,
                conversion_right: {
                  ...trigger.conversion_right,
                  converts_to_future_round: false,
                  converts_to_stock_class_id: 'cls-seed-2',
                },
              },
            ],
          },
        ]
      }),
    }
    const input = {
      date: '2024-06-01',
      triggerId: 'sec-safe-2-equity-financing',
      stockClassId: 'cls-seed-2',
      shares: '312500',
      price: '0.80',
      customId: 'PS2-1',
      reason: 'Converted in the Series Seed',
    }
    const added = convertibleConversion(unconverted, 'sec-safe-2', input, ids())
    const pkg = valid({
      ...unconverted,
      transactions: [...unconverted.transactions, ...added],
    })
    const after = snapshot(pkg, '2024-06-01')
    assert.equal(after.securities.get('sec-safe-2')!.status, 'converted')
    assert.equal(after.securities.get('new-1')!.outstanding.toFixed(), '312500')
    assert.equal(added[0].share_price.currency, 'EUR')
    refuses(
      () =>
        convertibleConversion(
          unconverted,
          'sec-safe-2',
          { ...input, stockClassId: 'cls-common' },
          ids(),
        ),
      /class the trigger permits/,
    )
    refuses(
      () =>
        convertibleConversion(
          unconverted,
          'sec-safe-2',
          { ...input, triggerId: 'x' },
          ids(),
        ),
      /Choose the trigger/,
    )
    refuses(
      () =>
        convertibleConversion(
          unconverted,
          'sec-safe-2',
          { ...input, date: '2024-01-01' },
          ids(),
        ),
      /approved by 2024-01-01/,
    )
  })
})
