import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { agreementChanges, agreementValues } from './agreement-fields.ts'
import {
  approvalCovers,
  changedTerms,
  describeGrant,
  grantTerms,
} from './board-consent.ts'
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
import { holderEquity } from './holder.ts'
import { issuanceFields, modifyIssuance } from './modify.ts'
import {
  hasPlainInterest,
  isMaturityComment,
  maturityDate,
  noteInterestDescription,
} from './note.ts'
import type {
  ConvertibleIssuance,
  NoteConversionMechanism,
} from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { issuanceOf, withTransactions, type Package } from './package.ts'
import { capTableReport, reportText } from './report.ts'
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
const clerical = {
  reason: 'clerical',
  today: '2026-12-31',
  effective: '',
} as const
const correct = (changes: Record<string, string>, pkg = issue()) =>
  modifyIssuance(pkg, 'note', changes, clerical)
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

  test('R-NOTE-3: reopens, as do SAFEs from before notes', () => {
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
      /Convertible note; \$100,000\.00; valuation cap \$50,000,000\.00; discount 15%; 8% simple interest, accrued daily, actual days over 365, from the issue date; matures January 15, 2028/,
    )
  })

  test('R-BOARD-1: day count alone cannot void an interest-free approval', () => {
    const free = { ...draft, interest_rate: '' }
    const approved = grantTerms(referenceCompany, free)
    assert.ok(
      approvalCovers(
        approved,
        grantTerms(referenceCompany, { ...free, day_count: 'ACTUAL_360' }),
        draft.date,
      ),
    )
  })

  test('rejects unrepresentable interest in drafts and corrections', () => {
    for (const [rate, problem] of [
      ['100.01', 'Interest rate (%) must be at most 100%'],
      ['8.000000001', 'Interest rate (%) must have at most 8 decimal places'],
    ] as const) {
      assert.equal(
        draftFieldProblems(referenceCompany, { ...draft, interest_rate: rate })
          .interest_rate,
        problem,
      )
      assert.throws(() => correct({ interest_rate: rate }), {
        message: problem,
      })
    }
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
    const cell = (heading: string) =>
      row[ledger.rows[0]!.indexOf(heading)] ?? null
    assert.equal(cell('Maturity Date'), '2028-01-15')
    assert.equal(reportText(cell('Seniority')), '1')
    assert.equal(cell('Most Favored Nation'), 'No')
    assert.match(
      String(cell('Interest')),
      /8% simple interest.*from 2026-01-15/,
    )
  })

  test('is corrected in place', () => {
    const { package: pkg, changes } = correct({
      cap: '40000000',
      discount: '',
      interest_rate: '6.5',
      day_count: '30_360',
      maturity_date: '2027-07-15',
      mfn: 'yes',
      seniority: '2',
    })
    assertValidOcf(pkg)
    assert.equal(changes.length, 7)
    const mechanism = mechanismOf(pkg)
    assert.equal(mechanism.conversion_valuation_cap?.amount, '40000000')
    assert.equal(mechanism.conversion_discount, undefined)
    assert.deepEqual(mechanism.interest_rates, [
      { rate: '0.065', accrual_start_date: '2026-01-15' },
    ])
    assert.equal(mechanism.day_count_convention, '30_360')
    assert.equal(mechanism.conversion_mfn, true)
    assert.equal(noteOf(pkg).seniority, 2)
    assert.equal(maturityDate(noteOf(pkg)), '2027-07-15')
  })

  test('R-NOTE-2: correcting the issue date moves an accrual tied to it', () => {
    const pkg = issue()
    const signed = {
      interest: agreementValues(pkg, noteOf(pkg)).get('interest')!,
    }
    const moved = correct({ date: '2026-02-01' }, pkg).package
    assert.equal(
      mechanismOf(moved).interest_rates[0]!.accrual_start_date,
      '2026-02-01',
    )
    assert.deepEqual(
      agreementChanges(signed, agreementValues(moved, noteOf(moved))).map(
        c => c.name,
      ),
      ['interest'],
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
      noteInterestDescription(noteOf(pkg)),
      '8% compound interest, accrued yearly, actual days over 365, from 2026-01-15',
    )
    const shown = fields(pkg)
    assert.equal('interest_rate' in shown, false)
    assert.equal(shown['cap'], '50000000')
    assert.throws(
      () => correct({ interest_rate: '1' }, pkg),
      /can't be modified/,
    )
  })

  test('R-NOTE-2: competing conversions keep their terms visible', () => {
    const pkg = issue()
    const note = noteOf(pkg)
    note.comments!.push('A private ledger comment')
    note.conversion_triggers.push({
      type: 'AUTOMATIC_ON_DATE',
      trigger_id: 'note-maturity',
      trigger_date: '2028-01-15',
      conversion_right: {
        type: 'CONVERTIBLE_CONVERSION_RIGHT',
        converts_to_future_round: false,
        conversion_mechanism: {
          ...mechanismOf(pkg),
          conversion_discount: '0.2',
          interest_rates: [
            {
              rate: '0.12',
              accrual_start_date: '2026-02-01',
              accrual_end_date: '2027-02-01',
            },
          ],
        },
      },
    })
    assertValidOcf(pkg)
    assert.equal('interest_rate' in fields(pkg), false)
    const view = holderEquity(pkg, draft.stakeholder_id, '2026-02-01')!
    const { noteTerms } = view.securities.find(s => s.id === 'note')!
    assert.equal(noteTerms?.maturityDate, '2028-01-15')
    assert.deepEqual(
      noteTerms?.conversions.map(c => c.discount),
      ['15%', '20%'],
    )
    assert.match(
      noteTerms!.conversions[0]!.interest,
      /8% simple interest.*from 2026-01-15/,
    )
    assert.match(
      noteTerms!.conversions[1]!.interest,
      /12% simple interest.*from 2026-02-01 through 2027-02-01/,
    )
    assert.doesNotMatch(JSON.stringify(view), /A private ledger comment/)
    assert.match(
      agreementValues(pkg, note).get('interest')!,
      /Conversion 1: 8%.*Conversion 2: 12%/,
    )
  })

  test('discloses recorded terms even without a round trigger', () => {
    const pkg = issue()
    const note = noteOf(pkg)
    const [trigger] = note.conversion_triggers
    trigger.conversion_right.converts_to_future_round = false
    assert.equal(roundTerms(note), undefined)
    const values = agreementValues(pkg, note)
    assert.equal(values.get('valuation_cap'), '$50,000,000.00')
    assert.match(values.get('interest')!, /^8% simple interest/)
  })

  test('R-NOTE-1: a SAFE comment does not become a maturity term', () => {
    const pkg = issue({ convertible_type: 'SAFE' })
    const safe = noteOf(pkg)
    const comment = 'Maturity date: 2026-01-15'
    safe.comments = [comment]
    assert.equal(isMaturityComment(safe, comment), false)
    assert.equal(agreementValues(pkg, safe).has('maturity_date'), false)
    const moved = correct({ date: '2026-02-01' }, pkg)
    assert.deepEqual(moved.after.comments, [comment])
  })
})
