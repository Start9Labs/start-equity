import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { exercise } from './exercise.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import {
  isoDisqualification,
  isoLimit,
  setIsoDisqualification,
  type IsoTermination,
} from './iso.ts'
import { modifyIssuance } from './modify.ts'
import type { EquityCompensationIssuance } from './ocf/index.ts'
import { readOcf, writeOcf } from './ocf/files.ts'
import { issuanceOf, withTransactions, type Package } from './package.ts'
import { cancellation } from './record.ts'
import { terminate } from './termination.ts'
import { windowsValue } from './windows.ts'

const asOf = '2026-12-31'

const bigGrant = (rest: Partial<EquityCompensationIssuance> = {}): Package =>
  withTransactions(referenceCompany, [
    {
      id: 'tx-sec-opt-big',
      object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE',
      security_id: 'sec-opt-big',
      custom_id: 'OPT-9',
      date: '2024-08-01',
      stakeholder_id: 'sh-dev',
      stock_plan_id: 'plan-2023',
      stock_class_id: 'cls-common',
      compensation_type: 'OPTION_ISO',
      option_grant_type: 'ISO',
      quantity: '1000000',
      exercise_price: { amount: '0.35', currency: 'USD' },
      expiration_date: '2034-08-01',
      termination_exercise_windows: [],
      security_law_exemptions: [],
      vesting_terms_id: 'vt-4y-1y',
      ...rest,
    },
    {
      id: 'tx-sec-opt-big-start',
      object_type: 'TX_VESTING_START',
      security_id: 'sec-opt-big',
      date: '2024-08-01',
      vesting_condition_id: 'start',
    },
  ])

const year = (report: ReturnType<typeof isoLimit>, id: string, y: number) => {
  const found = report.grants
    .find(g => g.securityId === id)!
    .years.find(entry => entry.year === y)!
  return [found.iso.toFixed(), found.nso.toFixed()]
}

