import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { signIn } from './auth.ts'
import { openDatabase } from './db.ts'

function cli(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'start-equity-admin-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const entry = fileURLToPath(new URL('./admin.ts', import.meta.url))
  const spawn = (args: string[], input = '') => {
    const result = spawnSync(process.execPath, [entry, ...args], {
      encoding: 'utf8',
      env: { ...process.env, DATA_DIR: dir },
      input,
    })
    assert.ifError(result.error)
    return result
  }
  const run = (args: string[], input = '') => {
    const { status, stderr, stdout } = spawn(args, input)
    assert.equal(status, 0, stderr)
    return stdout
  }
  const refused = (args: string[], message: RegExp, input = '') => {
    const { status, stderr } = spawn(args, input)
    assert.equal(status, 1)
    assert.match(stderr, message)
  }
  return { dir, run, refused }
}

test('lists and resets an admin whose name looks like a flag', t => {
  const { dir, run } = cli(t)

  const username = '--list'
  const oldPassword = 'an initial password'
  const newPassword = 'a different password'
  run([username], oldPassword)
  assert.deepEqual(JSON.parse(run(['--list=admins'])), [{ id: 1, username }])
  run([username, 'admin'], newPassword)

  const db = openDatabase(dir)
  try {
    assert.equal(signIn(db, username, oldPassword), undefined)
    assert.ok(signIn(db, username, newPassword))
  } finally {
    db.close()
  }
})

test('creates only the first admin, and resets one by ID without creating or promoting anyone', t => {
  const { dir, run, refused } = cli(t)
  const old = 'an initial password'
  const next = 'a different password'
  assert.equal(run(['--create=admin'], old), 'admin\n')
  refused(['--create=other'], /already an active admin/, next)

  const db = openDatabase(dir)
  t.after(() => db.close())
  db.exec("UPDATE user SET username = 'me@example.com' WHERE id = 1")
  assert.equal(run(['--reset=1'], next), 'me@example.com\n')
  assert.equal(signIn(db, 'me@example.com', old), undefined)
  assert.ok(signIn(db, 'me@example.com', next))

  db.exec("UPDATE user SET role = 'viewer' WHERE id = 1")
  for (const id of [1, 2]) {
    refused([`--reset=${id}`], /no longer an active admin/, old)
  }
  assert.deepEqual(
    db
      .prepare('SELECT username, role FROM user')
      .all()
      .map(row => ({ ...row })),
    [{ username: 'me@example.com', role: 'viewer' }],
  )
  assert.ok(signIn(db, 'me@example.com', next))
  refused(['--reset=me'], /usage/, old)
  refused(['--unknown=1'], /usage/, old)
})

test('recovers a server whose only admin lost the role, and reads a flag-like email as a name', t => {
  const { dir, run, refused } = cli(t)
  const old = 'an initial password'
  const next = 'a different password'
  run(['--create=admin'], old)
  const db = openDatabase(dir)
  t.after(() => db.close())
  db.exec("UPDATE user SET role = 'viewer'")
  assert.deepEqual(JSON.parse(run(['--list=admins'])), [])
  assert.equal(run(['--create=admin'], next), 'admin\n')
  assert.deepEqual(JSON.parse(run(['--list=admins'])), [
    { id: 1, username: 'admin' },
  ])
  assert.equal(signIn(db, 'admin', old), undefined)
  assert.ok(signIn(db, 'admin', next))

  const email = '--list=ops@example.com'
  refused([email], /No active admin or viewer/, old)
  db.prepare('UPDATE user SET username = ?').run(email)
  run([email], old)
  assert.ok(signIn(db, email, old))
})
