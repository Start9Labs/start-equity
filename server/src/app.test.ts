import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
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

const signedIn = async (username: string) => {
  const res = await call('POST', '/session', {
    username,
    password: 'correct horse battery',
  })
  assert.equal(res.status, 200)
  const cookie = res.headers.get('set-cookie')!
  assert.match(
    cookie,
    /^start_equity_session=[^;]+; .*HttpOnly.*SameSite=Strict/,
  )
  return { cookie: cookie.split(';')[0]! }
}

const packageSeq = async (auth: { cookie: string }): Promise<number | null> => {
  const current = await call('GET', '/package', undefined, auth)
  const { seq } = await current.json()
  return seq
}

describe('api', () => {
  test('health needs no session; the package does', async () => {
    assert.equal((await call('GET', '/health')).status, 200)
    assert.equal((await call('GET', '/package')).status, 401)
  })

  test('a wrong password is refused', async () => {
    const res = await call('POST', '/session', {
      username: 'admin',
      password: 'wrong password!',
    })
    assert.equal(res.status, 401)
  })

  test('an admin saves a package and reads back the latest', async () => {
    const auth = await signedIn('admin')
    assert.deepEqual(
      await (await call('GET', '/package', undefined, auth)).json(),
      {
        seq: null,
        lineage: null,
        savedAt: null,
        package: null,
        repurchaseTerms: { plans: {}, securities: {} },
        optionTerms: { plans: {} },
      },
    )
    const put = await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported' },
      auth,
    )
    assert.equal(put.status, 200)
    const got = await (await call('GET', '/package', undefined, auth)).json()
    assert.equal(got.seq, (await put.json()).seq)
    assert.equal(got.lineage, got.seq)
    assert.deepEqual(got.package, referenceCompany)
  })

  test('an old Pulley tab cannot replace the current cap table', async () => {
    const auth = await signedIn('admin')
    const replacement = {
      package: referenceCompany,
      note: 'Imported',
      basedOn: await packageSeq(auth),
    }
    const save = (body: unknown) => call('PUT', '/package', body, auth)
    const saved = await save(replacement)
    assert.equal(saved.status, 200)
    const { seq } = await saved.json()

    const legacy = await save({
      ...replacement,
      basedOn: seq,
      importRevision: 1,
    })
    assert.equal(legacy.status, 400)
    const current = await call('GET', '/package', undefined, auth)
    assert.equal((await current.json()).seq, seq)
  })

  test('a viewer reads but cannot save', async () => {
    const auth = await signedIn('reader')
    assert.equal((await call('GET', '/package', undefined, auth)).status, 200)
    const res = await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'x' },
      auth,
    )
    assert.equal(res.status, 403)
  })

  test('a package that is not valid OCF is refused, naming the object', async () => {
    const auth = await signedIn('admin')
    const [first, ...rest] = referenceCompany.stakeholders
    const { name: _, ...nameless } = first!
    const res = await call(
      'PUT',
      '/package',
      {
        package: { ...referenceCompany, stakeholders: [nameless, ...rest] },
        note: 'x',
        basedOn: await packageSeq(auth),
      },
      auth,
    )
    assert.equal(res.status, 422)
    assert.equal(
      (await res.json()).error,
      `Not valid OCF: ${first!.id}: data must have required property 'name'`,
    )
  })

  test('a valid object must also belong to its assigned OCF file', async () => {
    const auth = await signedIn('admin')
    const res = await call(
      'PUT',
      '/package',
      {
        package: { ...referenceCompany, documents: [referenceCompany.issuer] },
        note: 'x',
        basedOn: await packageSeq(auth),
      },
      auth,
    )
    assert.equal(res.status, 422)
    assert.match(
      (await res.json()).error,
      /OCF_DOCUMENTS_FILE cannot hold ISSUER/,
    )
  })

  test('an issuer authorized shares adjustment saves, and an object its file cannot hold does not', async () => {
    const auth = await signedIn('admin')
    const save = async (transactions: unknown[]) =>
      call(
        'PUT',
        '/package',
        {
          package: {
            ...referenceCompany,
            transactions: [...referenceCompany.transactions, ...transactions],
          },
          note: 'x',
          basedOn: await packageSeq(auth),
        },
        auth,
      )
    const raised = await save([
      {
        id: 'increase',
        object_type: 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT',
        issuer_id: referenceCompany.issuer.id,
        date: '2026-01-01',
        new_shares_authorized: '22000000',
      },
    ])
    assert.equal(raised.status, 200)
    const misfiled = await save([referenceCompany.stakeholders[0]])
    assert.equal(misfiled.status, 422)
    assert.match(
      (await misfiled.json()).error,
      /OCF_TRANSACTIONS_FILE cannot hold STAKEHOLDER/,
    )
  })

  test('an issuer adjustment must name the issuer and cover its shares', async () => {
    const auth = await signedIn('admin')
    const saved = await call(
      'PUT',
      '/package',
      {
        package: referenceCompany,
        note: 'Imported',
        basedOn: await packageSeq(auth),
      },
      auth,
    )
    assert.equal(saved.status, 200)
    const { seq } = await saved.json()
    const append = (shares: string, issuerId = referenceCompany.issuer.id) =>
      call(
        'POST',
        '/transactions',
        {
          basedOn: seq,
          transactions: [
            {
              id: 'adjustment',
              object_type: 'TX_ISSUER_AUTHORIZED_SHARES_ADJUSTMENT',
              issuer_id: issuerId,
              date: '2026-01-01',
              new_shares_authorized: shares,
            },
          ],
          note: 'Adjusted authorized shares',
        },
        auth,
      )
    const missingIssuer = await append('12000000', '')
    assert.equal(missingIssuer.status, 422)
    assert.match((await missingIssuer.json()).error, /no issuer \(empty ID\)/)
    const rejected = await append('10500000')
    assert.equal(rejected.status, 422)
    assert.match(
      (await rejected.json()).error,
      /10921500 shares outstanding on 2026-01-01/,
    )
    assert.equal((await append('12000000')).status, 200)
  })

  test('an invalid future event cannot be saved as part of the ledger', async () => {
    const auth = await signedIn('admin')
    const transaction = {
      id: 'future-cancellation',
      object_type: 'TX_STOCK_CANCELLATION',
      security_id: 'not-issued',
      date: '2099-01-01',
      quantity: '1',
      reason_text: 'test',
    }
    const res = await call(
      'PUT',
      '/package',
      {
        package: {
          ...referenceCompany,
          transactions: [...referenceCompany.transactions, transaction],
        },
        note: 'x',
        basedOn: await packageSeq(auth),
      },
      auth,
    )
    assert.equal(res.status, 422)
    assert.equal(
      (await res.json()).error,
      'future-cancellation: no security not-issued',
    )
  })

  test('a package the engine cannot fold is refused with its error', async () => {
    const auth = await signedIn('admin')
    const broken = {
      ...referenceCompany,
      transactions: [
        ...referenceCompany.transactions,
        referenceCompany.transactions[0],
      ],
    }
    const res = await call(
      'PUT',
      '/package',
      { package: broken, note: 'x', basedOn: await packageSeq(auth) },
      auth,
    )
    assert.equal(res.status, 422)
    assert.match((await res.json()).error, /duplicate transaction/)
    assert.equal(
      (
        await call(
          'PUT',
          '/package',
          { package: { issuer: {} }, note: 'x' },
          auth,
        )
      ).status,
      400,
    )
  })

  test('a write from another site is refused', async () => {
    const auth = await signedIn('admin')
    const res = await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'x' },
      { ...auth, origin: 'https://evil.example' },
    )
    assert.equal(res.status, 403)
  })

  test('signing out ends the session, and a new password ends them all', async () => {
    const first = await signedIn('admin')
    assert.equal(
      (await call('DELETE', '/session', undefined, first)).status,
      204,
    )
    assert.equal((await call('GET', '/session', undefined, first)).status, 401)
    const second = await signedIn('admin')
    setUser(db, 'admin', 'correct horse battery', 'admin')
    assert.equal((await call('GET', '/session', undefined, second)).status, 401)
  })

  test('a sign-in forgives only the failures against its own account', async () => {
    const attempt = async (
      address: string,
      username: string,
      password = 'nope nope nope',
    ) =>
      (
        await call(
          'POST',
          '/session',
          { username, password },
          { 'x-forwarded-for': address },
        )
      ).status
    const password = 'correct horse battery'

    const guesser = '203.0.113.1'
    for (let i = 0; i < 9; i++)
      assert.equal(await attempt(guesser, 'admin'), 401)
    assert.equal(await attempt(guesser, 'reader', password), 200)
    assert.equal(await attempt(guesser, 'admin'), 401)
    assert.equal(await attempt(guesser, 'admin'), 429)

    const owner = '203.0.113.2'
    for (const name of [' Reader ', 'READER']) {
      for (let i = 0; i < 9; i++) assert.equal(await attempt(owner, name), 401)
      assert.equal(await attempt(owner, 'reader', password), 200)
    }
  })

  test('no API answer is stored', async () => {
    const auth = await signedIn('admin')
    for (const path of ['/users', '/signing/templates', '/health']) {
      const res = await call('GET', path, undefined, auth)
      assert.equal(res.headers.get('cache-control'), 'no-store', path)
    }
  })

  test('only an admin may send a large body', async () => {
    const body = { package: null, note: 'x'.repeat(200_000) }
    const save = async (auth?: { cookie: string }) =>
      (await call('PUT', '/package', body, auth)).status
    assert.equal(await save(), 413)
    assert.equal(await save(await signedIn('reader')), 413)
    const admin = await signedIn('admin')
    assert.equal(await save(admin), 400)
    assert.equal(
      (await call('DELETE', '/session', undefined, admin)).status,
      204,
    )
    assert.equal(await save(admin), 413)
  })

  test('repeated failures are throttled', async () => {
    let status = 0
    for (let i = 0; i < 11; i++) {
      status = (
        await call('POST', '/session', {
          username: 'admin',
          password: 'nope nope nope',
        })
      ).status
    }
    assert.equal(status, 429)
  })
})
