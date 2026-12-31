import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import type { Package } from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const db = openDatabase(':memory:')
setUser(db, 'admin', 'correct horse battery', 'admin')
setUser(db, 'reader', 'correct horse battery', 'viewer')
const server = createApp(db).listen(0)
let base = ''

before(() => {
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/_api`
})
after(() => {
  server.close()
})

const call = (
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) =>
  fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

const signIn = async (username: string, password = 'correct horse battery') => {
  const res = await call('POST', '/session', { username, password })
  assert.equal(res.status, 200)
  return { cookie: res.headers.get('set-cookie')!.split(';')[0]! }
}

const latest = async (auth: { cookie: string }) =>
  (await (await call('GET', '/package', undefined, auth)).json()) as {
    seq: number
    package: Package
  }

const password = 'a long holder password'
const inviteHolder = async (
  admin: { cookie: string },
  stakeholderId: string,
  email: string,
) => {
  const { seq } = await latest(admin)
  const invited = await call(
    'POST',
    '/users',
    { email, role: 'holder', stakeholderId, packageSeq: seq },
    admin,
  )
  assert.equal(invited.status, 201)
  const { inviteUrl } = await invited.json()
  const accepted = await call(
    'POST',
    `/invitations/${inviteUrl.split('/invite/')[1]}`,
    { password },
  )
  assert.equal(accepted.status, 200)
  return signIn(email, password)
}

const securityChanges = '/securities/sec-opt-1/changes'

describe('change log', () => {
  test('an admin modifies an issued security, with a reason, in place', async () => {
    const admin = await signIn('admin')
    await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported' },
      admin,
    )
    const { seq } = await latest(admin)
    const modify = (body: object) =>
      call('PUT', '/securities/sec-opt-1', body, admin)

    assert.equal(
      (
        await modify({
          basedOn: seq,
          changes: { quantity: '100000' },
          reason: 'typo',
          note: '',
        })
      ).status,
      400,
    )
    assert.equal(
      (
        await modify({
          basedOn: seq,
          changes: { custom_id: 'CS-1' },
          reason: 'clerical',
          note: '',
        })
      ).status,
      422,
    )
    assert.equal(
      (
        await modify({
          basedOn: seq,
          changes: { quantity: '120000' },
          reason: 'clerical',
          note: '',
        })
      ).status,
      422,
    )
    const saved = await modify({
      basedOn: seq,
      changes: { quantity: '100000', consideration_text: 'Internal terms' },
      reason: 'clerical',
      note: 'The grant letter says 100,000',
    })
    assert.equal(saved.status, 200)
    assert.equal(
      (
        await modify({
          basedOn: seq,
          changes: { quantity: '90000' },
          reason: 'amendment',
          note: '',
        })
      ).status,
      409,
    )

    const now = await latest(admin)
    assert.equal(now.seq, seq + 1)
    const transactions = now.package.transactions
    assert.equal(transactions.length, referenceCompany.transactions.length)
    const option = transactions.find(
      tx =>
        'security_id' in tx &&
        tx.security_id === 'sec-opt-1' &&
        tx.object_type.endsWith('ISSUANCE'),
    )
    assert.equal(option && 'quantity' in option && option.quantity, '100000')

    const changes = await (
      await call('GET', securityChanges, undefined, await signIn('reader'))
    ).json()
    assert.equal(changes.length, 1)
    assert.equal(changes[0].reason, 'clerical')
    assert.equal(changes[0].note, 'The grant letter says 100,000')
    assert.equal(changes[0].username, 'admin')
    assert.deepEqual(changes[0].changes, [
      { key: 'quantity', label: 'Quantity', before: '120000', after: '100000' },
      {
        key: 'consideration_text',
        label: 'Consideration',
        before: '',
        after: 'Internal terms',
      },
    ])
  })

  test('activity is newest first and available only to admins', async () => {
    const admin = await signIn('admin')
    const invited = await (
      await call(
        'POST',
        '/users',
        { email: 'board@example.com', role: 'viewer' },
        admin,
      )
    ).json()
    await call('PATCH', `/users/${invited.id}`, { role: 'admin' }, admin)
    await call('DELETE', `/users/${invited.id}`, undefined, admin)

    assert.equal(
      (await call('GET', '/activity', undefined, await signIn('reader')))
        .status,
      403,
    )
    const { entries: activity } = (await (
      await call('GET', '/activity', undefined, admin)
    ).json()) as {
      entries: { action: string; label: string | null; changes: object[] }[]
    }
    assert.deepEqual(
      activity.map(entry => entry.action),
      [
        'user.removed',
        'user.role_changed',
        'user.invited',
        'security.modified',
        'cap_table.replaced',
      ],
    )
    assert.equal(activity[0]!.label, 'board@example.com')
    assert.deepEqual(activity[1]!.changes, [
      { key: 'role', label: 'Role', before: 'viewer', after: 'admin' },
    ])
  })

  test('a holder sees the changes to their own securities only', async () => {
    const admin = await signIn('admin')
    const dev = await inviteHolder(admin, 'sh-dev', 'dev@example.com')
    const own = await call('GET', securityChanges, undefined, dev)
    assert.equal(own.status, 200)
    const changes = await own.json()
    assert.equal(changes.length, 1)
    assert.equal(changes[0].note, null)
    assert.deepEqual(changes[0].changes, [
      { key: 'quantity', label: 'Quantity', before: '120000', after: '100000' },
    ])
    assert.equal(
      (await call('GET', '/securities/sec-cs-1/changes', undefined, dev))
        .status,
      404,
    )
    assert.equal((await call('GET', '/activity', undefined, dev)).status, 403)
  })

  test('history does not follow reused IDs or a different holder', async () => {
    const admin = await signIn('admin')
    const { seq } = await latest(admin)
    const eve = await inviteHolder(admin, 'sh-eve', 'eve@example.com')
    const moved = await call(
      'PUT',
      '/securities/sec-opt-1',
      {
        basedOn: seq,
        changes: { stakeholder_id: 'sh-eve' },
        reason: 'clerical',
      },
      admin,
    )
    assert.equal(moved.status, 200)
    assert.deepEqual(
      await (await call('GET', securityChanges, undefined, eve)).json(),
      [],
    )
    const dev = await signIn('dev@example.com', password)
    assert.equal(
      (await call('GET', securityChanges, undefined, dev)).status,
      404,
    )

    const replacement = await call(
      'PUT',
      '/package',
      {
        package: referenceCompany,
        note: 'Reimported',
        basedOn: (await latest(admin)).seq,
      },
      admin,
    )
    assert.equal(replacement.status, 200)
    const { seq: lineage } = await replacement.json()
    const newHolder = await inviteHolder(admin, 'sh-dev', 'new@example.com')
    assert.deepEqual(
      await (await call('GET', securityChanges, undefined, newHolder)).json(),
      [],
    )
    const viewer = await signIn('reader')
    assert.deepEqual(
      await (await call('GET', securityChanges, undefined, viewer)).json(),
      [],
    )
    const stale = await call(
      'GET',
      `${securityChanges}?basedOn=${seq}`,
      undefined,
      viewer,
    )
    assert.equal(stale.status, 409)
    const activity = (await (
      await call('GET', '/activity', undefined, admin)
    ).json()) as { lineage: number; entries: { action: string }[] }
    assert.equal(activity.lineage, lineage)
    assert.equal(
      activity.entries.filter(entry => entry.action === 'security.modified')
        .length,
      2,
    )
  })

  test('account writes roll back when their audit insert fails', async () => {
    const admin = await signIn('admin')
    const invite = (email: string) =>
      call('POST', '/users', { email, role: 'viewer' }, admin)
    const created = await invite('pending@example.com')
    assert.equal(created.status, 201)
    const { id, inviteUrl } = await created.json()
    const user = `/users/${id}`
    const invitation = `/invitations/${inviteUrl.split('/invite/')[1]}`
    db.exec(`CREATE TRIGGER reject_account_audit BEFORE INSERT ON audit_log
      WHEN NEW.action LIKE 'user.%'
      BEGIN SELECT RAISE(ABORT, 'audit write refused'); END`)
    try {
      assert.equal((await invite('unsaved@example.com')).status, 500)
      assert.equal(
        (await call('POST', `${user}/invitation`, undefined, admin)).status,
        500,
      )
      assert.equal(
        (await call('PATCH', user, { role: 'admin' }, admin)).status,
        500,
      )
      assert.equal((await call('DELETE', user, undefined, admin)).status, 500)
      assert.equal((await call('POST', invitation, { password })).status, 500)
      assert.equal((await call('GET', invitation)).status, 200)
      const users = (await (
        await call('GET', '/users', undefined, admin)
      ).json()) as { username: string; role: string; invited: boolean }[]
      assert.equal(
        users.some(account => account.username === 'unsaved@example.com'),
        false,
      )
      const pending = users.find(
        account => account.username === 'pending@example.com',
      )
      assert.equal(pending?.role, 'viewer')
      assert.equal(pending?.invited, true)
    } finally {
      db.exec('DROP TRIGGER reject_account_audit')
    }
    assert.equal((await call('POST', invitation, { password })).status, 200)
  })
})
