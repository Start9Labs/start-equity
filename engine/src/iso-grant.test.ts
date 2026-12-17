import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  draftFieldProblems,
  draftIssuance,
  emptyDraft,
  type DraftValue,
} from './draft.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { isoDisqualification, isoLimit } from './iso.ts'
import { attributedTenPercentOwnerSince, tenPercentOwner } from './iso-grant.ts'
import { validateLedger } from './ledger.ts'
import { modifyIssuance, previewModification } from './modify.ts'
import { objectFieldProblem, objectFields, saveObject } from './objects.ts'
import type {
  EquityCompensationIssuance,
  SecurityIssuance,
  StockIssuance,
} from './ocf/index.ts'
import { readOcf, writeOcf } from './ocf/files.ts'
import {
  EngineError,
  issuanceOf,
  withTransactions,
  type Package,
} from './package.ts'
import { windowsValue } from './windows.ts'

const today = '2026-01-01'

const attributed = (
  pkg: Package,
  stakeholderId: string,
  since = '2025-01-01',
) =>
  saveObject(pkg, 'stakeholder', stakeholderId, {
    ten_percent_owner_since: since,
  }).package

const commonStock = (
  stakeholder: string,
  date: string,
  quantity: string,
): StockIssuance => ({
  id: `tx-sec-cs-${stakeholder}-${quantity}`,
  object_type: 'TX_STOCK_ISSUANCE',
  security_id: `sec-cs-${stakeholder}-${quantity}`,
  custom_id: `CS-${stakeholder}-${quantity}`,
  date,
  stakeholder_id: `sh-${stakeholder}`,
  stock_class_id: 'cls-common',
  quantity,
  share_price: { amount: '0.35', currency: 'USD' },
  security_law_exemptions: [],
  stock_legend_ids: [],
})

/** Common stock for Dev, who otherwise holds only options. */
const devStock = (date: string, quantity: string) =>
  commonStock('dev', date, quantity)

const ambiguousDay = () =>
  withTransactions(referenceCompany, [
    devStock('2025-12-01', '1000000'),
    devStock('2026-01-15', '300000'),
    commonStock('ira', '2026-01-15', '2000000'),
  ])

const isoDraft = (rest: Partial<DraftValue> = {}): DraftValue => ({
  ...emptyDraft('equity_compensation', 'USD'),
  stakeholder_id: 'sh-dev',
  date: '2026-01-15',
  stock_plan_id: 'plan-2023',
  compensation_type: 'OPTION_ISO',
  quantity: '20000',
  price: '0.35',
  expiration_date: '2036-01-15',
  ...rest,
})

const MORE_THAN_TEN =
  'for an ISO to a holder of more than 10% of the voting power (IRC § 422(b)(6), (c)(5)). Issue it as an NSO instead.'

