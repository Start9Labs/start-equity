import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, beforeEach, describe, test } from 'node:test'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const PASSWORD = 'correct horse battery'
const PUBLIC_ORIGIN = 'https://equity.example.com'
const VIEWER = 'viewer@example.com'

function server(publicOrigin?: string) {
  const db = openDatabase(':memory:')
  setUser(db, 'admin', PASSWORD, 'admin')
  setUser(db, 'viewer', PASSWORD, 'viewer')
  db.prepare('UPDATE user SET username = ? WHERE username = ?').run(
    VIEWER,
    'viewer',
  )
  const mail: { to: string; subject: string; text: string }[] = []
  const app = createApp(db, {
    publicOrigin,
    mailer: async (to: string, subject: string, text: string) => {
      mail.push({ to, subject, text })
    },
  }).listen(0)
  const call = (method: string, path: string, body?: unknown, cookie = '') =>
    fetch(
      `http://127.0.0.1:${(app.address() as AddressInfo).port}/_api${path}`,
      {
        method,
        headers: { 'content-type': 'application/json', cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    )
  const cookieOf = (res: Response) =>
    res.headers.get('set-cookie')!.split(';')[0]!
  const signIn = async (username: string, password = PASSWORD) =>
    cookieOf(await call('POST', '/session', { username, password }))
  /** The token of the link emailed for this request, or undefined when none was. */
  const requestLink = async (email: string, next?: unknown) => {
    const sent = mail.length
    const res = await call('POST', '/sign-in-links', { email, next })
    assert.equal(res.status, 204)
    return mail.length === sent
      ? undefined
      : /\/sign-in\/(\S+)/.exec(mail.at(-1)!.text)![1]!
  }
  const useLink = (token: string) => call('POST', `/sign-in-links/${token}`)
  const invite = async (email: string, role: 'admin' | 'viewer' = 'viewer') => {
    const res = await call(
      'POST',
      '/users',
      { email, role },
      await signIn('admin'),
    )
    assert.equal(res.status, 201)
    const { id, inviteUrl } = (await res.json()) as {
      id: number
      inviteUrl: string
    }
    return { id, token: inviteUrl.split('/invite/')[1]! }
  }
  /** An account that accepted its invitation without a password. */
  const passwordless = async (email: string) => {
    const { id, token } = await invite(email)
    const res = await call('POST', `/invitations/${token}`, { password: null })
    assert.equal(res.status, 200)
    return { id, cookie: cookieOf(res) }
  }
  const account = async (cookie: string) =>
    (await (await call('GET', '/account', undefined, cookie)).json()) as {
      username: string
      passwordless: boolean
    }
  return {
    ...{ db, app, mail, call, signIn, cookieOf, requestLink, useLink },
    ...{ invite, passwordless, account },
  }
}

describe('sign-in links', () => {
  let s = server(PUBLIC_ORIGIN)
  const apps = [s.app]
  beforeEach(() => {
    s = server(PUBLIC_ORIGIN)
    apps.push(s.app)
  })
  after(() => apps.forEach(app => app.close()))

  test('need SMTP and a public origin', async () => {
    const plain = server()
    apps.push(plain.app)
    assert.equal(
      (await plain.call('POST', '/sign-in-links', { email: VIEWER })).status,
      409,
    )
    const { token } = await plain.invite('new@example.com')
    const invitation = await plain.call('GET', `/invitations/${token}`)
    assert.equal(
      ((await invitation.json()) as { passwordOptional: boolean })
        .passwordOptional,
      false,
    )
    const accepted = await plain.call('POST', `/invitations/${token}`, {
      password: null,
    })
    assert.equal(accepted.status, 400)
  })

  test('an account with no email needs a password when single sign-on is turned off', async () => {
    const username = 'sso:staff'
    const { lastInsertRowid: id } = s.db
      .prepare(
        `INSERT INTO user (username, role, sso_issuer, sso_sub)
         VALUES (?, 'viewer', 'https://id.example', 'staff')`,
      )
      .run(username)
    const admin = await s.signIn('admin')
    assert.equal(
      (await s.call('DELETE', `/users/${id}/sso`, undefined, admin)).status,
      200,
    )
    const reissued = await s.call(
      'POST',
      `/users/${id}/invitation`,
      undefined,
      admin,
    )
    assert.equal(reissued.status, 200)
    assert.equal(s.mail.length, 0)
    const { inviteUrl } = (await reissued.json()) as { inviteUrl: string }
    const path = `/invitations/${inviteUrl.split('/invite/')[1]}`
    const preview = (await (await s.call('GET', path)).json()) as {
      passwordOptional: boolean
    }
    assert.equal(preview.passwordOptional, false)
    assert.equal((await s.call('POST', path, { password: null })).status, 400)
    const accepted = await s.call('POST', path, { password: PASSWORD })
    assert.equal(accepted.status, 200)
    assert.equal((await s.account(await s.signIn(username))).username, username)
  })

  test('sign the account in once, at the public origin, and open the page asked for', async () => {
    const token = (await s.requestLink(
      'Viewer@Example.com',
      '/securities/1?a=b',
    ))!
    const { to, text } = s.mail.at(-1)!
    assert.equal(to, VIEWER)
    assert.ok(text.includes(`\n${PUBLIC_ORIGIN}/sign-in/${token}\n`))
    for (let i = 0; i < 2; i++) {
      const shown = await s.call('GET', `/sign-in-links/${token}`)
      assert.deepEqual(await shown.json(), { username: VIEWER })
    }
    const used = await s.useLink(token)
    assert.equal(used.status, 200)
    assert.equal((await s.account(s.cookieOf(used))).username, VIEWER)
    assert.deepEqual(await used.json(), { next: '/securities/1?a=b' })
    assert.equal((await s.useLink(token)).status, 404)
    assert.equal((await s.call('GET', `/sign-in-links/${token}`)).status, 404)
  })

  test('never lead to another site', async () => {
    for (const next of [
      '//evil.example',
      'https://evil.example',
      '/\\evil.example',
      7,
    ]) {
      const used = await s.useLink((await s.requestLink(VIEWER, next))!)
      assert.deepEqual(await used.json(), { next: '/' }, String(next))
    }
  })

  test('an earlier link still works until one is used', async () => {
    const first = (await s.requestLink(VIEWER))!
    const second = (await s.requestLink(VIEWER))!
    assert.equal((await s.useLink(first)).status, 200)
    assert.equal((await s.useLink(second)).status, 404)
  })

  test('expire', async () => {
    const token = (await s.requestLink(VIEWER))!
    s.db
      .prepare('UPDATE sign_in_link SET expires_at = ?')
      .run(new Date().toISOString())
    assert.equal((await s.useLink(token)).status, 404)
  })

  test('go only to active accounts StartEquity signs in, with the same answer for any address', async () => {
    await s.invite('pending@example.com')
    const linked = await s.passwordless('staff@example.com')
    s.db
      .prepare(
        "UPDATE user SET passwordless = 0, sso_issuer = 'https://id.example', sso_sub = 'x' WHERE id = ?",
      )
      .run(linked.id)
    for (const email of [
      'nobody@example.com',
      'pending@example.com',
      'staff@example.com',
    ]) {
      assert.equal(await s.requestLink(email), undefined, email)
    }
    assert.equal(
      (await s.call('POST', '/sign-in-links', { email: 'admin' })).status,
      400,
    )
  })

  test('die when the account changes hands', async () => {
    const changes = {
      password: "password_hash = 'x'",
      email: "username = 'moved@example.com'",
      provider:
        "password_hash = NULL, sso_issuer = 'https://id.example', sso_sub = 'x'",
    }
    for (const [name, change] of Object.entries(changes)) {
      const fresh = server(PUBLIC_ORIGIN)
      apps.push(fresh.app)
      const token = (await fresh.requestLink(VIEWER))!
      fresh.db
        .prepare(`UPDATE user SET ${change} WHERE username = ?`)
        .run(VIEWER)
      assert.equal((await fresh.useLink(token)).status, 404, name)
    }
    const token = (await s.requestLink(VIEWER))!
    s.db.prepare('DELETE FROM user WHERE username = ?').run(VIEWER)
    assert.equal((await s.useLink(token)).status, 404)
  })

  test('are limited per account', async () => {
    for (let i = 0; i < 12; i++) await s.requestLink(VIEWER)
    assert.equal(s.mail.length, 10)
  })
})

describe('an account without a password', () => {
  const s = server(PUBLIC_ORIGIN)
  after(() => s.app.close())

  test('is active, and signs in by link alone', async () => {
    const email = 'holder@example.com'
    const { id, cookie } = await s.passwordless(email)
    assert.equal((await s.account(cookie)).passwordless, true)
    const users = (await (
      await s.call('GET', '/users', undefined, await s.signIn('admin'))
    ).json()) as { id: number; invited: boolean }[]
    assert.equal(users.find(user => user.id === id)!.invited, false)
    assert.equal(
      (await s.call('POST', '/session', { username: email, password: '' }))
        .status,
      401,
    )
    assert.equal((await s.useLink((await s.requestLink(email))!)).status, 200)
    const reinvited = await s.call(
      'POST',
      `/users/${id}/invitation`,
      undefined,
      await s.signIn('admin'),
    )
    assert.equal(reinvited.status, 404)
  })

  test('sets a password only through its mailbox', async () => {
    const email = 'later@example.com'
    const { cookie } = await s.passwordless(email)
    for (const [path, body] of [
      ['/account/password', { current: '', password: PASSWORD }],
      ['/account/email', { password: '', email: 'thief@example.com' }],
    ] as const) {
      const res = await s.call('POST', path, body, cookie)
      assert.equal(res.status, 403, path)
      assert.deepEqual(await res.json(), { error: 'Set a password first' })
    }
    await s.call('POST', '/password-resets', { email })
    const { subject, text } = s.mail.at(-1)!
    assert.equal(subject, 'Set a StartEquity password')
    const token = /\/invite\/(\S+)/.exec(text)![1]!
    assert.equal(
      (await s.call('POST', `/invitations/${token}`, { password: null }))
        .status,
      400,
    )
    const set = await s.call('POST', `/invitations/${token}`, {
      password: PASSWORD,
    })
    assert.equal(set.status, 200)
    assert.equal((await s.account(s.cookieOf(set))).passwordless, false)
    assert.equal(
      (await s.call('GET', '/account', undefined, cookie)).status,
      401,
    )
    assert.equal((await s.account(await s.signIn(email))).username, email)
  })

  test('can get a recovery link from another admin without using email', async () => {
    const { id, token } = await s.invite('stranded@example.com', 'admin')
    const accepted = await s.call('POST', `/invitations/${token}`, {
      password: null,
    })
    assert.equal(accepted.status, 200)
    const path = `/users/${id}/password-reset`
    assert.equal(
      (await s.call('POST', path, undefined, s.cookieOf(accepted))).status,
      409,
    )
    const res = await s.call('POST', path, undefined, await s.signIn('admin'))
    assert.equal(res.status, 200)
    const { inviteUrl } = (await res.json()) as { inviteUrl: string }
    assert.equal(
      (
        await s.call('POST', `/invitations/${inviteUrl.split('/invite/')[1]}`, {
          password: PASSWORD,
        })
      ).status,
      200,
    )
  })

  test('can be given a password by the admin command', async () => {
    const email = 'cli@example.com'
    await s.passwordless(email)
    setUser(s.db, email, PASSWORD, 'viewer')
    assert.equal((await s.account(await s.signIn(email))).passwordless, false)
  })
})
