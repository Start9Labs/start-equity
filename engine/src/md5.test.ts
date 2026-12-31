import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { fileMd5, md5 } from './md5.ts'

test('md5 agrees with Node at every padding boundary', () => {
  for (const length of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 128, 100_003]) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 131 + 7) & 255)
    assert.equal(
      fileMd5(bytes),
      createHash('md5').update(bytes).digest('hex'),
      `${length} bytes`,
    )
  }
  const text = 'Zoë’s grant 📄'
  assert.equal(md5(text), createHash('md5').update(text).digest('hex'))
})
