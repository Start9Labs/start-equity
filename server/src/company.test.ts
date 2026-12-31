import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const password = 'correct horse battery'
const values = {
  legal_name: 'New Co',
  formation_date: '2026-01-15',
  country_of_formation: 'US',
}

test('an admin creates the company once, and builds on it', async t => {
  const db = openDatabase(':memory:')
  setUser(db, 'admin', password, 'admin')
  setUser(db, 'viewer', password, 'viewer')
  const server = createApp(db).listen(0)
  t.after(() => server.close())
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    cookie = '',
  ) => {
    const { port } = server.address() as AddressInfo
    const res = await fetch(`http://127.0.0.1:${port}/_api${path}`, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return {
      status: res.status,
      cookie: res.headers.get('set-cookie')?.split(';')[0],
      body: await res.json(),
    }
  }
  const signIn = async (username: string) => {
    const { status, cookie } = await call('POST', '/session', {
      username,
      password,
    })
    assert.equal(status, 200)
    assert.ok(cookie)
    return cookie
  }
  const admin = await signIn('admin')
  const importer = await signIn('admin')
  const create = (kind: string, basedOn: unknown, cookie = admin) =>
    call('PUT', `/objects/${kind}/new-1`, { basedOn, values }, cookie)
  const importFrom = (basedOn?: number | null) =>
    call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported', basedOn },
      importer,
    )
  const observed = await call('GET', '/package', undefined, importer)
  assert.equal(observed.body.seq, null)

  assert.equal(
    (await create('issuer', null, await signIn('viewer'))).status,
    403,
  )
  assert.equal((await create('stakeholder', null)).status, 409)
  assert.equal((await create('issuer', 1)).status, 409)
  const created = await create('issuer', null)
  assert.equal(created.status, 200)
  assert.equal((await create('issuer', null)).status, 409)
  assert.equal((await importFrom(observed.body.seq)).status, 409)
  assert.equal((await importFrom()).status, 409)

  const { body } = await call('GET', '/package', undefined, admin)
  assert.equal(body.seq, created.body.seq)
  assert.equal(body.lineage, created.body.seq)
  assert.equal(body.package.issuer.legal_name, 'New Co')

  const added = await call(
    'PUT',
    '/objects/stakeholder/sh-1',
    {
      basedOn: created.body.seq,
      values: { legal_name: 'Ada Founder', stakeholder_type: 'INDIVIDUAL' },
    },
    admin,
  )
  assert.equal(added.status, 200)
  assert.equal((await importFrom(created.body.seq)).status, 409)
  assert.equal((await importFrom(added.body.seq)).status, 200)
})
