import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { classSplit, poolReturn } from './events.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { snapshot, validateAppendedVesting, validateLedger } from './ledger.ts'
import {
  isIssuance,
  isVestingTransaction,
  type TerminationWindow,
  type VestingTerms,
} from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { EngineError, withTransactions, type Package } from './package.ts'
import { repurchase } from './record.ts'
import {
  describeRepurchaseRight,
  describeRepurchaseRights,
  describeRepurchaseTerms,
  repurchaseRights,
  repurchaseTermsFieldProblems,
  repurchaseTermsProblem,
  type RepurchaseTerms,
  type RepurchaseTermsBook,
} from './repurchase.ts'
import { terminate } from './termination.ts'

const ids = (prefix = 'new') => {
  let n = 0
  return () => `${prefix}-${++n}`
}

const refuses = (run: () => unknown, message: RegExp) =>
  assert.throws(
    run,
    (e: unknown) => e instanceof EngineError && message.test(e.message),
  )

const planTerms: RepurchaseTerms = {
  unvested: { price: 'COST', period: 90, period_type: 'DAYS' },
  vested: { price: 'FMV', period: 6, period_type: 'MONTHS' },
}
const book = (
  terms: RepurchaseTerms = planTerms,
  securities: RepurchaseTermsBook['securities'] = {},
): RepurchaseTermsBook => ({ plans: { 'plan-2023': terms }, securities })

/** The reference company's ledger through a date, without vesting for later issuances. */
const fixtureThrough = (date: string): Package => {
  const kept = referenceCompany.transactions.filter(tx => tx.date <= date)
  const issued = new Set(
    kept.flatMap(tx => (isIssuance(tx) ? [tx.security_id] : [])),
  )
  return {
    ...referenceCompany,
    transactions: kept.filter(
      tx => !isVestingTransaction(tx) || issued.has(tx.security_id),
    ),
  }
}

/** Cleo, holding RSA CS-3 (100,000 at $0.001, half vested), leaves on June 1, 2024. */
const departed = (
  pkg: Package = referenceCompany,
  type: TerminationWindow['reason'] = 'VOLUNTARY_OTHER',
) =>
  terminate(
    pkg,
    'sh-cleo',
    { date: '2024-06-01', type, relationship: '' },
    '2026-01-01',
    ids(),
  ).package

const rightsOn = (pkg: Package, terms: RepurchaseTermsBook, asOf: string) =>
  repurchaseRights(pkg, terms, snapshot(pkg, asOf))

const summary = (pkg: Package, terms: RepurchaseTermsBook, asOf: string) =>
  rightsOn(pkg, terms, asOf).map(r => ({
    id: r.customId,
    shares: r.shares,
    quantity: r.quantity,
    price: r.pricePerShare?.amount ?? r.problem ?? r.price,
    deadline: r.deadline,
  }))

