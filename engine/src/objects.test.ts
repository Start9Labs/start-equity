import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { dec } from './decimal.ts'
import { classConversionRatio, classSplit } from './events.ts'
import { referenceCompany } from './fixture/reference-company.ts'
import { snapshot, validateLedger } from './ledger.ts'
import {
  objectFieldProblem,
  objectFields,
  packageCurrency,
  removeVestingSchedule,
  saveObject,
  vestingScheduleEdit,
  vestingScheduleReferences,
} from './objects.ts'
import type { VestingTerms } from './ocf/index.ts'
import { assertValidOcf } from './ocf/validate.testing.ts'
import {
  buildVestingSchedule,
  describeVestingTerms,
  type SchedulePart,
} from './terms.ts'
import {
  emptyPackage,
  EngineError,
  NO_COMPANY,
  withTransactions,
  type Package,
} from './package.ts'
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
  test('one state or province field stores a code or a name, never both', () => {
    const { id } = referenceCompany.issuer
    const field = (pkg: Package) =>
      objectFields(pkg, 'issuer').find(
        f => f.key === 'subdivision_of_formation',
      )?.value
    assert.equal(field(referenceCompany), 'DE')
    const named = valid(
      saveObject(referenceCompany, 'issuer', id, {
        subdivision_of_formation: 'New South Wales',
      }).package,
    )
    assert.equal(named.issuer.country_subdivision_of_formation, undefined)
    assert.equal(
      named.issuer.country_subdivision_name_of_formation,
      'New South Wales',
    )
    assert.equal(field(named), 'New South Wales')
    const coded = valid(
      saveObject(named, 'issuer', id, { subdivision_of_formation: 'NSW' })
        .package,
    )
    assert.equal(coded.issuer.country_subdivision_of_formation, 'NSW')
    assert.equal(coded.issuer.country_subdivision_name_of_formation, undefined)
    const cleared = valid(
      saveObject(coded, 'issuer', id, { subdivision_of_formation: '' }).package,
    )
    assert.equal(cleared.issuer.country_subdivision_of_formation, undefined)
    assert.equal(
      cleared.issuer.country_subdivision_name_of_formation,
      undefined,
    )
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
        ['ten_percent_owner_since', ''],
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
      /Type must be one of its options/,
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
      /Certificate prefix must be unique. Another class uses CS-/,
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'stockClass', 'cls-common', {
          converts_to: 'cls-common',
        }),
      /Converts into must be another class/,
    )
  })

  test('per-field validation agrees with save on blanks and certificate prefixes', () => {
    const [first, second] = referenceCompany.stockClasses
    const prefix = first!.default_id_prefix
    for (const { key, value, message } of [
      { key: 'name', value: '  ', message: 'Name is required' },
      {
        key: 'default_id_prefix',
        value: ` ${prefix} `,
        message: `Certificate prefix must be unique. Another class uses ${prefix}.`,
      },
    ]) {
      assert.equal(
        objectFieldProblem(
          referenceCompany,
          'stockClass',
          key,
          value,
          second!.id,
        ),
        message,
      )
      assert.throws(
        () =>
          saveObject(referenceCompany, 'stockClass', second!.id, {
            [key]: value,
          }),
        { message },
      )
    }
    assert.equal(
      objectFieldProblem(
        referenceCompany,
        'stockClass',
        'default_id_prefix',
        prefix,
        first!.id,
      ),
      undefined,
    )
  })

  test('R-CLASS-1 a participation cap is positive, and a stored 0 reads as none', () => {
    const cap = (pkg: Package) =>
      objectFields(pkg, 'stockClass', 'cls-seed').find(
        field => field.key === 'participation_cap_multiple',
      )!.value
    refuses(
      () =>
        saveObject(referenceCompany, 'stockClass', 'cls-a', {
          ...common,
          participation_cap_multiple: '0.0',
        }),
      /more than 0\. Leave it blank for a non-participating class/,
    )
    assert.match(
      objectFieldProblem(
        referenceCompany,
        'stockClass',
        'participation_cap_multiple',
        '0',
      )!,
      /Leave it blank/,
    )
    assert.equal(
      objectFieldProblem(
        referenceCompany,
        'stockClass',
        'participation_cap_multiple',
        '3',
      ),
      undefined,
    )
    assert.equal(
      objectFieldProblem(
        referenceCompany,
        'stockClass',
        'votes_per_share',
        'one',
      ),
      'Votes per share must be a number',
    )
    const stored = {
      ...referenceCompany,
      stockClasses: referenceCompany.stockClasses.map(c =>
        c.id === 'cls-seed' ? { ...c, participation_cap_multiple: '0' } : c,
      ),
    }
    assert.equal(cap(stored), '')
    const renamed = saveObject(stored, 'stockClass', 'cls-seed', {
      name: 'Series Seed',
      participation_cap_multiple: '',
    }).package
    assert.equal(
      renamed.stockClasses.find(c => c.id === 'cls-seed')
        ?.participation_cap_multiple,
      '0',
    )
    const capped = saveObject(stored, 'stockClass', 'cls-seed', {
      participation_cap_multiple: '3',
    }).package
    assert.equal(cap(valid(capped)), '3')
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
      /Stock class must be a stock class/,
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
  type Part = [
    portion: string,
    length: number,
    installments: number,
    unit?: 'DAYS' | 'MONTHS',
  ]
  const parts = (...list: Part[]) =>
    JSON.stringify(
      list.map(([portion, length, installments, unit = 'MONTHS']) => ({
        portion,
        length,
        unit,
        installments,
      })),
    )

  test('R-VEST-10 and R-VEST-11: new terms vest each part in equal installments after the one before, and describe themselves', () => {
    const {
      package: pkg,
      after,
      changes,
    } = saveObject(referenceCompany, 'vestingTerms', 'vt-new', {
      name: 'Four years, one-year cliff',
      schedule: parts(['25%', 12, 1], ['rest', 36, 36]),
    })
    valid(pkg)
    assert.deepEqual(
      changes.map(change => [change.key, change.after]),
      [
        ['name', 'Four years, one-year cliff'],
        [
          'schedule',
          '1/4 (25%) after 12 months, then 3/4 (75%) in 36 equal monthly installments.',
        ],
      ],
    )
    assert.equal(
      (after as { description: string }).description,
      '1/4 (25%) after 12 months, then 3/4 (75%) in 36 equal monthly installments.',
    )
    const schedule = vestingSchedule({
      quantity: dec(4800),
      issuanceDate: '2026-01-15',
      terms: after as never,
    })
    assert.deepEqual(schedule[0], {
      date: '2027-01-15',
      quantity: dec(1200),
      conditionId: 'part-1',
    })
    assert.equal(schedule.length, 37)
    assert.equal(schedule.at(-1)!.date, '2030-01-15')
  })

  test('R-VEST-10 and R-VEST-11: common schedules, including ones a cliff and a length cannot express', () => {
    const described = (schedule: string) =>
      (
        saveObject(referenceCompany, 'vestingTerms', 'vt-x', {
          name: 'x',
          schedule,
        }).after as { description: string }
      ).description
    assert.equal(
      described(parts(['3/20', 0, 1], ['rest', 51, 51])),
      '3/20 (15%) at the vesting start, then 17/20 (85%) in 51 equal monthly installments.',
    )
    assert.equal(
      described(parts(['1/8', 12, 1], ['rest', 24, 24])),
      '1/8 (12.5%) after 12 months, then 7/8 (87.5%) in 24 equal monthly installments.',
    )
    assert.equal(
      described(parts(['1/32', 12, 1], ['rest', 24, 24])),
      '1/32 (3.125%) after 12 months, then 31/32 (96.875%) in 24 equal monthly installments.',
    )
    assert.equal(
      described(parts(['1/6', 12, 1], ['rest', 24, 24])),
      '1/6 (~16.67%) after 12 months, then 5/6 (~83.33%) in 24 equal monthly installments.',
    )
    assert.equal(
      described(parts(['rest', 42, 42])),
      'All in 42 equal monthly installments.',
    )
    assert.equal(
      described(parts(['1/3', 12, 1], ['rest', 24, 24])),
      '1/3 (~33.33%) after 12 months, then 2/3 (~66.67%) in 24 equal monthly installments.',
    )
    assert.equal(
      described(parts(['5%', 12, 1], ['15%', 12, 1], ['rest', 24, 4])),
      '1/20 (5%) after 12 months, then 3/20 (15%) after 12 months, then 4/5 (80%) in 4 equal installments, one every 6 months.',
    )
    assert.equal(
      described(parts(['rest', 48, 16])),
      'All in 16 equal quarterly installments.',
    )
    assert.equal(
      described(parts(['rest', 28, 4, 'DAYS'])),
      'All in 4 equal weekly installments.',
    )
  })

  test('R-VEST-10: every problem names the part and field it belongs to', () => {
    const part = (
      portion: string,
      length: number,
      installments: number,
    ): SchedulePart => ({ portion, length, unit: 'MONTHS', installments })
    assert.deepEqual(
      buildVestingSchedule([
        part('rest', 12, 1),
        part('x', 51, 50),
        part('1/4', 0, 1),
      ]),
      {
        problems: [
          {
            part: 0,
            field: 'portion',
            message:
              'Portion must be a fraction or a percentage. Only the last part can vest the rest.',
          },
          {
            part: 1,
            field: 'installments',
            message: 'Installments must divide 51 months evenly',
          },
          {
            part: 1,
            field: 'portion',
            message:
              'Portion must be a fraction such as 1/4 or a percentage such as 25%',
          },
          {
            part: 2,
            field: 'length',
            message:
              'Over must be more than 0. Only the first part can vest at once.',
          },
        ],
      },
    )
    assert.deepEqual(buildVestingSchedule([part('1/4', 12, 1)]), {
      problems: [{ message: 'The parts must add up to the whole grant' }],
    })
    assert.deepEqual(buildVestingSchedule([part('rest', 0, 2)]), {
      problems: [
        {
          part: 0,
          field: 'installments',
          message: 'Installments must be 1 for a part that vests at once',
        },
      ],
    })
    assert.deepEqual(buildVestingSchedule([]), {
      problems: [{ message: 'A schedule needs at least one part' }],
    })
  })

  test('R-VEST-10: a schedule is refused unless its parts fit together', () => {
    const save = (schedule: string) =>
      saveObject(referenceCompany, 'vestingTerms', 'vt-x', {
        name: 'x',
        schedule,
      })
    refuses(() => save(parts(['1/4', 12, 1])), /add up to the whole grant/)
    refuses(
      () => save(parts(['3/4', 12, 1], ['1/2', 12, 1])),
      /more than the whole grant/,
    )
    refuses(() => save(parts(['all', 12, 1])), /fraction such as 1\/4/)
    refuses(
      () => save(parts(['rest', 12, 1], ['1/4', 12, 1])),
      /Part 1: Portion must be a fraction or a percentage. Only the last part can vest the rest/,
    )
    refuses(
      () => save(parts(['1/4', 12, 1], ['rest', 0, 1])),
      /Part 2: Over must be more than 0. Only the first part can vest at once/,
    )
    refuses(
      () => save(parts(['rest', 12, 5])),
      /Installments must divide 12 months evenly/,
    )
    refuses(() => save(parts(['rest', 1201, 1])), /at most 100 years/)
    refuses(
      () => save(parts(['1/2', 1200, 1], ['rest', 1, 1, 'DAYS'])),
      /at most 100 years/,
    )
    refuses(() => save('[{"portion":"rest"}]'), /schedule’s parts/)
    refuses(
      () => saveObject(referenceCompany, 'vestingTerms', 'vt-x', { name: 'x' }),
      /Schedule is required/,
    )
  })

  test('R-VEST-12: a schedule a security vests on keeps its parts, but its name can change', () => {
    assert.deepEqual(
      objectFields(referenceCompany, 'vestingTerms', 'vt-4y-1y').map(
        f => f.key,
      ),
      ['name'],
    )
    const renamed = saveObject(referenceCompany, 'vestingTerms', 'vt-4y-1y', {
      name: 'Standard',
    })
    assert.deepEqual(
      renamed.changes.map(c => c.key),
      ['name'],
    )
    refuses(
      () =>
        saveObject(referenceCompany, 'vestingTerms', 'vt-4y-1y', {
          schedule: parts(['rest', 12, 12]),
        }),
      /schedule can't be set here/,
    )
  })

  test('R-VEST-12: issuances with explicit vestings still name and lock their schedule', () => {
    const id = 'vt-x'
    const added = saveObject(referenceCompany, 'vestingTerms', id, {
      name: 'Named schedule',
      schedule: parts(['rest', 12, 12]),
    }).package
    const pkg = valid({
      ...added,
      transactions: added.transactions.map(tx =>
        tx.object_type === 'TX_STOCK_ISSUANCE' && tx.security_id === 'sec-cs-3'
          ? { ...tx, vesting_terms_id: id }
          : tx,
      ),
    })
    assert.deepEqual(
      vestingScheduleReferences(pkg)
        .get(id)
        ?.map(tx => tx.security_id),
      ['sec-cs-3'],
    )
    const terms = pkg.vestingTerms.find(t => t.id === id)!
    assert.match(
      vestingScheduleEdit(pkg, terms).problem ?? '',
      /1 security references/,
    )
  })

  test('R-VEST-10: the saved whole grant opens with an editable portion', () => {
    const added = saveObject(referenceCompany, 'vestingTerms', 'vt-x', {
      name: 'x',
      schedule: parts(['rest', 12, 12]),
    }).package
    const terms = added.vestingTerms.find(t => t.id === 'vt-x')!
    const edit = vestingScheduleEdit(added, terms)
    assert.ok(edit.parts)
    const changed = saveObject(added, 'vestingTerms', terms.id, {
      schedule: JSON.stringify(
        edit.parts.map(part => ({ ...part, length: 24, installments: 24 })),
      ),
    })
    assert.deepEqual(
      changed.changes.map(c => [c.key, c.before, c.after]),
      [
        [
          'schedule',
          'All in 12 equal monthly installments.',
          'All in 24 equal monthly installments.',
        ],
      ],
    )
  })

  test('R-VEST-12: a different allocation type stays fixed even on an unused chain', () => {
    const schedule = parts(['rest', 12, 12])
    const { after } = saveObject(referenceCompany, 'vestingTerms', 'vt-x', {
      name: 'x',
      schedule,
    })
    const terms: VestingTerms = {
      ...(after as VestingTerms),
      description: 'Imported description',
      allocation_type: 'CUMULATIVE_ROUNDING',
    }
    const imported = {
      ...referenceCompany,
      vestingTerms: [...referenceCompany.vestingTerms, terms],
    }
    assert.ok(vestingScheduleEdit(imported, terms).problem)
    refuses(
      () =>
        saveObject(imported, 'vestingTerms', terms.id, { name: 'y', schedule }),
      /schedule can't be set here/,
    )
    const renamed = saveObject(imported, 'vestingTerms', terms.id, {
      name: 'y',
    })
    assert.deepEqual(renamed.after, {
      ...terms,
      name: 'y',
      description: 'All in 12 equal monthly installments.',
    })
  })

  test('R-VEST-12: only a schedule without references can be deleted', () => {
    refuses(
      () => removeVestingSchedule(referenceCompany, 'vt-4y-1y'),
      /securities reference this schedule, so it can't be deleted/,
    )
    refuses(
      () => removeVestingSchedule(referenceCompany, 'vt-none'),
      /No vesting schedule vt-none/,
    )
    const added = saveObject(referenceCompany, 'vestingTerms', 'vt-x', {
      name: 'x',
      schedule: parts(['rest', 12, 12]),
    }).package
    const attached = valid({
      ...added,
      documents: [
        ...added.documents,
        {
          id: 'doc-vesting',
          object_type: 'DOCUMENT',
          uri: 'https://example.com/vesting-schedule',
          md5: '0'.repeat(32),
          related_objects: [
            { object_type: 'VESTING_TERMS', object_id: 'vt-x' },
          ],
        },
      ],
    })
    refuses(
      () => removeVestingSchedule(attached, 'vt-x'),
      /A document is attached to this schedule/,
    )
    const removed = removeVestingSchedule(added, 'vt-x')
    assert.equal(removed.before.name, 'x')
    assert.deepEqual(
      removed.package.vestingTerms,
      referenceCompany.vestingTerms,
    )
    valid(removed.package)
  })

  test('R-VEST-11: terms outside the part model are described condition by condition', () => {
    const terms: VestingTerms = {
      id: 'vt-dated',
      object_type: 'VESTING_TERMS',
      name: 'Dated',
      description: 'Anything',
      allocation_type: 'CUMULATIVE_ROUND_DOWN',
      vesting_conditions: [
        {
          id: 'start',
          quantity: '0',
          trigger: { type: 'VESTING_START_DATE' },
          next_condition_ids: ['on-date'],
        },
        {
          id: 'on-date',
          portion: { numerator: '0.5', denominator: '2.0', remainder: true },
          trigger: {
            type: 'VESTING_SCHEDULE_ABSOLUTE',
            date: '2027-01-01',
          },
          next_condition_ids: [],
        },
      ],
    }
    assert.equal(
      describeVestingTerms(terms),
      '0.5/2.0 (25%) of what remains on 2027-01-01.',
    )
  })

  test('R-VEST-11: parallel relative conditions describe their anchor, not a sequence', () => {
    const terms: VestingTerms = {
      id: 'vt-parallel',
      object_type: 'VESTING_TERMS',
      name: 'Parallel',
      description: '',
      allocation_type: 'CUMULATIVE_ROUND_DOWN',
      vesting_conditions: [
        {
          id: 'start',
          quantity: '0',
          trigger: { type: 'VESTING_START_DATE' },
          next_condition_ids: ['early', 'late'],
        },
        {
          id: 'early',
          portion: { numerator: '1', denominator: '2' },
          trigger: {
            type: 'VESTING_SCHEDULE_RELATIVE',
            relative_to_condition_id: 'start',
            period: { length: 28, type: 'DAYS', occurrences: 1 },
          },
          next_condition_ids: [],
        },
        {
          id: 'late',
          portion: { numerator: '1', denominator: '2' },
          trigger: {
            type: 'VESTING_SCHEDULE_RELATIVE',
            relative_to_condition_id: 'start',
            period: {
              length: 12,
              type: 'MONTHS',
              occurrences: 1,
              day_of_month: '31_OR_LAST_DAY_OF_MONTH',
            },
          },
          next_condition_ids: [],
        },
      ],
    }
    assert.equal(
      describeVestingTerms(terms),
      'Condition "start": the vesting start; 1/2 (50%) 28 days after condition "start" last occurs; 1/2 (50%) 12 months after condition "start" last occurs, vesting on day 31 of the month (or the last day of shorter months).',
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

test('a company starts from its issuer alone', () => {
  const values = {
    legal_name: 'New Co',
    formation_date: '2026-12-01',
    country_of_formation: 'us',
  }
  const { package: pkg, before } = saveObject(
    NO_COMPANY,
    'issuer',
    'issuer-new',
    values,
  )
  assert.equal(before, undefined)
  assert.deepEqual(
    pkg,
    emptyPackage({
      id: 'issuer-new',
      object_type: 'ISSUER',
      legal_name: 'New Co',
      formation_date: '2026-12-01',
      country_of_formation: 'US',
    }),
  )
  valid(pkg)
  assert.equal(snapshot(pkg, '2026-12-31').totals.outstanding.toFixed(), '0')
  refuses(
    () => saveObject(NO_COMPANY, 'issuer', 'issuer-new', { legal_name: 'New' }),
    /Formed is required/,
  )
})
