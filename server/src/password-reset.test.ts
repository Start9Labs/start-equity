import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, describe, test } from 'node:test'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const PASSWORD = 'correct horse battery'
const PUBLIC_ORIGIN = 'https://equity.example.com'

function server(
  withMail: boolean,
  publicOrigin?: string,
  deliver?: () => Promise<void>,
) {
  const db = openDatabase(':memory:')
  setUser(db, 'admin', PASSWORD, 'admin')
  setUser(db, 'viewer', PASSWORD, 'viewer')
  const mail: { to: string; subject: string; text: string }[] = []
  const app = createApp(db, {
    publicOrigin,
    ...(withMail && {
      mailer: async (to: string, subject: string, text: string) => {
        mail.push({ to, subject, text })
        await deliver?.()
      },
    }),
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
  const signIn = async (username: string, password = PASSWORD) => {
    const res = await call('POST', '/session', { username, password })
    return res.status === 200
      ? res.headers.get('set-cookie')!.split(';')[0]!
      : undefined
  }
  /** Gives the account an email for a sign-in name, as invited accounts have. */
  const rename = (from: string, to: string) =>
    db.prepare('UPDATE user SET username = ? WHERE username = ?').run(to, from)
  return { app, mail, call, signIn, rename }
}

const tokenIn = (text: string) => /\/invite\/(\S+)/.exec(text)![1]!

describe('password reset', () => {
  const plain = server(false)
  const smtpOnly = server(true)
  const mailing = server(true, PUBLIC_ORIGIN)
  after(() => {
    plain.app.close()
    smtpOnly.app.close()
    mailing.app.close()
  })

  test('the sign-in page offers a reset only with SMTP and a public origin', async () => {
    for (const { call } of [plain, smtpOnly]) {
      assert.deepEqual(await (await call('GET', '/sign-in-options')).json(), {
        emailLinks: false,
        sso: null,
      })
      assert.equal(
        (
          await call('POST', '/password-resets', {
            email: 'admin@example.com',
          })
        ).status,
        409,
      )
    }
    assert.deepEqual(
      await (await mailing.call('GET', '/sign-in-options')).json(),
      { emailLinks: true, sso: null },
    )
  })

  test('a forgotten password resets by an emailed link, once', async () => {
    const { call, signIn, mail, rename } = mailing
    rename('viewer', 'viewer@example.com')
    const elsewhere = (await signIn('viewer@example.com'))!
    assert.equal(
      (await call('POST', '/password-resets', { email: 'nobody@example.com' }))
        .status,
      204,
    )
    assert.equal(mail.length, 0)
    assert.equal(
      (await call('POST', '/password-resets', { email: 'Viewer@Example.com' }))
        .status,
      204,
    )
    assert.equal(mail.at(-1)!.subject, 'Reset your StartEquity password')
    const message = mail.at(-1)!.text
    const token = tokenIn(message)
    assert.ok(message.includes(`\n${PUBLIC_ORIGIN}/invite/${token}\n`))
    assert.equal(
      (await call('POST', '/password-resets', { email: 'viewer@example.com' }))
        .status,
      204,
    )
    assert.equal(mail.length, 1)
    assert.deepEqual(
      await (await call('GET', `/invitations/${token}`)).json(),
      {
        username: 'viewer@example.com',
        reset: true,
        passwordOptional: false,
        company: null,
      },
    )
    // The old password works until the link is used.
    assert.ok(await signIn('viewer@example.com'))
    const used = await call('POST', `/invitations/${token}`, {
      password: 'a brand new password',
    })
    assert.equal(used.status, 200)
    assert.equal(await signIn('viewer@example.com'), undefined)
    assert.ok(await signIn('viewer@example.com', 'a brand new password'))
    assert.equal(
      (await call('GET', '/account', undefined, elsewhere)).status,
      401,
    )
    assert.equal(
      (
        await call('POST', `/invitations/${token}`, {
          password: 'yet another password',
        })
      ).status,
      404,
    )
  })

  test('a pending invite stays valid until the recipient sets a password, and names StartEquity before the first cap table', async () => {
    const { call, signIn, mail } = mailing
    const admin = (await signIn('admin'))!
    const email = 'pending@example.com'
    const created = await call(
      'POST',
      '/users',
      { email, role: 'viewer' },
      admin,
    )
    assert.equal(created.status, 201)
    const { inviteUrl } = (await created.json()) as { inviteUrl: string }
    assert.equal(mail.at(-1)!.subject, 'Your invitation to StartEquity')
    assert.ok(
      mail
        .at(-1)!
        .text.startsWith(
          'admin invited you to view the cap table on StartEquity.\n\n',
        ),
    )
    const delivered = mail.length

    assert.equal(
      (await call('POST', '/password-resets', { email })).status,
      204,
    )
    assert.equal(mail.length, delivered)
    const invitation = await call('GET', `/invitations/${tokenIn(inviteUrl)}`)
    assert.deepEqual(await invitation.json(), {
      username: email,
      reset: false,
      passwordOptional: true,
      company: null,
    })
  })

  test('a link dies when the password changes another way', async () => {
    const { call, signIn, mail } = mailing
    await call('POST', '/password-resets', { email: 'viewer@example.com' })
    const token = tokenIn(mail.at(-1)!.text)
    const cookie = (await signIn('viewer@example.com', 'a brand new password'))!
    await call(
      'POST',
      '/account/password',
      { current: 'a brand new password', password: 'changed on purpose' },
      cookie,
    )
    assert.equal((await call('GET', `/invitations/${token}`)).status, 404)
  })

  test('an admin makes a link to pass on, without a public origin', async () => {
    const { call, signIn, rename } = smtpOnly
    rename('viewer', 'viewer@example.com')
    const admin = (await signIn('admin'))!
    const users = (await (
      await call('GET', '/users', undefined, admin)
    ).json()) as {
      id: number
      username: string
    }[]
    const viewer = users.find(u => u.username === 'viewer@example.com')!
    const res = await call(
      'POST',
      `/users/${viewer.id}/password-reset`,
      undefined,
      admin,
    )
    const link = (await res.json()) as { inviteUrl: string; emailed: boolean }
    assert.equal(link.emailed, false)
    const token = tokenIn(link.inviteUrl)
    assert.equal(
      (
        await call('POST', `/invitations/${token}`, {
          password: 'set by link' + 'x'.repeat(4),
        })
      ).status,
      200,
    )
    assert.ok(await signIn('viewer@example.com', 'set by linkxxxx'))
    const activity = (await (
      await call('GET', '/activity', undefined, admin)
    ).json()) as { entries: { action: string }[] }
    for (const action of [
      'user.password_reset_issued',
      'user.password_reset',
    ]) {
      assert.ok(
        activity.entries.some(e => e.action === action),
        action,
      )
    }
  })

  test('an administrator can pass on a reset link for a local username', async () => {
    const admin = (await mailing.signIn('admin'))!
    const users = (await (
      await mailing.call('GET', '/users', undefined, admin)
    ).json()) as { id: number; username: string }[]
    const account = users.find(user => user.username === 'admin')!
    const delivered = mailing.mail.length
    const res = await mailing.call(
      'POST',
      `/users/${account.id}/password-reset`,
      undefined,
      admin,
    )
    assert.equal(res.status, 200)
    const link = (await res.json()) as { inviteUrl: string; emailed: boolean }
    assert.equal(link.emailed, false)
    assert.equal(mailing.mail.length, delivered)
    assert.equal(
      (await mailing.call('GET', `/invitations/${tokenIn(link.inviteUrl)}`))
        .status,
      200,
    )
  })

  test('repeated delivery failures can be retried up to the attempt limit', async t => {
    const { app, call, mail, rename } = server(
      true,
      PUBLIC_ORIGIN,
      async () => {
        throw new Error('SMTP unavailable')
      },
    )
    t.after(() => {
      app.close()
    })
    const email = 'viewer@example.com'
    rename('viewer', email)

    for (let i = 0; i < 11; i++) {
      assert.equal(
        (await call('POST', '/password-resets', { email })).status,
        204,
      )
    }
    assert.equal(mail.length, 10)
  })
})