describe('the $100,000 ISO limit', () => {
  test('a small grant is all ISO, valued at the 409A price at grant', () => {
    const report = isoLimit(referenceCompany, 'sh-dev', asOf)
    const [grant] = report.grants
    assert.equal(grant!.customId, 'OPT-1')
    assert.deepEqual(grant!.fmv, { amount: '0.1', currency: 'USD' })
    assert.equal(grant!.iso.toFixed(), '120000')
    assert.equal(grant!.nso.toFixed(), '0')
  })

  test('what first vests beyond the year’s limit is NSO, earlier grants first', () => {
    const report = isoLimit(bigGrant(), 'sh-dev', asOf)
    // OPT-1 takes $3,000 of 2025 (30,000 at $0.10); $97,000 buys 277,142 shares at $0.35.
    assert.deepEqual(year(report, 'sec-opt-1', 2025), ['30000', '0'])
    assert.deepEqual(year(report, 'sec-opt-big', 2025)[0], '277142')
    const big = report.grants.find(g => g.securityId === 'sec-opt-big')!
    assert.equal(big.iso.plus(big.nso).toFixed(), '1000000')
    assert.ok(big.nso.gt(0))
  })

  test('an early-exercisable grant counts in full in its grant year', () => {
    const report = isoLimit(
      bigGrant({ early_exercisable: true }),
      'sh-dev',
      asOf,
    )
    // OPT-1 takes $4,250 of 2024 (42,500 at $0.10); $95,750 buys 273,571 shares at $0.35.
    assert.deepEqual(year(report, 'sec-opt-big', 2024), ['273571', '726429'])
  })

  test('a cancellation only releases capacity in later calendar years', () => {
    const pkg = bigGrant()
    const afterCancellation = (date: string, quantity: string) =>
      isoLimit(
        withTransactions(
          pkg,
          cancellation(
            pkg,
            'sec-opt-1',
            { date, quantity, reason: 'Departed', returnToPool: false },
            () => 'tx-iso-cancellation',
          ),
        ),
        'sh-dev',
        asOf,
      )
    assert.equal(
      year(afterCancellation('2024-12-31', '77500'), 'sec-opt-big', 2025)[0],
      '285714',
    )
    assert.equal(
      year(afterCancellation('2025-01-01', '75000'), 'sec-opt-big', 2025)[0],
      '277142',
    )
  })

  test('cancellation does not count a tranche after the contractual expiry', () => {
    const pkg = bigGrant({
      expiration_date: '2025-08-01',
      vestings: [{ date: '2025-10-01', amount: '1000000' }],
    })
    const cancelled = withTransactions(
      pkg,
      cancellation(
        pkg,
        'sec-opt-big',
        {
          date: '2025-07-01',
          quantity: '1000000',
          reason: 'Cancelled',
          returnToPool: false,
        },
        () => 'tx-cancel-before-expiry',
      ),
    )
    const report = isoLimit(cancelled, 'sh-dev', asOf)
    assert.deepEqual(report.grants.find(g => g.customId === 'OPT-9')!.years, [])
  })

  test('unknown USD value blocks the later grant in a shared year', () => {
    const pkg = bigGrant()
    const report = isoLimit(
      {
        ...pkg,
        valuations: pkg.valuations.map(v =>
          v.id === 'val-2023'
            ? { ...v, price_per_share: { amount: '0.10', currency: 'EUR' } }
            : v,
        ),
      },
      'sh-dev',
      asOf,
    )
    assert.deepEqual(report.grants, [])
    assert.match(
      report.skipped.find(g => g.customId === 'OPT-1')!.reason,
      /not in USD/,
    )
    assert.match(
      report.skipped.find(g => g.customId === 'OPT-9')!.reason,
      /2025: Grant OPT-1/,
    )
  })

  test('pre-grant vesting never counts before the grant year', () => {
    const pkg = bigGrant({
      vestings: [{ date: '2023-12-31', amount: '1000000' }],
    })
    const report = isoLimit(pkg, 'sh-dev', asOf)
    assert.deepEqual(
      report.grants.find(g => g.customId === 'OPT-9')!.years.map(y => y.year),
      [2024],
    )
  })

  test('valuation and shares use the original units of a plan-only option', () => {
    // Its own class and plan, so the splits leave the reference company's common stock alone.
    const granted = bigGrant({
      stock_class_id: undefined,
      stock_plan_id: 'plan-new',
    })
    const common = granted.stockClasses.find(c => c.id === 'cls-common')!
    const pkg = withTransactions(
      {
        ...granted,
        stockClasses: [
          ...granted.stockClasses,
          {
            ...common,
            id: 'cls-new',
            name: 'New Common',
            default_id_prefix: 'NC-',
          },
        ],
        stockPlans: [
          ...granted.stockPlans,
          {
            id: 'plan-new',
            object_type: 'STOCK_PLAN',
            plan_name: 'New Plan',
            initial_shares_reserved: '1500000',
            stock_class_ids: ['cls-new'],
            default_cancellation_behavior: 'RETURN_TO_POOL',
          },
        ],
        valuations: [
          ...granted.valuations,
          {
            id: 'val-new',
            object_type: 'VALUATION',
            valuation_type: '409A',
            stock_class_id: 'cls-new',
            price_per_share: { amount: '0.35', currency: 'USD' },
            effective_date: '2024-07-15',
          },
        ],
      },
      [
        {
          id: 'split-before-grant',
          object_type: 'TX_STOCK_CLASS_SPLIT',
          date: '2024-07-31',
          stock_class_id: 'cls-new',
          split_ratio: { numerator: '2', denominator: '1' },
        },
        {
          id: 'split-after-grant',
          object_type: 'TX_STOCK_CLASS_SPLIT',
          date: '2025-07-01',
          stock_class_id: 'cls-new',
          split_ratio: { numerator: '3', denominator: '2' },
        },
      ],
    )
    const before = isoLimit(pkg, 'sh-dev', '2025-06-30')
    const after = isoLimit(pkg, 'sh-dev', '2025-07-01')
    assert.deepEqual(after, before)
    const big = after.grants.find(g => g.customId === 'OPT-9')!
    assert.deepEqual(big.fmv, { amount: '0.175', currency: 'USD' })
    assert.equal(big.iso.plus(big.nso).toFixed(), '1000000')
  })

  const exerciseThenAccelerate = (pkg: Package) => {
    let id = 0
    const done = exercise(
      pkg,
      'sec-opt-big',
      {
        date: '2025-10-01',
        quantity: '277142',
        customId: 'CS-999',
        consideration: '',
      },
      () => `tx-iso-exercise-${id++}`,
    )
    return withTransactions(pkg, [
      ...done.transactions,
      {
        id: 'tx-iso-acceleration',
        object_type: 'TX_VESTING_ACCELERATION',
        security_id: 'sec-opt-1',
        date: '2025-10-02',
        quantity: '40000',
        reason_text: 'Acceleration after exercise',
      },
    ])
  }

  test('a later acceleration cannot rewrite an earlier exercise as NSO', () => {
    const report = isoLimit(exerciseThenAccelerate(bigGrant()), 'sh-dev', asOf)
    assert.equal(report.grants.length, 0)
    assert.match(
      report.skipped.find(g => g.customId === 'OPT-9')!.reason,
      /2025.*original ISO allocation/,
    )
  })

  test('R-ISO-12: accelerating a non-qualifying grant cannot block another grant’s split', () => {
    const pkg = bigGrant()
    const below = {
      ...pkg,
      transactions: pkg.transactions.map(tx =>
        tx.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE' &&
        tx.security_id === 'sec-opt-1'
          ? { ...tx, exercise_price: { amount: '0.05', currency: 'USD' } }
          : tx,
      ),
    }
    const report = isoLimit(exerciseThenAccelerate(below), 'sh-dev', asOf)
    assert.deepEqual(report.skipped, [])
    assert.equal(report.ineligible[0]!.securityId, 'sec-opt-1')
    assert.equal(year(report, 'sec-opt-big', 2025)[0], '285714')
  })
})

