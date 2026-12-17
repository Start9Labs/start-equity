import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { referenceCompany } from './fixture/reference-company.ts'
import { acceptance, retraction } from './issue.ts'
import { snapshot, validateLedger } from './ledger.ts'
import {
  issuanceFieldProblems,
  issuanceFields,
  modifyIssuance,
  previewModification,
  type ModificationContext,
} from './modify.ts'
import {
  isIssuance,
  isOption,
  type ConvertibleIssuance,
  type SecurityIssuance,
  type TerminationWindow,
} from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import {
  EngineError,
  issuanceOf,
  withTransactions,
  type Package,
} from './package.ts'
import { exercise } from './exercise.ts'
import { reverseRemoval } from './record.ts'
import { expiredOptions, expireOptions, terminate } from './termination.ts'
import { isoDisqualification } from './iso.ts'
import { extendedWindows, knownLastDay, windowsValue } from './windows.ts'

const issuance = (securityId: string) =>
  referenceCompany.transactions.find(
    (tx): tx is SecurityIssuance =>
      isIssuance(tx) && tx.security_id === securityId,
  )!

const withIssuance = (issuance: SecurityIssuance) => ({
  ...referenceCompany,
  transactions: referenceCompany.transactions.map(tx =>
    tx.id === issuance.id ? issuance : tx,
  ),
})

const today = '2026-01-01'
const clerical = { reason: 'clerical', today, effective: '' } as const
const modify = (
  pkg: Package,
  securityId: string,
  changes: Record<string, string>,
  context: ModificationContext = clerical,
) => modifyIssuance(pkg, securityId, changes, context)

const modificationProblem = (...args: Parameters<typeof previewModification>) =>
  previewModification(...args).problem