describe('who owns more than 10% of the voting power', () => {
  // 10,921,500 votes are outstanding from 2025-06-15: Dev needs 1,213,500 for exactly a tenth.
  test('R-ISO-10: more than a tenth of outstanding votes, not a tenth exactly', () => {
    const exactly = withTransactions(referenceCompany, [
      devStock('2025-12-01', '1213500'),
    ])
    assert.equal(tenPercentOwner(exactly, 'sh-dev', '2026-01-15'), false)
    const more = withTransactions(referenceCompany, [
      devStock('2025-12-01', '1213501'),
    ])
    assert.equal(tenPercentOwner(more, 'sh-dev', '2026-01-15'), true)
    assert.equal(tenPercentOwner(referenceCompany, 'sh-ada', today), true)
    assert.equal(tenPercentOwner(referenceCompany, 'sh-ira', today), false)
  })

  test('R-ISO-10: options count on neither side', () => {
    const optioned = withTransactions(referenceCompany, [
      draftIssuance(
        referenceCompany,
        'sec-opt-many',
        isoDraft({ compensation_type: 'OPTION_NSO', quantity: '1400000' }),
      ),
    ])
    assert.equal(tenPercentOwner(optioned, 'sh-dev', '2026-02-01'), false)
  })

  test('R-ISO-10: under 10% at both ends of the day is uncertain when the order could decide it', () => {
    // 1,000,000 of 11,921,500 votes opens the day at 8.4% and 1,300,000 of 14,221,500 closes it
    // at 9.1%, but with Dev's 300,000 before Ira's 2,000,000 he holds 10.6% for a while.
    const pkg = ambiguousDay()
    assert.equal(tenPercentOwner(pkg, 'sh-dev', '2026-01-15'), undefined)
    assert.equal(tenPercentOwner(pkg, 'sh-dev', '2026-01-14'), false)
    assert.equal(tenPercentOwner(pkg, 'sh-dev', '2026-01-16'), false)
    assert.equal(tenPercentOwner(pkg, 'sh-ada', '2026-01-15'), true)
    assert.equal(tenPercentOwner(pkg, 'sh-ira', '2026-01-15'), undefined)
    assert.equal(tenPercentOwner(pkg, 'sh-cleo', '2026-01-15'), false)
    const repurchased = withTransactions(
      withTransactions(referenceCompany, [devStock('2025-12-01', '1213501')]),
      [
        {
          id: 'tx-dev-repurchase',
          object_type: 'TX_STOCK_REPURCHASE',
          security_id: 'sec-cs-dev-1213501',
          date: '2026-01-15',
          quantity: '1213501',
          price: { amount: '0.35', currency: 'USD' },
        },
      ],
    )
    assert.equal(
      tenPercentOwner(repurchased, 'sh-dev', '2026-01-15'),
      undefined,
    )
    assert.equal(tenPercentOwner(repurchased, 'sh-dev', '2026-01-16'), false)
  })

  test('R-ISO-11: an uncertain 10% owner needs the 10% owner terms', () => {
    const pkg = ambiguousDay()
    const problems = draftFieldProblems(pkg, isoDraft())
    assert.equal(
      problems.price,
      'Exercise price must be at least $0.385, 110% of the fair market value on 2026-01-15, for an ISO, because transactions on 2026-01-15 could come before or after the grant, so whether its holder owns more than 10% of the voting power is uncertain (IRC § 422(b)(6), (c)(5)). Issue it as an NSO instead.',
    )
    assert.match(
      problems.expiration_date!,
      /^Expires must be on or before 2031-01-15, five years from 2026-01-15, for an ISO, because transactions on 2026-01-15/,
    )
    assert.deepEqual(
      draftFieldProblems(
        pkg,
        isoDraft({ price: '0.385', expiration_date: '2031-01-15' }),
      ),
      {},
    )
  })

  test('R-ISO-10: ownership through family or entities counts from its recorded date', () => {
    const pkg = attributed(referenceCompany, 'sh-ira', '2025-06-01')
    assert.equal(tenPercentOwner(pkg, 'sh-ira', '2025-05-31'), false)
    assert.equal(tenPercentOwner(pkg, 'sh-ira', '2025-06-01'), true)
    const field = objectFields(pkg, 'stakeholder', 'sh-ira').find(
      f => f.key === 'ten_percent_owner_since',
    )
    assert.equal(field?.value, '2025-06-01')
    assert.deepEqual(pkg.stakeholders.find(s => s.id === 'sh-ira')!.comments, [
      'Owns more than 10% of voting power through family or entities (§424(d)) since: 2025-06-01',
    ])
    const { package: read } = readOcf(
      writeOcf(pkg, { asOf: today, generatedAt: `${today}T00:00:00Z` }),
    )
    const ira = read.stakeholders.find(s => s.id === 'sh-ira')!
    assert.equal(attributedTenPercentOwnerSince(ira), '2025-06-01')
    const cleared = saveObject(pkg, 'stakeholder', 'sh-ira', {
      ten_percent_owner_since: '',
    })
    assert.equal(
      cleared.package.stakeholders.find(s => s.id === 'sh-ira')!.comments,
      undefined,
    )
    assert.deepEqual(
      cleared.changes.map(c => [c.before, c.after]),
      [['2025-06-01', '']],
    )
    assert.match(
      objectFieldProblem(
        pkg,
        'stakeholder',
        'ten_percent_owner_since',
        'June',
        'sh-ira',
      )!,
      /^10% owner since must be a date/,
    )
  })
})

