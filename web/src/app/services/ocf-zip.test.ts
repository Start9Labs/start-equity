import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MANIFEST, readOcf, writeOcf } from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { strToU8, zipSync } from 'fflate'
import { unzipOcf } from './ocf-zip.ts'
import { zipFiles } from './zip.ts'

const files = writeOcf(referenceCompany, {
  asOf: '2025-12-31',
  generatedAt: '2026-01-01T00:00:00.000Z',
})

test('a zipped package unzips to the files it was made of', async () => {
  assert.deepEqual(await unzipOcf(await zipFiles(files)), files)
})

test('a package zipped inside a folder reads from that folder', async () => {
  const zip = zipSync({
    'cap table/': new Uint8Array(),
    ...Object.fromEntries(
      Object.entries(files).map(([path, text]) => [
        `cap table/${path}`,
        strToU8(text),
      ]),
    ),
    [`__MACOSX/cap table/._${MANIFEST}`]: strToU8('junk'),
  })
  assert.deepEqual(readOcf(await unzipOcf(zip)).package, referenceCompany)
})

test('a zip without a manifest, or no zip at all, is refused', async () => {
  await assert.rejects(
    unzipOcf(zipSync({ 'notes.txt': strToU8('hello') })),
    new Error(`The zip holds no ${MANIFEST}`),
  )
  await assert.rejects(
    unzipOcf(strToU8('not a zip')),
    new Error('This is not a zip file'),
  )
})
