import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { referenceCompany } from '../fixture/reference-company.ts'
import { md5 } from '../md5.ts'
import { EngineError } from '../package.ts'
import { MANIFEST, readOcf, writeOcf } from './files.ts'
import { assertValidOcfFiles } from './validate.testing.ts'

const written = writeOcf(referenceCompany, {
  asOf: '2025-12-31',
  generatedAt: '2026-01-01T00:00:00.000Z',
})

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

  test('a transaction an OCF 1.2.0 file cannot hold is refused, not written', () => {
    const pkg = {
      ...referenceCompany,
      transactions: [
        ...referenceCompany.transactions,
        {
          id: 'raise',
          object_type: 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT' as const,
          issuer_id: 'issuer',
          date: '2025-01-01',
          new_shares_authorized: '20000000',
        },
      ],
    }
    assert.throws(
      () => writeOcf(pkg, { asOf: '2025-12-31', generatedAt: '' }),
      new EngineError(
        'raise: an OCF 1.2.0 transactions file cannot hold an issuer authorized shares adjustment',
      ),
    )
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
      new EngineError(`${MANIFEST}: OCF 1.1.0, expected 1.2.0`),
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
