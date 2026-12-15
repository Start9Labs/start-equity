import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { dec } from './decimal.ts'
import { classConversionRatio, classSplit } from './events.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { snapshot, validateLedger } from './ledger.ts'
import { objectFields, packageCurrency, saveObject } from './objects.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import { EngineError, withTransactions, type Package } from './package.ts'
import { vestingSchedule } from './vesting.ts'

const refuses = (run: () => unknown, message: RegExp) =>
  assert.throws(
    run,
    (e: unknown) => e instanceof EngineError && message.test(e.message),
  )

const valid = (pkg: Package) => {
  validateLedger(pkg, '2026-01-01')
  assertValidOcf(pkg)
  return pkg
}

describe('issuer', () => {
  test('the formation subdivision can switch between code and name', () => {
    const { id } = referenceCompany.issuer
    const named = valid(
      saveObject(referenceCompany, 'issuer', id, {
        country_subdivision_of_formation: '',
        country_subdivision_name_of_formation: 'Delaware',
      }).package,
    )
    assert.equal(named.issuer.country_subdivision_of_formation, undefined)
    assert.equal(named.issuer.country_subdivision_name_of_formation, 'Delaware')
    const coded = valid(
      saveObject(named, 'issuer', id, {
        country_subdivision_of_formation: 'DE',
        country_subdivision_name_of_formation: '',
      }).package,
    )
    assert.equal(coded.issuer.country_subdivision_of_formation, 'DE')
    assert.equal(coded.issuer.country_subdivision_name_of_formation, undefined)
  })
})

describe('stakeholders', () => {
  test('a new stakeholder starts from defaults and is added', () => {
    const fields = objectFields(referenceCompany, 'stakeholder')
    assert.deepEqual(
      fields.map(f => [f.key, f.value]),
      [
        ['legal_name', ''],
        ['stakeholder_type', 'INDIVIDUAL'],
        ['current_relationship', ''],
        ['email', ''],
        ['issuer_assigned_id', ''],
      ],
    )
    const {
      package: pkg,
      after,
      before,
    } = saveObject(referenceCompany, 'stakeholder', 'sh-new', {
      legal_name: 'Noor Haddad',
      stakeholder_type: 'INDIVIDUAL',
      current_relationship: 'EMPLOYEE',
      email: 'noor@example.com',
      issuer_assigned_id: '',
    })
    valid(pkg)
    assert.equal(before, undefined)
    assert.deepEqual(after, {
      id: 'sh-new',
      object_type: 'STAKEHOLDER',
      name: { legal_name: 'Noor Haddad' },
      stakeholder_type: 'INDIVIDUAL',
      current_relationship: 'EMPLOYEE',
      contact_info: {
        emails: [{ email_type: 'OTHER', email_address: 'noor@example.com' }],
      },
    })
  })

  test('an edit names what changed and refuses a non-change', () => {
    const { changes } = saveObject(referenceCompany, 'stakeholder', 'sh-dev', {
      email: 'dev@example.com',
      current_relationship: 'EX_EMPLOYEE',
    })
    assert.deepEqual(
      changes.map(c => [c.key, c.after]),
      [
        ['current_relationship', 'EX_EMPLOYEE'],
        ['email', 'dev@example.com'],
      ],
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'stakeholder', 'sh-dev', {
          legal_name: 'Dev Patel',
        }),
      /Nothing changed/,
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'stakeholder', 'sh-dev', {
          email: 'not an email',
        }),
      /must be an email address/,
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'stakeholder', 'sh-dev', {
          stakeholder_type: 'ROBOT',
        }),
      /Choose a type/,
    )
  })
})