describe('ISO treatment after termination', () => {
  test('the employment deadline is 3 months after, 12 for disability, and absent for death', () => {
    const until = (type: IsoTermination['type']) =>
      isoLimit(referenceCompany, 'sh-dev', asOf, {
        terminations: [{ date: '2025-07-01', type }],
      }).grants[0]?.isoUntil
    assert.equal(until('VOLUNTARY_OTHER'), '2025-10-01')
    assert.equal(until('INVOLUNTARY_DISABILITY'), '2026-07-01')
    assert.equal(until('INVOLUNTARY_DEATH'), undefined)
  })

  test('an OCF termination sets the employment deadline without legacy metadata', () => {
    const pkg = withTransactions(referenceCompany, [
      {
        id: 'termination',
        object_type: 'CE_STAKEHOLDER_STATUS',
        date: '2025-07-01',
        stakeholder_id: 'sh-dev',
        new_status: 'TERMINATION_INVOLUNTARY_DISABILITY',
      },
    ])
    assert.equal(
      isoLimit(pkg, 'sh-dev', asOf).grants[0]?.isoUntil,
      '2026-07-01',
    )
  })

  test('R-ISO-7: an extended window moves the last day to exercise, not the employment deadline', () => {
    const departed = terminate(
      referenceCompany,
      'sh-dev',
      { date: '2025-07-01', type: 'VOLUNTARY_OTHER', relationship: '' },
      asOf,
      (
        n => () =>
          `termination-${++n}`
      )(0),
    ).package
    const deadlines = (pkg: Package) =>
      isoLimit(pkg, 'sh-dev', asOf).grants.map(g => [g.isoUntil, g.expires])
    assert.deepEqual(deadlines(departed), [['2025-10-01', '2025-09-29']])
    const extended = modifyIssuance(
      departed,
      'sec-opt-1',
      {
        termination_exercise_windows: windowsValue([
          { reason: 'VOLUNTARY_OTHER', period: 1, period_type: 'YEARS' },
        ]),
      },
      { reason: 'clerical', today: asOf, effective: '' },
    ).package
    assert.deepEqual(deadlines(extended), [['2025-10-01', '2026-07-01']])
  })

  test('R-ISO-3: a legacy shortened expiration still uses the grant term for the split', () => {
    const date = '2025-07-01'
    let id = 0
    const { package: departed } = terminate(
      referenceCompany,
      'sh-dev',
      { date, type: 'VOLUNTARY_OTHER', relationship: '' },
      asOf,
      () => `legacy-termination-${++id}`,
    )
    const expires = '2025-09-29'
    const pkg = {
      ...departed,
      transactions: departed.transactions
        .filter(tx => tx.object_type !== 'CE_STAKEHOLDER_STATUS')
        .map(tx =>
          tx.id === 'tx-sec-opt-1' ? { ...tx, expiration_date: expires } : tx,
        ),
    }
    const [grant] = isoLimit(pkg, 'sh-dev', asOf, {
      terminations: [{ date, type: 'VOLUNTARY_OTHER' }],
      shortenedExpirations: [
        { securityId: 'sec-opt-1', date, granted: '2033-07-01' },
      ],
    }).grants
    assert.ok(grant)
    assert.equal(grant.expires, expires)
    assert.equal(grant.iso.toFixed(), '72500')
  })

  test('a termination applies to existing grants, not new grants after rehire', () => {
    const pkg = bigGrant({ date: '2025-08-01' })
    const terminations: IsoTermination[] = [
      { date: '2026-06-01', type: 'INVOLUNTARY_DISABILITY' },
      { date: '2025-07-01', type: 'VOLUNTARY_OTHER' },
    ]
    const untils = (date: string) =>
      isoLimit(pkg, 'sh-dev', date, { terminations }).grants.map(g => [
        g.customId,
        g.isoUntil,
      ])
    assert.deepEqual(untils('2025-06-30'), [['OPT-1', undefined]])
    assert.deepEqual(untils('2025-12-31'), [
      ['OPT-1', '2025-10-01'],
      ['OPT-9', undefined],
    ])
    assert.deepEqual(untils(asOf), [
      ['OPT-1', '2025-10-01'],
      ['OPT-9', '2027-06-01'],
    ])
  })
})

