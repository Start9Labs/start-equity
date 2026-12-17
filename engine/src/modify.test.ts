import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { referenceCompany } from './fixture/reference-company.ts'
import { acceptance, retraction } from './issue.ts'
import { snapshot } from './ledger.ts'
import {
  issuanceFieldProblems,
  issuanceFields,
  modificationProblem,
  modifyIssuance,
} from './modify.ts'
import {
  isIssuance,
  type ConvertibleIssuance,
  type SecurityIssuance,
} from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { EngineError } from './package.ts'

const issuance = (securityId: string) =>
  referenceCompany.transactions.find(
    (tx): tx is SecurityIssuance =>
      isIssuance(tx) && tx.security_id === securityId,
  )!

const withIssuance = (issuance: SecurityIssuance) => ({
  ...referenceCompany,
  transactions: referenceCompany.transactions.map(tx =>
    tx.id === issuance.id ? issuance : tx,
  ),
})

const today = '2026-01-01'

const retractedOption = (vestingAmount: string) => {
  const option = { id: 'sec-opt-1', kind: 'equity_compensation' } as const
  const grant = issuance(option.id)
  assert.ok(grant.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')
  const pkg = withIssuance({
    ...grant,
    vestings: [{ date: '2024-07-01', amount: vestingAmount }],
  })
  pkg.transactions.push(retraction(option, 'retracted', today, 'Recalled'))
  return pkg
}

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

  test('an option can be made early exercisable, and back', () => {
    const value = (id: string) =>
      issuanceFields(issuance(id)).find(f => f.key === 'early_exercisable')
        ?.value
    assert.equal(value('sec-opt-1'), 'no')
    assert.equal(value('sec-cs-1'), undefined)
    const { package: pkg, changes } = modifyIssuance(
      referenceCompany,
      'sec-opt-1',
      { early_exercisable: 'yes' },
    )
    assertValidOcf(pkg)
    assert.deepEqual(changes, [
      {
        key: 'early_exercisable',
        label: 'Early exercisable',
        before: 'no',
        after: 'yes',
      },
    ])
    assert.throws(
      () => modifyIssuance(pkg, 'sec-opt-1', { early_exercisable: 'invalid' }),
      /Early exercisable must be yes or no/,
    )
    const back = modifyIssuance(pkg, 'sec-opt-1', { early_exercisable: 'no' })
    assert.equal('early_exercisable' in back.after, false)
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

  test('preserves currency when editing a price or compensation type', () => {
    const option = issuance('sec-opt-1')
    assert.ok(option.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE')
    const pkg = withIssuance({
      ...option,
      exercise_price: { amount: '0.10', currency: 'CAD' },
    })
    const changedPrice = modifyIssuance(pkg, option.security_id, {
      exercise_price: '0.20',
    })
    assert.deepEqual(
      'exercise_price' in changedPrice.after &&
        changedPrice.after.exercise_price,
      { amount: '0.20', currency: 'CAD' },
    )
    const changedType = modifyIssuance(pkg, option.security_id, {
      compensation_type: 'CSAR',
    })
    assert.deepEqual(
      'base_price' in changedType.after && changedType.after.base_price,
      { amount: '0.10', currency: 'CAD' },
    )
    assert.equal('exercise_price' in changedType.after, false)
    assert.equal('option_grant_type' in changedType.after, false)
    const sar = modifyIssuance(pkg, option.security_id, {
      exercise_price: '0.20',
      compensation_type: 'CSAR',
    })
    assert.deepEqual('base_price' in sar.after && sar.after.base_price, {
      amount: '0.20',
      currency: 'CAD',
    })
    assertValidOcf(sar.package)
  })

  test('does not offer to edit an ambiguous SAFE trigger', () => {
    const safe = issuance('sec-safe-1')
    assert.ok(safe.object_type === 'TX_CONVERTIBLE_ISSUANCE')
    const milestones: ConvertibleIssuance = {
      ...safe,
      conversion_triggers: [
        ...safe.conversion_triggers,
        { ...safe.conversion_triggers[0]!, trigger_id: 'another-trigger' },
      ],
    }
    const keys = issuanceFields(milestones).map(field => field.key)
    assert.equal(keys.includes('cap'), false)
    assert.equal(keys.includes('discount'), false)
    assert.throws(
      () =>
        modifyIssuance(withIssuance(milestones), safe.security_id, {
          cap: '1',
        }),
      /can't be modified/,
    )
  })

  test('does not transfer an existing acceptance to a different holder', () => {
    const option = { id: 'sec-opt-1', kind: 'equity_compensation' } as const
    const pkg = {
      ...referenceCompany,
      transactions: [
        ...referenceCompany.transactions,
        acceptance(option, 'accepted-by-dev', today),
      ],
    }
    assert.throws(
      () => modifyIssuance(pkg, option.id, { stakeholder_id: 'sh-eve' }),
      /An accepted security cannot change holder/,
    )
  })

  test('does not invalidate historical vesting on a retracted security', () => {
    assert.match(
      modificationProblem(
        retractedOption('120000'),
        'sec-opt-1',
        { quantity: '130000' },
        today,
      )!,
      /explicit vesting schedule totals 120000, expected 130000/,
    )
  })

  test('a saved retracted grant does not invalidate unrelated active holdings', () => {
    const pkg = retractedOption('110000')
    assertValidOcf(pkg)
    const grant = snapshot(pkg, today).securities.get('sec-opt-1')!
    assert.equal(grant.status, 'retracted')
    assert.equal(grant.outstanding.toFixed(), '0')
    assert.throws(
      () => snapshot(pkg, '2025-12-31'),
      /explicit vesting schedule totals 110000, expected 120000/,
    )
    assert.equal(
      modificationProblem(pkg, 'sec-opt-2', { exercise_price: '0.12' }, today),
      undefined,
    )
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

test('each changed field says why its value is refused, and an unchanged one never is', () => {
  const option = issuance('sec-opt-1')
  const fields = Object.fromEntries(
    issuanceFields(option).map(f => [f.key, f.value]),
  )
  assert.deepEqual(issuanceFieldProblems(referenceCompany, option, fields), {})
  assert.deepEqual(
    issuanceFieldProblems(referenceCompany, option, {
      ...fields,
      custom_id: 'CS-1',
      quantity: 'many',
      date: '',
    }),
    {
      custom_id: 'ID must be unique. CS-1 is already in use.',
      date: 'Issue date is required',
      quantity: 'Quantity must be a number',
    },
  )
  const broken = { ...option, quantity: 'many' }
  assert.deepEqual(
    issuanceFieldProblems(withIssuance(broken), broken, { quantity: 'many' }),
    {},
  )
})
