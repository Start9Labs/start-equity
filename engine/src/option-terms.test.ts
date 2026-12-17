import assert from 'node:assert/strict'
import { test } from 'node:test'
import { referenceCompany } from './fixture/reference-company.ts'
import { validateLedger } from './ledger.ts'
import { isIssuance, isOption, type TerminationWindow } from './ocf/index.ts'
import {
  applyPlanWindows,
  describeOptionTerms,
  grantsWithoutWindows,
  optionExpiration,
  optionTermsFieldProblems,
  optionTermsProblem,
} from './option-terms.ts'
import type { Package } from './package.ts'
import { terminate } from './termination.ts'
import { describeWindow, describeWindows } from './windows.ts'

const windows: TerminationWindow[] = [
  { reason: 'VOLUNTARY_OTHER', period: 3, period_type: 'MONTHS' },
  { reason: 'INVOLUNTARY_OTHER', period: 3, period_type: 'MONTHS' },
  { reason: 'INVOLUNTARY_DEATH', period: 12, period_type: 'MONTHS' },
  { reason: 'INVOLUNTARY_WITH_CAUSE', period: 0, period_type: 'DAYS' },
]

const withoutWindows: Package = {
  ...referenceCompany,
  transactions: referenceCompany.transactions.map(tx =>
    isIssuance(tx) && 'termination_exercise_windows' in tx
      ? { ...tx, termination_exercise_windows: [] }
      : tx,
  ),
}

test('R-PLAN-8: option terms take one whole window per termination type and a positive term', () => {
  assert.equal(
    optionTermsProblem({ windows, term: { period: 10, period_type: 'YEARS' } }),
    undefined,
  )
  assert.equal(optionTermsProblem({ windows: [], term: null }), undefined)
  assert.equal(describeWindows([]), 'No exercise windows recorded')
  assert.match(
    optionTermsProblem({ windows: [windows[0], windows[0]], term: null })!,
    /Two windows for Voluntary/,
  )
  assert.match(
    optionTermsProblem({
      windows: [{ ...windows[0], period: 1.5 }],
      term: null,
    })!,
    /Voluntary: Exercise within must be a whole number/,
  )
  assert.match(
    optionTermsProblem({
      windows: [],
      term: { period: 0, period_type: 'YEARS' },
    })!,
    /Expires after must be a whole number more than 0/,
  )
  assert.match(
    optionTermsProblem({ windows: [], term: null, extra: 1 })!,
    /Unexpected/,
  )
  assert.equal(
    describeOptionTerms({
      windows,
      term: { period: 10, period_type: 'YEARS' },
    }),
    'Voluntary: within 3 months; Involuntary: within 3 months; Death: within 12 months; For cause: through the termination date. Expires after 10 years',
  )
  assert.equal(
    describeWindow({ period: 0, period_type: 'MONTHS' }),
    'through the termination date',
  )
})

test('R-PLAN-8: the window and term of a plan default cannot exceed 100 years', () => {
  assert.match(
    optionTermsProblem({
      windows: [
        { reason: 'VOLUNTARY_OTHER', period: 36526, period_type: 'DAYS' },
      ],
      term: null,
    })!,
    /Voluntary: Exercise within must be at most 100 years/,
  )
  assert.match(
    optionTermsProblem({
      windows,
      term: { period: 101, period_type: 'YEARS' },
    })!,
    /Expires after must be a whole number more than 0, at most 100 years/,
  )
})

test('R-PLAN-8: each window and the term say why they are refused, leaving unchanged values alone', () => {
  const terms = {
    windows: [
      { reason: 'VOLUNTARY_OTHER', period: NaN, period_type: 'MONTHS' },
      { reason: 'INVOLUNTARY_DEATH', period: 1201, period_type: 'MONTHS' },
      windows[3]!,
    ] satisfies TerminationWindow[],
    term: { period: 0, period_type: 'YEARS' },
  } as const
  assert.deepEqual(optionTermsFieldProblems(terms), {
    VOLUNTARY_OTHER: 'Exercise within must be a whole number',
    INVOLUNTARY_DEATH: 'Exercise within must be at most 100 years',
    term: 'Expires after must be a whole number more than 0, at most 100 years',
  })
  assert.deepEqual(optionTermsFieldProblems(terms, terms), {
    VOLUNTARY_OTHER: 'Exercise within must be a whole number',
  })
  assert.deepEqual(optionTermsFieldProblems({ windows, term: null }, null), {})
})