describe('classes, plans and valuations', () => {
  const common = {
    name: 'Series A Preferred Stock',
    class_type: 'PREFERRED',
    default_id_prefix: 'PA-',
    initial_shares_authorized: '2000000',
    votes_per_share: '1',
    seniority: '3',
    price_per_share: '2.00',
    converts_to: 'cls-common',
  }

  test('a new class converts 1:1 into the class named', () => {
    const { package: pkg, after } = saveObject(
      referenceCompany,
      'stockClass',
      'cls-a',
      common,
    )
    valid(pkg)
    assert.deepEqual(
      (after as { conversion_rights: unknown }).conversion_rights,
      [
        {
          type: 'STOCK_CLASS_CONVERSION_RIGHT',
          conversion_mechanism: {
            type: 'RATIO_CONVERSION',
            conversion_price: { amount: '2.00', currency: 'USD' },
            ratio: { numerator: '1', denominator: '1' },
            rounding_type: 'NORMAL',
          },
          converts_to_stock_class_id: 'cls-common',
        },
      ],
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'stockClass', 'cls-b', {
          ...common,
          default_id_prefix: 'CS-',
        }),
      /prefix CS-/,
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'stockClass', 'cls-common', {
          converts_to: 'cls-common',
        }),
      /cannot convert into itself/,
    )
  })

  test('a plan and a valuation are added and edited', () => {
    const plan = saveObject(referenceCompany, 'stockPlan', 'plan-2026', {
      plan_name: '2026 Plan',
      initial_shares_reserved: '500000',
      stock_class_ids: 'cls-common',
      default_cancellation_behavior: 'RETIRE',
      board_approval_date: '2026-01-01',
      stockholder_approval_date: '',
    }).package
    assert.equal(
      snapshot(valid(plan), '2026-01-01')
        .stockPlans.get('plan-2026')!
        .available.toFixed(),
      '500000',
    )
    const edited = saveObject(plan, 'stockPlan', 'plan-2026', {
      initial_shares_reserved: '600000',
    })
    assert.deepEqual(edited.changes, [
      {
        key: 'initial_shares_reserved',
        label: 'Initial reserved shares',
        before: '500000',
        after: '600000',
      },
    ])
    const valuation = saveObject(referenceCompany, 'valuation', 'val-2026', {
      stock_class_id: 'cls-common',
      effective_date: '2026-01-01',
      price_per_share: '0.42',
      valuation_type: '409A',
      provider: 'An appraiser',
    }).package
    valid(valuation)
    assert.equal(packageCurrency(valuation), 'USD')
    refuses(
      () =>
        saveObject(valuation, 'valuation', 'val-2026', {
          stock_class_id: 'missing',
        }),
      /No stock class missing/,
    )
  })

  test('dated events own capacity changes once the class or plan is in use', () => {
    assert.ok(
      !objectFields(referenceCompany, 'stockClass', 'cls-common').some(
        f => f.key === 'initial_shares_authorized',
      ),
    )
    assert.ok(
      !objectFields(referenceCompany, 'stockPlan', 'plan-2023').some(
        f => f.key === 'initial_shares_reserved',
      ),
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'stockClass', 'cls-common', {
          initial_shares_authorized: '1',
        }),
      /initial_shares_authorized can't be set here/,
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'stockPlan', 'plan-2023', {
          initial_shares_reserved: '1',
        }),
      /initial_shares_reserved can't be set here/,
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'stockPlan', 'plan-2023', {
          stock_class_ids: 'cls-seed',
        }),
      /stock_class_ids can't be set here/,
    )
  })

  test('a plan created after a class split starts in post-split units', () => {
    const split = classSplit(
      referenceCompany,
      'cls-common',
      { date: '2025-07-01', numerator: '2', denominator: '1' },
      () => 'split',
    )
    const history = withTransactions(referenceCompany, [split])
    const plan = {
      plan_name: 'Post-split plan',
      stock_class_ids: 'cls-common',
      initial_shares_reserved: '500000',
    }
    refuses(
      () => saveObject(history, 'stockPlan', 'plan-next', plan),
      /Enter a board approval date/,
    )
    const { package: pkg } = saveObject(history, 'stockPlan', 'plan-next', {
      ...plan,
      board_approval_date: '2025-08-01',
    })
    assert.equal(snapshot(pkg, '2025-07-01').stockPlans.has('plan-next'), false)
    const after = snapshot(valid(pkg), '2025-08-01').stockPlans
    assert.equal(after.get('plan-next')!.reserved.toFixed(), '500000')
    assert.equal(after.get('plan-2023')!.reserved.toFixed(), '3000000')
    refuses(
      () =>
        saveObject(pkg, 'stockPlan', 'plan-next', {
          board_approval_date: '2025-06-30',
        }),
      /would change which splits apply/,
    )
  })

  test('a backdated plan must stay whole through recorded splits', () => {
    const date = '2025-07-01'
    const split = classSplit(
      referenceCompany,
      'cls-seed',
      { date, numerator: '1', denominator: '3' },
      () => 'split',
    )
    const history = withTransactions(referenceCompany, [split])
    const add = (shares: string) =>
      saveObject(history, 'stockPlan', 'plan-seed', {
        plan_name: 'Seed plan',
        stock_class_ids: 'cls-seed',
        board_approval_date: '2025-06-01',
        initial_shares_reserved: shares,
      }).package
    refuses(() => add('100000'), /2025-07-01 leaves a fraction of a share/)
    assert.equal(
      snapshot(valid(add('120000')), date)
        .stockPlans.get('plan-seed')!
        .reserved.toFixed(),
      '40000',
    )
  })

  test('a ratio adjustment keeps the conversion target it applies to', () => {
    const tx = classConversionRatio(
      referenceCompany,
      'cls-seed-1',
      { date: '2025-07-01', numerator: '2', denominator: '1' },
      () => 'ratio',
    )
    const history = valid(withTransactions(referenceCompany, [tx]))
    refuses(
      () =>
        saveObject(history, 'stockClass', 'cls-seed-1', { converts_to: '' }),
      /converts_to can't be set here/,
    )
  })
})