describe('issuing an ISO draft', () => {
  test('R-ISO-11: an exercise price below fair market value is refused under it', () => {
    assert.deepEqual(draftFieldProblems(referenceCompany, isoDraft()), {})
    assert.deepEqual(
      draftFieldProblems(referenceCompany, isoDraft({ price: '0.3499' })),
      {
        price:
          'Exercise price must be at least $0.35, the fair market value on 2026-01-15, for an ISO (IRC § 422(b)(4)). Issue it as an NSO instead.',
      },
    )
    assert.throws(
      () => draftIssuance(referenceCompany, 'low', isoDraft({ price: '0.30' })),
      (e: unknown) =>
        e instanceof EngineError && /at least \$0\.35/.test(e.message),
    )
    assert.deepEqual(
      draftFieldProblems(
        referenceCompany,
        isoDraft({ price: '0.30', compensation_type: 'OPTION_NSO' }),
      ),
      {},
    )
  })

  test('R-ISO-11: a 10% owner needs 110% of fair market value and five years at most', () => {
    const ada = (rest: Partial<DraftValue>) =>
      draftFieldProblems(
        referenceCompany,
        isoDraft({ stakeholder_id: 'sh-ada', ...rest }),
      )
    assert.deepEqual(ada({}), {
      price: `Exercise price must be at least $0.385, 110% of the fair market value on 2026-01-15, ${MORE_THAN_TEN}`,
      expiration_date: `Expires must be on or before 2031-01-15, five years from 2026-01-15, ${MORE_THAN_TEN}`,
    })
    assert.deepEqual(Object.keys(ada({ price: '0.3849' })), [
      'price',
      'expiration_date',
    ])
    assert.deepEqual(Object.keys(ada({ price: '0.385' })), ['expiration_date'])
    assert.deepEqual(ada({ price: '0.385', expiration_date: '2031-01-15' }), {})
    assert.deepEqual(
      Object.keys(ada({ price: '0.385', expiration_date: '2031-01-16' })),
      ['expiration_date'],
    )
  })

  test('R-ISO-11: the attribution makes a small holder a 10% owner for grants from its date', () => {
    const draft = isoDraft({ stakeholder_id: 'sh-ira' })
    assert.deepEqual(draftFieldProblems(referenceCompany, draft), {})
    const pkg = attributed(referenceCompany, 'sh-ira', '2026-01-15')
    assert.deepEqual(Object.keys(draftFieldProblems(pkg, draft)), [
      'price',
      'expiration_date',
    ])
    assert.deepEqual(
      draftFieldProblems(
        pkg,
        isoDraft({
          stakeholder_id: 'sh-ira',
          date: '2026-01-14',
          expiration_date: '2036-01-14',
        }),
      ),
      {},
    )
  })

  test('R-ISO-11: without a valuation the price cannot be verified', () => {
    assert.deepEqual(
      draftFieldProblems(
        referenceCompany,
        isoDraft({
          date: '2023-03-10',
          price: '0.10',
          expiration_date: '2033-03-10',
        }),
      ),
      {
        price:
          'Exercise price must be checked against the ISO conditions, but there is no valuation of its stock class on or before 2023-03-10 (IRC § 422(b)(4)). Issue it as an NSO instead.',
      },
    )
  })

  test('R-ISO-9: a split since the valuation is compared exactly in the grant’s units', () => {
    const split = withTransactions(referenceCompany, [
      {
        id: 'tx-split',
        object_type: 'TX_STOCK_CLASS_SPLIT',
        date: '2025-12-01',
        stock_class_id: 'cls-common',
        split_ratio: { numerator: '3', denominator: '1' },
      },
    ])
    assert.deepEqual(
      draftFieldProblems(split, isoDraft({ price: '0.1166666667' })),
      {},
    )
    assert.match(
      draftFieldProblems(split, isoDraft({ price: '0.1166666666' })).price!,
      /at least \$0\.1166666667, the fair market value on 2026-01-15/,
    )
  })
})