test('R-PLAN-9: a grant under the option term lasts until the day before the anniversary', () => {
  assert.equal(
    optionExpiration('2024-01-31', { period: 10, period_type: 'YEARS' }),
    '2034-01-30',
  )
})

test('R-PLAN-9: expiration must fit in the OCF calendar', () => {
  const term = { period: 1, period_type: 'YEARS' } as const
  assert.equal(optionExpiration('9999-01-01', term), '9999-12-31')
  assert.equal(optionExpiration('9999-01-02', term), undefined)
  assert.equal(
    optionExpiration('0099-01-15', { period: 1, period_type: 'DAYS' }),
    '0099-01-15',
  )
})

test('R-PLAN-10: applying the windows fills only outstanding options that record none, of holders still there', () => {
  assert.deepEqual(
    grantsWithoutWindows(withoutWindows, '2026-01-01')
      .get('plan-2023')
      ?.map(tx => tx.custom_id),
    ['OPT-1'],
  )
  const kept = {
    ...withoutWindows,
    transactions: withoutWindows.transactions.map(tx =>
      isIssuance(tx) && tx.security_id === 'sec-opt-1'
        ? { ...tx, termination_exercise_windows: [windows[3]!] }
        : tx,
    ),
  }
  assert.equal(grantsWithoutWindows(kept, '2026-01-01').size, 0)
  const departed = terminate(
    withoutWindows,
    'sh-dev',
    { date: '2025-07-01', type: 'VOLUNTARY_OTHER', relationship: '' },
    '2026-01-01',
    (
      n => () =>
        `departure-${++n}`
    )(0),
  ).package
  assert.equal(
    grantsWithoutWindows(departed, '2026-01-01').size,
    0,
    'a terminated holder’s last day stays as it is',
  )

  const applied = applyPlanWindows(
    withoutWindows,
    'plan-2023',
    windows,
    '2026-01-01',
  )
  assert.deepEqual(
    applied.changed.map(({ before, after }) => [
      before.custom_id,
      before.termination_exercise_windows,
      after.termination_exercise_windows,
    ]),
    [['OPT-1', [], windows]],
  )
  assert.equal(applied.changed[0]?.after.expiration_date, '2033-07-01')
  validateLedger(applied.package, '2026-01-01')

  let n = 0
  const ended = (pkg: Package) =>
    terminate(
      pkg,
      'sh-dev',
      { date: '2026-02-01', type: 'INVOLUNTARY_DEATH', relationship: '' },
      '2026-02-01',
      () => `new-${++n}`,
    ).effects.find(e => e.customId === 'OPT-1' && e.kind.endsWith('window'))
  assert.equal(ended(withoutWindows)?.kind, 'no-window')
  const window = ended(applied.package)
  assert.equal(window?.kind === 'window' && window.lastDay, '2027-02-01')
})

test('R-PLAN-10: a dated preview excludes future grants and includes a balance in its inherited plan', () => {
  const pkg: Package = {
    ...withoutWindows,
    transactions: withoutWindows.transactions.map(tx => {
      if (!isIssuance(tx) || !isOption(tx) || tx.security_id !== 'sec-opt-3') {
        return tx
      }
      const { stock_plan_id: _, ...balance } = tx
      return balance
    }),
  }
  assert.equal(grantsWithoutWindows(pkg, '2023-06-30').size, 0)
  assert.deepEqual(
    grantsWithoutWindows(pkg, '2025-04-01')
      .get('plan-2023')
      ?.map(tx => tx.custom_id),
    ['OPT-1', 'OPT-3'],
  )
  const unchanged = applyPlanWindows(pkg, 'plan-2023', [], '2025-04-01')
  assert.equal(unchanged.package, pkg)
  assert.deepEqual(unchanged.changed, [])
})
