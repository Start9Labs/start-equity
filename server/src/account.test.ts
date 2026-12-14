import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, describe, test } from 'node:test'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'
import type { Mailer } from './mail.ts'

const PASSWORD = 'correct horse battery'

function server(withMail: boolean, deliver?: Mailer) {
  const db = openDatabase(':memory:')
  setUser(db, 'admin', PASSWORD, 'admin')
  setUser(db, 'other', PASSWORD, 'viewer')
  const mail: { to: string; subject: string; text: string }[] = []
  const app = createApp(db, {
    ...(withMail && {
      mailer: async (to: string, subject: string, text: string) => {
        mail.push({ to, subject, text })
        await deliver?.(to, subject, text)
      },
    }),
  }).listen(0)
  const base = () =>
    `http://127.0.0.1:${(app.address() as AddressInfo).port}/_api`
  const call = (method: string, path: string, body?: unknown, cookie = '') =>
    fetch(`${base()}${path}`, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const signIn = async (username: string, password = PASSWORD) => {
    const res = await call('POST', '/session', { username, password })
    return res.status === 200
      ? res.headers.get('set-cookie')!.split(';')[0]!
      : undefined
  }
  const changeEmail = (cookie: string, email: string, password = PASSWORD) =>
    call('POST', '/account/email', { email, password }, cookie)
  const changePassword = (
    cookie: string,
    password: string,
    current = PASSWORD,
  ) => call('POST', '/account/password', { current, password }, cookie)
  const confirm = (email: string) => {
    const message = mail.find(m => m.to === email)
    const token = /\/account\/email\/(\S+)/.exec(message?.text ?? '')?.[1]
    assert.ok(token)
    return call('POST', `/email-changes/${token}`)
  }
  const close = () => {
    app.close()
  }
  return { db, mail, call, signIn, changeEmail, changePassword, confirm, close }
}

describe('the account page', () => {
  const plain = server(false)
  const mailing = server(true)
  after(() => {
    plain.close()
    mailing.close()
  })

  test('a password changes only with the current one, and signs out other browsers', async () => {
    const { call, changePassword, signIn } = plain
    const here = (await signIn('admin'))!
    const elsewhere = (await signIn('admin'))!
    assert.equal(
      (await changePassword(here, 'a new long password', 'wrong')).status,
      403,
    )
    assert.equal((await changePassword(here, 'short')).status, 422)
    assert.equal(
      (await changePassword(here, 'a new long password')).status,
      204,
    )
    assert.equal((await call('GET', '/account', undefined, here)).status, 200)
    assert.equal(
      (await call('GET', '/account', undefined, elsewhere)).status,
      401,
    )
    assert.equal(await signIn('admin'), undefined)
    assert.ok(await signIn('admin', 'a new long password'))
  })

  test('both credential changes share a password attempt limit', async t => {
    const { changeEmail, changePassword, close, signIn } = server(false)
    t.after(close)
    const cookie = await signIn('admin')
    assert.ok(cookie)
    for (let i = 0; i < 5; i++) {
      assert.equal(
        (await changeEmail(cookie, 'admin@example.com', 'wrong')).status,
        403,
      )
      assert.equal(
        (await changePassword(cookie, 'a new long password', 'wrong')).status,
        403,
      )
    }
    assert.equal((await changeEmail(cookie, 'admin@example.com')).status, 429)
    assert.equal(
      (await changePassword(cookie, 'a new long password')).status,
      429,
    )
  })

  test('without email, a new address takes effect at once', async () => {
    const { changeEmail, signIn } = plain
    const cookie = (await signIn('other'))!
    assert.equal((await changeEmail(cookie, 'not an email')).status, 400)
    const res = await changeEmail(cookie, 'Viewer@Example.com')
    assert.deepEqual(await res.json(), {
      username: 'viewer@example.com',
      pendingEmail: null,
    })
    assert.ok(await signIn('viewer@example.com'))
    assert.equal(await signIn('other'), undefined)
  })

  test('with email, the new address confirms by its own link, once', async () => {
    const { call, changeEmail, confirm, signIn, mail } = mailing
    const cookie = (await signIn('admin'))!
    await changeEmail(cookie, 'admin@example.com')
    assert.equal((await confirm('admin@example.com')).status, 200)
    const cookie2 = (await signIn('other'))!
    assert.equal((await changeEmail(cookie2, 'admin@example.com')).status, 409)
    const changed = await changeEmail(cookie2, 'me@example.com')
    assert.deepEqual(await changed.json(), {
      username: 'other',
      pendingEmail: 'me@example.com',
    })
    const account = (await (
      await call('GET', '/account', undefined, cookie2)
    ).json()) as { pendingEmail: string }
    assert.equal(account.pendingEmail, 'me@example.com')
    assert.equal(await signIn('me@example.com'), undefined)
    const confirmed = await confirm('me@example.com')
    assert.deepEqual(await confirmed.json(), { username: 'me@example.com' })
    assert.ok(await signIn('me@example.com'))
    assert.equal((await confirm('me@example.com')).status, 410)
    await changeEmail(cookie2, 'again@example.com')
    assert.ok(
      mail.some(
        m =>
          m.to === 'me@example.com' &&
          m.subject === 'Your StartEquity email is changing',
      ),
    )
  })

  test('a failed email delivery does not revoke a newer link', async t => {
    const started = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const { changeEmail, close, confirm, signIn } = server(true, async to => {
      if (to !== 'first@example.com') return
      started.resolve()
      await release.promise
      throw new Error('SMTP refused the first address')
    })
    t.after(close)
    const cookie = await signIn('admin')
    assert.ok(cookie)
    const first = changeEmail(cookie, 'first@example.com')
    try {
      await Promise.race([started.promise, first])
      assert.equal(
        (await changeEmail(cookie, 'second@example.com')).status,
        200,
      )
    } finally {
      release.resolve()
    }
    assert.equal((await first).status, 502)
    assert.equal((await confirm('second@example.com')).status, 200)
  })

  test('password changes cancel outstanding email confirmations', async t => {
    const { call, changeEmail, changePassword, close, confirm, signIn } =
      server(true)
    t.after(close)
    const cookie = await signIn('admin')
    assert.ok(cookie)
    assert.equal((await changeEmail(cookie, 'new@example.com')).status, 200)
    assert.equal(
      (await changePassword(cookie, 'a new long password')).status,
      204,
    )
    assert.equal((await confirm('new@example.com')).status, 410)
    const account = await (
      await call('GET', '/account', undefined, cookie)
    ).json()
    assert.equal(account.username, 'admin')
    assert.equal(account.pendingEmail, null)
  })

  test('the CLI can reset an active account at its new sign-in email', async t => {
    const { call, changeEmail, close, confirm, db, signIn } = server(true)
    t.after(close)
    const cookie = await signIn('admin')
    assert.ok(cookie)
    assert.equal((await changeEmail(cookie, 'admin@example.com')).status, 200)
    assert.equal((await confirm('admin@example.com')).status, 200)
    assert.equal((await changeEmail(cookie, 'new@example.com')).status, 200)

    setUser(db, 'Admin@Example.com', 'a CLI reset password', 'admin')
    assert.equal((await call('GET', '/account', undefined, cookie)).status, 401)
    assert.equal((await confirm('new@example.com')).status, 410)
    assert.equal(await signIn('admin@example.com'), undefined)
    assert.ok(await signIn('admin@example.com', 'a CLI reset password'))
  })

  test('signing out elsewhere keeps this browser and counts only live sessions', async t => {
    const { call, close, db, signIn } = server(false)
    t.after(close)
    assert.ok(await signIn('admin'))
    const expired = db.prepare('SELECT token_hash FROM session').get()!
    const here = (await signIn('admin'))!
    const elsewhere = (await signIn('admin'))!
    db.prepare('UPDATE session SET expires_at = ? WHERE token_hash = ?').run(
      '2000-01-01T00:00:00.000Z',
      expired['token_hash']!,
    )
    const res = await call('DELETE', '/account/sessions', undefined, here)
    assert.deepEqual(await res.json(), { signedOut: 1 })
    assert.equal((await call('GET', '/account', undefined, here)).status, 200)
    assert.equal(
      (await call('GET', '/account', undefined, elsewhere)).status,
      401,
    )
  })

  test('optional emails are on until turned off', async () => {
    const { call, signIn } = mailing
    const cookie = (await signIn('admin@example.com'))!
    const read = async () =>
      (
        (await (await call('GET', '/account', undefined, cookie)).json()) as {
          emailPreferences: Record<string, boolean>
        }
      ).emailPreferences
    assert.deepEqual(await read(), { exerciseRequests: true })
    const viewer = await signIn('me@example.com')
    assert.ok(viewer)
    assert.equal(
      (
        await call(
          'PUT',
          '/account/preferences',
          { exerciseRequests: false },
          viewer,
        )
      ).status,
      403,
    )
    assert.equal(
      (
        await call(
          'PUT',
          '/account/preferences',
          { exerciseRequests: false, unknown: true },
          cookie,
        )
      ).status,
      400,
    )
    await call(
      'PUT',
      '/account/preferences',
      { exerciseRequests: false },
      cookie,
    )
    assert.deepEqual(await read(), { exerciseRequests: false })
  })
})