const reference = (securityId: string) =>
  issuanceOf(referenceCompany, securityId) as EquityCompensationIssuance

const withGrant = (changes: Partial<EquityCompensationIssuance>): Package => ({
  ...referenceCompany,
  transactions: referenceCompany.transactions.map(tx =>
    tx.id === 'tx-sec-opt-1'
      ? ({ ...reference('sec-opt-1'), ...changes } as SecurityIssuance)
      : tx,
  ),
})

const clerical = { reason: 'clerical', today, effective: '' } as const
const amendment = { reason: 'amendment', today, effective: today } as const

const fieldProblems = (
  pkg: Package,
  securityId: string,
  changes: Record<string, string>,
  context: Parameters<typeof previewModification>[3] = clerical,
) => previewModification(pkg, securityId, changes, context).fieldProblems

describe('modifying an ISO', () => {
  test('R-APPEND-19: a clerical correction re-tests the grant on its issue date', () => {
    assert.deepEqual(
      fieldProblems(referenceCompany, 'sec-opt-1', { exercise_price: '0.09' }),
      {
        exercise_price:
          'Exercise price must be at least $0.10, the fair market value on 2023-07-01, for an ISO (IRC § 422(b)(4)). Make it an NSO instead.',
      },
    )
    assert.match(
      fieldProblems(referenceCompany, 'sec-opt-1', { date: '2024-08-01' })!
        .exercise_price!,
      /at least \$0\.35, the fair market value on 2024-08-01/,
    )
    assert.deepEqual(
      Object.keys(
        fieldProblems(referenceCompany, 'sec-opt-1', {
          stakeholder_id: 'sh-ada',
        })!,
      ),
      ['exercise_price'],
    )
    assert.match(
      fieldProblems(referenceCompany, 'sec-opt-3', {
        compensation_type: 'OPTION_ISO',
      })!.exercise_price!,
      /at least \$0\.35, the fair market value on 2025-03-31, for an ISO \(IRC § 422\(b\)\(4\)\)\. Keep it an NSO\.$/,
    )
  })

  test('R-APPEND-19: an amendment that lowers the price is a new grant on its effective date', () => {
    const pkg = withGrant({
      exercise_price: { amount: '0.50', currency: 'USD' },
    })
    assert.match(
      fieldProblems(pkg, 'sec-opt-1', { exercise_price: '0.20' }, amendment)!
        .exercise_price!,
      /at least \$0\.35, the fair market value on 2026-01-01/,
    )
    assert.equal(
      fieldProblems(pkg, 'sec-opt-1', { exercise_price: '0.20' }),
      undefined,
      'corrected, it is tested on its grant date',
    )
    assert.equal(
      fieldProblems(pkg, 'sec-opt-1', { exercise_price: '0.60' }, amendment),
      undefined,
    )
  })

  test('R-APPEND-19: each repricing must meet fair market value on its effective date', () => {
    const pkg = {
      ...referenceCompany,
      valuations: [
        ...referenceCompany.valuations,
        {
          ...referenceCompany.valuations[0]!,
          id: 'lower-value',
          effective_date: '2025-12-01',
          board_approval_date: '2025-12-01',
          price_per_share: { amount: '0.05', currency: 'USD' },
        },
      ],
    }
    const { package: repriced } = modifyIssuance(
      pkg,
      'sec-opt-1',
      { exercise_price: '0.05' },
      { ...amendment, effective: '2025-12-01' },
    )
    const problems = fieldProblems(
      repriced,
      'sec-opt-1',
      { exercise_price: '0.04' },
      amendment,
    )
    assert.match(
      problems!.exercise_price!,
      /at least \$0\.05, the fair market value on 2026-01-01/,
    )
  })

  test('R-APPEND-19: a condition the grant already failed does not block other changes', () => {
    const pkg = withGrant({
      exercise_price: { amount: '0.05', currency: 'USD' },
    })
    assert.equal(
      fieldProblems(pkg, 'sec-opt-1', { exercise_price: '0.06' }),
      undefined,
    )
    assert.equal(
      fieldProblems(pkg, 'sec-opt-1', { quantity: '100000' }),
      undefined,
    )
    assert.match(
      fieldProblems(
        withGrant({ exercise_price: { amount: '0.11', currency: 'USD' } }),
        'sec-opt-1',
        { stakeholder_id: 'sh-ada' },
      )!.expiration_date!,
      /on or before 2028-07-01, five years from 2023-07-01/,
    )
  })

  test('R-APPEND-19: failing the 110% floor does not allow crossing below fair market value', () => {
    const pkg = attributed(
      withGrant({
        exercise_price: { amount: '0.105', currency: 'USD' },
        expiration_date: '2028-07-01',
      }),
      'sh-dev',
      '2023-01-01',
    )
    assert.match(
      fieldProblems(pkg, 'sec-opt-1', { exercise_price: '0.09' })!
        .exercise_price!,
      /at least \$0\.10, the fair market value on 2023-07-01/,
    )
  })

  test('R-APPEND-17: extending a 10% owner’s ISO tests 110% and five years from the new grant', () => {
    const windows = windowsValue([
      { reason: 'VOLUNTARY_OTHER', period: 6, period_type: 'MONTHS' },
      { reason: 'INVOLUNTARY_OTHER', period: 90, period_type: 'DAYS' },
      { reason: 'INVOLUNTARY_WITH_CAUSE', period: 0, period_type: 'DAYS' },
    ])
    const ada = withGrant({
      stakeholder_id: 'sh-ada',
      exercise_price: { amount: '0.50', currency: 'USD' },
    })
    const amended = modifyIssuance(
      ada,
      'sec-opt-1',
      { termination_exercise_windows: windows },
      amendment,
    )
    assert.equal(
      isoDisqualification(
        amended.package.transactions.find(tx => tx.id === 'tx-sec-opt-1')!,
      ),
      '2025-12-31',
    )
    assert.match(
      amended.notices.join(' '),
      /new grant on 2026-01-01 \(26 CFR § 1\.424-1\(e\)\)\. Its holder owns more than 10% of the voting power, and it is exercisable after 2031-01-01, five years from 2026-01-01 \(IRC § 422\(b\)\(6\), \(c\)\(5\)\), so exercises after 2025-12-31 are NSO exercises/,
    )
    const qualifying = modifyIssuance(
      withGrant({
        stakeholder_id: 'sh-ada',
        exercise_price: { amount: '0.385', currency: 'USD' },
        expiration_date: '2030-12-31',
      }),
      'sec-opt-1',
      { termination_exercise_windows: windows },
      amendment,
    )
    assert.equal(
      isoDisqualification(
        qualifying.package.transactions.find(tx => tx.id === 'tx-sec-opt-1')!,
      ),
      undefined,
    )
    const underpriced = modifyIssuance(
      withGrant({
        stakeholder_id: 'sh-ada',
        exercise_price: { amount: '0.38', currency: 'USD' },
        expiration_date: '2030-12-31',
      }),
      'sec-opt-1',
      { termination_exercise_windows: windows },
      amendment,
    )
    assert.match(
      underpriced.notices.join(' '),
      /below 110% of the fair market value on 2026-01-01, \$0\.385/,
    )
  })
})

