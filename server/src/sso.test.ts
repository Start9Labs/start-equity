import assert from 'node:assert/strict'
import { get } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { DatabaseSync } from 'node:sqlite'
import { after, describe, test } from 'node:test'
import { exercisable, exerciseTermsKey } from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from './app.ts'
import {
  activeAdmins,
  resetAdmin,
  setUser,
  tokenHash,
  userForToken,
} from './auth.ts'
import { openDatabase } from './db.ts'
import type { Mailer } from './mail.ts'
import {
  emailFromClaims,
  ssoSettings,
  type Sso,
  type SsoSettings,
  type SsoSignIn,
} from './sso.ts'

const PASSWORD = 'correct horse battery'

const base: SsoSettings = {
  issuer: 'https://id.example.com',
  clientId: 'start-equity',
  clientSecret: 'secret',
  tokenEndpointAuthMethod: 'client_secret_basic',
  name: 'Example ID',
  scopes: 'openid email profile groups',
  groupsClaim: 'groups',
  adminGroups: ['startequity-admin', 'Finance'],
  viewerGroups: ['startequity-viewer'],
}

/** One app and the identity its provider signs in next. */
function server(
  settings: SsoSettings,
  {
    shared,
    mailer,
    publicOrigin,
  }: { shared?: DatabaseSync; mailer?: Mailer; publicOrigin?: string } = {},
) {
  const defaults: SsoSignIn = {
    sub: '',
    sid: 'sid-1',
    email: null,
    username: null,
    groups: [],
  }
  const provider = { next: defaults }
  const client: Sso = {
    async start(redirectUri) {
      const url = new URL('https://id.example.com/authorize')
      url.searchParams.set('redirect_uri', redirectUri)
      return {
        url: url.href,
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
  const db = shared ?? openDatabase(':memory:')
  if (!shared) setUser(db, 'admin', PASSWORD, 'admin')
  const app = createApp(db, {
    sso: { settings, client },
    mailer,
    publicOrigin,
  }).listen(0)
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
  async function startSignIn(who: Partial<SsoSignIn> & { sub: string }) {
    provide(who)
    const started = await fetch(`${origin()}/_api/auth/sso/start?next=/plans`, {
      redirect: 'manual',
    })
    const browser = cookieFrom(started, 'start_equity_sso')!
    const { state } = db
      .prepare('SELECT state FROM sso_pending ORDER BY rowid DESC LIMIT 1')
      .get() as { state: string }
    return { browser, state }
  }
  const provide = (who: Partial<SsoSignIn> & { sub: string }) => {
    provider.next = { ...defaults, ...who }
  }
  const callback = (state: string, browser: string) =>
    fetch(`${origin()}/_api/auth/sso/callback?code=x&state=${state}`, {
      redirect: 'manual',
      headers: { cookie: browser },
    })
  async function signInAs(who: Partial<SsoSignIn> & { sub: string }) {
    const { state, browser } = await startSignIn(who)
    const back = await callback(state, browser)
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
  const me = async (session?: string) => {
    const res = await call('GET', '/session', undefined, session)
    if (res.status !== 200) return res.status
    const { stakeholderLineage: _, ...user } = (await res.json()) as {
      username: string
      role: string
      sso: boolean
      stakeholderLineage: number | null
    }
    return user
  }
  const logout = (token: string) =>
    fetch(`${origin()}/_api/auth/sso/backchannel`, {
      method: 'POST',
      body: new URLSearchParams({ logout_token: token }),
    })
  const replaceCapTable = async (admin: string) => {
    const current = await call('GET', '/package', undefined, admin)
    const { seq: basedOn } = await current.json()
    const res = await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported', basedOn },
      admin,
    )
    assert.equal(res.status, 200)
    return ((await res.json()) as { seq: number }).seq
  }
  const inviteHolder = async (
    admin: string,
    email: string,
    stakeholderId: string,
    packageSeq: number,
  ) => {
    const res = await call(
      'POST',
      '/users',
      { email, role: 'holder', stakeholderId, packageSeq },
      admin,
    )
    assert.equal(res.status, 201)
    return (await res.json()) as { inviteUrl: string }
  }
  return {
    app,
    db,
    origin,
    call,
    provide,
    startSignIn,
    callback,
    signInAs,
    signInPassword,
    me,
    logout,
    client,
    replaceCapTable,
    inviteHolder,
  }
}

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

test('a usable UserInfo address survives an unusable ID token address', () => {
  assert.deepEqual(
    emailFromClaims(
      { email: 'person@internal', email_verified: true },
      { email: ' Person@Example.com ', email_verified: false },
    ),
    { address: 'person@example.com', verified: false },
  )
})

test('a verified address takes precedence over an unverified ID token address', () => {
  assert.deepEqual(
    emailFromClaims(
      { email: 'old@example.com', email_verified: false },
      { email: 'new@example.com', email_verified: true },
    ),
    { address: 'new@example.com', verified: true },
  )
})

describe('single sign-on from the groups claim', () => {
  const s = server(base)
  after(() => s.app.close())
  const ann = {
    sub: 'u-ann',
    email: { address: 'ann@example.com', verified: true },
    groups: ['Finance'],
  }

  test('the sign-in page names the provider', async () => {
    assert.deepEqual(await (await s.call('GET', '/sign-in-options')).json(), {
      emailLinks: false,
      sso: { name: 'Example ID' },
    })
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
          email: { address: 'bob@example.com', verified: true },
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

  test('an unverified email that an account already uses is refused', async () => {
    s.db
      .prepare(
        "UPDATE user SET username = 'admin@example.com' WHERE username = 'admin'",
      )
      .run()
    const localSession = await s.signInPassword('admin@example.com')
    assert.ok(localSession)
    const users = () => s.db.prepare('SELECT * FROM user ORDER BY id').all()
    const before = users()
    for (const groups of [['startequity-viewer'], []]) {
      const refused = await s.signInAs({
        sub: 'u-mallory',
        username: 'mallory',
        email: { address: 'admin@example.com', verified: false },
        groups,
      })
      assert.equal(refused.session, undefined)
      assert.equal(refused.location, '/sign-in?sso=unverified')
    }
    assert.deepEqual(users(), before)
    assert.deepEqual(await s.me(localSession), {
      username: 'admin@example.com',
      role: 'admin',
      stakeholderId: null,
      sso: false,
    })
    assert.ok(await s.signInPassword('admin@example.com'))
  })

  test('an unverified email cannot name a new or already linked account', async () => {
    const identity = {
      sub: 'u-new',
      username: 'admin@example.com',
      email: { address: 'new@example.com', verified: false },
      groups: ['startequity-viewer'],
    }
    const account = {
      username: 'sso:admin%40example.com',
      role: 'viewer',
      stakeholderId: null,
      sso: true,
    }
    const first = await s.signInAs(identity)
    assert.deepEqual(await s.me(first.session), account)
    const again = await s.signInAs({
      ...identity,
      email: { address: 'admin@example.com', verified: false },
    })
    assert.deepEqual(await s.me(again.session), account)
  })

  test('verified email links an account and retires its password sessions', async () => {
    const oldSession = (await s.signInPassword('admin@example.com'))!
    const linked = await s.signInAs({
      sub: 'u-admin',
      email: { address: 'admin@example.com', verified: true },
      groups: ['startequity-admin'],
    })
    assert.equal(
      ((await s.me(linked.session)) as { role: string }).role,
      'admin',
    )
    assert.equal(await s.signInPassword('admin@example.com'), undefined)
    assert.equal(await s.me(oldSession), 401)

    const seq = await s.replaceCapTable(linked.session!)
    await s.inviteHolder(linked.session!, 'ada@example.com', 'sh-ada', seq)
    const holder = await s.signInAs({
      sub: 'u-ada',
      email: { address: 'ada@example.com', verified: true },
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
      ann.email.address,
    )
  })

  test('a sign-in needs the browser that started it', async () => {
    const { state } = await s.startSignIn(ann)
    const back = await s.callback(state, 'start_equity_sso=forged')
    assert.equal(back.headers.get('location'), '/sign-in?sso=expired')
  })

  test('an older callback cannot clear a newer browser binding', async () => {
    const older = await s.startSignIn(ann)
    const newer = await s.startSignIn(ann)
    const back = await s.callback(older.state, newer.browser)
    assert.equal(back.headers.get('location'), '/sign-in?sso=expired')
    assert.deepEqual(back.headers.getSetCookie(), [])
    const current = await s.callback(newer.state, newer.browser)
    assert.equal(current.headers.get('location'), '/plans')
  })
})

test('refusing a previous holder’s first SSO sign-in keeps their password and sessions', async t => {
  const s = server(base)
  t.after(() => {
    s.app.close()
  })
  const admin = (await s.signInPassword('admin'))!
  const email = 'dev@example.com'
  const seq = await s.replaceCapTable(admin)
  const { inviteUrl } = await s.inviteHolder(admin, email, 'sh-dev', seq)
  const token = inviteUrl.split('/invite/')[1]
  const accepted = await s.call('POST', `/invitations/${token}`, {
    password: PASSWORD,
  })
  assert.equal(accepted.status, 200)
  const session = (await s.signInPassword(email))!
  await s.replaceCapTable(admin)

  const refused = await s.signInAs({
    sub: 'u-dev',
    email: { address: email, verified: true },
  })
  assert.equal(refused.location, '/sign-in?sso=no-access')
  assert.deepEqual(await s.me(session), {
    username: email,
    role: 'holder',
    stakeholderId: 'sh-dev',
    sso: false,
  })
  assert.ok(await s.signInPassword(email))
})

test('exercise notices require a live SSO admin session', async t => {
  const notified: string[] = []
  const s = server(base, {
    mailer: async (to, subject) => {
      if (subject.startsWith('Exercise request')) notified.push(to)
    },
  })
  t.after(() => {
    s.app.close()
  })
  const admin = (await s.signInPassword('admin'))!
  const seq = await s.replaceCapTable(admin)
  const email = 'dev@example.com'
  await s.inviteHolder(admin, email, 'sh-dev', seq)
  const holder = await s.signInAs({
    sub: 'u-dev',
    email: { address: email, verified: true },
  })
  assert.ok(holder.session)

  const staff = (sub: string) => ({
    sub,
    email: { address: `${sub}@example.com`, verified: true },
    groups: ['startequity-admin'],
  })
  assert.ok((await s.signInAs(staff('current'))).session)
  const expired = await s.signInAs(staff('expired'))
  assert.ok(expired.session)
  assert.ok((await s.signInAs(staff('revoked'))).session)
  assert.equal(
    (await s.signInAs({ ...staff('revoked'), groups: [] })).location,
    '/sign-in?sso=no-access',
  )
  s.db
    .prepare('UPDATE session SET expires_at = ? WHERE token_hash = ?')
    .run(new Date(0).toISOString(), tokenHash(expired.session.split('=')[1]!))

  const securityId = 'sec-opt-1'
  const today = new Date().toISOString().slice(0, 10)
  const available = exercisable(referenceCompany, securityId, today)
  assert.ok('terms' in available)
  const requested = await s.call(
    'POST',
    '/my-equity/exercises',
    {
      securityId,
      basedOn: seq,
      quantity: '1000',
      payment: 'Wire',
      termsKey: exerciseTermsKey(available.terms),
    },
    holder.session,
  )
  assert.equal(requested.status, 200)
  assert.deepEqual(notified, ['current@example.com'])
})

describe('turning off single sign-on and changing providers', () => {
  const s = server(base)
  after(() => s.app.close())
  const bo = {
    sub: 'u-bo',
    email: { address: 'bo@example.com', verified: true },
  }
  const idOf = (username: string) =>
    (
      s.db.prepare('SELECT id FROM user WHERE username = ?').get(username) as {
        id: number
      }
    ).id

  test('sign-in writes the role its groups grant, and Activity says why', async () => {
    const admin = (await s.signInPassword('admin'))!
    await s.signInAs({ ...bo, groups: ['startequity-admin'] })
    const { session } = await s.signInAs({
      ...bo,
      groups: ['startequity-viewer'],
    })
    assert.equal(((await s.me(session)) as { role: string }).role, 'viewer')
    const { entries: activity } = (await (
      await s.call('GET', '/activity', undefined, admin)
    ).json()) as {
      entries: { action: string; label: string; note: string | null }[]
    }
    assert.ok(
      activity.some(
        e =>
          e.action === 'user.role_changed' &&
          e.label === 'bo@example.com' &&
          e.note === 'Groups at Example ID',
      ),
    )
  })

  test('an admin turns it off, keeping the role, and the account sets a password', async () => {
    const admin = (await s.signInPassword('admin'))!
    const { session } = await s.signInAs({
      ...bo,
      groups: ['startequity-viewer'],
    })
    assert.equal(
      (await s.call('DELETE', `/users/${idOf('admin')}/sso`, undefined, admin))
        .status,
      409,
    )
    assert.equal(
      (
        await s.call(
          'DELETE',
          `/users/${idOf('bo@example.com')}/sso`,
          undefined,
          session,
        )
      ).status,
      403,
    )
    const res = await s.call(
      'DELETE',
      `/users/${idOf('bo@example.com')}/sso`,
      undefined,
      admin,
    )
    assert.equal(res.status, 200)
    const { inviteUrl } = (await res.json()) as { inviteUrl: string }
    assert.equal(await s.me(session), 401)
    const listed = (
      (await (await s.call('GET', '/users', undefined, admin)).json()) as {
        username: string
        role: string
        sso: boolean
        invited: boolean
      }[]
    ).find(u => u.username === 'bo@example.com')
    assert.deepEqual(
      { role: listed?.role, sso: listed?.sso, invited: listed?.invited },
      { role: 'viewer', sso: false, invited: true },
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
  })

  test('the admin command recovers a single-sign-on admin, even without an email', async () => {
    await s.signInAs({
      sub: 'u-cy',
      username: 'Cy',
      groups: ['startequity-admin'],
    })
    setUser(s.db, 'sso:Cy', PASSWORD, 'admin')
    assert.deepEqual(await s.me(await s.signInPassword('sso:Cy')), {
      username: 'sso:Cy',
      role: 'admin',
      stakeholderId: null,
      sso: false,
    })
  })

  test('a new provider links an account by verified email; a new client signs everyone out', async () => {
    const { session } = await s.signInAs({
      sub: 'u-dee',
      email: { address: 'dee@example.com', verified: true },
      groups: ['startequity-admin'],
    })
    const token = session!.split('=')[1]!
    createApp(s.db, {
      sso: { settings: { ...base, clientId: 'replacement' }, client: s.client },
    })
    assert.equal(userForToken(s.db, token), undefined)
    const moved = server(
      { ...base, issuer: 'https://id.example.org' },
      { shared: s.db },
    )
    after(() => moved.app.close())
    const again = await moved.signInAs({
      sub: 'other-subject',
      email: { address: 'dee@example.com', verified: true },
      groups: ['startequity-admin'],
    })
    assert.deepEqual(await moved.me(again.session), {
      username: 'dee@example.com',
      role: 'admin',
      stakeholderId: null,
      sso: true,
    })
    assert.equal(
      (
        await moved.signInAs({
          sub: 'third-subject',
          email: { address: 'dee@example.com', verified: true },
          groups: ['startequity-admin'],
        })
      ).location,
      '/sign-in?sso=conflict',
    )
  })

  test('a single-sign-on session lasts a day', async () => {
    const { session } = await s.signInAs({
      sub: 'u-eli',
      email: { address: 'eli@example.com', verified: true },
      groups: ['startequity-viewer'],
    })
    const { expiresAt } = s.db
      .prepare(
        'SELECT expires_at AS expiresAt FROM session WHERE token_hash = ?',
      )
      .get(tokenHash(session!.split('=')[1]!)) as { expiresAt: string }
    const hours = (Date.parse(expiresAt) - Date.now()) / 3_600_000
    assert.ok(hours > 23 && hours <= 24)
  })
})

describe('connecting a signed-in account', () => {
  const groups = ['startequity-admin']
  type Server = ReturnType<typeof server>
  const connect = async (
    s: Server,
    session: string,
    who: Partial<SsoSignIn>,
  ) => {
    s.provide({ sub: 'u-ada', groups, ...who })
    const res = await s.call(
      'POST',
      '/account/sso',
      { password: PASSWORD },
      session,
    )
    assert.equal(res.status, 200)
    const { url } = (await res.json()) as { url: string }
    assert.ok(url)
    const { state } = s.db
      .prepare('SELECT state FROM sso_pending ORDER BY rowid DESC LIMIT 1')
      .get() as { state: string }
    return {
      state,
      browser: res.headers
        .getSetCookie()
        .find(c => c.startsWith('start_equity_sso='))!
        .split(';')[0]!,
    }
  }
  const finish = async (
    s: Server,
    { state, browser }: { state: string; browser: string },
  ) => {
    const back = await s.callback(state, browser)
    return {
      location: back.headers.get('location'),
      session: back.headers
        .getSetCookie()
        .find(c => c.startsWith('start_equity_session='))
        ?.split(';')[0],
    }
  }

  test('links it without a verified email, and retires its password', async t => {
    const s = server(base)
    t.after(() => s.app.close())
    const old = (await s.signInPassword('admin'))!
    assert.equal(
      (await s.call('POST', '/account/sso', { password: 'wrong' }, old)).status,
      403,
    )
    assert.equal(
      (await s.call('POST', '/account/sso', { password: PASSWORD })).status,
      401,
    )
    const { location, session } = await finish(
      s,
      await connect(s, old, {
        email: { address: 'ada@example.com', verified: false },
      }),
    )
    assert.equal(location, '/account')
    assert.deepEqual(await s.me(session), {
      username: 'admin',
      role: 'admin',
      stakeholderId: null,
      sso: true,
    })
    assert.equal(await s.me(old), 401)
    assert.equal(await s.signInPassword('admin'), undefined)
    assert.equal(
      (await s.call('POST', '/account/sso', { password: PASSWORD }, session))
        .status,
      409,
    )
  })

  test('ends when the CLI resets the account by its username', async t => {
    const s = server(base)
    t.after(() => s.app.close())
    const old = (await s.signInPassword('admin'))!
    const { session } = await finish(s, await connect(s, old, {}))
    setUser(s.db, 'admin', PASSWORD, 'admin')
    assert.equal(await s.me(session), 401)
    assert.deepEqual(await s.me(await s.signInPassword('admin')), {
      username: 'admin',
      role: 'admin',
      stakeholderId: null,
      sso: false,
    })
  })

  test('lists every active admin, each of which the CLI resets', async t => {
    const s = server(base)
    t.after(() => s.app.close())
    setUser(s.db, 'reader', PASSWORD, 'viewer')
    const old = (await s.signInPassword('admin'))!
    await finish(s, await connect(s, old, {}))
    const other = await s.signInAs({
      sub: 'u-other',
      username: 'other',
      groups,
    })
    s.db.exec(
      "UPDATE user SET username = 'me@example.com' WHERE username = 'admin'",
    )
    const admins = activeAdmins(s.db)
    assert.deepEqual(
      admins.map(({ username }) => username),
      ['me@example.com', 'sso:other'],
    )
    for (const { id, username } of admins)
      assert.equal(resetAdmin(s.db, id, PASSWORD), username)
    assert.deepEqual(activeAdmins(s.db), admins)
    assert.equal(await s.me(other.session), 401)
    assert.ok(await s.signInPassword('me@example.com'))
  })

  test('leaves no working invitation behind a CLI reset', async t => {
    const s = server(base)
    t.after(() => s.app.close())
    const old = (await s.signInPassword('admin'))!
    await finish(s, await connect(s, old, {}))
    const other = await s.signInAs({
      sub: 'u-other',
      username: 'other',
      groups,
    })
    const { id } = s.db
      .prepare("SELECT id FROM user WHERE username = 'admin'")
      .get() as { id: number }
    const unlinked = await s.call(
      'DELETE',
      `/users/${id}/sso`,
      undefined,
      other.session,
    )
    const { inviteUrl } = (await unlinked.json()) as { inviteUrl: string }
    setUser(s.db, 'admin', PASSWORD, 'admin')
    assert.equal(
      (await s.call('GET', `/invitations/${inviteUrl.split('/').pop()}`))
        .status,
      404,
    )
  })

  test('is refused, changing nothing, when it would cost access or cross accounts', async t => {
    const s = server(base)
    t.after(() => s.app.close())
    const session = (await s.signInPassword('admin'))!
    await s.signInAs({ sub: 'u-other', username: 'other', groups })
    const users = () => s.db.prepare('SELECT * FROM user ORDER BY id').all()
    const before = users()
    const refusals: [Partial<SsoSignIn>, string][] = [
      [{ sub: 'u-other' }, 'other-account'],
      [{ groups: ['startequity-viewer'] }, 'lower-role'],
      [{ groups: [] }, 'no-access'],
    ]
    for (const [who, reason] of refusals) {
      assert.deepEqual(await finish(s, await connect(s, session, who)), {
        location: `/sign-in?sso=${reason}`,
        session: undefined,
      })
    }
    assert.deepEqual(users(), before)
    assert.ok(await s.signInPassword('admin'))
  })

  test('ends with the session that started it', async t => {
    const s = server(base)
    t.after(() => s.app.close())
    const session = (await s.signInPassword('admin'))!
    const started = await connect(s, session, {})
    await s.call('DELETE', '/session', undefined, session)
    assert.deepEqual(await finish(s, started), {
      location: '/sign-in?sso=expired',
      session: undefined,
    })
    assert.ok(await s.signInPassword('admin'))
  })

  test('refuses to start if the session ends during provider discovery', async t => {
    const s = server(base)
    t.after(() => s.app.close())
    const session = (await s.signInPassword('admin'))!
    const prepare = s.client.start
    const preparing = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    s.client.start = async (...args) => {
      preparing.resolve()
      await release.promise
      return prepare(...args)
    }
    const pending = s.call(
      'POST',
      '/account/sso',
      { password: PASSWORD },
      session,
    )
    try {
      await Promise.race([preparing.promise, pending])
      assert.equal(
        (await s.call('DELETE', '/session', undefined, session)).status,
        204,
      )
      release.resolve()
      const result = await pending
      assert.equal(result.status, 401)
      assert.deepEqual(result.headers.getSetCookie(), [])
    } finally {
      release.resolve()
    }
  })

  test('cannot link an account if its session ends while the provider is completing the connection', async t => {
    const s = server(base)
    t.after(() => s.app.close())
    const session = (await s.signInPassword('admin'))!
    const started = await connect(s, session, {})
    const complete = s.client.complete
    const completing = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    s.client.complete = async (...args) => {
      completing.resolve()
      await release.promise
      return complete(...args)
    }
    const pending = finish(s, started)
    try {
      await Promise.race([completing.promise, pending])
      assert.equal(
        (await s.call('DELETE', '/session', undefined, session)).status,
        204,
      )
      release.resolve()
      assert.deepEqual(await pending, {
        location: '/sign-in?sso=expired',
        session: undefined,
      })
      assert.ok(await s.signInPassword('admin'))
    } finally {
      release.resolve()
    }
  })
})

test('a sign-in moves to the configured origin before binding the browser', async () => {
  const publicOrigin = 'https://equity.example.com'
  const s = server(base, { publicOrigin })
  try {
    const at = `${s.origin()}/_api/auth/sso/start?next=/plans`
    const moved = await fetch(at, { redirect: 'manual' })
    assert.equal(moved.headers.get('set-cookie'), null)
    assert.equal(
      moved.headers.get('location'),
      `${publicOrigin}/_api/auth/sso/start?next=%2Fplans`,
    )
    const there = await new Promise<string | undefined>((resolve, reject) =>
      get(
        at,
        {
          headers: {
            host: 'equity.example.com:443',
            'x-forwarded-proto': 'https',
          },
        },
        res => {
          res.resume()
          resolve(res.headers.location)
        },
      ).on('error', reject),
    )
    assert.ok(there)
    const provider = new URL(there)
    assert.equal(provider.origin, 'https://id.example.com')
    assert.equal(
      provider.searchParams.get('redirect_uri'),
      `${publicOrigin}/_api/auth/sso/callback`,
    )
  } finally {
    s.app.close()
  }
})
