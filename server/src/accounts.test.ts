import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import type { HolderEquity, Package } from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const db = openDatabase(':memory:')
setUser(db, 'admin', 'correct horse battery', 'admin')
const packageSeq = Number(
  db
    .prepare('INSERT INTO package_version (package, note) VALUES (?, ?)')
    .run(JSON.stringify(referenceCompany), 'Imported').lastInsertRowid,
)
const sent: { to: string; subject: string; text: string }[] = []
let failMail = false
const server = createApp(db, {
  mailer: async (to, subject, text) => {
    if (failMail) throw new Error('Connection refused')
    sent.push({ to, subject, text })
  },
}).listen(0)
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

const token = (url: string) => url.split('/invite/')[1]!

describe('accounts', () => {
  test('an invited holder sets a password and sees only their own securities', async () => {
    const admin = await signIn('admin')
    const created = await call(
      'POST',
      '/users',
      {
        email: ' Dev@Example.com ',
        role: 'holder',
        stakeholderId: 'sh-dev',
        packageSeq,
      },
      admin,
    )
    assert.equal(created.status, 201)
    const { inviteUrl, emailed } = await created.json()
    assert.equal(emailed, true)
    assert.match(inviteUrl, /^http:\/\/127\.0\.0\.1:\d+\/invite\/[\w-]{43}$/)
    assert.equal(sent.at(-1)?.to, 'dev@example.com')
    assert.ok(sent.at(-1)?.text.includes(inviteUrl))
    assert.equal(
      sent.at(-1)?.subject,
      'Your invitation to Example Robotics, Inc.',
    )
    assert.ok(
      sent
        .at(-1)
        ?.text.startsWith(
          'admin invited you to see your equity in Example Robotics, Inc. on StartEquity.\n\n',
        ),
    )

    assert.equal(
      (
        await call('POST', '/session', {
          username: 'dev@example.com',
          password: '',
        })
      ).status,
      401,
    )
    assert.deepEqual(
      await (await call('GET', `/invitations/${token(inviteUrl)}`)).json(),
      {
        username: 'dev@example.com',
        reset: false,
        passwordOptional: false,
        company: 'Example Robotics, Inc.',
      },
    )
    assert.equal(
      (
        await call('POST', `/invitations/${token(inviteUrl)}`, {
          password: 'short',
        })
      ).status,
      400,
    )
    const accepted = await call('POST', `/invitations/${token(inviteUrl)}`, {
      password: 'a long holder password',
    })
    assert.equal(accepted.status, 200)
    assert.deepEqual(await accepted.json(), {
      username: 'dev@example.com',
      role: 'holder',
      stakeholderId: 'sh-dev',
      stakeholderLineage: packageSeq,
      sso: false,
    })
    assert.equal(
      (await call('GET', `/invitations/${token(inviteUrl)}`)).status,
      404,
    )

    const holder = await signIn('DEV@example.com', 'a long holder password')
    const view = await call(
      'GET',
      '/my-equity?asOf=2025-01-01',
      undefined,
      holder,
    )
    assert.equal(view.status, 200)
    assert.equal(view.headers.get('cache-control'), 'no-store')
    const equity = (await view.json()) as HolderEquity
    assert.equal(equity.stakeholder.id, 'sh-dev')
    assert.deepEqual(
      equity.securities.map(s => s.id),
      ['sec-opt-1'],
    )
    assert.equal(equity.holding.equityCompensation, '120000')
    assert.equal((await call('GET', '/package', undefined, holder)).status, 403)
    assert.equal((await call('PUT', '/package', {}, holder)).status, 403)
    assert.equal((await call('GET', '/users', undefined, holder)).status, 403)
  })

  test('an email or a stakeholder has one account', async () => {
    const admin = await signIn('admin')
    const invite = (body: object) => call('POST', '/users', body, admin)
    assert.equal(
      (await invite({ email: 'dev@example.com', role: 'viewer' })).status,
      409,
    )
    assert.equal(
      (
        await invite({
          email: 'other@example.com',
          role: 'holder',
          stakeholderId: 'sh-dev',
          packageSeq,
        })
      ).status,
      409,
    )
    assert.equal(
      (
        await invite({
          email: 'other@example.com',
          role: 'holder',
          stakeholderId: 'sh-zed',
          packageSeq,
        })
      ).status,
      400,
    )
    assert.equal(
      (await invite({ email: 'other@example.com', role: 'holder' })).status,
      400,
    )
    assert.equal(
      (
        await invite({
          email: 'other@example.com',
          role: 'viewer',
          stakeholderId: 'sh-dev',
          packageSeq,
        })
      ).status,
      409,
    )
    assert.equal(
      (
        await invite({
          email: 'other@example.com',
          role: 'admin',
          stakeholderId: 7,
          packageSeq,
        })
      ).status,
      400,
    )
    assert.equal(
      (await invite({ email: 'not an email', role: 'viewer' })).status,
      400,
    )
  })

  test('a failed email still returns the link, and a new invitation replaces it', async () => {
    const admin = await signIn('admin')
    failMail = true
    const created = await call(
      'POST',
      '/users',
      { email: 'board@example.com', role: 'viewer' },
      admin,
    )
    failMail = false
    const first = await created.json()
    assert.equal(first.emailed, false)
    assert.equal(first.emailError, 'Connection refused')

    const again = await call(
      'POST',
      `/users/${first.id}/invitation`,
      undefined,
      admin,
    )
    const { inviteUrl, expiresAt } = await again.json()
    assert.deepEqual(sent.at(-1), {
      to: 'board@example.com',
      subject: 'Your invitation to Example Robotics, Inc.',
      text: `admin invited you to view Example Robotics, Inc.'s cap table on StartEquity.\n\nAccept here before ${expiresAt.slice(0, 10)}:\n\n${inviteUrl}\n`,
    })
    assert.equal(
      (await call('GET', `/invitations/${token(first.inviteUrl)}`)).status,
      404,
    )
    assert.equal(
      (await call('GET', `/invitations/${token(inviteUrl)}`)).status,
      200,
    )

    const listed = (await (
      await call('GET', '/users', undefined, admin)
    ).json()) as {
      username: string
      invited: boolean
      invitationExpiresAt: string | null
    }[]
    const board = listed.find(u => u.username === 'board@example.com')!
    assert.equal(board.invited, true)
    assert.ok(board.invitationExpiresAt)
    assert.equal(
      listed.find(u => u.username === 'dev@example.com')?.invited,
      false,
    )
    const adminId = (
      listed as unknown as { id: number; username: string }[]
    ).find(u => u.username === 'admin')!.id
    assert.equal(
      (await call('POST', `/users/${adminId}/invitation`, undefined, admin))
        .status,
      404,
    )
  })

  test('an invited admin may hold equity, and the email says they manage the cap table', async () => {
    const admin = await signIn('admin')
    const created = await call(
      'POST',
      '/users',
      {
        email: 'partner@example.com',
        role: 'admin',
        stakeholderId: 'sh-ira',
        packageSeq,
      },
      admin,
    )
    assert.equal(created.status, 201)
    const { inviteUrl } = await created.json()
    assert.equal(sent.at(-1)?.to, 'partner@example.com')
    assert.ok(
      sent
        .at(-1)
        ?.text.startsWith(
          "admin invited you to manage Example Robotics, Inc.'s cap table on StartEquity.\n\n",
        ),
    )
    const accepted = await call('POST', `/invitations/${token(inviteUrl)}`, {
      password: 'a long partner password',
    })
    assert.deepEqual(await accepted.json(), {
      username: 'partner@example.com',
      role: 'admin',
      stakeholderId: 'sh-ira',
      stakeholderLineage: packageSeq,
      sso: false,
    })
  })

  test('an admin changes roles and removes users, but never their own', async () => {
    const admin = await signIn('admin')
    setUser(db, 'reader', 'correct horse battery', 'viewer')
    const reader = await signIn('reader')
    const listed = (await (
      await call('GET', '/users', undefined, admin)
    ).json()) as {
      id: number
      username: string
      role: string
    }[]
    const id = (name: string) => listed.find(u => u.username === name)!.id

    assert.equal(
      (await call('PATCH', `/users/${id('admin')}`, { role: 'viewer' }, admin))
        .status,
      409,
    )
    assert.equal(
      (await call('DELETE', `/users/${id('admin')}`, undefined, admin)).status,
      409,
    )
    for (const role of ['viewer', 'holder']) {
      assert.equal(
        (
          await call(
            'PATCH',
            `/users/${id('dev@example.com')}`,
            { role },
            admin,
          )
        ).status,
        200,
      )
    }
    const promoted = await call(
      'PATCH',
      `/users/${id('reader')}`,
      { role: 'admin' },
      admin,
    )
    assert.equal(promoted.status, 200)
    assert.equal((await call('GET', '/session', undefined, reader)).status, 401)

    const removed = await call(
      'DELETE',
      `/users/${id('dev@example.com')}`,
      undefined,
      admin,
    )
    assert.equal(removed.status, 200)
    assert.ok(
      !((await removed.json()) as { username: string }[]).some(
        u => u.username === 'dev@example.com',
      ),
    )
    assert.equal(
      (
        await call('POST', '/session', {
          username: 'dev@example.com',
          password: 'a long holder password',
        })
      ).status,
      401,
    )
  })

  test('a removed account ID never names a later account', async () => {
    const admin = await signIn('admin')
    const created = await call(
      'POST',
      '/users',
      { email: 'former@example.com', role: 'viewer' },
      admin,
    )
    assert.equal(created.status, 201)
    const { id } = await created.json()
    assert.equal(
      (await call('DELETE', `/users/${id}`, undefined, admin)).status,
      200,
    )
    const next = await call(
      'POST',
      '/users',
      { email: 'next@example.com', role: 'viewer' },
      admin,
    )
    assert.equal(next.status, 201)
    assert.notEqual((await next.json()).id, id)
    assert.equal(
      (await call('DELETE', `/users/${id}`, undefined, admin)).status,
      404,
    )
  })

  test('a replacement never transfers an existing holder grant', async () => {
    const admin = await signIn('admin')
    const invite = (email: string, seq = packageSeq) =>
      call(
        'POST',
        '/users',
        { email, role: 'holder', stakeholderId: 'sh-ada', packageSeq: seq },
        admin,
      )
    const created = await invite('holder@example.com')
    assert.equal(created.status, 201)
    const { inviteUrl } = await created.json()
    await call('POST', `/invitations/${token(inviteUrl)}`, {
      password: 'a long holder password',
    })
    const holder = await signIn('holder@example.com', 'a long holder password')
    const view = () =>
      call('GET', '/my-equity?asOf=2025-01-01', undefined, holder)
    assert.equal(
      ((await (await view()).json()) as HolderEquity).stakeholder.id,
      'sh-ada',
    )

    const replacement: Package = {
      ...referenceCompany,
      stakeholders: referenceCompany.stakeholders.map(stakeholder =>
        stakeholder.id === 'sh-ada'
          ? { ...stakeholder, name: { legal_name: 'Another person' } }
          : stakeholder,
      ),
    }
    const saved = await call(
      'PUT',
      '/package',
      { package: replacement, note: 'Reimported', basedOn: packageSeq },
      admin,
    )
    assert.equal(saved.status, 200)
    assert.equal(await (await view()).json(), null)
    assert.equal((await invite('new-holder@example.com')).status, 409)
    assert.equal(
      (await invite('new-holder@example.com', (await saved.json()).seq)).status,
      201,
    )
  })
})
