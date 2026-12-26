import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  draftFieldProblems,
  draftIssuance,
  draftTransactions,
  emptyDraft,
  isDraftValue,
  type DraftValue,
} from './draft.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { securityViews } from './holder.ts'
import { snapshot } from './ledger.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { retraction } from './issue.ts'
import { EngineError, withTransactions } from './package.ts'

const drafts: DraftValue[] = [
  {
    ...emptyDraft('stock', 'USD'),
    stakeholder_id: 'sh-dev',
    custom_id: 'CS-8',
    date: '2026-01-15',
    stock_class_id: 'cls-common',
    stock_plan_id: 'plan-2023',
    vesting_terms_id: 'vt-4y-1y',
    issuance_type: 'RSA',
    quantity: '10000',
    price: '0.35',
  },
  {
    ...emptyDraft('equity_compensation', 'USD'),
    stakeholder_id: 'sh-dev',
    custom_id: 'OPT-4',
    date: '2026-01-15',
    stock_plan_id: 'plan-2023',
    compensation_type: 'OPTION_ISO',
    quantity: '20000',
    price: '0.35',
    expiration_date: '2036-01-15',
  },
  {
    ...emptyDraft('convertible', 'USD'),
    stakeholder_id: 'sh-ira',
    custom_id: 'SAFE-3',
    date: '2026-01-15',
    price: '100000',
    cap: '20000000',
    discount: '20',
    mfn: true,
  },
  {
    ...emptyDraft('warrant', 'USD'),
    stakeholder_id: 'sh-halo',
    custom_id: 'W-1',
    date: '2026-01-15',
    quantity: '5000',
    price: '1.00',
    stock_class_id: 'cls-common',
    expiration_date: '2031-01-15',
  },
]

test('each kind of draft becomes an OCF issuance the ledger takes', () => {
  const pkg = {
    ...referenceCompany,
    transactions: [
      ...referenceCompany.transactions,
      ...drafts.map((d, i) => draftIssuance(referenceCompany, `new-${i}`, d)),
    ],
  }
  assertValidOcf(pkg)
  const s = snapshot(pkg, '2026-02-01')
  assert.equal(s.securities.get('new-0')?.stockPlanId, 'plan-2023')
  assert.equal(s.securities.get('new-1')?.outstanding.toFixed(), '20000')
  assert.equal(s.securities.get('new-3')?.outstanding.toFixed(), '5000')
  assert.equal(
    s.holdings.get('sh-ira')?.convertibles.get('USD')?.toFixed(),
    '100000',
  )
})

test('incomplete input is a valid draft but cannot become an issuance', () => {
  const unfinished = { ...drafts[2]!, discount: 'twenty' }
  assert.ok(isDraftValue(unfinished))
  assert.deepEqual(draftFieldProblems(referenceCompany, unfinished), {
    discount: 'Discount (%) must be a number',
  })
  assert.throws(
    () => draftIssuance(referenceCompany, 'safe', unfinished),
    EngineError,
  )
  assert.equal(isDraftValue({ ...unfinished, kind: 'unknown' }), false)
})

test('each field of a draft says why it stops the draft issuing', () => {
  const stock = drafts[0]!
  assert.deepEqual(draftFieldProblems(referenceCompany, stock), {})
  assert.deepEqual(
    draftFieldProblems(referenceCompany, {
      ...emptyDraft('stock', 'usd'),
      custom_id: 'CS-1',
    }),
    {
      stakeholder_id: 'Holder is required',
      date: 'Issue date is required',
      custom_id: 'ID must be unique. CS-1 is already in use.',
      currency: 'Currency must be a three-letter code',
      quantity: 'Quantity must be a number',
      price: 'Price per share must be a number',
      stock_class_id: 'Stock class is required',
    },
  )
})

test('a blank custom ID is assigned at issuance; an explicit duplicate is refused', () => {
  const stock = drafts[0]!
  assert.equal(
    draftIssuance(referenceCompany, 'new-stock', { ...stock, custom_id: '' })
      .custom_id,
    'CS-8',
  )
  assert.throws(
    () =>
      draftIssuance(referenceCompany, 'new-stock', {
        ...stock,
        custom_id: 'CS-1',
      }),
    /CS-1 is already in use/,
  )
})

test('a SAR stores and displays its base price as valid OCF', () => {
  for (const compensation_type of ['CSAR', 'SSAR'] as const) {
    const issuance = draftIssuance(referenceCompany, 'sar', {
      ...drafts[1]!,
      compensation_type,
    })
    const pkg = {
      ...referenceCompany,
      transactions: [...referenceCompany.transactions, issuance],
    }
    assertValidOcf(pkg)
    assert.ok('base_price' in issuance)
    assert.equal('exercise_price' in issuance, false)
    const view = securityViews(pkg, snapshot(pkg, '2026-02-01')).find(
      s => s.id === 'sar',
    )
    assert.ok(view)
    assert.deepEqual(view.price, { amount: '0.35', currency: 'USD' })
    assert.equal(view.exerciseTerms, undefined)
  }
})

test('a SAFE discount is written as a fraction', () => {
  const safe = draftIssuance(referenceCompany, 'new-safe', drafts[2]!)
  assert.equal(
    safe.object_type === 'TX_CONVERTIBLE_ISSUANCE' &&
      safe.conversion_triggers[0]?.conversion_right.conversion_mechanism
        .type === 'SAFE_CONVERSION' &&
      safe.conversion_triggers[0].conversion_right.conversion_mechanism
        .conversion_discount,
    '0.2',
  )
})

