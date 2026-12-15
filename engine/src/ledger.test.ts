import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  returnToPool,
  snapshot,
  validateLedger,
  validateShareChange,
} from './ledger.ts'
import type { StockIssuance, StockPlan, Transaction } from './ocf/index.ts'
import {
  emptyPackage,
  EngineError,
  withTransactions,
  type Package,
} from './package.ts'

const stock = (
  security_id: string,
  date: string,
  quantity: string,
  rest: Partial<StockIssuance> = {},
): StockIssuance => ({
  id: `tx-${security_id}`,
  object_type: 'TX_STOCK_ISSUANCE',
  security_id,
  custom_id: security_id,
  date,
  stakeholder_id: 'sh-1',
  stock_class_id: 'common',
  quantity,
  share_price: { amount: '1', currency: 'USD' },
  security_law_exemptions: [],
  stock_legend_ids: [],
  ...rest,
})

const convertible = (
  id: string,
  amount: string,
  currency: string,
): Transaction => ({
  id: `tx-${id}`,
  object_type: 'TX_CONVERTIBLE_ISSUANCE',
  security_id: id,
  custom_id: id,
  date: '2024-01-01',
  stakeholder_id: 'sh-1',
  convertible_type: 'SAFE',
  investment_amount: { amount, currency },
  conversion_triggers: [
    {
      type: 'UNSPECIFIED',
      trigger_id: `${id}-trigger`,
      conversion_right: {
        type: 'CONVERTIBLE_CONVERSION_RIGHT',
        conversion_mechanism: {
          type: 'CUSTOM_CONVERSION',
          custom_conversion_description: 'test',
        },
      },
    },
  ],
  seniority: 1,
  security_law_exemptions: [],
})

const company = (...transactions: Transaction[]): Package => ({
  ...emptyPackage({
    id: 'issuer',
    object_type: 'ISSUER',
    legal_name: 'Test Co',
    formation_date: '2020-01-01',
    country_of_formation: 'US',
  }),
  stakeholders: [
    {
      id: 'sh-1',
      object_type: 'STAKEHOLDER',
      name: { legal_name: 'One' },
      stakeholder_type: 'INDIVIDUAL',
    },
    {
      id: 'sh-2',
      object_type: 'STAKEHOLDER',
      name: { legal_name: 'Two' },
      stakeholder_type: 'INDIVIDUAL',
    },
  ],
  stockClasses: [
    {
      id: 'common',
      object_type: 'STOCK_CLASS',
      name: 'Common',
      class_type: 'COMMON',
      default_id_prefix: 'CS-',
      initial_shares_authorized: '1000',
      votes_per_share: '1',
      seniority: '1',
    },
  ],
  transactions,
})

const n = (value: { toNumber(): number } | undefined) => value?.toNumber()

