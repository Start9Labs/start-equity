import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { classSplit } from './events.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { snapshot } from './ledger.ts'
import { withTransactions, type Package } from './package.ts'
import { repurchase } from './record.ts'
import {
  repurchaseRights,
  repurchaseTermsProblem,
  type RepurchaseTerms,
  type RepurchaseTermsBook,
} from './repurchase.ts'
import { terminate } from './termination.ts'

const ids = (prefix = 'new') => {
  let n = 0
  return () => `${prefix}-${++n}`
}

const planTerms: RepurchaseTerms = {
  unvested: { price: 'COST', period: 90, period_type: 'DAYS' },
  vested: { price: 'FMV', period: 6, period_type: 'MONTHS' },
}
const book = (
  terms: RepurchaseTerms = planTerms,
  securities: RepurchaseTermsBook['securities'] = {},
): RepurchaseTermsBook => ({ plans: { 'plan-2023': terms }, securities })

/** Cleo, holding RSA CS-3 (100,000 at $0.001, half vested), leaves on June 1, 2024. */
const departed = (pkg: Package = referenceCompany) =>
  terminate(
    pkg,
    'sh-cleo',
    { date: '2024-06-01', type: 'VOLUNTARY_OTHER', relationship: '' },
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
    assert.match(vested?.recordProblem ?? '', /takes unvested shares first/)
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
    const [right] = rightsOn(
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
            vested: null,
          },
        },
      },
      '2025-09-01',
    )
    assert.deepEqual(right?.pricePerShare, {
      amount: '0.00001',
      currency: 'USD',
    })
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
        vested: { price: 'COST', period: 1, period_type: 'DAYS' },
      }),
      'Invalid price for vested shares',
    )
    assert.equal(
      repurchaseTermsProblem({
        unvested: { price: 'COST', period: 101, period_type: 'YEARS' },
        vested: null,
      }),
      'The unvested right needs a whole number of periods, at most 100 years',
    )
  })
})