describe('ISO disqualification', () => {
  const disqualified = (date: string) =>
    bigGrant({ comments: [`ISO disqualification date: ${date}`] })
  const grant = (pkg: Package) =>
    isoLimit(pkg, 'sh-dev', asOf).grants.find(g => g.customId === 'OPT-9')!

  test('R-ISO-8: later years fall outside the limit, earlier ones stay counted', () => {
    const {
      years,
      iso,
      nso,
      outsideLimit,
      disqualified: date,
    } = grant(disqualified('2025-06-30'))
    assert.equal(date, '2025-06-30')
    assert.deepEqual(
      years.map(y => y.year),
      [2025],
    )
    const counted = years[0]!.shares
    assert.equal(outsideLimit.plus(counted).toFixed(), '1000000')
    assert.equal(iso.plus(nso).toFixed(), '1000000')
    assert.equal(nso.minus(years[0]!.nso).toFixed(), outsideLimit.toFixed())
    const never = grant(disqualified('2024-07-31'))
    assert.deepEqual(never.years, [])
    assert.equal(never.outsideLimit.toFixed(), '1000000')
  })

  test('R-ISO-8: the date travels in an issuance comment through OCF', () => {
    const pkg = disqualified('2025-06-30')
    const { package: read } = readOcf(
      writeOcf(pkg, { asOf, generatedAt: `${asOf}T00:00:00Z` }),
    )
    assert.equal(
      isoDisqualification(issuanceOf(read, 'sec-opt-big')!),
      '2025-06-30',
    )
    const issuance = { ...issuanceOf(pkg, 'sec-opt-big')! } as Record<
      string,
      unknown
    >
    setIsoDisqualification(issuance, '')
    assert.equal(issuance['comments'], undefined)
  })
})
