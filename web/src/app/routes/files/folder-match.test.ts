import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Document } from '@start-equity/engine'
import { folderFileMatcher } from './folder-match.ts'

const md5 = 'a'.repeat(32)
const grant: Document = {
  id: 'grant',
  object_type: 'DOCUMENT',
  path: 'grant.pdf',
  md5: md5.toUpperCase(),
  related_objects: [
    { object_type: 'TX_EQUITY_COMPENSATION_ISSUANCE', object_id: 'issuance' },
  ],
}

const checksum = async () => md5

test('a renamed file restores every missing archive path with the same bytes', async () => {
  const match = folderFileMatcher(
    [grant, { ...grant, id: 'copy', path: 'copy/grant.pdf' }],
    new Set(['grant', 'copy']),
  )
  assert.deepEqual(await match('renamed.pdf', checksum), {
    kind: 'restore',
    paths: ['grant.pdf', 'copy/grant.pdf'],
  })
})

test('retrying a companion folder recognizes already restored files at their archive paths', async () => {
  const match = folderFileMatcher([grant], new Set())
  assert.deepEqual(await match('grant.pdf', checksum), { kind: 'listed' })
  assert.equal(await match('grant.pdf', async () => 'b'.repeat(32)), undefined)
  assert.equal(
    await match('unlisted.pdf', async () => assert.fail('No candidate file')),
    undefined,
  )
})