describe('vesting terms', () => {
  test('new terms vest a cliff share at the cliff and the rest monthly', () => {
    const {
      package: pkg,
      after,
      changes,
    } = saveObject(referenceCompany, 'vestingTerms', 'vt-new', {
      name: 'Four years, one-year cliff',
      description: 'A quarter after a year, then monthly',
      months: '48',
      cliff: '12',
    })
    valid(pkg)
    assert.deepEqual(
      changes
        .filter(change => change.key === 'months' || change.key === 'cliff')
        .map(change => [change.key, change.after]),
      [
        ['months', '48'],
        ['cliff', '12'],
      ],
    )
    const schedule = vestingSchedule({
      quantity: dec(4800),
      issuanceDate: '2026-01-15',
      terms: after as never,
    })
    assert.deepEqual(schedule[0], {
      date: '2027-01-15',
      quantity: dec(1200),
      conditionId: 'cliff',
    })
    assert.equal(schedule.length, 37)
    assert.equal(schedule.at(-1)!.date, '2030-01-15')
  })

  test('only the name and description of existing terms change', () => {
    assert.deepEqual(
      objectFields(referenceCompany, 'vestingTerms', 'vt-4y-1y').map(
        f => f.key,
      ),
      ['name', 'description'],
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'vestingTerms', 'vt-4y-1y', {
          months: '12',
        }),
      /months can't be set here/,
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'vestingTerms', 'vt-x', {
          name: 'x',
          description: 'x',
          months: '12',
          cliff: '12',
        }),
      /cliff must come before the last month/,
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'vestingTerms', 'vt-x', {
          name: 'x',
          description: 'x',
          months: '1201',
          cliff: '12',
        }),
      /vesting must complete within 1200 months/,
    )
  })
})

test('the company is edited in place', () => {
  const { changes } = saveObject(referenceCompany, 'issuer', 'issuer', {
    dba: 'Example Robotics',
    country_of_formation: 'us',
  })
  assert.deepEqual(
    changes.map(c => [c.key, c.after]),
    [['dba', 'Example Robotics']],
  )
  refuses(
    () =>
      saveObject(referenceCompany, 'issuer', 'issuer', {
        country_of_formation: 'USA',
      }),
    /two-letter code/,
  )
  refuses(
    () =>
      saveObject(referenceCompany, 'issuer', 'wrong-id', {
        dba: 'Not this issuer',
      }),
    /No issuer wrong-id/,
  )
})