describe('repurchase rights', () => {
  test('a termination opens the plan’s rights, priced at cost and at fair market value', () => {
    const pkg = departed()
    assert.deepEqual(summary(pkg, book(), '2024-06-01'), [
      {
        id: 'CS-3',
        shares: 'unvested',
        quantity: '50000',
        price: '0.001',
        deadline: '2024-08-30',
      },
      {
        id: 'CS-3',
        shares: 'vested',
        quantity: '50000',
        price: '0.1',
        deadline: '2024-12-01',
      },
    ])
    assert.deepEqual(rightsOn(referenceCompany, book(), '2024-06-01'), [])
    assert.deepEqual(
      summary(pkg, { plans: {}, securities: {} }, '2024-06-01'),
      [],
    )
  })

  test('the lower of cost and fair market value, a forfeit, and a certificate’s own terms', () => {
    const pkg = departed()
    const lower = book({
      unvested: {
        price: 'LOWER_OF_COST_AND_FMV',
        period: 1,
        period_type: 'YEARS',
      },
      vested: null,
    })
    assert.deepEqual(summary(pkg, lower, '2024-06-01'), [
      {
        id: 'CS-3',
        shares: 'unvested',
        quantity: '50000',
        price: '0.001',
        deadline: '2025-06-01',
      },
    ])
    const own = book(planTerms, {
      'sec-cs-3': {
        unvested: { price: 'FORFEIT', period: 0, period_type: 'DAYS' },
        vested: null,
      },
    })
    const [right] = rightsOn(pkg, own, '2024-06-01')
    assert.equal(right?.source, 'security')
    assert.equal(right?.pricePerShare, undefined)
    assert.equal(right?.price, 'FORFEIT')
    assert.equal(right?.deadline, '2024-06-01')
  })

  test('a right closes when its period ends or its shares are taken back', () => {
    const pkg = departed()
    assert.deepEqual(
      summary(pkg, book(), '2024-09-01').map(r => r.shares),
      ['vested'],
    )
    const [unvested, vested] = rightsOn(pkg, book(), '2024-07-01')
    assert.equal(unvested?.recordProblem, undefined)
    assert.match(vested?.recordProblem ?? '', /later entry on 2025-02-28/)
    const bought = withTransactions(
      pkg,
      repurchase(
        pkg,
        'sec-cs-3',
        {
          date: '2024-07-01',
          quantity: '50000',
          price: { amount: '0.001', currency: 'USD' },
          consideration: '',
          returnToPool: false,
        },
        ids('buyback'),
      ),
    )
    const [remaining] = rightsOn(bought, book(), '2024-07-01')
    assert.equal(remaining?.shares, 'vested')
    assert.equal(remaining?.quantity, '50000')
    assert.equal(remaining?.recordProblem, undefined)
  })

  test('R-APPEND-13: a vested-only repurchase keeps the unvested shares on a balance', () => {
    const date = '2024-07-01'
    const pkg = departed(fixtureThrough(date))
    const transactions = repurchase(
      pkg,
      'sec-cs-3',
      {
        date,
        quantity: '50000',
        price: { amount: '0.1', currency: 'USD' },
        consideration: '',
        returnToPool: false,
        vestedOnly: { balanceCustomId: 'CS-9' },
      },
      ids('vested'),
    )
    const bought = withTransactions(pkg, transactions)
    assertValidOcf(bought)
    validateLedger(bought, '2025-01-01')
    const balance = transactions.find(
      tx => tx.object_type === 'TX_STOCK_ISSUANCE',
    )!
    assert.ok('vestings' in balance)
    assert.deepEqual(balance.vestings, [
      { date: '2024-10-01', amount: '25000' },
      { date: '2025-04-01', amount: '25000' },
    ])
    const later = snapshot(bought, '2025-01-01').securities
    assert.equal(later.get('sec-cs-3')!.outstanding.toFixed(), '0')
    const kept = [...later.values()].find(s => s.customId === 'CS-9')!
    assert.equal(kept.unvested.toFixed(), '50000')
    assert.equal(kept.vested.toFixed(), '0')
    assert.deepEqual(
      summary(bought, book(), '2024-07-01').map(r => [
        r.id,
        r.shares,
        r.quantity,
        r.price,
      ]),
      [['CS-9', 'unvested', '50000', '0.001']],
    )
    refuses(
      () =>
        repurchase(
          pkg,
          'sec-cs-3',
          {
            date: '2024-07-01',
            quantity: '50001',
            price: { amount: '0.1', currency: 'USD' },
            consideration: '',
            returnToPool: false,
            vestedOnly: { balanceCustomId: 'CS-9' },
          },
          ids('vested'),
        ),
      /Only 50000 vested shares are outstanding/,
    )
  })

  test('R-REPO-7 and R-APPEND-13: a vested repurchase cannot replace a source with a subsequent removal', () => {
    const pkg = departed()
    const right = rightsOn(pkg, book(), '2024-07-01').find(
      r => r.shares === 'vested',
    )
    assert.ok(right?.pricePerShare && right.recordProblem)
    const { pricePerShare: price, recordProblem } = right
    assert.throws(
      () =>
        repurchase(
          pkg,
          right.securityId,
          {
            date: right.asOf,
            quantity: right.quantity,
            price,
            consideration: '',
            returnToPool: false,
            vestedOnly: { balanceCustomId: 'CS-9' },
          },
          ids('vested'),
        ),
      (e: unknown) => e instanceof EngineError && e.message === recordProblem,
    )
  })

  test('R-APPEND-13: the balance cannot round fractional vesting amounts', () => {
    const condition = (id: string, date: string, denominator: string) => ({
      id,
      portion: { numerator: '1', denominator },
      trigger: { type: 'VESTING_SCHEDULE_ABSOLUTE' as const, date },
      next_condition_ids: [],
    })
    const terms: VestingTerms = {
      id: 'fractional',
      object_type: 'VESTING_TERMS',
      name: 'Fractional',
      description: 'Half vests first, then a third and the remaining sixth.',
      allocation_type: 'FRACTIONAL',
      vesting_conditions: [
        condition('half', '2024-04-01', '2'),
        condition('third', '2024-10-01', '3'),
        condition('sixth', '2025-04-01', '6'),
      ],
    }
    const through = fixtureThrough('2024-07-01')
    const pkg: Package = {
      ...through,
      vestingTerms: [...through.vestingTerms, terms],
      transactions: through.transactions.map(tx =>
        tx.object_type === 'TX_STOCK_ISSUANCE' && tx.security_id === 'sec-cs-3'
          ? { ...tx, vesting_terms_id: terms.id, vestings: undefined }
          : tx,
      ),
    }
    refuses(
      () =>
        repurchase(
          pkg,
          'sec-cs-3',
          {
            date: '2024-07-01',
            quantity: '50000',
            price: { amount: '0.1', currency: 'USD' },
            consideration: '',
            returnToPool: false,
            vestedOnly: { balanceCustomId: 'CS-9' },
          },
          ids('vested'),
        ),
      /vesting amounts are not exact in OCF/,
    )
  })

  test('R-APPEND-13: a balance of a holder who stays keeps vesting on the source schedule', () => {
    const transactions = repurchase(
      referenceCompany,
      'sec-cs-2',
      {
        date: '2025-01-15',
        quantity: '500000',
        price: { amount: '0.35', currency: 'USD' },
        consideration: '',
        returnToPool: false,
        vestedOnly: { balanceCustomId: 'CS-9' },
      },
      ids('vested'),
    )
    const bought = withTransactions(referenceCompany, transactions)
    assertValidOcf(bought)
    const balanceOn = (date: string) =>
      [...snapshot(bought, date).securities.values()].find(
        s => s.customId === 'CS-9',
      )!
    assert.equal(balanceOn('2025-01-15').vested.toFixed(), '1500000')
    assert.equal(balanceOn('2025-01-15').unvested.toFixed(), '2000000')
    assert.equal(balanceOn('2027-01-15').vested.toFixed(), '3500000')
  })

  test('R-APPEND-14: a later edit cannot change which shares a vested repurchase took', () => {
    const transactions = repurchase(
      referenceCompany,
      'sec-cs-2',
      {
        date: '2025-01-15',
        quantity: '500000',
        price: { amount: '0.35', currency: 'USD' },
        consideration: '',
        returnToPool: false,
        vestedOnly: { balanceCustomId: 'CS-9' },
      },
      ids('vested'),
    )
    const bought = withTransactions(referenceCompany, transactions)
    const leaves = (date: string) =>
      terminate(
        bought,
        'sh-ben',
        { date, type: 'VOLUNTARY_OTHER', relationship: '' },
        '2026-01-01',
        ids('leaves'),
      )
    refuses(
      () => leaves('2024-01-15'),
      /This changes which shares were vested when CS-2 had vested shares repurchased on 2025-01-15/,
    )
    const after = leaves('2025-06-01').package
    validateLedger(after, '2026-01-01')
    const balance = [...snapshot(after, '2026-01-01').securities.values()].find(
      s => s.customId === 'CS-9',
    )!
    assert.equal(balance.vested.toFixed(), '1833333')
  })

  test('R-APPEND-14: a split later in ledger order on the same day does not invalidate a repurchase', () => {
    const date = '2025-01-15'
    const pkg = fixtureThrough(date)
    const bought = withTransactions(
      pkg,
      repurchase(
        pkg,
        'sec-cs-2',
        {
          date,
          quantity: '500000',
          price: { amount: '0.35', currency: 'USD' },
          consideration: '',
          returnToPool: false,
          vestedOnly: { balanceCustomId: 'CS-9' },
        },
        ids('vested'),
      ),
    )
    const split = classSplit(
      bought,
      'cls-common',
      { date, numerator: '2', denominator: '1' },
      () => 'split',
    )
    const after = withTransactions(bought, [split])
    validateAppendedVesting(bought, after, [split])
    const balance = [...snapshot(after, date).securities.values()].find(
      s => s.customId === 'CS-9',
    )!
    assert.equal(balance.vested.toFixed(), '3000000')
    assert.equal(balance.unvested.toFixed(), '4000000')
  })

  test('R-APPEND-14: a pool return can include shares from several removals', () => {
    const pkg = withTransactions(departed(fixtureThrough('2024-07-01')), [
      {
        id: 'imported-removal',
        object_type: 'TX_STOCK_REPURCHASE',
        security_id: 'sec-cs-3',
        date: '2024-06-15',
        quantity: '10000',
        price: { amount: '0.001', currency: 'USD' },
      },
    ])
    const bought = withTransactions(
      pkg,
      repurchase(
        pkg,
        'sec-cs-3',
        {
          date: '2024-07-01',
          quantity: '50000',
          price: { amount: '0.1', currency: 'USD' },
          consideration: '',
          returnToPool: false,
          vestedOnly: { balanceCustomId: 'CS-9' },
        },
        ids('vested'),
      ),
    )
    const date = '2024-07-02'
    const returned = poolReturn(
      bought,
      'plan-2023',
      { date, securityId: 'sec-cs-3', quantity: '60000' },
      () => 'return',
    )
    const after = withTransactions(bought, [returned])
    validateAppendedVesting(bought, after, [returned])
    assert.equal(
      snapshot(after, date).securities.get('sec-cs-3')!.returnable.toFixed(),
      '0',
    )
  })

  test('prices follow a later split, and a missing valuation is named', () => {
    const own = {
      plans: {},
      securities: { 'sec-cs-2': { ...planTerms } },
    }
    const pkg = terminate(
      referenceCompany,
      'sh-ben',
      { date: '2025-08-01', type: 'VOLUNTARY_OTHER', relationship: '' },
      '2026-01-01',
      ids(),
    ).package
    assert.deepEqual(summary(pkg, own, '2025-08-01'), [
      {
        id: 'CS-2',
        shares: 'unvested',
        quantity: '1500000',
        price: '0.0001',
        deadline: '2025-10-30',
      },
      {
        id: 'CS-2',
        shares: 'vested',
        quantity: '2500000',
        price: '0.35',
        deadline: '2026-02-01',
      },
    ])
    const split = withTransactions(pkg, [
      classSplit(
        pkg,
        'cls-common',
        { date: '2025-09-01', numerator: '2', denominator: '1' },
        () => 'split',
      ),
    ])
    assert.deepEqual(
      summary(split, own, '2025-09-01').map(r => [r.quantity, r.price]),
      [
        ['3000000', '0.00005'],
        ['5000000', '0.175'],
      ],
    )
    const unvalued = departed({ ...referenceCompany, valuations: [] })
    assert.equal(
      summary(unvalued, book(), '2024-06-01')[1]?.price,
      'No valuation of the class on 2024-06-01',
    )
  })

  test('conflicting same-day valuations prevent a quote', () => {
    const valuation = referenceCompany.valuations[0]!
    const pkg = departed({
      ...referenceCompany,
      valuations: [
        ...referenceCompany.valuations,
        {
          ...valuation,
          id: 'conflicting-valuation',
          price_per_share: { amount: '0.11', currency: 'USD' },
        },
      ],
    })
    const vested = rightsOn(pkg, book(), '2024-06-01').find(
      r => r.shares === 'vested',
    )
    assert.equal(
      vested?.problem,
      'Conflicting valuations of the class on 2024-06-01',
    )
    assert.equal(vested?.pricePerShare, undefined)
  })

  test('an inexact higher price does not block an exact lower price', () => {
    const pkg = terminate(
      {
        ...referenceCompany,
        valuations: referenceCompany.valuations.map(valuation => ({
          ...valuation,
          price_per_share: { amount: '0.00003', currency: 'USD' },
        })),
      },
      'sh-ben',
      { date: '2025-08-01', type: 'VOLUNTARY_OTHER', relationship: '' },
      '2026-01-01',
      ids(),
    ).package
    const after = withTransactions(pkg, [
      classSplit(
        pkg,
        'cls-common',
        { date: '2025-09-01', numerator: '3', denominator: '1' },
        () => 'split',
      ),
    ])
    const [unvested, vested] = rightsOn(
      after,
      {
        plans: {},
        securities: {
          'sec-cs-2': {
            unvested: {
              price: 'LOWER_OF_COST_AND_FMV',
              period: 90,
              period_type: 'DAYS',
            },
            vested: planTerms.vested,
          },
        },
      },
      '2025-09-01',
    )
    const exactPrice = { amount: '0.00001', currency: 'USD' }
    assert.deepEqual(unvested?.pricePerShare, exactPrice)
    assert.equal(unvested?.recordProblem, undefined)
    assert.deepEqual(vested?.pricePerShare, exactPrice)
    assert.match(
      vested?.recordProblem ?? '',
      /balance purchase price.*not exact/,
    )
  })

  test('a repurchase can record a quote in the valuation currency', () => {
    const asOf = '2025-02-28'
    const pkg = departed({
      ...referenceCompany,
      valuations: referenceCompany.valuations.map(valuation => ({
        ...valuation,
        price_per_share: { ...valuation.price_per_share, currency: 'CAD' },
      })),
    })
    const onlyVested = book({
      unvested: null,
      vested: { price: 'FMV', period: 1, period_type: 'YEARS' },
    })
    const [right] = rightsOn(pkg, onlyVested, asOf)
    assert.ok(right?.pricePerShare)
    const [tx] = repurchase(
      pkg,
      right.securityId,
      {
        date: right.asOf,
        quantity: right.quantity,
        price: right.pricePerShare,
        consideration: '',
        returnToPool: false,
      },
      ids('buyback'),
    )
    assert.ok(tx?.object_type === 'TX_STOCK_REPURCHASE')
    assert.deepEqual(tx.price, { amount: '0.1', currency: 'CAD' })
  })

  test('a balance certificate keeps its source’s termination and terms', () => {
    const pkg = departed()
    assert.deepEqual(
      summary(pkg, book(), '2025-02-28').map(r => [r.id, r.shares, r.quantity]),
      [],
    )
    const long = book({
      unvested: null,
      vested: { price: 'FMV', period: 5, period_type: 'YEARS' },
    })
    assert.deepEqual(
      summary(pkg, long, '2025-02-28').map(r => [r.id, r.shares, r.quantity]),
      [['CS-6', 'vested', '75000']],
    )
  })

  test('a future balance link is not a source of rights', () => {
    const pkg = departed({
      ...referenceCompany,
      transactions: referenceCompany.transactions.map(tx =>
        tx.object_type === 'TX_STOCK_ISSUANCE' && tx.security_id === 'sec-cs-6'
          ? { ...tx, date: '2025-02-27' }
          : tx,
      ),
    })
    const terms = book({
      unvested: null,
      vested: { price: 'FMV', period: 5, period_type: 'YEARS' },
    })
    assert.deepEqual(
      rightsOn(pkg, terms, '2025-02-27').map(r => r.customId),
      ['CS-3'],
    )
    assert.deepEqual(
      rightsOn(pkg, terms, '2025-02-28').map(r => r.customId),
      ['CS-6'],
    )
  })

  test('terms are checked before they are saved', () => {
    assert.equal(repurchaseTermsProblem(planTerms), undefined)
    assert.equal(
      repurchaseTermsProblem({ unvested: null, vested: null }),
      undefined,
    )
    assert.equal(
      repurchaseTermsProblem({ unvested: null }),
      'Repurchase terms name both unvested and vested shares',
    )
    assert.equal(
      repurchaseTermsProblem({
        unvested: null,
        vested: { price: 'FORFEIT', period: 1, period_type: 'DAYS' },
      }),
      'Invalid price for vested shares',
    )
    assert.equal(
      repurchaseTermsProblem({
        unvested: { price: 'COST', period: 101, period_type: 'YEARS' },
        vested: null,
      }),
      'Unvested shares: Within must be a whole number, at most 100 years',
    )
  })

  test('each right says why its period is refused, leaving unchanged rights alone', () => {
    const long = { price: 'COST', period: 101, period_type: 'YEARS' } as const
    const terms: RepurchaseTerms = {
      unvested: long,
      vested: planTerms.vested,
      overrides: [
        {
          reason: 'INVOLUNTARY_WITH_CAUSE',
          unvested: null,
          vested: { price: 'FMV', period: NaN, period_type: 'MONTHS' },
        },
      ],
    }
    assert.deepEqual(repurchaseTermsFieldProblems(terms), {
      general: {
        unvested: 'Within must be a whole number, at most 100 years',
      },
      overrides: [
        {
          vested: 'Within must be a whole number, at most 100 years',
        },
      ],
    })
    assert.deepEqual(
      repurchaseTermsFieldProblems(terms, { ...planTerms, unvested: long }),
      {
        general: {},
        overrides: [
          {
            vested: 'Within must be a whole number, at most 100 years',
          },
        ],
      },
    )
  })

  test('R-REPO-1: terms may replace both rights for a termination type, once per type', () => {
    const cause = {
      reason: 'INVOLUNTARY_WITH_CAUSE',
      unvested: { price: 'FORFEIT', period: 0, period_type: 'DAYS' },
      vested: {
        price: 'LOWER_OF_COST_AND_FMV',
        period: 6,
        period_type: 'MONTHS',
      },
    } as const
    assert.equal(
      repurchaseTermsProblem({ ...planTerms, overrides: [cause] }),
      undefined,
    )
    assert.equal(
      repurchaseTermsProblem({
        unvested: null,
        vested: { price: 'COST', period: 1, period_type: 'YEARS' },
        overrides: [],
      }),
      undefined,
    )
    assert.equal(
      repurchaseTermsProblem({ ...planTerms, overrides: [cause, cause] }),
      'Two sets of terms for For cause',
    )
    assert.equal(
      repurchaseTermsProblem({
        ...planTerms,
        overrides: [{ ...cause, reason: 'FIRED' }],
      }),
      'Invalid termination type',
    )
    assert.equal(
      repurchaseTermsProblem({
        ...planTerms,
        overrides: [
          { ...cause, vested: { ...cause.vested, price: 'FORFEIT' } },
        ],
      }),
      'For cause: Invalid price for vested shares',
    )
    assert.equal(
      repurchaseTermsProblem({
        ...planTerms,
        overrides: [{ ...cause, note: 'x' }],
      }),
      'Unexpected fields in the terms for For cause',
    )
    assert.equal(
      describeRepurchaseTerms({ ...planTerms, overrides: [cause] }),
      'Unvested at cost, within 90 days; vested at fair market value, within 6 months. For cause: unvested forfeited; vested at the lower of cost and fair market value, within 6 months',
    )
    assert.equal(
      describeRepurchaseRight({
        price: 'FORFEIT',
        period: 30,
        period_type: 'DAYS',
      }),
      'forfeited, within 30 days',
    )
    assert.equal(
      describeRepurchaseRight(planTerms.vested),
      'at fair market value, within 6 months',
    )
    assert.equal(describeRepurchaseRight(null), 'no right')
    assert.equal(
      describeRepurchaseRights({ ...planTerms, vested: null }),
      'Unvested at cost, within 90 days; vested: no right',
    )
  })

  test('R-REPO-4: the termination’s type picks its rights, else the general ones', () => {
    const terms = book({
      ...planTerms,
      overrides: [
        {
          reason: 'INVOLUNTARY_WITH_CAUSE',
          unvested: null,
          vested: {
            price: 'LOWER_OF_COST_AND_FMV',
            period: 1,
            period_type: 'YEARS',
          },
        },
      ],
    })
    const typed = (pkg: Package) =>
      rightsOn(pkg, terms, '2024-06-01').map(r => ({
        shares: r.shares,
        type: r.terminationType,
        price: r.pricePerShare?.amount,
        deadline: r.deadline,
      }))
    assert.deepEqual(
      typed(departed(referenceCompany, 'INVOLUNTARY_WITH_CAUSE')),
      [
        {
          shares: 'vested',
          type: 'INVOLUNTARY_WITH_CAUSE',
          price: '0.001',
          deadline: '2025-06-01',
        },
      ],
    )
    assert.deepEqual(typed(departed()), [
      {
        shares: 'unvested',
        type: 'VOLUNTARY_OTHER',
        price: '0.001',
        deadline: '2024-08-30',
      },
      {
        shares: 'vested',
        type: 'VOLUNTARY_OTHER',
        price: '0.1',
        deadline: '2024-12-01',
      },
    ])
  })

  test('R-REPO-2: a certificate’s own terms replace its plan’s for every termination type', () => {
    const own: RepurchaseTerms = {
      unvested: null,
      vested: { price: 'FMV', period: 30, period_type: 'DAYS' },
    }
    const terms = book(
      {
        ...planTerms,
        overrides: [
          {
            reason: 'INVOLUNTARY_WITH_CAUSE',
            unvested: null,
            vested: { price: 'COST', period: 1, period_type: 'YEARS' },
          },
        ],
      },
      { 'sec-cs-3': own },
    )
    assert.deepEqual(
      summary(
        departed(referenceCompany, 'INVOLUNTARY_WITH_CAUSE'),
        terms,
        '2024-06-01',
      ).map(r => [r.shares, r.price, r.deadline]),
      [['vested', '0.1', '2024-07-01']],
    )
  })
})