describe('snapshot', () => {
  test('votes weigh outstanding shares by each class', () => {
    const pkg = company(
      stock('s1', '2024-01-01', '100'),
      stock('s2', '2024-01-01', '50', {
        stakeholder_id: 'sh-2',
        stock_class_id: 'preferred',
      }),
    )
    pkg.stockClasses.push({
      ...pkg.stockClasses[0]!,
      id: 'preferred',
      name: 'Preferred',
      class_type: 'PREFERRED',
      votes_per_share: '3',
    })
    const s = snapshot(pkg, '2024-01-01')
    assert.equal(n(s.totals.votes), 250)
    assert.equal(n(s.holdings.get('sh-1')?.votes), 100)
    assert.equal(n(s.holdings.get('sh-2')?.voting), 0.6)
  })

  test('a partial cancellation without a balance security reduces the security in place', () => {
    const s = snapshot(
      company(stock('s1', '2024-01-01', '100'), {
        id: 'c1',
        object_type: 'TX_STOCK_CANCELLATION',
        security_id: 's1',
        date: '2024-02-01',
        quantity: '30',
        reason_text: 'test',
      }),
      '2024-12-31',
    )
    const sec = s.securities.get('s1')!
    assert.equal(sec.status, 'outstanding')
    assert.equal(n(sec.outstanding), 70)
    assert.equal(n(sec.cancelled), 30)
    assert.equal(n(s.totals.outstanding), 70)
  })

  test('a same-day transfer resolves whichever order the file lists it in', () => {
    const transfer: Transaction = {
      id: 't1',
      object_type: 'TX_STOCK_TRANSFER',
      security_id: 's1',
      date: '2024-01-01',
      quantity: '40',
      resulting_security_ids: ['s2'],
      balance_security_id: 's3',
    }
    const s = snapshot(
      company(
        transfer,
        stock('s2', '2024-01-01', '40', { stakeholder_id: 'sh-2' }),
        stock('s3', '2024-01-01', '60'),
        stock('s1', '2024-01-01', '100'),
      ),
      '2024-01-01',
    )
    assert.equal(s.securities.get('s1')?.status, 'transferred')
    assert.equal(n(s.holdings.get('sh-1')?.stock.get('common')), 60)
    assert.equal(n(s.holdings.get('sh-2')?.stock.get('common')), 40)
    assert.equal(n(s.totals.outstanding), 100)
  })

  test('two removals cannot assign the same balance certificate', () => {
    const date = '2024-02-01'
    const removal = {
      object_type: 'TX_STOCK_CANCELLATION',
      date,
      quantity: '30',
      reason_text: 'test',
      balance_security_id: 'balance',
    } as const
    const pkg = company(
      stock('s1', '2024-01-01', '100'),
      stock('s2', '2024-01-01', '100'),
      stock('balance', date, '70'),
      { ...removal, id: 'r1', security_id: 's1' },
      { ...removal, id: 'r2', security_id: 's2' },
    )
    assert.throws(() => snapshot(pkg, date), /balance already resulted from r1/)
  })

  test('the snapshot date excludes later transactions', () => {
    const pkg = company(
      stock('s1', '2024-01-01', '100'),
      stock('s2', '2024-06-01', '50'),
    )
    assert.equal(n(snapshot(pkg, '2024-03-01').totals.outstanding), 100)
    assert.equal(n(snapshot(pkg, '2024-06-01').totals.outstanding), 150)
  })

  test('a split multiplies outstanding and authorized shares', () => {
    const s = snapshot(
      company(stock('s1', '2024-01-01', '100'), {
        id: 'split',
        object_type: 'TX_STOCK_CLASS_SPLIT',
        stock_class_id: 'common',
        date: '2024-02-01',
        split_ratio: { numerator: '3', denominator: '1' },
      }),
      '2024-12-31',
    )
    assert.equal(n(s.totals.outstanding), 300)
    assert.equal(
      n(s.stockClasses.get('common')?.authorized as { toNumber(): number }),
      3000,
    )
  })

  test('same-day stock issued after a split is already in the new units', () => {
    const date = '2024-02-01'
    const pkg = company(
      stock('before', date, '100', { vestings: [{ date, amount: '100' }] }),
      {
        id: 'split',
        object_type: 'TX_STOCK_CLASS_SPLIT',
        stock_class_id: 'common',
        date,
        split_ratio: { numerator: '2', denominator: '1' },
      },
      stock('after', date, '50', { vestings: [{ date, amount: '50' }] }),
    )
    const state = snapshot(pkg, date)
    const before = state.securities.get('before')!
    const after = state.securities.get('after')!
    assert.equal(before.outstanding.toFixed(), '200')
    assert.equal(before.vested.toFixed(), '200')
    assert.equal(after.outstanding.toFixed(), '50')
    assert.equal(after.vested.toFixed(), '50')
  })

  test('a pre-split transfer and its same-day certificates use the same units', () => {
    const date = '2024-02-01'
    const pkg = company(
      stock('original', '2024-01-01', '100'),
      {
        id: 'transfer',
        object_type: 'TX_STOCK_TRANSFER',
        security_id: 'original',
        date,
        quantity: '40',
        resulting_security_ids: ['transferred'],
        balance_security_id: 'balance',
      },
      {
        id: 'split',
        object_type: 'TX_STOCK_CLASS_SPLIT',
        stock_class_id: 'common',
        date,
        split_ratio: { numerator: '2', denominator: '1' },
      },
      stock('transferred', date, '40', {
        stakeholder_id: 'sh-2',
        vestings: [{ date, amount: '40' }],
      }),
      stock('balance', date, '60'),
    )
    const state = snapshot(pkg, date)
    assert.equal(state.securities.get('transferred')!.vested.toFixed(), '80')
    assert.equal(state.securities.get('balance')!.outstanding.toFixed(), '120')
    assert.equal(state.totals.outstanding.toFixed(), '200')
  })

  test('a split rescales tranches and accelerations recorded before it', () => {
    const s = snapshot(
      company(
        stock('s1', '2024-01-01', '100', {
          vestings: [
            { date: '2024-06-01', amount: '50' },
            { date: '2025-06-01', amount: '50' },
          ],
        }),
        {
          id: 'va',
          object_type: 'TX_VESTING_ACCELERATION',
          security_id: 's1',
          date: '2024-02-01',
          quantity: '10',
          reason_text: 'test',
        },
        {
          id: 'split',
          object_type: 'TX_STOCK_CLASS_SPLIT',
          stock_class_id: 'common',
          date: '2024-03-01',
          split_ratio: { numerator: '3', denominator: '1' },
        },
      ),
      '2024-12-31',
    )
    const sec = s.securities.get('s1')!
    assert.equal(n(sec.outstanding), 300)
    assert.equal(n(sec.vested), 30 + 150)
    assert.equal(n(sec.unvested), 120)
  })

  test('a retracted security never counts', () => {
    const s = snapshot(
      company(stock('s1', '2024-01-01', '100'), {
        id: 'r1',
        object_type: 'TX_STOCK_RETRACTION',
        security_id: 's1',
        date: '2024-01-02',
        reason_text: 'issued in error',
      }),
      '2024-12-31',
    )
    assert.equal(s.securities.get('s1')?.status, 'retracted')
    assert.equal(n(s.totals.outstanding), 0)
  })

  test('R-FOLD-7: an issuance cannot predate its class approval', () => {
    const pkg = company(stock('s1', '2024-01-01', '100'))
    const approved = (date: string): Package => ({
      ...pkg,
      stockClasses: pkg.stockClasses.map(c => ({
        ...c,
        board_approval_date: date,
      })),
    })
    snapshot(approved('2024-01-01'), '2024-12-31')
    assert.throws(
      () => snapshot(approved('2024-06-01'), '2024-12-31'),
      (e: unknown) =>
        e instanceof EngineError &&
        e.message === 'tx-s1: class not approved on 2024-01-01',
    )
  })

  test('R-FOLD-7: an issuance cannot predate its plan approval', () => {
    const date = '2024-01-01'
    const pkg = company(stock('s1', date, '100', { stock_plan_id: 'plan' }))
    const plan: StockPlan = {
      id: 'plan',
      object_type: 'STOCK_PLAN',
      plan_name: 'Plan',
      initial_shares_reserved: '1000',
      stock_class_ids: ['common'],
      board_approval_date: date,
    }
    pkg.stockPlans = [plan]
    validateLedger(pkg, date)

    plan.board_approval_date = '2024-06-01'
    const error = new EngineError(`tx-s1: plan not approved on ${date}`)
    assert.throws(() => snapshot(pkg, date), error)
    assert.throws(() => validateLedger(pkg, '2024-12-31'), error)
  })

  test('references to unknown securities, classes and stakeholders are errors', () => {
    assert.throws(
      () =>
        snapshot(
          company({
            id: 'c1',
            object_type: 'TX_STOCK_CANCELLATION',
            security_id: 'nope',
            date: '2024-02-01',
            quantity: '1',
            reason_text: 'test',
          }),
          '2024-12-31',
        ),
      new EngineError('c1: no security nope'),
    )
    assert.throws(
      () =>
        snapshot(
          company(stock('s1', '2024-01-01', '1', { stock_class_id: 'pref' })),
          '2024-12-31',
        ),
      new EngineError('tx-s1: no stock class pref'),
    )
    assert.throws(
      () =>
        snapshot(
          company(stock('s1', '2024-01-01', '1', { stakeholder_id: 'sh-9' })),
          '2024-12-31',
        ),
      new EngineError('tx-s1: no stakeholder sh-9'),
    )
  })

  test('taking more than is outstanding is an error', () => {
    assert.throws(
      () =>
        snapshot(
          company(stock('s1', '2024-01-01', '10'), {
            id: 'c1',
            object_type: 'TX_STOCK_CANCELLATION',
            security_id: 's1',
            date: '2024-02-01',
            quantity: '11',
            reason_text: 'test',
          }),
          '2024-12-31',
        ),
      new EngineError('c1: 11 exceeds the 10 outstanding on s1'),
    )
  })

  test('negative quantities cannot increase a security', () => {
    assert.throws(
      () =>
        snapshot(
          company(stock('s1', '2024-01-01', '10'), {
            id: 'c1',
            object_type: 'TX_STOCK_CANCELLATION',
            security_id: 's1',
            date: '2024-02-01',
            quantity: '-1',
            reason_text: 'test',
          }),
          '2024-12-31',
        ),
      new EngineError('c1: quantity must be positive'),
    )
  })

  test('balance and resulting securities must conserve a transfer', () => {
    const transfer: Transaction = {
      id: 't1',
      object_type: 'TX_STOCK_TRANSFER',
      security_id: 's1',
      date: '2024-02-01',
      quantity: '4',
      resulting_security_ids: ['s2'],
      balance_security_id: 's3',
    }
    assert.throws(
      () =>
        snapshot(
          company(
            stock('s1', '2024-01-01', '10'),
            transfer,
            stock('s2', '2024-02-01', '3', { stakeholder_id: 'sh-2' }),
            stock('s3', '2024-02-01', '6'),
          ),
          '2024-12-31',
        ),
      new EngineError('t1: resulting securities have 3, expected 4'),
    )
  })

  test('ignored transaction types still require a real matching security', () => {
    assert.throws(
      () =>
        snapshot(
          company({
            id: 'v1',
            object_type: 'TX_VESTING_START',
            security_id: 'missing',
            date: '2024-01-01',
            vesting_condition_id: 'start',
          }),
          '2024-12-31',
        ),
      new EngineError('v1: no security missing'),
    )
    assert.throws(
      () =>
        snapshot(
          company(stock('s1', '2024-01-01', '10'), {
            id: 'w1',
            object_type: 'TX_WARRANT_CANCELLATION',
            security_id: 's1',
            date: '2024-02-01',
            quantity: '1',
            reason_text: 'test',
          }),
          '2024-12-31',
        ),
      new EngineError('w1: s1 is stock, expected warrant'),
    )
  })

  test('an exercise keeps resulting stock inside its plan', () => {
    const pkg = company(
      {
        id: 'tx-option',
        object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE',
        security_id: 'option',
        custom_id: 'OPTION',
        date: '2024-01-01',
        stakeholder_id: 'sh-1',
        stock_plan_id: 'plan',
        stock_class_id: 'common',
        compensation_type: 'OPTION_NSO',
        option_grant_type: 'NSO',
        quantity: '100',
        exercise_price: { amount: '1', currency: 'USD' },
        expiration_date: '2034-01-01',
        termination_exercise_windows: [],
        security_law_exemptions: [],
      },
      {
        id: 'exercise',
        object_type: 'TX_EQUITY_COMPENSATION_EXERCISE',
        security_id: 'option',
        date: '2024-02-01',
        quantity: '40',
        resulting_security_ids: ['shares'],
      },
      stock('shares', '2024-02-01', '40'),
    )
    pkg.stockPlans = [
      {
        id: 'plan',
        object_type: 'STOCK_PLAN',
        plan_name: 'Plan',
        initial_shares_reserved: '1000',
        stock_class_ids: ['common'],
      },
    ]
    const s = snapshot(pkg, '2024-12-31')
    assert.equal(s.securities.get('shares')?.stockPlanId, 'plan')
    assert.equal(n(s.stockPlans.get('plan')?.awards), 60)
    assert.equal(n(s.stockPlans.get('plan')?.issued), 40)
    assert.equal(n(s.stockPlans.get('plan')?.available), 900)
    assert.equal(n(s.totals.fullyDiluted), 1000)
  })

  test('issuer authorized-share adjustments are reflected as of date', () => {
    const pkg = company({
      id: 'a1',
      object_type: 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT',
      issuer_id: 'issuer',
      date: '2024-04-01',
      new_shares_authorized: '2000',
      board_approval_date: '2024-04-01',
      stockholder_approval_date: '2024-04-01',
    })
    assert.equal(snapshot(pkg, '2024-03-31').issuerAuthorized, undefined)
    assert.equal(String(snapshot(pkg, '2024-04-01').issuerAuthorized), '2000')
  })

  test('convertible investment amounts remain separated by currency', () => {
    const s = snapshot(
      company(
        convertible('usd', '100', 'USD'),
        convertible('cad', '200', 'CAD'),
      ),
      '2024-12-31',
    )
    assert.equal(n(s.totals.convertibles.get('USD')), 100)
    assert.equal(n(s.totals.convertibles.get('CAD')), 200)
    assert.equal(n(s.holdings.get('sh-1')?.convertibles.get('CAD')), 200)
  })

  test('two SAFEs can convert into one stock certificate', () => {
    const date = '2024-02-01'
    const pkg = company(
      convertible('safe-a', '100', 'USD'),
      convertible('safe-b', '200', 'USD'),
      stock('combined', date, '300'),
      ...['safe-a', 'safe-b'].map((security_id): Transaction => ({
        id: `${security_id}-conversion`,
        object_type: 'TX_CONVERTIBLE_CONVERSION',
        security_id,
        date,
        reason_text: 'Converted in the same financing',
        trigger_id: `${security_id}-trigger`,
        resulting_security_ids: ['combined'],
      })),
    )
    const s = snapshot(pkg, date)
    assert.equal(s.securities.get('safe-a')?.status, 'converted')
    assert.equal(s.securities.get('safe-b')?.status, 'converted')
    assert.equal(s.totals.outstanding.toFixed(), '300')
    assert.equal(
      s.securities.get('combined')?.outputOf?.continuation,
      undefined,
    )
  })

  test('a warrant without a quantity is not reported as zero', () => {
    assert.throws(
      () =>
        snapshot(
          company({
            id: 'w1',
            object_type: 'TX_WARRANT_ISSUANCE',
            security_id: 'warrant',
            custom_id: 'W-1',
            date: '2024-01-01',
            stakeholder_id: 'sh-1',
            purchase_price: { amount: '100', currency: 'USD' },
            exercise_triggers: [],
            security_law_exemptions: [],
          }),
          '2024-12-31',
        ),
      new EngineError('w1: warrant quantity is required'),
    )
  })
})

