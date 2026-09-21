import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { snapshot } from './ledger.ts'
import type { StockIssuance, Transaction } from './ocf/index.ts'
import { emptyPackage, EngineError, type Package } from './package.ts'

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
})