describe('ISOs already on the ledger', () => {
  const adaGrant = withTransactions(referenceCompany, [
    {
      ...reference('sec-opt-1'),
      id: 'tx-sec-opt-ada',
      security_id: 'sec-opt-ada',
      custom_id: 'OPT-ADA',
      date: '2024-08-01',
      stakeholder_id: 'sh-ada',
      exercise_price: { amount: '0.35', currency: 'USD' },
      expiration_date: '2034-08-01',
    },
  ])

  test('R-ISO-12: a grant that failed the conditions is reported, all NSO, without refusing the ledger', () => {
    validateLedger(adaGrant, today)
    const report = isoLimit(adaGrant, 'sh-ada', today)
    assert.deepEqual(report.grants, [])
    assert.deepEqual(report.skipped, [])
    const [grant] = report.ineligible
    assert.equal(grant!.customId, 'OPT-ADA')
    assert.equal(
      grant!.reason,
      'its holder owns more than 10% of the voting power, and its exercise price is below 110% of the fair market value on 2024-08-01, $0.385, and it is exercisable after 2029-08-01, five years from 2024-08-01 (IRC § 422(b)(6), (c)(5))',
    )
    assert.equal(grant!.shares.toFixed(), '120000')
  })

  test('R-ISO-12: a known term failure needs no annual valuation to report all shares as NSO', () => {
    const report = isoLimit({ ...adaGrant, valuations: [] }, 'sh-ada', today)
    assert.deepEqual(report.grants, [])
    assert.deepEqual(report.skipped, [])
    assert.equal(report.ineligible[0]!.shares.toFixed(), '120000')
    assert.match(report.ineligible[0]!.reason, /exercisable after 2029-08-01/)
  })

  test('R-ISO-12: a grant that fails uses none of the year’s limit', () => {
    const below = withGrant({
      exercise_price: { amount: '0.05', currency: 'USD' },
    })
    const report = isoLimit(
      withTransactions(below, [
        {
          ...reference('sec-opt-1'),
          id: 'tx-sec-opt-big',
          security_id: 'sec-opt-big',
          custom_id: 'OPT-9',
          date: '2024-08-01',
          quantity: '1000000',
          exercise_price: { amount: '0.35', currency: 'USD' },
          expiration_date: '2034-08-01',
          vesting_terms_id: 'vt-4y-1y',
        },
      ]),
      'sh-dev',
      '2026-12-31',
    )
    const opt1 = report.ineligible.find(g => g.customId === 'OPT-1')!
    assert.match(opt1.reason, /below the fair market value on 2023-07-01/)
    assert.equal(report.grants.length, 1)
    // Without OPT-1's $3,000 in 2025, $100,000 buys 285,714 shares at $0.35.
    const big = report.grants.find(g => g.customId === 'OPT-9')!
    assert.equal(big.years.find(y => y.year === 2025)!.iso.toFixed(), '285714')
  })

  test('R-ISO-12: conditions that cannot be tested leave the split undetermined', () => {
    const report = isoLimit(
      withGrant({ exercise_price: { amount: '0.10', currency: 'EUR' } }),
      'sh-dev',
      today,
    )
    assert.deepEqual(report.grants, [])
    assert.match(
      report.skipped[0]!.reason,
      /can't be determined: its exercise price and the valuation differ in currency/,
    )
  })
})