const retractedOption = (vestingAmount: string) => {
  const option = { id: 'sec-opt-1', kind: 'equity_compensation' } as const
  const grant = issuance(option.id)
  assert.ok(grant.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')
  const pkg = withIssuance({
    ...grant,
    vestings: [{ date: '2024-07-01', amount: vestingAmount }],
  })
  pkg.transactions.push(retraction(option, 'retracted', today, 'Recalled'))
  return pkg
}

describe('modifying an issued security', () => {
  test('lists the fields its kind has, with their values', () => {
    const fields = issuanceFields(issuance('sec-opt-1'))
    const value = (key: string) => fields.find(f => f.key === key)?.value
    assert.equal(value('quantity'), '120000')
    assert.equal(value('exercise_price'), '0.10')
    assert.equal(value('compensation_type'), 'OPTION_ISO')
    assert.equal(value('vesting_terms_id'), 'vt-4y-1y')
    assert.equal(value('investment_amount'), undefined)
    assert.deepEqual(
      issuanceFields(issuance('sec-safe-1'))
        .filter(f => ['investment_amount', 'cap', 'discount'].includes(f.key))
        .map(f => [f.key, f.value]),
      [
        ['investment_amount', '500000'],
        ['cap', '5000000'],
        ['discount', ''],
      ],
    )
  })

  test('an issued monetary field retains its own currency', () => {
    const mixed = JSON.parse(
      JSON.stringify(issuance('sec-safe-1')),
    ) as ConvertibleIssuance
    const mechanism =
      mixed.conversion_triggers[0]!.conversion_right.conversion_mechanism
    assert.ok(mechanism.type === 'SAFE_CONVERSION')
    mechanism.conversion_valuation_cap = { amount: '5000000', currency: 'EUR' }
    const fields = issuanceFields(mixed)
    const investment = fields.find(field => field.key === 'investment_amount')
    const cap = fields.find(field => field.key === 'cap')
    assert.equal(investment?.currency, 'USD')
    assert.equal(cap?.currency, 'EUR')
    assert.equal(cap?.value, '5000000')
  })

  test('changes only the fields named, and says what changed', () => {
    const {
      package: pkg,
      before,
      after,
      changes,
    } = modify(referenceCompany, 'sec-opt-1', {
      quantity: '100000',
      exercise_price: '0.10',
      custom_id: 'OPT-1',
    })
    assert.deepEqual(changes, [
      { key: 'quantity', label: 'Quantity', before: '120000', after: '100000' },
    ])
    assert.deepEqual({ ...after, quantity: '120000' }, before)
    assertValidOcf(pkg)
    const s = snapshot(pkg, today)
    assert.equal(s.securities.get('sec-opt-1')?.outstanding.toFixed(), '100000')
  })

  test('an option can be made early exercisable, and back', () => {
    const value = (id: string) =>
      issuanceFields(issuance(id)).find(f => f.key === 'early_exercisable')
        ?.value
    assert.equal(value('sec-opt-1'), 'no')
    assert.equal(value('sec-cs-1'), undefined)
    const { package: pkg, changes } = modify(referenceCompany, 'sec-opt-1', {
      early_exercisable: 'yes',
    })
    assertValidOcf(pkg)
    assert.deepEqual(changes, [
      {
        key: 'early_exercisable',
        label: 'Early exercisable',
        before: 'no',
        after: 'yes',
      },
    ])
    assert.throws(
      () => modify(pkg, 'sec-opt-1', { early_exercisable: 'invalid' }),
      /Early exercisable must be yes or no/,
    )
    const back = modify(pkg, 'sec-opt-1', { early_exercisable: 'no' })
    assert.equal('early_exercisable' in back.after, false)
  })

  test('keeps SAFE terms it doesn’t model', () => {
    const { after } = modify(referenceCompany, 'sec-safe-1', {
      cap: '6000000',
      discount: '15',
    })
    const mechanism =
      after.object_type === 'TX_CONVERTIBLE_ISSUANCE' &&
      after.conversion_triggers[0]!.conversion_right.conversion_mechanism
    assert.deepEqual(mechanism, {
      type: 'SAFE_CONVERSION',
      conversion_timing: 'POST_MONEY',
      conversion_mfn: false,
      conversion_valuation_cap: { amount: '6000000', currency: 'USD' },
      conversion_discount: '0.15',
    })
    const { conversion_right: _r, ...trigger } = JSON.parse(
      JSON.stringify(
        (after as { conversion_triggers: object[] }).conversion_triggers[0],
      ),
    )
    const { conversion_right: _o, ...original } = JSON.parse(
      JSON.stringify(
        (issuance('sec-safe-1') as { conversion_triggers: object[] })
          .conversion_triggers[0],
      ),
    )
    assert.deepEqual(trigger, original)
  })

  test('preserves currency when editing a price or compensation type', () => {
    const option = issuance('sec-opt-1')
    assert.ok(option.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')
    const pkg = withIssuance({
      ...option,
      exercise_price: { amount: '0.10', currency: 'CAD' },
    })
    const changedPrice = modify(pkg, option.security_id, {
      exercise_price: '0.20',
    })
    assert.deepEqual(
      'exercise_price' in changedPrice.after &&
        changedPrice.after.exercise_price,
      { amount: '0.20', currency: 'CAD' },
    )
    const changedType = modify(pkg, option.security_id, {
      compensation_type: 'CSAR',
    })
    assert.deepEqual(
      'base_price' in changedType.after && changedType.after.base_price,
      { amount: '0.10', currency: 'CAD' },
    )
    assert.equal('exercise_price' in changedType.after, false)
    assert.equal('option_grant_type' in changedType.after, false)
    const sar = modify(pkg, option.security_id, {
      exercise_price: '0.20',
      compensation_type: 'CSAR',
    })
    assert.deepEqual('base_price' in sar.after && sar.after.base_price, {
      amount: '0.20',
      currency: 'CAD',
    })
    assertValidOcf(sar.package)
  })

  test('does not offer to edit an ambiguous SAFE trigger', () => {
    const safe = issuance('sec-safe-1')
    assert.ok(safe.object_type === 'TX_CONVERTIBLE_ISSUANCE')
    const milestones: ConvertibleIssuance = {
      ...safe,
      conversion_triggers: [
        ...safe.conversion_triggers,
        { ...safe.conversion_triggers[0]!, trigger_id: 'another-trigger' },
      ],
    }
    const keys = issuanceFields(milestones).map(field => field.key)
    assert.equal(keys.includes('cap'), false)
    assert.equal(keys.includes('discount'), false)
    assert.throws(
      () =>
        modify(withIssuance(milestones), safe.security_id, {
          cap: '1',
        }),
      /can't be modified/,
    )
  })

  test('does not transfer an existing acceptance to a different holder', () => {
    const option = { id: 'sec-opt-1', kind: 'equity_compensation' } as const
    const pkg = {
      ...referenceCompany,
      transactions: [
        ...referenceCompany.transactions,
        acceptance(option, 'accepted-by-dev', today),
      ],
    }
    assert.throws(
      () => modify(pkg, option.id, { stakeholder_id: 'sh-eve' }),
      /An accepted security cannot change holder/,
    )
  })

  test('does not invalidate historical vesting on a retracted security', () => {
    assert.match(
      modificationProblem(
        retractedOption('120000'),
        'sec-opt-1',
        { quantity: '130000' },
        clerical,
      )!,
      /explicit vesting schedule totals 120000, expected 130000/,
    )
  })

  test('a saved retracted grant does not invalidate unrelated active holdings', () => {
    const pkg = retractedOption('110000')
    assertValidOcf(pkg)
    const grant = snapshot(pkg, today).securities.get('sec-opt-1')!
    assert.equal(grant.status, 'retracted')
    assert.equal(grant.outstanding.toFixed(), '0')
    assert.throws(
      () => snapshot(pkg, '2025-12-31'),
      /explicit vesting schedule totals 110000, expected 120000/,
    )
    assert.equal(
      modificationProblem(
        pkg,
        'sec-opt-2',
        { exercise_price: '0.12' },
        clerical,
      ),
      undefined,
    )
  })

  test('refuses what isn’t a valid change', () => {
    const refuse = (changes: Record<string, string>, message: RegExp) =>
      assert.throws(
        () => modify(referenceCompany, 'sec-opt-1', changes),
        (error: unknown) =>
          error instanceof EngineError && message.test(error.message),
      )
    refuse({}, /Nothing changed/)
    refuse({ quantity: '' }, /Quantity is required/)
    refuse({ quantity: 'lots' }, /must be a number/)
    refuse({ date: '2023-13-40' }, /must be a date/)
    refuse({ custom_id: 'CS-1' }, /CS-1 is already in use/)
    refuse({ investment_amount: '1' }, /can't be modified/)
  })

  test('says why the ledger no longer folds', () => {
    assert.match(
      modificationProblem(
        referenceCompany,
        'sec-cs-1',
        { quantity: '10000' },
        clerical,
      )!,
      /exceeds|expected/,
    )
    assert.match(
      modificationProblem(
        referenceCompany,
        'sec-cs-3',
        { quantity: '90000' },
        clerical,
      )!,
      /balance security sec-cs-6 has 75000, expected 65000/,
    )
    assert.equal(
      modificationProblem(
        referenceCompany,
        'sec-opt-2',
        { exercise_price: '0.12' },
        clerical,
      ),
      undefined,
    )
  })
})

test('each changed field says why its value is refused, and an unchanged one never is', () => {
  const option = issuance('sec-opt-1')
  const fields = Object.fromEntries(
    issuanceFields(option).map(f => [f.key, f.value]),
  )
  assert.deepEqual(issuanceFieldProblems(referenceCompany, option, fields), {})
  assert.deepEqual(
    issuanceFieldProblems(referenceCompany, option, {
      ...fields,
      custom_id: 'CS-1',
      quantity: 'many',
      date: '',
    }),
    {
      custom_id: 'ID must be unique. CS-1 is already in use.',
      date: 'Issue date is required',
      quantity: 'Quantity must be a number',
    },
  )
  const broken = { ...option, quantity: 'many' }
  assert.deepEqual(
    issuanceFieldProblems(withIssuance(broken), broken, { quantity: 'many' }),
    {},
  )
})

const voluntary = (
  period: number,
  period_type: TerminationWindow['period_type'],
) =>
  windowsValue([
    { reason: 'VOLUNTARY_OTHER', period, period_type },
    { reason: 'INVOLUNTARY_OTHER', period: 90, period_type: 'DAYS' },
    { reason: 'INVOLUNTARY_WITH_CAUSE', period: 0, period_type: 'DAYS' },
  ])

const amendment = { reason: 'amendment', today, effective: today } as const

const newIds = () => {
  let n = 0
  return () => `new-${++n}`
}

const withGrant = (changes: Record<string, unknown>) =>
  withIssuance({
    ...issuance('sec-opt-1'),
    ...changes,
  } as SecurityIssuance)

const departed = (pkg: Package = referenceCompany, newId = newIds()) =>
  terminate(
    pkg,
    'sh-dev',
    { date: '2025-07-01', type: 'VOLUNTARY_OTHER', relationship: '' },
    today,
    newId,
  ).package

const option = (pkg: Package) => {
  const grant = issuanceOf(pkg, 'sec-opt-1')
  assert.ok(isOption(grant))
  return grant
}

const lastDay = (pkg: Package) =>
  knownLastDay(
    option(pkg),
    snapshot(pkg, today).securities.get('sec-opt-1')!.terminations,
  )

const refuses = (run: () => unknown, message: RegExp) =>
  assert.throws(
    run,
    (error: unknown) =>
      error instanceof EngineError && message.test(error.message),
  )

describe('modifying an option’s exercise windows', () => {
  test('R-APPEND-15: lists the windows as one value and changes them', () => {
    assert.deepEqual(
      issuanceFields(issuance('sec-opt-1')).find(
        f => f.key === 'termination_exercise_windows',
      ),
      {
        key: 'termination_exercise_windows',
        label: 'Exercise windows',
        type: 'windows',
        optional: false,
        value: voluntary(90, 'DAYS'),
      },
    )
    const { package: pkg, changes } = modify(referenceCompany, 'sec-opt-1', {
      termination_exercise_windows: voluntary(12, 'MONTHS'),
    })
    assertValidOcf(pkg)
    assert.deepEqual(changes, [
      {
        key: 'termination_exercise_windows',
        label: 'Exercise windows',
        before:
          'Voluntary: within 90 days; Involuntary: within 90 days; For cause: through the termination date',
        after:
          'Voluntary: within 12 months; Involuntary: within 90 days; For cause: through the termination date',
      },
    ])
    assert.equal(option(pkg).expiration_date, '2033-07-01')
    refuses(
      () =>
        modify(referenceCompany, 'sec-opt-1', {
          termination_exercise_windows: 'ninety days',
        }),
      /Expected exercise windows/,
    )
    refuses(
      () =>
        modify(referenceCompany, 'sec-cs-1', {
          termination_exercise_windows: voluntary(1, 'DAYS'),
        }),
      /can't be modified/,
    )
    assert.deepEqual(
      issuanceFieldProblems(referenceCompany, issuance('sec-opt-1'), {
        termination_exercise_windows: windowsValue([
          { reason: 'VOLUNTARY_OTHER', period: NaN, period_type: 'DAYS' },
        ]),
      }),
      { VOLUNTARY_OTHER: 'Exercise within must be a whole number' },
    )
  })

  test('R-TERM-4: a termination keeps the expiration, and the last day follows the windows', () => {
    const pkg = departed()
    assert.equal(option(pkg).expiration_date, '2033-07-01')
    assert.equal(lastDay(pkg), '2025-09-29')
    const extended = modify(pkg, 'sec-opt-1', {
      termination_exercise_windows: voluntary(12, 'MONTHS'),
    })
    assert.deepEqual(
      extended.changes.map(c => c.key),
      ['termination_exercise_windows'],
    )
    assert.deepEqual(extended.notices, [
      'The last day to exercise becomes 2026-07-01, from 2025-09-29.',
    ])
    validateLedger(extended.package, today)
    assert.equal(lastDay(extended.package), '2026-07-01')
    const shortened = modify(pkg, 'sec-opt-1', {
      termination_exercise_windows: voluntary(30, 'DAYS'),
    }).package
    assert.equal(lastDay(shortened), '2025-07-31')
    const others = modify(pkg, 'sec-opt-1', {
      termination_exercise_windows: windowsValue([
        { reason: 'INVOLUNTARY_OTHER', period: 1, period_type: 'YEARS' },
      ]),
    }).package
    assert.equal(lastDay(others), '2033-07-01', 'no window for the type')
  })

  test('R-TERM-4: an earlier expiration still bounds the last day', () => {
    const pkg = departed(withGrant({ expiration_date: '2025-08-15' }))
    assert.equal(lastDay(pkg), '2025-08-15')
    const windows = (period: number) =>
      lastDay(
        modify(pkg, 'sec-opt-1', {
          termination_exercise_windows: voluntary(period, 'DAYS'),
        }).package,
      )
    assert.equal(windows(365), '2025-08-15')
    assert.equal(windows(30), '2025-07-31')
  })

  test('R-APPEND-16: the last day cannot fall before a recorded exercise', () => {
    const newId = newIds()
    const pkg = departed(referenceCompany, newId)
    const exercised = withTransactions(
      pkg,
      exercise(
        pkg,
        'sec-opt-1',
        {
          date: '2025-09-01',
          quantity: '1000',
          customId: 'CS-8',
          consideration: '',
        },
        newId,
      ).transactions,
    )
    refuses(
      () =>
        modify(exercised, 'sec-opt-1', {
          termination_exercise_windows: voluntary(30, 'DAYS'),
        }),
      /OPT-1 was exercised on 2025-09-01, after the proposed deadline 2025-07-31/,
    )
    refuses(
      () => modify(exercised, 'sec-opt-1', { expiration_date: '2025-08-31' }),
      /OPT-1 was exercised on 2025-09-01/,
    )
  })

  test('R-APPEND-16: an expired option reopens only once its expiry is reversed', () => {
    const newId = newIds()
    const pkg = departed(referenceCompany, newId)
    const [expiry] = expireOptions(pkg, '2025-10-01', newId)
    assert.ok(expiry && 'transactions' in expiry)
    const expired = withTransactions(pkg, expiry.transactions)
    const extend = { termination_exercise_windows: voluntary(12, 'MONTHS') }
    refuses(
      () => modify(expired, 'sec-opt-1', extend),
      /OPT-1 was cancelled on 2025-09-30, after its last day to exercise\. Reverse the cancellation/,
    )
    const reversed = reverseRemoval(expired, expiry.transactions[0]!.id).package
    assert.deepEqual(
      expiredOptions(reversed, today).map(o => o.customId),
      ['OPT-1'],
    )
    const reopened = modify(reversed, 'sec-opt-1', extend).package
    validateLedger(reopened, today)
    assert.deepEqual(expiredOptions(reopened, today), [])
  })
})

describe('amending an option’s exercise period', () => {
  test('R-APPEND-17: what extends a window, from any termination date', () => {
    const window = (
      period: number,
      period_type: TerminationWindow['period_type'],
    ) => [{ reason: 'VOLUNTARY_OTHER' as const, period, period_type }]
    const lengthens = (
      before: ReturnType<typeof window> | [],
      after: ReturnType<typeof window> | [],
    ) => extendedWindows(before, after).length > 0
    assert.ok(lengthens(window(90, 'DAYS'), window(3, 'MONTHS')))
    assert.ok(lengthens(window(3, 'MONTHS'), window(90, 'DAYS')))
    assert.ok(!lengthens(window(3, 'MONTHS'), window(88, 'DAYS')))
    assert.ok(!lengthens(window(6, 'MONTHS'), window(170, 'DAYS')))
    assert.ok(lengthens(window(1, 'YEARS'), window(13, 'MONTHS')))
    assert.ok(lengthens(window(90, 'DAYS'), []), 'a removed window')
    assert.ok(!lengthens([], window(90, 'DAYS')), 'an added window')
  })

  test('R-APPEND-17: extending a terminated holder’s ISO disqualifies it the day before', () => {
    const pkg = departed()
    const extend = { termination_exercise_windows: voluntary(12, 'MONTHS') }
    const amended = modify(pkg, 'sec-opt-1', extend, amendment)
    assert.equal(isoDisqualification(option(amended.package)), '2025-12-31')
    assert.deepEqual(
      amended.changes.map(c => [c.key, c.before, c.after]),
      [
        [
          'termination_exercise_windows',
          'Voluntary: within 90 days; Involuntary: within 90 days; For cause: through the termination date',
          'Voluntary: within 12 months; Involuntary: within 90 days; For cause: through the termination date',
        ],
        ['iso_disqualification_date', '', '2025-12-31'],
      ],
    )
    assert.match(
      amended.notices.join(' '),
      /new grant on 2026-01-01 \(26 CFR § 1\.424-1\(e\)\)\. Its holder was terminated on 2025-07-01 and is not an employee on 2026-01-01, so exercises after 2025-12-31 are NSO exercises/,
    )
    assertValidOcf(amended.package)
    assert.equal(
      isoDisqualification(option(modify(pkg, 'sec-opt-1', extend).package)),
      undefined,
      'a clerical correction triggers nothing',
    )
    const earlier = modify(
      pkg,
      'sec-opt-1',
      { ...extend, iso_disqualification_date: '2025-10-01' },
      amendment,
    ).package
    assert.equal(isoDisqualification(option(earlier)), '2025-10-01')
  })

  test('R-APPEND-17: an employee’s ISO stays one only at or above the money', () => {
    const extend = { termination_exercise_windows: voluntary(6, 'MONTHS') }
    const inMoney = modify(referenceCompany, 'sec-opt-1', extend, amendment)
    assert.equal(isoDisqualification(option(inMoney.package)), '2025-12-31')
    assert.match(
      inMoney.notices.join(' '),
      /Its exercise price is below the fair market value on 2026-01-01/,
    )
    const underwater = withGrant({
      exercise_price: { amount: '0.35', currency: 'USD' },
    })
    const regranted = modify(underwater, 'sec-opt-1', extend, amendment)
    assert.equal(isoDisqualification(option(regranted.package)), undefined)
    assert.deepEqual(regranted.notices, [
      "Extending an ISO's exercise period makes it a new ISO grant on 2026-01-01 (26 CFR § 1.424-1(e)), and it stays an ISO only if it qualifies that day. Counsel should review it.",
    ])
    const unvalued = { ...referenceCompany, valuations: [] }
    const unknown = modify(unvalued, 'sec-opt-1', extend, amendment)
    assert.equal(isoDisqualification(option(unknown.package)), undefined)
    assert.match(
      unknown.notices.join(' '),
      /there is no valuation of its stock class on or before 2026-01-01, so whether it stays an ISO can't be determined/,
    )
    assert.deepEqual(
      modify(
        referenceCompany,
        'sec-opt-1',
        { termination_exercise_windows: voluntary(30, 'DAYS') },
        amendment,
      ).notices,
      [],
      'a shorter window is no extension',
    )
  })

  test('R-APPEND-17: a repriced ISO is assessed at the price it will have', () => {
    const pkg = withGrant({
      exercise_price: { amount: '0.50', currency: 'USD' },
    })
    const changes = {
      exercise_price: '0.10',
      termination_exercise_windows: voluntary(6, 'MONTHS'),
    }
    const amended = modify(pkg, 'sec-opt-1', changes, amendment)
    assert.equal(isoDisqualification(option(amended.package)), '2025-12-31')
    assert.match(amended.notices.join(' '), /below the fair market value/)
    assert.deepEqual(
      previewModification(pkg, 'sec-opt-1', changes, amendment),
      { notices: amended.notices },
    )
  })

  test('R-APPEND-18: an option in the money stays within its expiration and ten years', () => {
    const later = { expiration_date: '2035-01-01' }
    refuses(
      () => modify(referenceCompany, 'sec-opt-1', later, amendment),
      /Expires must keep the last day to exercise on or before 2033-07-01, the earlier of the expiration before this change and ten years from the grant, because the option is in the money on 2026-01-01 \(26 CFR § 1\.409A-1\(b\)\(5\)\(v\)\(C\)\(1\)\)/,
    )
    assert.deepEqual(
      Object.keys(
        previewModification(referenceCompany, 'sec-opt-1', later, amendment)
          .fieldProblems!,
      ),
      ['expiration_date'],
    )
    assert.equal(
      option(modify(referenceCompany, 'sec-opt-1', later).package)
        .expiration_date,
      '2035-01-01',
      'a clerical correction is not an extension',
    )
    refuses(
      () =>
        modify(
          { ...referenceCompany, valuations: [] },
          'sec-opt-1',
          later,
          amendment,
        ),
      /because there is no valuation of its stock class on or before 2026-01-01, so nothing shows the option is out of the money that day/,
    )
    const underwater = modify(
      withGrant({ exercise_price: { amount: '0.50', currency: 'USD' } }),
      'sec-opt-1',
      later,
      amendment,
    )
    assert.equal(option(underwater.package).expiration_date, '2035-01-01')
    assert.match(
      underwater.notices.join(' '),
      /Taking the last day to exercise past 2033-07-01 is a modification that counts as a new grant on 2026-01-01, not an extension/,
    )
  })

  test('R-APPEND-18: a window refusal names the terminated type’s window', () => {
    const pkg = departed(withGrant({ expiration_date: '2040-07-01' }))
    const extend = { termination_exercise_windows: voluntary(10, 'YEARS') }
    assert.deepEqual(
      Object.keys(
        previewModification(pkg, 'sec-opt-1', extend, amendment).fieldProblems!,
      ),
      ['VOLUNTARY_OTHER'],
    )
    refuses(
      () => modify(pkg, 'sec-opt-1', extend, amendment),
      /Exercise within must keep the last day to exercise on or before 2033-07-01/,
    )
    assert.equal(
      lastDay(
        modify(
          pkg,
          'sec-opt-1',
          { termination_exercise_windows: voluntary(5, 'YEARS') },
          amendment,
        ).package,
      ),
      '2030-07-01',
    )
  })
})

describe('an amendment’s effective date', () => {
  const on = (effective: string) => ({ ...amendment, effective })
  const extend = { termination_exercise_windows: voluntary(6, 'MONTHS') }

  test('R-APPEND-15: an amendment takes effect after issue and by today; a correction from issue', () => {
    const problem = (effective: string) =>
      previewModification(referenceCompany, 'sec-opt-1', extend, on(effective))
        .fieldProblems?.['effectiveDate']
    assert.equal(
      problem('2026-01-02'),
      'Effective date must be on or before today, 2026-01-01',
    )
    assert.equal(
      problem('2023-07-01'),
      'Effective date must be after the issue date, 2023-07-01',
    )
    assert.equal(problem(''), 'Effective date is required')
    assert.equal(problem('2023-07-02'), undefined)
    const movedIssue = { ...extend, date: '2025-01-01' }
    const beforeIssue = on('2024-07-15')
    assert.deepEqual(
      previewModification(
        referenceCompany,
        'sec-opt-1',
        movedIssue,
        beforeIssue,
      ),
      {
        fieldProblems: {
          effectiveDate:
            'Effective date must be after the issue date, 2025-01-01',
        },
      },
    )
    refuses(
      () => modify(referenceCompany, 'sec-opt-1', movedIssue, beforeIssue),
      /Effective date must be after the issue date, 2025-01-01/,
    )
    refuses(
      () => modify(referenceCompany, 'sec-opt-1', extend, on('2027-01-01')),
      /Effective date must be on or before today/,
    )
    assert.ok(
      modify(referenceCompany, 'sec-opt-1', extend, {
        ...clerical,
        effective: '2027-01-01',
      }),
      'a clerical correction has no effective date of its own',
    )
  })

  test('R-APPEND-17: a backdated amendment is a new grant on its effective date, at that day’s value', () => {
    const before = modify(
      referenceCompany,
      'sec-opt-1',
      extend,
      on('2024-07-14'),
    )
    assert.equal(isoDisqualification(option(before.package)), undefined)
    assert.match(
      before.notices.join(' '),
      /new ISO grant on 2024-07-14 .* stays an ISO only if it qualifies that day/,
    )
    const after = modify(
      referenceCompany,
      'sec-opt-1',
      extend,
      on('2024-07-15'),
    )
    assert.equal(isoDisqualification(option(after.package)), '2024-07-14')
    assert.match(
      after.notices.join(' '),
      /below the fair market value on 2024-07-15/,
    )
  })

  test('R-APPEND-17: the employment test reads the holder’s status on the effective date', () => {
    const pkg = departed(
      withGrant({ exercise_price: { amount: '0.35', currency: 'USD' } }),
    )
    const employed = modify(pkg, 'sec-opt-1', extend, on('2025-06-30'))
    assert.equal(isoDisqualification(option(employed.package)), undefined)
    const departedBy = modify(pkg, 'sec-opt-1', extend, on('2025-07-01'))
    assert.equal(isoDisqualification(option(departedBy.package)), '2025-06-30')
  })

  test('R-APPEND-18: the money test reads the valuation in effect on the effective date', () => {
    const later = { expiration_date: '2035-01-01' }
    assert.equal(
      option(
        modify(referenceCompany, 'sec-opt-1', later, on('2024-07-14')).package,
      ).expiration_date,
      '2035-01-01',
    )
    refuses(
      () => modify(referenceCompany, 'sec-opt-1', later, on('2024-07-15')),
      /because the option is in the money on 2024-07-15/,
    )
  })
})
