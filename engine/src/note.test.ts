import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { agreementValues } from './agreement-fields.ts'
import { changedTerms, describeGrant, grantTerms } from './board-consent.ts'
import { dec } from './decimal.ts'
import {
  draftFieldProblems,
  draftIssuance,
  emptyDraft,
  isDraftValue,
  suggestedCustomId,
  type DraftValue,
} from './draft.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { issuanceFields, modifyIssuance } from './modify.ts'
import { hasPlainInterest, maturityDate, unusualInterest } from './note.ts'
import type {
  ConvertibleIssuance,
  NoteConversionMechanism,
} from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { issuanceOf, withTransactions, type Package } from './package.ts'
import { capTableReport } from './report.ts'
import { noteInterest, roundTerms } from './round.ts'

const draft: DraftValue = {
  ...emptyDraft('convertible', 'USD'),
  convertible_type: 'NOTE',
  stakeholder_id: 'sh-ira',
  date: '2026-01-15',
  price: '100000',
  cap: '50000000',
  discount: '15',
  interest_rate: '8',
  maturity_date: '2028-01-15',
}
const issue = (fields: Partial<DraftValue> = {}): Package =>
  withTransactions(referenceCompany, [
    draftIssuance(referenceCompany, 'note', { ...draft, ...fields }),
  ])
const noteOf = (pkg: Package) => issuanceOf(pkg, 'note') as ConvertibleIssuance
const mechanismOf = (pkg: Package) =>
  roundTerms(noteOf(pkg))!.mechanism as NoteConversionMechanism
const correct = (changes: Record<string, string>, pkg = issue()) =>
  modifyIssuance(pkg, 'note', changes, {
    reason: 'clerical',
    today: '2026-12-31',
    effective: '',
  })
const fields = (pkg: Package) =>
  Object.fromEntries(issuanceFields(noteOf(pkg)).map(f => [f.key, f.value]))

describe('a drafted note', () => {
  test('issues as OCF a pro forma can price, with its maturity', () => {
    const pkg = issue()
    assertValidOcf(pkg)
    const note = noteOf(pkg)
    assert.equal(note.convertible_type, 'NOTE')
    assert.equal(note.custom_id, 'NOTE-1')
    assert.equal(maturityDate(note), '2028-01-15')
    assert.equal(roundTerms(note)?.terms, 'NOTE')
    assert.equal(
      noteInterest(
        mechanismOf(pkg),
        dec(100000),
        '2027-01-15',
        'NOTE-1',
      ).toFixed(),
      '8000',
    )
  })

  test('takes no interest, and its own ID series', () => {
    const pkg = issue({ interest_rate: '', maturity_date: '' })
    assertValidOcf(pkg)
    assert.deepEqual(mechanismOf(pkg).interest_rates, [])
    assert.equal('comments' in noteOf(pkg), false)
    assert.equal(suggestedCustomId(pkg, 'convertible', '', 'NOTE'), 'NOTE-2')
    assert.match(suggestedCustomId(pkg, 'convertible', ''), /^SAFE-/)
  })

  test('says what is wrong with its own fields, and a SAFE ignores them', () => {
    const wrong = { interest_rate: 'x', maturity_date: '2026-01-15' }
    assert.deepEqual(
      draftFieldProblems(referenceCompany, { ...draft, ...wrong }),
      {
        interest_rate: 'Interest rate (%) must be a number',
        maturity_date: 'Maturity date must be after the issue date',
      },
    )
    assert.deepEqual(
      draftFieldProblems(referenceCompany, {
        ...draft,
        ...wrong,
        convertible_type: 'SAFE',
      }),
      {},
    )
  })

  test('reopens, as do drafts from before notes', () => {
    assert.ok(isDraftValue(draft))
    const {
      convertible_type: _,
      interest_rate: __,
      day_count: ___,
      maturity_date: ____,
      ...older
    } = draft
    assert.ok(isDraftValue(older))
    assert.equal(
      draftIssuance(referenceCompany, 'x', older).object_type ===
        'TX_CONVERTIBLE_ISSUANCE' &&
        roundTerms(
          draftIssuance(referenceCompany, 'x', older) as ConvertibleIssuance,
        )?.terms,
      'POST_MONEY_SAFE',
    )
    assert.equal(isDraftValue({ ...draft, day_count: 'LUNAR' }), false)
    assert.equal(isDraftValue({ ...draft, convertible_type: 'IOU' }), false)
  })

  test('R-BOARD-1: its interest and maturity are among the approved terms', () => {
    const approved = grantTerms(referenceCompany, draft)
    assert.deepEqual(
      changedTerms(
        approved,
        grantTerms(referenceCompany, {
          ...draft,
          interest_rate: '9',
          maturity_date: '2029-01-15',
        }),
      ),
      ['interest rate', 'maturity date'],
    )
    assert.match(
      describeGrant(referenceCompany, 'note', draft),
      /Convertible note; \$100,000\.00; valuation cap \$50,000,000\.00; discount 15%; 8% simple interest, accrued daily, actual days over 365; matures January 15, 2028/,
    )
  })
})

