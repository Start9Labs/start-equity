import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { referenceCompany } from '../fixture/reference-company.ts'
import { md5 } from '../md5.ts'
import { snapshot } from '../ledger.ts'
import { EngineError, type Package } from '../package.ts'
import { MANIFEST, readOcf, writeOcf } from './files.ts'
import type { Stakeholder } from './index.ts'
import { assertValidOcfFiles } from './validate.testing.ts'

const filesFor = (pkg: Package) =>
  writeOcf(pkg, {
    asOf: '2025-12-31',
    generatedAt: '2026-01-01T00:00:00.000Z',
  })
const written = filesFor(referenceCompany)

describe('OCF files', () => {
  test('every file validates against its OCF file schema', () => {
    assertValidOcfFiles(written)
  })

  test('the package reads back as it was written', () => {
    assert.deepEqual(readOcf(written), {
      package: referenceCompany,
      asOf: '2025-12-31',
    })
  })

  test('an issuer authorized shares adjustment is written, validates and folds', () => {
    const pkg = {
      ...referenceCompany,
      transactions: [
        ...referenceCompany.transactions,
        {
          id: 'raise',
          object_type: 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT' as const,
          issuer_id: referenceCompany.issuer.id,
          date: '2025-01-01',
          new_shares_authorized: '20000000',
        },
      ],
    }
    const files = filesFor(pkg)
    assertValidOcfFiles(files)
    assert.deepEqual(readOcf(files).package, pkg)
    assert.equal(
      String(snapshot(pkg, '2025-01-01').issuerAuthorized),
      '20000000',
    )
  })

  test('an OCF 1.2.0 package still reads', () => {
    const manifest = JSON.parse(written[MANIFEST]!)
    const files = {
      ...written,
      [MANIFEST]: JSON.stringify({ ...manifest, ocf_version: '1.2.0' }),
    }
    assert.deepEqual(readOcf(files).package, referenceCompany)
  })

  test('a 1.2.1 transaction type the engine does not fold is refused', () => {
    const pkg = {
      ...referenceCompany,
      transactions: [
        ...referenceCompany.transactions,
        {
          id: 'consolidate',
          object_type: 'TX_STOCK_CONSOLIDATION',
          date: '2025-07-01',
          security_ids: ['sec-cs-1', 'sec-cs-2'],
          resulting_security_id: 'sec-cs-9',
        },
      ],
    } as unknown as typeof referenceCompany
    assert.throws(
      () => snapshot(pkg, '2025-12-31'),
      new EngineError(
        'consolidate: unsupported transaction TX_STOCK_CONSOLIDATION',
      ),
    )
  })

  test('experimental v2 vesting is refused rather than folded', () => {
    const [terms] = referenceCompany.vestingTerms
    const pkg = {
      ...referenceCompany,
      vestingTerms: [{ ...terms!, statements: [] }],
    }
    assert.throws(
      () => snapshot(pkg, '2025-12-31'),
      new EngineError(
        `${terms!.id}: OCF's experimental v2 vesting (statements) is not supported`,
      ),
    )
  })

  test('the fold refuses a v1 period with an installment cliff', () => {
    const [terms, ...rest] = referenceCompany.vestingTerms
    const files = filesFor({
      ...referenceCompany,
      vestingTerms: [
        {
          ...terms!,
          vesting_conditions: terms!.vesting_conditions.map(condition => {
            const { trigger } = condition
            if (
              condition.id !== 'monthly' ||
              trigger.type !== 'VESTING_SCHEDULE_RELATIVE'
            ) {
              return condition
            }
            return {
              ...condition,
              trigger: {
                ...trigger,
                period: { ...trigger.period, cliff_installment: 3 },
              },
            }
          }) as NonNullable<typeof terms>['vesting_conditions'],
        },
        ...rest,
      ],
    })
    assertValidOcfFiles(files)
    const { package: pkg, asOf } = readOcf(files)
    assert.throws(() => snapshot(pkg, asOf), /unsupported cliff_installment/)
  })

  test('stakeholder state the app cannot maintain is refused', () => {
    const [stakeholder, ...rest] = referenceCompany.stakeholders
    const variants = [
      { current_relationships: ['EMPLOYEE'] },
      { current_status: 'ACTIVE' },
    ] satisfies Partial<Stakeholder>[]
    for (const state of variants) {
      const files = filesFor({
        ...referenceCompany,
        stakeholders: [{ ...stakeholder!, ...state }, ...rest],
      })
      assertValidOcfFiles(files)
      const { package: pkg, asOf } = readOcf(files)
      assert.throws(
        () => snapshot(pkg, asOf),
        new EngineError(
          `${stakeholder!.id}: OCF 1.2.1 stakeholder state (${Object.keys(state)[0]}) is not supported`,
        ),
      )
    }
  })

  test('a file that does not match its checksum is refused', () => {
    const files = { ...written }
    files['Stakeholders.ocf.json'] = files['Stakeholders.ocf.json']!.replace(
      'Ada',
      'Ava',
    )
    assert.throws(
      () => readOcf(files),
      new EngineError(
        'Stakeholders.ocf.json: checksum does not match the manifest',
      ),
    )
  })

  test('a missing file or another OCF version is refused', () => {
    const { ['Transactions.ocf.json']: _, ...missing } = written
    assert.throws(
      () => readOcf(missing),
      new EngineError('Transactions.ocf.json is missing'),
    )
    const manifest = JSON.parse(written[MANIFEST]!)
    const older = {
      ...written,
      [MANIFEST]: JSON.stringify({ ...manifest, ocf_version: '1.1.0' }),
    }
    assert.throws(
      () => readOcf(older),
      new EngineError(`${MANIFEST}: OCF 1.1.0, expected 1.2.0 or 1.2.1`),
    )
  })

  test('an OCF version must be a string', () => {
    const manifest = JSON.parse(written[MANIFEST]!)
    assert.throws(
      () =>
        readOcf({
          ...written,
          [MANIFEST]: JSON.stringify({
            ...manifest,
            ocf_version: ['1.2.1'],
          }),
        }),
      new EngineError(`${MANIFEST}: ocf_version is not a string`),
    )
  })

  test('an invalid as-of date cannot be used for preview', () => {
    const manifest = JSON.parse(written[MANIFEST]!)
    assert.throws(
      () =>
        readOcf({
          ...written,
          [MANIFEST]: JSON.stringify({ ...manifest, as_of: '2025-02-29' }),
        }),
      new EngineError(`${MANIFEST}: as_of is not a calendar date`),
    )
  })

  test('a manifest may list an object type in several files, or none', () => {
    const { items } = JSON.parse(written['Transactions.ocf.json']!)
    const parts = [items.slice(0, 10), items.slice(10)].map(part =>
      JSON.stringify({ file_type: 'OCF_TRANSACTIONS_FILE', items: part }),
    )
    const { financings_files: _, ...manifest } = JSON.parse(written[MANIFEST]!)
    manifest.transactions_files = parts.map((text, i) => ({
      filepath: `tx/${i}.json`,
      md5: md5(text),
    }))
    const read = readOcf({
      ...written,
      [MANIFEST]: JSON.stringify(manifest),
      'tx/0.json': parts[0]!,
      'tx/1.json': parts[1]!,
    }).package
    assert.deepEqual(read.transactions, referenceCompany.transactions)
    assert.deepEqual(read.financings, [])
  })
})