test('an option drafted early exercisable says so, and older drafts still open', () => {
  const option = drafts.find(d => d.kind === 'equity_compensation')!
  const issuance = draftIssuance(referenceCompany, 'early', {
    ...option,
    early_exercisable: true,
  })
  assert.equal(
    'early_exercisable' in issuance && issuance.early_exercisable,
    true,
  )
  const plain = draftIssuance(referenceCompany, 'plain', option)
  assert.equal('early_exercisable' in plain, false)
  const { early_exercisable: _, ...older } = option
  assert.ok(isDraftValue(older))
})

test('an option draft records its windows per termination type', () => {
  const option = drafts.find(d => d.kind === 'equity_compensation')!
  const windows = [
    { reason: 'VOLUNTARY_OTHER', period: '3', period_type: 'MONTHS' },
    { reason: 'INVOLUNTARY_DEATH', period: '12', period_type: 'MONTHS' },
  ] as const
  const issuance = draftIssuance(referenceCompany, 'windows', {
    ...option,
    windows: windows.map(w => ({ ...w })),
  })
  assert.deepEqual(
    'termination_exercise_windows' in issuance &&
      issuance.termination_exercise_windows,
    [
      { reason: 'VOLUNTARY_OTHER', period: 3, period_type: 'MONTHS' },
      { reason: 'INVOLUNTARY_DEATH', period: 12, period_type: 'MONTHS' },
    ],
  )
  const fractional = {
    ...option,
    windows: [
      { reason: 'VOLUNTARY_OTHER', period: '1.5', period_type: 'DAYS' },
    ],
  } as const
  assert.equal(
    draftFieldProblems(referenceCompany, {
      ...fractional,
      windows: fractional.windows.map(w => ({ ...w })),
    }).VOLUNTARY_OTHER,
    'Exercise within must be a whole number',
  )
  assert.throws(
    () =>
      draftIssuance(referenceCompany, 'fractional', {
        ...fractional,
        windows: fractional.windows.map(w => ({ ...w })),
      }),
    /Voluntary: Exercise within must be a whole number/,
  )
  assert.throws(
    () =>
      draftIssuance(referenceCompany, 'twice', {
        ...option,
        windows: [windows[0], windows[0]].map(w => ({ ...w })),
      }),
    /Two windows for Voluntary/,
  )
  assert.equal(isDraftValue({ ...option, windows: [{ reason: 'X' }] }), false)
  const { windows: _, ...noWindows } = option
  assert.equal(isDraftValue({ ...noWindows, window_days: '90' }), false)
})

test('a vesting start apart from the issue date is recorded with the issuance', () => {
  const granted = {
    ...drafts[1]!,
    vesting_terms_id: 'vt-4y-1y',
    vesting_start: '2025-02-01',
  }
  const vested = (fields: DraftValue, on: string) => {
    const pkg = withTransactions(
      referenceCompany,
      draftTransactions(referenceCompany, 'new', fields),
    )
    assertValidOcf(pkg)
    return snapshot(pkg, on).securities.get('new')!.vested.toFixed()
  }
  assert.equal(vested(granted, '2026-02-01'), '5000')
  assert.equal(vested({ ...granted, vesting_start: '' }, '2026-02-01'), '0')
  assert.equal(vested({ ...granted, vesting_start: '' }, '2027-01-15'), '5000')

  const count = (fields: Partial<DraftValue>) =>
    draftTransactions(referenceCompany, 'new', { ...granted, ...fields }).length
  assert.equal(count({}), 2)
  assert.equal(count({ vesting_start: granted.date }), 1)
  assert.equal(count({ vesting_terms_id: '' }), 1)

  assert.deepEqual(
    draftFieldProblems(referenceCompany, {
      ...granted,
      vesting_start: 'soon',
    }),
    { vesting_start: 'Vesting start must be a date' },
  )
  const { vesting_start: _, ...older } = granted
  assert.ok(isDraftValue(older))
  assert.equal(draftTransactions(referenceCompany, 'new', older).length, 1)
})

test('R-VEST-13: a draft cannot issue with a later vesting start', () => {
  const draft = { ...drafts[0]!, vesting_start: '2027-06-01' }
  const problem = 'Vesting start must be on or before the issue date'
  assert.equal(
    draftFieldProblems(referenceCompany, draft).vesting_start,
    problem,
  )
  assert.throws(() => draftTransactions(referenceCompany, 'new', draft), {
    message: problem,
  })
})

test('a security with a recorded vesting start can still be retracted', () => {
  const pkg = withTransactions(
    referenceCompany,
    draftTransactions(referenceCompany, 'new', {
      ...drafts[1]!,
      vesting_terms_id: 'vt-4y-1y',
      vesting_start: '2025-02-01',
    }),
  )
  const security = snapshot(pkg, '2026-02-01').securities.get('new')!
  const after = withTransactions(pkg, [
    retraction(security, 'r', '2026-02-01', 'Wrong terms'),
  ])
  assert.equal(
    snapshot(after, '2026-02-01').securities.get('new')!.status,
    'retracted',
  )
})
