import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  approvalCovers,
  approvesOwnGrant,
  changedTerms,
  describeGrants,
  grantTerms,
} from './board-consent.ts'
import {
  draftIssuance,
  draftTransactions,
  emptyDraft,
  type DraftValue,
} from './draft.ts'
import { referenceCompany as pkg } from './fixture/reference-company.ts'
import { saveObject } from './objects.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { withTransactions } from './package.ts'

const option: DraftValue = {
  ...emptyDraft('equity_compensation', 'USD'),
  stakeholder_id: 'sh-dev',
  date: '2026-01-15',
  stock_plan_id: 'plan-2023',
  vesting_terms_id: 'vt-4y-1y',
  compensation_type: 'OPTION_NSO',
  quantity: '20000',
  price: '0.35',
  expiration_date: '2036-01-15',
}
const covers = (
  change: Partial<DraftValue>,
  approvedOn: string | null = null,
  approved = option,
) =>
  approvalCovers(
    grantTerms(pkg, approved),
    grantTerms(pkg, { ...approved, ...change }),
    approvedOn,
  )

test('R-BOARD-1: a consent lists each draft’s terms on its own line', () => {
  const text = describeGrants(pkg, [
    { id: 'a', fields: { ...option, early_exercisable: true } },
    {
      id: 'b',
      fields: {
        ...emptyDraft('convertible', 'USD'),
        stakeholder_id: 'sh-ira',
        date: '2026-01-15',
        price: '100000',
        cap: '20000000',
        discount: '20',
        mfn: true,
      },
    },
    {
      id: 'c',
      fields: {
        ...emptyDraft('warrant', 'USD'),
        stakeholder_id: 'sh-halo',
        date: '2026-01-15',
        quantity: '5000',
        price: '1.00',
        stock_class_id: 'cls-common',
        expiration_date: '2031-01-15',
      },
    },
  ])
  const [first, second, third, ...rest] = text.split('\n')
  assert.deepEqual(rest, [])
  assert.match(
    first!,
    /^1\. Dev Patel; NSO; 2023 Equity Incentive Plan; 20,000 shares of [^;]+; exercise price \$0\.35 per share; vesting: [^;]+; vesting from the issue date; early exercisable; issue date January 15, 2026; expires January 15, 2036\.$/,
  )
  assert.match(
    second!,
    /^2\. [^;]+; Post-money SAFE; \$100,000\.00; valuation cap \$20,000,000\.00; discount 20%; most favored nation; issue date January 15, 2026\.$/,
  )
  assert.match(
    third!,
    /^3\. [^;]+; Warrant; 5,000 shares of [^;]+; exercise price \$1\.00 per share; purchase price \$0\.00; issue date January 15, 2026; expires January 15, 2031\.$/,
  )
})

test('R-BOARD-2: only a change to a listed term ends an approval', () => {
  assert.ok(covers({ quantity: '20000.0', price: '0.350' }))
  assert.ok(
    covers({ custom_id: 'OPT-9', agreement_template: 'x', windows: [] }),
  )
  for (const change of [
    { stakeholder_id: 'sh-eve' },
    { quantity: '20001' },
    { price: '0.36' },
    { vesting_terms_id: 'vt-2y-monthly' },
    { vesting_start: '2026-01-01' },
    { compensation_type: 'OPTION_ISO' },
    { early_exercisable: true },
    { expiration_date: '2035-01-15' },
    { date: '2026-01-16' },
  ] satisfies Partial<DraftValue>[])
    assert.ok(!covers(change), JSON.stringify(change))
  assert.deepEqual(
    changedTerms(
      grantTerms(pkg, option),
      grantTerms(pkg, { ...option, quantity: '1', price: '1' }),
    ),
    ['price', 'quantity'],
  )
})

test('R-BOARD-1, R-BOARD-2: an approval covers the class an award gets from its plan', () => {
  const plan = { ...pkg.stockPlans[0]!, id: 'unused-plan' }
  const draft = { ...option, stock_plan_id: plan.id }
  const before = { ...pkg, stockPlans: [...pkg.stockPlans, plan] }
  const { package: after } = saveObject(before, 'stockPlan', plan.id, {
    stock_class_ids: 'cls-seed',
  })
  assert.match(
    describeGrants(before, [{ id: 'a', fields: draft }]),
    /shares of Common/,
  )
  const terms = grantTerms(before, draft)
  const changed = grantTerms(after, draft)
  assert.equal(terms['stock_class_id'], 'cls-common')
  assert.equal(changed['stock_class_id'], 'cls-seed')
  assert.ok(!approvalCovers(terms, changed, '2026-01-15'))
  assert.deepEqual(changedTerms(terms, changed), ['stock class'])
})

test('R-BOARD-2: a draft approved late may take the approval date', () => {
  assert.ok(covers({ date: '2026-01-20' }, '2026-01-20'))
  assert.ok(!covers({ date: '2026-01-21' }, '2026-01-20'))
  assert.ok(!covers({ date: '2026-01-10' }, '2026-01-10'))
  assert.ok(
    covers({ date: '2026-01-20' }, '2026-01-20', {
      ...option,
      vesting_start: '2026-01-15',
    }),
  )
})

test('R-BOARD-3: a draft issues with its approval date, never before it', () => {
  const issued = draftTransactions(pkg, 'sec-new', option, '2026-01-10')
  assert.equal(issued[0].board_approval_date, '2026-01-10')
  assertValidOcf(withTransactions(pkg, issued))
  assert.ok(!('board_approval_date' in draftIssuance(pkg, 'sec-new', option)))
  assert.throws(
    () => draftIssuance(pkg, 'sec-new', option, '2026-01-16'),
    /It was approved on 2026-01-16/,
  )
})

test('a holder who signs for their own grant is named, whichever address matches', () => {
  const at = (id: string, ...addresses: string[]) => ({
    ...pkg.stakeholders.find(s => s.id === id)!,
    contact_info: {
      emails: addresses.map(email_address => ({
        email_type: 'OTHER' as const,
        email_address,
      })),
    },
  })
  const company = {
    ...pkg,
    stakeholders: [
      at('sh-dev', 'dev@home.example', 'Dev@example.com'),
      at('sh-eve', 'eve@example.com'),
    ],
  }
  const signers = [{ email: 'dev@example.com ' }, { email: 'eve@example.com' }]
  assert.deepEqual(approvesOwnGrant(company, [option], signers), ['Dev Patel'])
  assert.deepEqual(approvesOwnGrant(company, [option], signers.slice(1)), [])
})
