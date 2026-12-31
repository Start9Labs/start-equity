import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, describe, test } from 'node:test'
import type { HolderEquity } from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const PASSWORD = 'correct horse battery'
const today = new Date().toISOString().slice(0, 10)

const db = openDatabase(':memory:')
setUser(db, 'admin', PASSWORD, 'admin')
setUser(db, 'other', PASSWORD, 'admin')
setUser(db, 'viewer', PASSWORD, 'viewer')
const app = createApp(db).listen(0)
after(() => app.close())

const call = (method: string, path: string, body?: unknown, cookie = '') =>
  fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}/_api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const signIn = async (username: string) =>
  (await call('POST', '/session', { username, password: PASSWORD })).headers
    .get('set-cookie')!
    .split(';')[0]!
const idOf = (username: string) =>
  (
    db.prepare('SELECT id FROM user WHERE username = ?').get(username) as {
      id: number
    }
  ).id
type Listed = {
  id: number
  role: string
  stakeholderId: string | null
  current: boolean
}
const listed = async (cookie: string, username: string) =>
  (
    (await (await call('GET', '/users', undefined, cookie)).json()) as Listed[]
  ).find(u => u.id === idOf(username))

describe('linking any account to a stakeholder', () => {
  let admin = ''
  let seq = 0

  test('an admin links their own account and gets their equity view', async () => {
    admin = await signIn('admin')
    const imported = await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported' },
      admin,
    )
    seq = ((await imported.json()) as { seq: number }).seq
    assert.equal(
      (await call('GET', `/my-equity?asOf=${today}`, undefined, admin)).status,
      403,
    )
    const linked = await call(
      'PUT',
      `/users/${idOf('admin')}/stakeholder`,
      { stakeholderId: 'sh-eve', packageSeq: seq },
      admin,
    )
    assert.equal(linked.status, 200)
    assert.deepEqual(
      await (await call('GET', '/session', undefined, admin)).json(),
      {
        username: 'admin',
        role: 'admin',
        stakeholderId: 'sh-eve',
        stakeholderLineage: seq,
        sso: false,
      },
    )
    const view = (await (
      await call('GET', `/my-equity?asOf=${today}`, undefined, admin)
    ).json()) as HolderEquity & { seq: number }
    assert.equal(view.stakeholder.id, 'sh-eve')
    assert.equal(view.seq, seq)
    assert.equal((await call('GET', '/package', undefined, admin)).status, 200)
  })

  test('a linked admin accepts their own security, and no one else’s', async () => {
    assert.equal(
      (
        await call(
          'POST',
          '/my-equity/acceptances',
          { securityId: 'sec-cs-1', basedOn: seq },
          admin,
        )
      ).status,
      404,
    )
    const accepted = await call(
      'POST',
      '/my-equity/acceptances',
      { securityId: 'sec-cs-7', basedOn: seq },
      admin,
    )
    assert.equal(accepted.status, 200)
    const { seq: saved, transactions } = await accepted.json()
    const ledger = await (
      await call('GET', '/package', undefined, admin)
    ).json()
    assert.equal(ledger.lineage, seq)
    assert.equal(ledger.seq, saved)
    assert.deepEqual(ledger.package.transactions.slice(-1), transactions)
    assert.deepEqual(
      await (
        await call('GET', '/my-equity/exercises', undefined, admin)
      ).json(),
      [],
    )
  })

  test('a stakeholder has one account, and a holder keeps the one it was invited for', async () => {
    assert.equal(
      (
        await call(
          'PUT',
          `/users/${idOf('viewer')}/stakeholder`,
          { stakeholderId: 'sh-eve', packageSeq: seq },
          admin,
        )
      ).status,
      409,
    )
    const invited = await call(
      'POST',
      '/users',
      {
        email: 'dev@example.com',
        role: 'holder',
        stakeholderId: 'sh-dev',
        packageSeq: seq,
      },
      admin,
    )
    assert.equal(invited.status, 201)
    assert.equal(
      (
        await call(
          'PUT',
          `/users/${idOf('dev@example.com')}/stakeholder`,
          { stakeholderId: 'sh-ira', packageSeq: seq },
          admin,
        )
      ).status,
      409,
    )
    assert.equal(
      (
        await call(
          'DELETE',
          `/users/${idOf('dev@example.com')}/stakeholder`,
          undefined,
          admin,
        )
      ).status,
      404,
    )
    assert.equal(
      (
        await call(
          'POST',
          '/users',
          {
            email: 'eve@example.com',
            role: 'holder',
            stakeholderId: 'sh-eve',
            packageSeq: seq,
          },
          admin,
        )
      ).status,
      409,
    )
  })

  test('a role change keeps the link, and only a linked account becomes a holder', async () => {
    assert.equal(
      (
        await call(
          'PATCH',
          `/users/${idOf('viewer')}`,
          { role: 'holder' },
          admin,
        )
      ).status,
      409,
    )
    assert.equal(
      (
        await call(
          'PATCH',
          `/users/${idOf('dev@example.com')}`,
          { role: 'viewer' },
          admin,
        )
      ).status,
      200,
    )
    const dev = await listed(admin, 'dev@example.com')
    assert.deepEqual(
      {
        role: dev?.role,
        stakeholderId: dev?.stakeholderId,
        current: dev?.current,
      },
      { role: 'viewer', stakeholderId: 'sh-dev', current: true },
    )
    assert.equal(
      (
        await call(
          'PATCH',
          `/users/${idOf('dev@example.com')}`,
          { role: 'holder' },
          admin,
        )
      ).status,
      200,
    )
    assert.equal((await listed(admin, 'dev@example.com'))?.role, 'holder')
  })

  test('unlinking ends the equity view but not the role', async () => {
    const viewer = await signIn('viewer')
    await call(
      'PUT',
      `/users/${idOf('viewer')}/stakeholder`,
      { stakeholderId: 'sh-ira', packageSeq: seq },
      admin,
    )
    assert.equal(
      (await call('GET', `/my-equity?asOf=${today}`, undefined, viewer)).status,
      200,
    )
    assert.equal(
      (
        await call(
          'DELETE',
          `/users/${idOf('viewer')}/stakeholder`,
          undefined,
          admin,
        )
      ).status,
      200,
    )
    assert.equal(
      (await call('GET', `/my-equity?asOf=${today}`, undefined, viewer)).status,
      403,
    )
    assert.equal((await call('GET', '/package', undefined, viewer)).status, 200)
    assert.equal(
      (
        await call(
          'PUT',
          `/users/${idOf('viewer')}/stakeholder`,
          { stakeholderId: 'sh-ira', packageSeq: seq },
          viewer,
        )
      ).status,
      403,
    )
  })

  test('replacing the cap table retires the link and refuses acceptance from the previous view', async () => {
    const prior = await (await call('GET', '/package', undefined, admin)).json()
    const replacement = await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Again', basedOn: prior.seq },
      admin,
    )
    assert.equal(replacement.status, 200)
    const { seq: newSeq } = await replacement.json()
    assert.deepEqual(
      await (await call('GET', '/session', undefined, admin)).json(),
      {
        username: 'admin',
        role: 'admin',
        stakeholderId: null,
        stakeholderLineage: null,
        sso: false,
      },
    )
    const mine = await listed(admin, 'admin')
    assert.deepEqual(
      {
        role: mine?.role,
        stakeholderId: mine?.stakeholderId,
        current: mine?.current,
      },
      { role: 'admin', stakeholderId: 'sh-eve', current: false },
    )
    assert.equal(
      await (
        await call('GET', `/my-equity?asOf=${today}`, undefined, admin)
      ).json(),
      null,
    )
    const relink = await call(
      'PUT',
      `/users/${idOf('admin')}/stakeholder`,
      { stakeholderId: 'sh-eve', packageSeq: newSeq },
      admin,
    )
    assert.equal(relink.status, 200)
    const accept = (basedOn: number) =>
      call(
        'POST',
        '/my-equity/acceptances',
        { securityId: 'sec-cs-7', basedOn },
        admin,
      )
    assert.equal((await accept(prior.seq)).status, 409)
    assert.equal((await accept(newSeq)).status, 200)
  })

  test('an invitation links a viewer or admin to their own stakeholder, with a later link’s checks', async () => {
    const current = (
      (await (await call('GET', '/package', undefined, admin)).json()) as {
        seq: number
      }
    ).seq
    const invite = (role: string, stakeholderId: string, packageSeq: number) =>
      call(
        'POST',
        '/users',
        { email: 'board@example.com', role, stakeholderId, packageSeq },
        admin,
      )
    assert.equal((await invite('viewer', 'sh-ira', seq)).status, 409)
    assert.equal((await invite('admin', 'sh-eve', current)).status, 409)
    assert.equal((await invite('viewer', 'sh-ira', current)).status, 201)
    const board = await listed(admin, 'board@example.com')
    assert.deepEqual(
      {
        role: board?.role,
        stakeholderId: board?.stakeholderId,
        current: board?.current,
      },
      { role: 'viewer', stakeholderId: 'sh-ira', current: true },
    )
    const { entries } = (await (
      await call('GET', '/activity', undefined, admin)
    ).json()) as { entries: { action: string; label: string; note: string }[] }
    assert.equal(
      entries.find(
        e => e.action === 'user.invited' && e.label === 'board@example.com',
      )?.note,
      'viewer for sh-ira',
    )
    assert.equal(
      (
        await call(
          'DELETE',
          `/users/${idOf('board@example.com')}/stakeholder`,
          undefined,
          admin,
        )
      ).status,
      200,
    )
  })
})