describe('recorded share limits', () => {
  const adjustedClass = {
    id: 'authorized',
    object_type: 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT',
    stock_class_id: 'common',
    date: '2024-01-01',
    new_shares_authorized: '80',
  } satisfies Transaction
  const zeroReserve = {
    id: 'reserved',
    object_type: 'TX_STOCK_PLAN_POOL_ADJUSTMENT',
    stock_plan_id: 'plan',
    date: '2024-01-01',
    shares_reserved: '0',
  } satisfies Transaction
  const split = (numerator: string, denominator: string): Transaction => ({
    id: 'split',
    object_type: 'TX_STOCK_CLASS_SPLIT',
    date: '2024-02-01',
    stock_class_id: 'common',
    split_ratio: { numerator, denominator },
  })

  for (const adjustment of [adjustedClass, zeroReserve]) {
    test(`a split alone does not worsen an imported shortfall under ${adjustment.id}`, () => {
      const lot = stock('original', '2024-01-01', '100', {
        stock_plan_id: 'plan',
      })
      const before = company(lot, adjustment)
      before.stockPlans.push({
        id: 'plan',
        object_type: 'STOCK_PLAN',
        plan_name: 'Plan',
        stock_class_ids: ['common'],
        initial_shares_reserved: '1000',
      })
      assert.doesNotThrow(() =>
        validateShareChange(
          before,
          withTransactions(before, [split('2', '1')]),
        ),
      )

      const smaller = withTransactions(before, [split('1', '2')])
      assert.doesNotThrow(() => validateShareChange(before, smaller))
      const added = stock('additional', '2024-02-01', '10', {
        stock_plan_id: 'plan',
      })
      assert.throws(
        () => validateShareChange(before, withTransactions(smaller, [added])),
        /60 are (outstanding|granted, issued or retired) on 2024-02-01/,
      )
    })
  }

  test('issuer authorization does not constrain later issuance', () => {
    const first = stock('first', '2024-01-01', '75')
    const later = stock('later', '2024-04-01', '50')
    const adjustment = {
      id: 'issuer-authorization',
      object_type: 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT',
      date: '2024-03-01',
      issuer_id: 'issuer',
      new_shares_authorized: '75',
    } satisfies Transaction
    const alreadyIssued = company(first, later)
    assert.doesNotThrow(() =>
      validateShareChange(
        alreadyIssued,
        withTransactions(alreadyIssued, [adjustment]),
      ),
    )
    const alreadyAuthorized = company(first, adjustment)
    assert.doesNotThrow(() =>
      validateShareChange(
        alreadyAuthorized,
        withTransactions(alreadyAuthorized, [later]),
      ),
    )
  })

  test('a backdated issuance cannot turn a whole-share split into a fractional one', () => {
    const before = company(
      stock('original', '2024-01-01', '300'),
      { ...adjustedClass, new_shares_authorized: '900' },
      split('1', '3'),
    )
    const fractional = withTransactions(before, [
      stock('odd', '2024-01-15', '1'),
    ])
    assert.throws(
      () => validateShareChange(before, fractional),
      /The split on 2024-02-01 leaves a fraction of a share on odd/,
    )
    assert.doesNotThrow(() =>
      validateShareChange(
        fractional,
        withTransactions(fractional, [stock('whole', '2024-01-15', '3')]),
      ),
    )
  })

  test('a later ledger edit cannot bring back an imported shortfall', () => {
    const before = company(stock('s1', '2024-01-01', '100'), adjustedClass, {
      id: 'removal',
      object_type: 'TX_STOCK_CANCELLATION',
      security_id: 's1',
      date: '2024-02-01',
      quantity: '20',
      reason_text: 'test',
    })
    const unchanged = {
      ...before,
      transactions: [...before.transactions],
    }
    assert.doesNotThrow(() => validateShareChange(before, unchanged))
    const reversed = {
      ...before,
      transactions: before.transactions.filter(tx => tx.id !== 'removal'),
    }
    assert.throws(
      () => validateShareChange(before, reversed),
      new EngineError('100 are outstanding on 2024-02-01'),
    )
  })
})

