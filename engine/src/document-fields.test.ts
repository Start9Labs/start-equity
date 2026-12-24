import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  customFieldLabel,
  DOCUMENT_FIELDS,
  documentValues,
  missingFields,
  missingFieldsProblem,
  templateFieldProblem,
} from './document-fields.ts'
import { draftIssuance, emptyDraft, type DraftValue } from './draft.ts'
import { referenceCompany as pkg } from './fixture/reference-company.ts'
import { warrantExerciseTriggers } from './issue.ts'
import type { SecurityKind } from './ledger.ts'
import type { EquityCompensationIssuance } from './ocf/index.ts'

const holder = pkg.stakeholders[0]!
const stockClass = pkg.stockClasses.find(c => c.class_type === 'COMMON')!
const plan = pkg.stockPlans[0]!

const values = (kind: SecurityKind, fields: Partial<DraftValue>, custom = {}) =>
  documentValues(
    pkg,
    draftIssuance(pkg, 'sec-new', {
      ...emptyDraft(kind, 'USD'),
      stakeholder_id: holder.id,
      custom_id: 'NEW-1',
      date: '2026-03-01',
      ...fields,
    }),
    custom,
  )

test('stock: exact totals, class and full vesting when it has no schedule', () => {
  const v = values('stock', {
    stock_class_id: stockClass.id,
    quantity: '1234567',
    price: '0.0001',
  })
  assert.equal(v.get('company_name'), pkg.issuer.legal_name)
  assert.equal(v.get('holder_name'), holder.name.legal_name)
  assert.equal(v.get('security_id'), 'NEW-1')
  assert.equal(v.get('issue_date'), 'March 1, 2026')
  assert.equal(v.get('quantity'), '1,234,567')
  assert.equal(v.get('price_per_share'), '$0.0001')
  assert.equal(v.get('total_price'), '$123.4567')
  assert.equal(v.get('stock_class'), stockClass.name)
  assert.equal(v.get('vesting_schedule'), 'Fully vested on the issue date.')
  assert.equal(v.has('plan_name'), false)
  assert.equal(v.has('exercise_price'), false)
})

test('an option: plan, windows, term and early exercise', () => {
  const v = values('equity_compensation', {
    stock_plan_id: plan.id,
    quantity: '1000',
    price: '1.5',
    expiration_date: '2036-02-29',
    early_exercisable: true,
  })
  assert.equal(v.get('plan_name'), plan.plan_name)
  assert.equal(v.get('award_type'), 'NSO')
  assert.equal(v.get('exercise_price'), '$1.50')
  assert.equal(v.get('total_exercise_price'), '$1,500.00')
  assert.equal(v.get('expiration_date'), 'February 29, 2036')
  assert.equal(v.get('early_exercisable'), 'Yes')
  assert.match(v.get('exercise_windows')!, /Voluntary: within 90 days/)
})

test('an imported option uses its recorded grant type', () => {
  const award = pkg.transactions.find(
    (tx): tx is EquityCompensationIssuance =>
      tx.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE',
  )!
  const v = documentValues(pkg, {
    ...award,
    compensation_type: 'OPTION',
    option_grant_type: 'ISO',
  } as EquityCompensationIssuance)
  assert.equal(v.get('award_type'), 'ISO')
})

test('a SAFE: an unset cap has no value rather than an invented one', () => {
  const v = values('convertible', { price: '50000', discount: '12.5' })
  assert.equal(v.get('investment_amount'), '$50,000.00')
  assert.equal(v.get('safe_type'), 'Post-money SAFE')
  assert.equal(v.get('discount'), '12.5%')
  assert.equal(v.get('most_favored_nation'), 'No')
  assert.deepEqual(missingFields(['valuation_cap', 'discount'], v), [
    'valuation_cap',
  ])
})

test('a warrant names its class and purchase price', () => {
  const v = values('warrant', {
    stock_class_id: stockClass.id,
    quantity: '10',
    price: '2',
    purchase_price: '1',
  })
  assert.equal(v.get('stock_class'), stockClass.name)
  assert.equal(v.get('total_exercise_price'), '$20.00')
  assert.equal(v.get('purchase_price'), '$1.00')
  assert.equal(v.has('expiration_date'), false)
})

test('a warrant with different exercise classes names no single stock class', () => {
  const issuance = draftIssuance(pkg, 'warrant', {
    ...emptyDraft('warrant', 'USD'),
    stakeholder_id: holder.id,
    custom_id: 'W-10',
    date: '2026-03-01',
    stock_class_id: stockClass.id,
    quantity: '10',
    price: '2',
  })
  assert.ok(issuance.object_type === 'TX_WARRANT_ISSUANCE')
  const other = pkg.stockClasses.find(cls => cls.id !== stockClass.id)!
  const v = documentValues(pkg, {
    ...issuance,
    exercise_triggers: [
      ...issuance.exercise_triggers,
      ...warrantExerciseTriggers('alternate', '10', other.id),
    ],
  })
  assert.equal(v.has('stock_class'), false)
})

test('custom fields are trimmed, and a blank one has no value', () => {
  const fields = {
    stock_class_id: stockClass.id,
    quantity: '1',
    price: '1',
  }
  const v = values('stock', fields, {
    custom_job_title: ' Engineer ',
    custom_state: ' ',
    company_name: 'Not the company',
  })
  assert.equal(v.get('custom_job_title'), 'Engineer')
  assert.equal(v.get('company_name'), pkg.issuer.legal_name)
  assert.equal(
    missingFieldsProblem(missingFields(['custom_state', 'plan_name'], v)),
    'The documents need a value for: State, Plan',
  )
  assert.equal(missingFieldsProblem([]), undefined)
  assert.equal(customFieldLabel('custom_job_title'), 'Job title')
})

test('a template is refused a field its kind of security lacks', () => {
  assert.equal(templateFieldProblem('stock', 'price_per_share'), undefined)
  assert.equal(templateFieldProblem('stock', 'custom_job_title'), undefined)
  assert.match(templateFieldProblem('stock', 'valuation_cap')!, /not apply/)
  assert.match(templateFieldProblem('stock', 'holder')!, /not a field/)
  assert.match(templateFieldProblem('stock', 'Custom_Title')!, /not a field/)
  const names = DOCUMENT_FIELDS.map(f => f.name)
  assert.equal(new Set(names).size, names.length)
})
