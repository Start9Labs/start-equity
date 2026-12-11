import assert from 'node:assert/strict'
import { ocfFileError } from '../../schema/validate.mjs'
import type { Package } from '../package.ts'
import { writeOcf, type OcfFiles } from './files.ts'

/** Asserts the package can be written to its OCF files. */
export function assertValidOcf(pkg: Package): void {
  assertValidOcfFiles(
    writeOcf(pkg, {
      asOf: pkg.issuer.formation_date,
      generatedAt: '2026-01-01T00:00:00Z',
    }),
  )
}

/** Asserts every file validates against its vendored OCF file schema. */
export function assertValidOcfFiles(files: OcfFiles): void {
  for (const [path, text] of Object.entries(files)) {
    const file = JSON.parse(text)
    const error = ocfFileError(file.file_type, file)
    assert.equal(error, undefined, `${path}: ${error}`)
  }
}