describe('pool returns', () => {
  const planned = (...transactions: Transaction[]): Package => ({
    ...company(
      stock('rsa', '2024-01-01', '100', { stock_plan_id: 'plan' }),
      ...transactions,
    ),
    stockPlans: [
      {
        id: 'plan',
        object_type: 'STOCK_PLAN',
        plan_name: 'Plan',
        initial_shares_reserved: '1000',
        default_cancellation_behavior: 'RETURN_TO_POOL',
        stock_class_ids: ['common'],
      },
    ],
  })
  const repurchase = {
    id: 'buyback',
    object_type: 'TX_STOCK_REPURCHASE',
    security_id: 'rsa',
    date: '2024-06-01',
    quantity: '100',
    price: { amount: '1', currency: 'USD' },
  } satisfies Transaction
  const back = (quantity: string, stock_plan_id = 'plan'): Transaction => ({
    id: 'return',
    object_type: 'TX_STOCK_PLAN_RETURN_TO_POOL',
    security_id: 'rsa',
    date: '2024-06-01',
    quantity,
    stock_plan_id,
    reason_text: 'test',
  })
  const planConversion = {
    id: 'conversion',
    object_type: 'TX_STOCK_CONVERSION',
    security_id: 'rsa',
    date: '2024-02-01',
    quantity_converted: '100',
    resulting_security_ids: ['output'],
  } satisfies Transaction

  test('removed plan shares stay out of the pool until a return, whatever the plan default', () => {
    const plan = snapshot(planned(repurchase), '2024-12-31').stockPlans.get(
      'plan',
    )!
    assert.equal(n(plan.retired), 100)
    assert.equal(n(plan.available), 900)
    const returned = snapshot(planned(repurchase, back('100')), '2024-12-31')
    assert.equal(n(returned.stockPlans.get('plan')?.available), 1000)
  })

  test('returnToPool writes the plan default into the event chain once', () => {
    const pkg = returnToPool(planned(repurchase), '2024-12-31')
    assert.deepEqual(
      pkg.transactions.map(t => t.object_type),
      [
        'TX_STOCK_ISSUANCE',
        'TX_STOCK_REPURCHASE',
        'TX_STOCK_PLAN_RETURN_TO_POOL',
      ],
    )
    assert.deepEqual(returnToPool(pkg, '2024-12-31'), pkg)
    assert.equal(
      n(snapshot(pkg, '2024-12-31').stockPlans.get('plan')?.available),
      1000,
    )
  })

  test('a generated return cannot reuse a ledger id', () => {
    const pkg = planned(
      repurchase,
      stock('other', '2024-01-01', '50', {
        id: 'start-equity:pool-return:buyback',
      }),
    )
    const rewritten = returnToPool(pkg, '2024-12-31')
    const plan = snapshot(rewritten, '2024-12-31').stockPlans.get('plan')!
    assert.equal(plan.available.toFixed(), '1000')
  })

  test('R-SEC-6: converted and reissued plan stock stays in its plan', () => {
    const outputs = (
      object_type: 'TX_STOCK_CONVERSION' | 'TX_STOCK_REISSUANCE',
    ) =>
      planned(stock('output', '2024-02-01', '100'), {
        id: 'output-of',
        object_type,
        security_id: 'rsa',
        date: '2024-02-01',
        ...(object_type === 'TX_STOCK_CONVERSION' && {
          quantity_converted: '100',
        }),
        resulting_security_ids: ['output'],
      } as Transaction)
    for (const kind of [
      'TX_STOCK_CONVERSION',
      'TX_STOCK_REISSUANCE',
    ] as const) {
      const state = snapshot(outputs(kind), '2024-12-31')
      assert.equal(state.securities.get('output')!.stockPlanId, 'plan')
      assert.equal(n(state.stockPlans.get('plan')!.available), 900)
    }
    const removed = planned(
      ...outputs('TX_STOCK_CONVERSION').transactions.slice(-2),
      { ...repurchase, security_id: 'output' },
    )
    const migrated = returnToPool(removed, '2024-12-31')
    assert.equal(migrated.transactions.length, removed.transactions.length + 1)
    assert.equal(
      n(snapshot(migrated, '2024-12-31').stockPlans.get('plan')!.available),
      1000,
    )
  })

  test('R-SEC-6: plan shares that would not carry over exactly are refused', () => {
    const date = planConversion.date
    const smaller = planned(stock('output', date, '50'), planConversion)
    assert.throws(
      () => snapshot(smaller, date),
      new EngineError('conversion: shares of plan must carry over one for one'),
    )
    const other = planned(
      stock('output', date, '100', { stock_class_id: 'other' }),
      planConversion,
    )
    other.stockClasses.push({ ...other.stockClasses[0]!, id: 'other' })
    assert.throws(
      () => snapshot(other, date),
      new EngineError(
        "conversion: shares of plan cannot leave the plan's classes",
      ),
    )
  })

  test('R-SEC-6: carried plan shares need a new certificate at its full balance', () => {
    const date = planConversion.date
    const earlier = planned(
      stock('output', '2024-01-02', '100'),
      planConversion,
    )
    const depleted = planned(
      stock('output', date, '100'),
      { ...repurchase, date, security_id: 'output', quantity: '20' },
      planConversion,
    )
    for (const pkg of [earlier, depleted]) {
      assert.throws(
        () => snapshot(pkg, date),
        new EngineError(
          'conversion: output must be a new certificate with its full balance',
        ),
      )
    }
  })

  test('R-SEC-8: a shared plan output is refused regardless of its sources', () => {
    const date = planConversion.date
    const transfer = {
      id: 'transfer',
      object_type: 'TX_STOCK_TRANSFER',
      security_id: 'another',
      date,
      quantity: '100',
      resulting_security_ids: ['output'],
    } satisfies Transaction
    for (const stock_plan_id of [undefined, 'plan']) {
      for (const [first, second] of [
        [planConversion, transfer],
        [transfer, planConversion],
      ] as const) {
        const shared = planned(
          stock('output', date, '100'),
          stock('another', '2024-01-01', '100', { stock_plan_id }),
          first,
          second,
        )
        assert.throws(
          () => snapshot(shared, date),
          new EngineError(
            `${second.id}: output already resulted from ${first.id}`,
          ),
        )
      }
    }
  })

  test('splitting another class does not scale this security’s retirement', () => {
    const pkg = planned(
      repurchase,
      {
        id: 'split',
        object_type: 'TX_STOCK_CLASS_SPLIT',
        date: '2024-07-01',
        stock_class_id: 'other',
        split_ratio: { numerator: '2', denominator: '1' },
      },
      { ...back('100'), date: '2024-08-01' },
    )
    pkg.stockClasses.push({ ...pkg.stockClasses[0]!, id: 'other' })
    pkg.stockPlans[0]!.stock_class_ids!.push('other')
    const afterSplit = snapshot(pkg, '2024-07-01').stockPlans.get('plan')!
    assert.equal(afterSplit.retired.toFixed(), '100')
    const afterReturn = snapshot(pkg, '2024-08-01').stockPlans.get('plan')!
    assert.equal(afterReturn.retired.toFixed(), '0')
    assert.equal(
      afterReturn.available.toFixed(),
      afterReturn.reserved.toFixed(),
    )
  })

  test('a return takes no more than the security gave up, and only to its own plan', () => {
    assert.throws(
      () => snapshot(planned(repurchase, back('101')), '2024-12-31'),
      new EngineError(
        'return: 101 exceeds the 100 cancelled or repurchased from rsa and not yet returned',
      ),
    )
    assert.throws(
      () => snapshot(planned(back('1')), '2024-12-31'),
      new EngineError(
        'return: 1 exceeds the 0 cancelled or repurchased from rsa and not yet returned',
      ),
    )
    const other = planned(repurchase, back('100', 'other'))
    other.stockPlans.push({ ...other.stockPlans[0]!, id: 'other' })
    assert.throws(
      () => snapshot(other, '2024-12-31'),
      new EngineError('return: rsa was not issued from other'),
    )
  })
})
