import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, describe, test } from 'node:test'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from './app.ts'
import { setUser, userForToken } from './auth.ts'
import { openDatabase } from './db.ts'
import type { Mailer } from './mail.ts'
import {
  ssoSettings,
  type Sso,
  type SsoSettings,
  type SsoSignIn,
} from './sso.ts'

const PASSWORD = 'correct horse battery'
const SCIM_TOKEN = 'scim-token-for-tests'

const base: SsoSettings = {
  issuer: 'https://id.example.com',
  clientId: 'start-equity',
  clientSecret: 'secret',
  tokenEndpointAuthMethod: 'client_secret_basic',
  name: 'Example ID',
  scopes: 'openid email profile groups',
  groupsClaim: 'groups',
  adminGroups: ['startequity-admin', 'finance'],
  viewerGroups: ['startequity-viewer'],
  scimToken: null,
}

/** One app and the identity its provider signs in next. */
function server(settings: SsoSettings, mailer?: Mailer) {
  const defaults: SsoSignIn = {
    sub: '',
    sid: 'sid-1',
    verifiedEmail: null,
    username: null,
    groups: [],
  }
  const provider = { next: defaults }
  const client: Sso = {
    async start() {
      return {
        url: 'https://id.example.com/authorize',
        state: `state-${Math.random()}`,
        verifier: 'verifier',
        nonce: 'nonce',
      }
    },
    async complete() {
      return provider.next
    },
    async loggedOut(token) {
      const [kind, sub, sid] = token.split(':')
      if (kind !== 'logout') return null
      if (sub) return { jti: token, sub, sid: sid || null }
      return sid ? { jti: token, sub: null, sid } : null
    },
  }
  const db = openDatabase(':memory:')
  setUser(db, 'admin', PASSWORD, 'admin')
  const app = createApp(db, { mailer, sso: { settings, client } }).listen(0)
  const origin = () => `http://127.0.0.1:${(app.address() as AddressInfo).port}`
  const call = (method: string, path: string, body?: unknown, cookie = '') =>
    fetch(`${origin()}/_api${path}`, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const cookieFrom = (res: Response, name: string) =>
    res.headers
      .getSetCookie()
      .find(c => c.startsWith(`${name}=`))
      ?.split(';')[0]
  /** Signs in through the provider as `who`, returning the session cookie or the refusal. */
  async function signInAs(who: Partial<SsoSignIn> & { sub: string }) {
    provider.next = { ...defaults, ...who }
    const started = await fetch(`${origin()}/_api/auth/sso/start?next=/plans`, {
      redirect: 'manual',
    })
    const browser = cookieFrom(started, 'start_equity_sso')!
    const { state } = db
      .prepare('SELECT state FROM sso_pending ORDER BY rowid DESC LIMIT 1')
      .get() as { state: string }
    const back = await fetch(
      `${origin()}/_api/auth/sso/callback?code=x&state=${state}`,
      { redirect: 'manual', headers: { cookie: browser } },
    )
    return {
      session: cookieFrom(back, 'start_equity_session'),
      location: back.headers.get('location'),
    }
  }
  const signInPassword = async (username: string) => {
    const res = await call('POST', '/session', { username, password: PASSWORD })
    return res.status === 200
      ? res.headers.get('set-cookie')!.split(';')[0]!
      : undefined
  }
  const userId = (username: string) =>
    (
      db.prepare('SELECT id FROM user WHERE username = ?').get(username) as {
        id: number
      }
    ).id
  const me = async (session?: string) => {
    const res = await call('GET', '/session', undefined, session)
    return res.status === 200
      ? ((await res.json()) as { username: string; role: string; sso: boolean })
      : res.status
  }
  const logout = (token: string) =>
    fetch(`${origin()}/_api/auth/sso/backchannel`, {
      method: 'POST',
      body: new URLSearchParams({ logout_token: token }),
    })
  const scim = (
    method: string,
    path: string,
    body?: unknown,
    token = SCIM_TOKEN,
  ) =>
    fetch(`${origin()}/scim/v2${path}`, {
      method,
      headers: {
        'content-type': 'application/scim+json',
        authorization: `Bearer ${token}`,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  return {
    app,
    db,
    origin,
    call,
    signInAs,
    signInPassword,
    userId,
    me,
    logout,
    scim,
    client,
  }
}

const person = (id: string, email: string, active = true) => ({
  schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
  externalId: id,
  userName: email.split('@')[0],
  emails: [{ value: email, primary: true }],
  active,
})

const group = (id: string, displayName: string, members: string[]) => ({
  schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
  externalId: id,
  displayName,
  members: members.map(value => ({ value })),
})

test('the client authentication method follows its OIDC registration', () => {
  const env = {
    OIDC_ISSUER: base.issuer,
    OIDC_CLIENT_ID: base.clientId,
    OIDC_CLIENT_SECRET: base.clientSecret,
  }
  assert.equal(ssoSettings(env)?.tokenEndpointAuthMethod, 'client_secret_basic')
  assert.equal(
    ssoSettings({
      ...env,
      OIDC_TOKEN_ENDPOINT_AUTH_METHOD: 'client_secret_post',
    })?.tokenEndpointAuthMethod,
    'client_secret_post',
  )
  assert.throws(
    () => ssoSettings({ ...env, OIDC_TOKEN_ENDPOINT_AUTH_METHOD: 'none' }),
    /OIDC_TOKEN_ENDPOINT_AUTH_METHOD/,
  )
})

describe('single sign-on from the groups claim', () => {
  const s = server(base)
  after(() => s.app.close())
  const ann = {
    sub: 'u-ann',
    verifiedEmail: 'ann@example.com',
    groups: ['Finance'],
  }

  test('the sign-in page names the provider, and there is no SCIM endpoint', async () => {
    assert.deepEqual(await (await s.call('GET', '/sign-in-options')).json(), {
      passwordReset: false,
      sso: { name: 'Example ID' },
    })
    assert.equal((await s.scim('GET', '/Users')).status, 404)
  })

  test('a member of an admin group signs in as a new admin, by verified email', async () => {
    const { session, location } = await s.signInAs(ann)
    assert.equal(location, '/plans')
    assert.deepEqual(await s.me(session), {
      username: 'ann@example.com',
      role: 'admin',
      stakeholderId: null,
      sso: true,
    })
    assert.equal(
      (
        await s.call(
          'POST',
          '/account/password',
          { current: 'x', password: 'a long enough password' },
          session,
        )
      ).status,
      409,
    )
  })

  test('someone in no group is refused, and the next sign-in brings new groups', async () => {
    assert.equal(
      (
        await s.signInAs({
          sub: 'u-bob',
          verifiedEmail: 'bob@example.com',
        })
      ).location,
      '/sign-in?sso=no-access',
    )
    const { session } = await s.signInAs({
      ...ann,
      groups: ['startequity-viewer'],
    })
    assert.equal(((await s.me(session)) as { role: string }).role, 'viewer')
    assert.equal(
      (await s.signInAs({ ...ann, groups: [] })).location,
      '/sign-in?sso=no-access',
    )
    assert.equal(await s.me(session), 401)
  })

  test('an unverified email links nothing', async () => {
    await s.signInPassword('admin')
    s.db
      .prepare(
        "UPDATE user SET username = 'admin@example.com' WHERE username = 'admin'",
      )
      .run()
    const unverified = await s.signInAs({
      sub: 'u-mallory',
      username: 'admin@example.com',
      groups: ['startequity-viewer'],
    })
    assert.deepEqual(await s.me(unverified.session), {
      username: 'sso:admin%40example.com',
      role: 'viewer',
      stakeholderId: null,
      sso: true,
    })
    assert.ok(await s.signInPassword('admin@example.com'))
  })

  test('verified email links an account and retires its password sessions', async () => {
    const oldSession = (await s.signInPassword('admin@example.com'))!
    const linked = await s.signInAs({
      sub: 'u-admin',
      verifiedEmail: 'admin@example.com',
      groups: ['startequity-admin'],
    })
    assert.equal(
      ((await s.me(linked.session)) as { role: string }).role,
      'admin',
    )
    assert.equal(await s.signInPassword('admin@example.com'), undefined)
    assert.equal(await s.me(oldSession), 401)

    const imported = await s.call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported' },
      linked.session,
    )
    const { seq } = (await imported.json()) as { seq: number }
    await s.call(
      'POST',
      '/users',
      {
        email: 'ada@example.com',
        role: 'holder',
        stakeholderId: 'sh-ada',
        packageSeq: seq,
      },
      linked.session,
    )
    const holder = await s.signInAs({
      sub: 'u-ada',
      verifiedEmail: 'ada@example.com',
    })
    assert.deepEqual(await s.me(holder.session), {
      username: 'ada@example.com',
      role: 'holder',
      stakeholderId: 'sh-ada',
      sso: true,
    })
    const staff = await s.signInAs({ sub: 'u-ada', groups: ['Finance'] })
    assert.equal(
      ((await s.me(staff.session)) as { role: string }).role,
      'admin',
    )
    await s.signInAs({ sub: 'u-ada' })
    assert.deepEqual(await s.me(staff.session), {
      username: 'ada@example.com',
      role: 'holder',
      stakeholderId: 'sh-ada',
      sso: true,
    })
    const users = (await (
      await s.call('GET', '/users', undefined, linked.session)
    ).json()) as {
      id: number
      username: string
      sso: boolean
    }[]
    const ann = users.find(u => u.username === 'ann@example.com')!
    assert.equal(ann.sso, true)
    assert.equal(
      (
        await s.call(
          'PATCH',
          `/users/${ann.id}`,
          { role: 'viewer' },
          linked.session,
        )
      ).status,
      409,
    )

    await s.signInAs({ sub: 'u-ada', groups: ['Finance'] })
    const id = s.userId('ada@example.com')
    const unlinked = await s.call(
      'DELETE',
      `/users/${id}/sso`,
      undefined,
      linked.session,
    )
    assert.equal(unlinked.status, 200)
    const { inviteUrl } = (await unlinked.json()) as { inviteUrl: string }
    const token = inviteUrl.split('/invite/')[1]
    const accepted = await s.call('POST', `/invitations/${token}`, {
      password: PASSWORD,
    })
    assert.equal(accepted.status, 200)
    assert.deepEqual(await accepted.json(), {
      username: 'ada@example.com',
      role: 'holder',
      stakeholderId: 'sh-ada',
      sso: false,
    })
  })

  test('back-channel logout can name just a session', async () => {
    const one = (await s.signInAs({ ...ann, sid: 'sid-a' })).session
    const two = (await s.signInAs({ ...ann, sid: 'sid-b' })).session
    assert.equal((await s.logout('logout::sid-a')).status, 200)
    assert.equal(await s.me(one), 401)
    assert.notEqual(await s.me(two), 401)
  })

  test('a verified logout also ends the matching in-flight sign-in', async () => {
    const exchange = s.client.complete
    const received = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    s.client.complete = async (...args) => {
      const result = await exchange(...args)
      received.resolve()
      await finish.promise
      return result
    }
    const pending = s.signInAs({ ...ann, sid: 'in-flight' })
    try {
      await Promise.race([received.promise, pending])
      assert.equal((await s.logout('logout::in-flight')).status, 200)
      finish.resolve()
      assert.deepEqual(await pending, {
        session: undefined,
        location: '/sign-in?sso=signed-out',
      })
    } finally {
      finish.resolve()
      s.client.complete = exchange
    }
  })

  test('a retry of a subject logout leaves a newer sign-in alone', async () => {
    const before = await s.signInAs({ ...ann, sid: 'old-device' })
    assert.equal((await s.logout('logout:u-ann:')).status, 200)
    assert.equal(await s.me(before.session), 401)
    const after = await s.signInAs({ ...ann, sid: 'new-device' })
    assert.ok(after.session)
    assert.equal((await s.logout('logout:u-ann:')).status, 200)
    assert.equal(
      ((await s.me(after.session)) as { username: string }).username,
      ann.verifiedEmail,
    )
  })

  test('a sign-in needs the browser that started it', async () => {
    await fetch(`${s.origin()}/_api/auth/sso/start`, { redirect: 'manual' })
    const { state } = s.db
      .prepare('SELECT state FROM sso_pending ORDER BY rowid DESC LIMIT 1')
      .get() as { state: string }
    const back = await fetch(
      `${s.origin()}/_api/auth/sso/callback?code=x&state=${state}`,
      { redirect: 'manual', headers: { cookie: 'start_equity_sso=forged' } },
    )
    assert.equal(back.headers.get('location'), '/sign-in?sso=expired')
  })

  test('an admin turns off single sign-on, keeping the role the provider grants now', async () => {
    const bo = { sub: 'u-bo', verifiedEmail: 'bo@example.com' }
    await s.signInAs({ ...bo, groups: ['startequity-admin'] })
    const { session } = await s.signInAs({
      ...bo,
      groups: ['startequity-viewer'],
    })
    assert.deepEqual(await s.me(session), {
      username: 'bo@example.com',
      role: 'viewer',
      stakeholderId: null,
      sso: true,
    })
    const id = s.userId('bo@example.com')
    assert.equal(
      (await s.call('DELETE', `/users/${id}/sso`, undefined, session)).status,
      403,
    )
    const { session: admin } = await s.signInAs({
      sub: 'u-admin',
      verifiedEmail: 'admin@example.com',
      groups: ['startequity-admin'],
    })
    const res = await s.call('DELETE', `/users/${id}/sso`, undefined, admin)
    assert.equal(res.status, 200)
    const { inviteUrl, emailed } = (await res.json()) as {
      inviteUrl: string
      emailed: boolean
    }
    assert.equal(emailed, false)
    assert.equal(await s.me(session), 401)
    const listed = (
      (await (await s.call('GET', '/users', undefined, admin)).json()) as {
        id: number
        role: string
        sso: boolean
        invited: boolean
      }[]
    ).find(u => u.id === id)
    assert.deepEqual(
      { role: listed?.role, sso: listed?.sso, invited: listed?.invited },
      { role: 'viewer', sso: false, invited: true },
    )
    assert.equal(
      (await s.call('DELETE', `/users/${id}/sso`, undefined, admin)).status,
      404,
    )
    const token = inviteUrl.split('/invite/')[1]
    assert.equal(
      (await s.call('POST', `/invitations/${token}`, { password: PASSWORD }))
        .status,
      200,
    )
    assert.deepEqual(await s.me(await s.signInPassword('bo@example.com')), {
      username: 'bo@example.com',
      role: 'viewer',
      stakeholderId: null,
      sso: false,
    })
    const again = await s.signInAs({ ...bo, groups: ['startequity-viewer'] })
    assert.deepEqual(await s.me(again.session), {
      username: 'bo@example.com',
      role: 'viewer',
      stakeholderId: null,
      sso: true,
    })
    assert.equal(await s.signInPassword('bo@example.com'), undefined)
  })

  test('an admin cannot turn off their own single sign-on', async () => {
    const { session } = await s.signInAs({
      sub: 'u-cy',
      verifiedEmail: 'cy@example.com',
      groups: ['startequity-admin'],
    })
    const id = s.userId('cy@example.com')
    assert.equal(
      (await s.call('DELETE', `/users/${id}/sso`, undefined, session)).status,
      409,
    )
  })

  test('a password invitation keeps a non-email SSO sign-in usable', async () => {
    const { session: actor } = await s.signInAs({
      sub: 'u-operator',
      verifiedEmail: 'operator@example.com',
      groups: ['Finance'],
    })
    await s.signInAs({
      sub: 'u-no-email',
      username: 'Example Staff',
      groups: ['startequity-viewer'],
    })
    const username = 'sso:Example%20Staff'
    const id = s.userId(username)
    const result = await s.call('DELETE', `/users/${id}/sso`, undefined, actor)
    assert.equal(result.status, 200)
    const { inviteUrl, emailed } = (await result.json()) as {
      inviteUrl: string
      emailed: boolean
    }
    assert.equal(emailed, false)
    const token = inviteUrl.split('/invite/')[1]
    assert.equal(
      (await s.call('POST', `/invitations/${token}`, { password: PASSWORD }))
        .status,
      200,
    )
    assert.deepEqual(await s.me(await s.signInPassword(username)), {
      username,
      role: 'viewer',
      stakeholderId: null,
      sso: false,
    })
  })

  test('the admin command gives a single-sign-on admin a password', async () => {
    setUser(s.db, 'cy@example.com', PASSWORD, 'admin')
    assert.deepEqual(await s.me(await s.signInPassword('cy@example.com')), {
      username: 'cy@example.com',
      role: 'admin',
      stakeholderId: null,
      sso: false,
    })
  })

  test('the admin command can recover a staff account without an email', async () => {
    const { session } = await s.signInAs({
      sub: 'u-cli',
      username: 'Command Line',
      groups: ['Finance'],
    })
    const username = 'sso:Command%20Line'
    setUser(s.db, username, PASSWORD, 'viewer')
    assert.equal(await s.me(session), 401)
    assert.deepEqual(await s.me(await s.signInPassword(username)), {
      username,
      role: 'viewer',
      stakeholderId: null,
      sso: false,
    })
  })
})

describe('single sign-on with SCIM', () => {
  const recipients: string[] = []
  const s = server({ ...base, scimToken: SCIM_TOKEN }, async to => {
    recipients.push(to)
  })
  after(() => s.app.close())

  test('SCIM needs its token, and its groups apply on every request', async () => {
    assert.equal(
      (
        await s.scim(
          'POST',
          '/Users',
          person('u-ann', 'ann@example.com'),
          'wrong',
        )
      ).status,
      401,
    )
    await s.scim('POST', '/Users', person('u-ann', 'ann@example.com'))
    await s.scim(
      'POST',
      '/Groups',
      group('g-admin', 'StartEquity Admin', ['u-ann']),
    )
    await s.scim('POST', '/Groups', group('g-viewer', 'startequity-viewer', []))
    // The directory, not the sign-in's claims, decides once the provider has pushed the person.
    const { session } = await s.signInAs({ sub: 'u-ann', groups: [] })
    assert.equal(((await s.me(session)) as { role: string }).role, 'admin')
    await s.scim(
      'PUT',
      '/Groups/g-viewer',
      group('g-viewer', 'startequity-viewer', ['u-ann']),
    )
    await s.scim(
      'PUT',
      '/Groups/g-admin',
      group('g-admin', 'StartEquity Admin', []),
    )
    assert.equal(((await s.me(session)) as { role: string }).role, 'viewer')
    await s.scim(
      'PUT',
      '/Groups/g-viewer',
      group('g-viewer', 'startequity-viewer', []),
    )
    await s.scim(
      'PUT',
      '/Groups/g-admin',
      group('g-admin', 'StartEquity Admin', ['u-ann']),
    )
    assert.equal(await s.me(session), 401)
  })

  test('deactivating someone signs them out', async () => {
    await s.scim(
      'PUT',
      '/Groups/g-admin',
      group('g-admin', 'StartEquity Admin', ['u-ann']),
    )
    const { session } = await s.signInAs({ sub: 'u-ann' })
    await s.scim(
      'PUT',
      '/Users/u-ann',
      person('u-ann', 'ann@example.com', false),
    )
    assert.equal(await s.me(session), 401)
    assert.equal(
      (await s.signInAs({ sub: 'u-ann' })).location,
      '/sign-in?sso=no-access',
    )
  })

  test('SCIM takes over from claims, including after deletion', async () => {
    const who = {
      sub: 'u-new',
      verifiedEmail: 'new@example.com',
      groups: ['startequity-viewer'],
    }
    const { session } = await s.signInAs(who)
    assert.equal(((await s.me(session)) as { role: string }).role, 'viewer')
    await s.scim('POST', '/Users', person('u-new', 'new@example.com'))
    await s.scim(
      'PUT',
      '/Groups/g-viewer',
      group('g-viewer', 'startequity-viewer', ['u-new']),
    )
    const provisioned = await s.signInAs(who)
    assert.ok(provisioned.session)
    assert.equal((await s.scim('DELETE', '/Users/u-new')).status, 204)
    assert.equal((await s.scim('GET', '/Users/u-new')).status, 404)
    assert.equal(await s.me(provisioned.session), 401)
    assert.equal((await s.signInAs(who)).location, '/sign-in?sso=no-access')

    const admin = await s.signInPassword('admin')
    const id = s.userId(who.verifiedEmail)
    const result = await s.call('DELETE', `/users/${id}/sso`, undefined, admin)
    assert.equal(result.status, 409)
    const users = (await (
      await s.call('GET', '/users', undefined, admin)
    ).json()) as {
      id: number
      role: string | null
      sso: boolean
      invited: boolean
    }[]
    const user = users.find(u => u.id === id)!
    assert.equal(user.role, null)
    assert.equal(user.sso, true)
    assert.equal(user.invited, false)
  })

  test('unlink does not turn a superseded directory email into a local sign-in', async () => {
    const who = {
      sub: 'u-renamed',
      verifiedEmail: 'old-name@example.com',
      groups: ['startequity-viewer'],
    }
    await s.signInAs(who)
    await s.scim('POST', '/Users', person(who.sub, 'new-name@example.com'))
    await s.scim(
      'POST',
      '/Groups',
      group('g-renamed-viewer', 'startequity-viewer', [who.sub]),
    )
    const { session } = await s.signInAs(who)
    assert.ok(session)
    const admin = await s.signInPassword('admin')
    const id = s.userId(who.verifiedEmail)
    const result = await s.call('DELETE', `/users/${id}/sso`, undefined, admin)
    assert.equal(result.status, 409)
    assert.deepEqual(recipients, [])
    assert.deepEqual(await s.me(session), {
      username: who.verifiedEmail,
      role: 'viewer',
      stakeholderId: null,
      sso: true,
    })
    await s.signInAs({ ...who, verifiedEmail: 'new-name@example.com' })
    assert.equal(
      (await s.call('DELETE', `/users/${id}/sso`, undefined, admin)).status,
      200,
    )
    assert.deepEqual(recipients, ['new-name@example.com'])
  })

  test('a SCIM email alone does not link a password account', async () => {
    s.db
      .prepare('UPDATE user SET username = ? WHERE username = ?')
      .run('admin@example.com', 'admin')
    await s.scim('POST', '/Users', person('u-staff', 'admin@example.com'))
    await s.scim(
      'PUT',
      '/Groups/g-viewer',
      group('g-viewer', 'startequity-viewer', ['u-staff']),
    )
    const staff = await s.signInAs({ sub: 'u-staff' })
    assert.equal(
      ((await s.me(staff.session)) as { role: string }).role,
      'viewer',
    )
    assert.ok(await s.signInPassword('admin@example.com'))
  })

  test('replacing the configured client requires a fresh bearer and directory', async () => {
    const settings = { ...base, clientId: 'replacement', scimToken: SCIM_TOKEN }
    const { session } = await s.signInAs({ sub: 'u-staff' })
    assert.ok(session)
    const oldToken = session.split('=')[1]!
    assert.throws(
      () => createApp(s.db, { sso: { settings, client: s.client } }),
      /fresh OIDC_SCIM_TOKEN/,
    )
    assert.ok(userForToken(s.db, oldToken))
    createApp(s.db, {
      sso: {
        settings: { ...settings, scimToken: 'replacement-test-bearer' },
        client: s.client,
      },
    })
    assert.equal(userForToken(s.db, oldToken), undefined)
    assert.equal(s.db.prepare('SELECT id FROM directory_user').get(), undefined)
  })
})
