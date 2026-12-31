import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { signIn } from './auth.ts'
import { openDatabase } from './db.ts'

test('lists and resets an admin whose name looks like a flag', t => {
  const dir = mkdtempSync(join(tmpdir(), 'start-equity-admin-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const entry = fileURLToPath(new URL('./admin.ts', import.meta.url))
  const run = (args: string[], input = '') => {
    const result = spawnSync(process.execPath, [entry, ...args], {
      encoding: 'utf8',
      env: { ...process.env, DATA_DIR: dir },
      input,
    })
    assert.ifError(result.error)
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
  }

  const username = '--list'
  const oldPassword = 'an initial password'
  const newPassword = 'a different password'
  run([username], oldPassword)
  assert.deepEqual(JSON.parse(run(['--list=admins'])), [username])
  run([username, 'admin'], newPassword)

  const db = openDatabase(dir)
  try {
    assert.equal(signIn(db, username, oldPassword), undefined)
    assert.ok(signIn(db, username, newPassword))
  } finally {
    db.close()
  }
})
