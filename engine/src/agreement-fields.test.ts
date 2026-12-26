import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  AGREEMENT_FIELDS,
  agreementChanges,
  agreementFieldLabel,
  agreementFieldNamed,
  agreementValues,
  amendmentValues,
  changesLeftOut,
  isAgreementField,
} from './agreement-fields.ts'
import { draftTransactions, emptyDraft, type DraftValue } from './draft.ts'
import { referenceCompany as pkg } from './fixture/reference-company.ts'
import { warrantExerciseTriggers } from './issue.ts'
import type { SecurityKind } from './ledger.ts'
import type {
  EquityCompensationIssuance,
  VestingCondition,
  VestingStart,
  VestingTerms,
} from './ocf/index.ts'
import { withTransactions } from './package.ts'

const holder = pkg.stakeholders[0]!
const stockClass = pkg.stockClasses.find(c => c.class_type === 'COMMON')!
const plan = pkg.stockPlans[0]!

const values = (kind: SecurityKind, fields: Partial<DraftValue>) => {
  const transactions = draftTransactions(pkg, 'sec-new', {
    ...emptyDraft(kind, 'USD'),
    stakeholder_id: holder.id,
    custom_id: 'NEW-1',
    date: '2026-03-01',
    ...fields,
  })
  return agreementValues(withTransactions(pkg, transactions), transactions[0])
}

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
  const v = agreementValues(pkg, {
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
  assert.equal(v.has('valuation_cap'), false)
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
  const [issuance] = draftTransactions(pkg, 'warrant', {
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
  const v = agreementValues(pkg, {
    ...issuance,
    exercise_triggers: [
      ...issuance.exercise_triggers,
      ...warrantExerciseTriggers('alternate', '10', other.id),
    ],
  })
  assert.equal(v.has('stock_class'), false)
})

test('a field belongs only to the kinds of security that have it', () => {
  assert.ok(isAgreementField('stock', 'price_per_share'))
  assert.equal(isAgreementField('stock', 'valuation_cap'), false)
  assert.equal(isAgreementField('stock', 'constructor'), false)
  const names = AGREEMENT_FIELDS.map(field => field.name)
  assert.equal(new Set(names).size, names.length)
})

test('a template’s field is recognized by its name, however it is written', () => {
  for (const text of [
    'Holder name',
    'holder_name',
    'HOLDER-NAME',
    'Holder’s name',
  ])
    assert.equal(agreementFieldNamed('stock', text), 'holder_name')
  assert.equal(agreementFieldNamed('stock', 'Quantiy'), undefined)
  assert.equal(agreementFieldNamed('stock', 'Valuation cap'), undefined)
  assert.equal(agreementFieldNamed('stock', ''), undefined)
  for (const { name, kinds } of AGREEMENT_FIELDS)
    for (const kind of kinds) {
      assert.equal(agreementFieldNamed(kind, name), name)
      assert.equal(agreementFieldNamed(kind, agreementFieldLabel(name)), name)
    }
})

test('the vesting start is the recorded one, else the issue date', () => {
  const start = (fields: Partial<DraftValue>) =>
    values('stock', {
      stock_class_id: stockClass.id,
      quantity: '1000',
      price: '1',
      vesting_terms_id: 'vt-4y-1y',
      ...fields,
    }).get('vesting_start_date')
  assert.equal(start({ vesting_start: '2025-11-01' }), 'November 1, 2025')
  assert.equal(start({}), 'March 1, 2026')
  assert.equal(start({ vesting_terms_id: '' }), 'March 1, 2026')
  assert.equal(
    agreementFieldNamed('stock', 'Vesting start date'),
    'vesting_start_date',
  )
})

test('a singular agreement date requires the start conditions to agree', () => {
  const condition = (id: string): VestingCondition => ({
    id,
    trigger: { type: 'VESTING_START_DATE' },
    quantity: '500',
    next_condition_ids: [],
  })
  const terms: VestingTerms = {
    ...pkg.vestingTerms[0]!,
    id: 'two-starts',
    vesting_conditions: [condition('first'), condition('second')],
  }
  const base = { ...pkg, vestingTerms: [...pkg.vestingTerms, terms] }
  const [issuance] = draftTransactions(base, 'sec-new', {
    ...emptyDraft('stock', 'USD'),
    stakeholder_id: holder.id,
    custom_id: 'NEW-1',
    date: '2026-03-01',
    stock_class_id: stockClass.id,
    quantity: '1000',
    price: '1',
    vesting_terms_id: terms.id,
  })
  const start = (
    id: string,
    condition: string,
    date: string,
  ): VestingStart => ({
    id,
    object_type: 'TX_VESTING_START',
    security_id: issuance.security_id,
    vesting_condition_id: condition,
    date,
  })
  const agreementStart = (...starts: VestingStart[]) =>
    agreementValues(
      withTransactions(base, [issuance, ...starts]),
      issuance,
    ).get('vesting_start_date')
  const first = start('first', 'first', '2025-11-01')
  assert.equal(agreementStart(), 'March 1, 2026')
  assert.equal(agreementStart(first), undefined)
  assert.equal(
    agreementStart(first, start('second', 'second', '2025-11-01')),
    'November 1, 2025',
  )
  assert.equal(
    agreementStart(first, start('second', 'second', '2025-12-01')),
    undefined,
  )
  assert.equal(
    agreementStart(
      start('later-first', 'first', '2025-12-01'),
      first,
      start('second', 'second', '2025-11-01'),
    ),
    'November 1, 2025',
  )
})

test('R-AMEND-1: only the terms an agreement showed count, not the parties’ details', () => {
  const now = new Map([
    ['quantity', '1,200'],
    ['holder_address', '2 New St'],
    ['exercise_price', '$2.00'],
  ])
  assert.deepEqual(
    agreementChanges(
      { quantity: '1,000', holder_address: '1 Old St', expiration_date: 'x' },
      now,
    ),
    [
      { name: 'quantity', before: '1,000', after: '1,200' },
      { name: 'expiration_date', before: 'x', after: '' },
    ],
  )
})

test('an amendment names each change, and one effective date only when they share it', () => {
  const quantity = { name: 'quantity', before: '1,000', after: '1,200' }
  const schedule = {
    name: 'vesting_schedule',
    before: 'All after 12 months.',
    after: '',
  }
  const shown = (...changes: Parameters<typeof amendmentValues>[1]) =>
    amendmentValues(new Map(), changes)
  const both = shown(
    { ...quantity, effective: '2026-02-01' },
    { ...schedule, effective: '2026-03-01' },
  )
  assert.equal(
    both.get('changes'),
    'Quantity changes from “1,000” to “1,200”, effective February 1, 2026. Vesting schedule changes from “All after 12 months” to nothing, effective March 1, 2026.',
  )
  assert.equal(both.has('effective_date'), false)
  assert.equal(
    shown({ ...quantity, effective: '2026-02-01' }).get('effective_date'),
    'February 1, 2026',
  )
  assert.equal(shown(quantity).has('effective_date'), false)
  assert.deepEqual(changesLeftOut(['quantity'], [quantity, schedule]), [
    'vesting_schedule',
  ])
  assert.deepEqual(changesLeftOut(['changes'], [quantity]), [])
  assert.equal(agreementFieldNamed('stock', 'Changes'), undefined)
  assert.equal(agreementFieldNamed('stock', 'Changes', true), 'changes')
})