describe('amended ISOs', () => {
  test('R-ISO-12: replaced grant terms leave the original eligibility undetermined', () => {
    // Ada holds over 10%, so extending her 2023 grant to 2031 breaks the five years from 2023.
    const granted = withGrant({
      stakeholder_id: 'sh-ada',
      exercise_price: { amount: '0.40', currency: 'USD' },
      expiration_date: '2028-07-01',
    })
    const { package: extended } = modifyIssuance(
      granted,
      'sec-opt-1',
      { expiration_date: '2031-01-01' },
      amendment,
    )
    assert.match(
      isoLimit(extended, 'sh-ada', today).ineligible[0]!.reason,
      /exercisable after 2028-07-01, five years from 2023-07-01/,
    )
    const report = isoLimit(extended, 'sh-ada', today, {
      amendedGrantTerms: new Set(['sec-opt-1']),
    })
    assert.deepEqual(report.ineligible, [])
    assert.deepEqual(report.grants, [])
    assert.match(
      report.skipped[0]!.reason,
      /original terms changed by amendment/,
    )
  })

  test('R-APPEND-19: an amendment cannot make an option an ISO', () => {
    assert.deepEqual(
      fieldProblems(
        referenceCompany,
        'sec-opt-3',
        { compensation_type: 'OPTION_ISO' },
        amendment,
      ),
      {
        compensation_type:
          "Type can't become ISO by amendment. Cancel this option and issue a new ISO grant.",
      },
    )
  })
})