describe('an issued note', () => {
  test('shows its terms on its page, agreements and the report', () => {
    const pkg = issue()
    const { cap, discount, interest_rate, day_count, maturity_date } =
      fields(pkg)
    assert.deepEqual(
      { cap, discount, interest_rate, day_count, maturity_date },
      {
        cap: '50000000',
        discount: '15',
        interest_rate: '8',
        day_count: 'ACTUAL_365',
        maturity_date: '2028-01-15',
      },
    )
    const values = agreementValues(pkg, noteOf(pkg))
    assert.equal(values.get('maturity_date'), 'January 15, 2028')
    assert.match(values.get('interest')!, /^8% simple interest/)
    const ledger = capTableReport(
      pkg,
      '2026-02-01',
      ['ledgers'],
      '2026-02-01',
    ).find(sheet => sheet.name === 'Convertibles ledger')!
    const row = ledger.rows.find(cells => cells.includes('NOTE-1'))!
    assert.ok(row.includes('2028-01-15'))
  })

  test('is corrected in place', () => {
    const { package: pkg, changes } = correct({
      cap: '40000000',
      discount: '',
      interest_rate: '6.5',
      day_count: '30_360',
      maturity_date: '2027-07-15',
    })
    assertValidOcf(pkg)
    assert.equal(changes.length, 5)
    const mechanism = mechanismOf(pkg)
    assert.equal(mechanism.conversion_valuation_cap?.amount, '40000000')
    assert.equal(mechanism.conversion_discount, undefined)
    assert.deepEqual(mechanism.interest_rates, [
      { rate: '0.065', accrual_start_date: '2026-01-15' },
    ])
    assert.equal(mechanism.day_count_convention, '30_360')
    assert.equal(maturityDate(noteOf(pkg)), '2027-07-15')
  })

  test('moves interest that starts on the issue date with it', () => {
    const moved = correct({ date: '2026-02-01' }).package
    assert.equal(
      mechanismOf(moved).interest_rates[0]!.accrual_start_date,
      '2026-02-01',
    )
    assert.throws(
      () => correct({ date: '2028-01-15' }),
      /Maturity date must be after the issue date/,
    )
  })

  test('describes imported interest a form can’t edit, and leaves it alone', () => {
    const pkg = issue()
    const mechanism = mechanismOf(pkg)
    mechanism.compounding_type = 'COMPOUNDING'
    mechanism.interest_accrual_period = 'ANNUAL'
    assert.equal(hasPlainInterest(mechanism), false)
    assert.equal(
      unusualInterest(noteOf(pkg)),
      '8% compound interest, accrued yearly, actual days over 365',
    )
    const shown = fields(pkg)
    assert.equal('interest_rate' in shown, false)
    assert.equal(shown['cap'], '50000000')
    assert.throws(
      () => correct({ interest_rate: '1' }, pkg),
      /can't be modified/,
    )
  })
})
