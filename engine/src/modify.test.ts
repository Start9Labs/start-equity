import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { referenceCompany } from './fixture/reference-company.ts'
import { snapshot } from './ledger.ts'
import {
  issuanceFields,
  modificationProblem,
  modifyIssuance,
} from './modify.ts'
import { isIssuance, type SecurityIssuance } from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { EngineError } from './package.ts'

const issuance = (securityId: string) =>
  referenceCompany.transactions.find(
    (tx): tx is SecurityIssuance =>
      isIssuance(tx) && tx.security_id === securityId,
  )!

const today = '2026-01-01'

describe('modifying an issued security', () => {
  test('lists the fields its kind has, with their values', () => {
    const fields = issuanceFields(issuance('sec-opt-1'))
    const value = (key: string) => fields.find(f => f.key === key)?.value
    assert.equal(value('quantity'), '120000')
    assert.equal(value('exercise_price'), '0.10')
    assert.equal(value('compensation_type'), 'OPTION_ISO')
    assert.equal(value('vesting_terms_id'), 'vt-4y-1y')
    assert.equal(value('investment_amount'), undefined)
    assert.deepEqual(
      issuanceFields(issuance('sec-safe-1'))
        .filter(f => ['investment_amount', 'cap', 'discount'].includes(f.key))
        .map(f => [f.key, f.value]),
      [
        ['investment_amount', '500000'],
        ['cap', '5000000'],
        ['discount', ''],
      ],
    )
  })

  test('changes only the fields named, and says what changed', () => {
    const {
      package: pkg,
      before,
      after,
      changes,
    } = modifyIssuance(referenceCompany, 'sec-opt-1', {
      quantity: '100000',
      exercise_price: '0.10',
      custom_id: 'OPT-1',
    })
    assert.deepEqual(changes, [
      { key: 'quantity', label: 'Quantity', before: '120000', after: '100000' },
    ])
    assert.deepEqual({ ...after, quantity: '120000' }, before)
    assertValidOcf(pkg)
    const s = snapshot(pkg, today)
    assert.equal(s.securities.get('sec-opt-1')?.outstanding.toFixed(), '100000')
  })

  test('keeps SAFE terms it doesn’t model', () => {
    const { after } = modifyIssuance(referenceCompany, 'sec-safe-1', {
      cap: '6000000',
      discount: '15',
    })
    const mechanism =
      after.object_type === 'TX_CONVERTIBLE_ISSUANCE' &&
      after.conversion_triggers[0]!.conversion_right.conversion_mechanism
    assert.deepEqual(mechanism, {
      type: 'SAFE_CONVERSION',
      conversion_timing: 'POST_MONEY',
      conversion_mfn: false,
      conversion_valuation_cap: { amount: '6000000', currency: 'USD' },
      conversion_discount: '0.15',
    })
    const { conversion_right: _r, ...trigger } = JSON.parse(
      JSON.stringify(
        (after as { conversion_triggers: object[] }).conversion_triggers[0],
      ),
    )
    const { conversion_right: _o, ...original } = JSON.parse(
      JSON.stringify(
        (issuance('sec-safe-1') as { conversion_triggers: object[] })
          .conversion_triggers[0],
      ),
    )
    assert.deepEqual(trigger, original)
  })

  test('refuses what isn’t a valid change', () => {
    const refuse = (changes: Record<string, string>, message: RegExp) =>
      assert.throws(
        () => modifyIssuance(referenceCompany, 'sec-opt-1', changes),
        (error: unknown) =>
          error instanceof EngineError && message.test(error.message),
      )
    refuse({}, /Nothing changed/)
    refuse({ quantity: '' }, /Quantity is required/)
    refuse({ quantity: 'lots' }, /must be a number/)
    refuse({ date: '2023-13-40' }, /must be a date/)
    refuse({ custom_id: 'CS-1' }, /CS-1 is already in use/)
    refuse({ investment_amount: '1' }, /can't be modified/)
  })

  test('says why the ledger no longer folds', () => {
    assert.match(
      modificationProblem(
        referenceCompany,
        'sec-cs-1',
        { quantity: '10000' },
        today,
      )!,
      /exceeds|expected/,
    )
    assert.match(
      modificationProblem(
        referenceCompany,
        'sec-cs-3',
        { quantity: '90000' },
        today,
      )!,
      /balance security sec-cs-6 has 75000, expected 65000/,
    )
    assert.equal(
      modificationProblem(
        referenceCompany,
        'sec-opt-2',
        { exercise_price: '0.12' },
        today,
      ),
      undefined,
    )
  })
})
