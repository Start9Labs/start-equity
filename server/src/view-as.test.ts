import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const PASSWORD = 'correct horse battery'
const db = openDatabase(':memory:')
const app = createApp(db).listen(0)
after(() => app.close())

const call = (
  method: string,
  path: string,
  cookie: string,
  { body, viewAs }: { body?: unknown; viewAs?: string } = {},
) => {
  const url = new URL(
    `/_api${path}`,
    `http://127.0.0.1:${(app.address() as AddressInfo).port}`,
  )
  if (viewAs !== undefined) url.searchParams.set('viewAs', viewAs)
  return fetch(url, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}
const signIn = async (username: string) =>
  (
    await call('POST', '/session', '', {
      body: { username, password: PASSWORD },
    })
  ).headers
    .get('set-cookie')!
    .split(';')[0]!

let admin = ''
let holder = ''
let viewer = ''
let lineage: number
const preview = (stakeholderId: string) => ({
  viewAs: `${lineage}:${stakeholderId}`,
})

before(async () => {
  setUser(db, 'admin', PASSWORD, 'admin')
  setUser(db, 'viewer', PASSWORD, 'viewer')
  admin = await signIn('admin')
  viewer = await signIn('viewer')
  const saved = await call('PUT', '/package', admin, {
    body: { package: referenceCompany, note: 'x' },
  })
  assert.equal(saved.status, 200)
  lineage = ((await saved.json()) as { seq: number }).seq
  db.prepare(
    `INSERT INTO user (username, role, password_hash, stakeholder_id, stakeholder_lineage)
     SELECT 'dev', 'holder', password_hash, 'sh-dev', ? FROM user WHERE username = 'admin'`,
  ).run(lineage)
  holder = await signIn('dev')
})

test('the preview applies the holder’s equity permissions', async () => {
  for (const path of [
    '/my-equity?asOf=2026-01-01',
    '/my-equity/exercises',
    `/my-equity/amendments?basedOn=${lineage}`,
    '/package',
    '/users',
    '/activity',
    '/drafts',
    '/exercises',
    '/signing',
    '/stakeholders/sh-dev/iso?asOf=2026-01-01',
    '/stakeholders/sh-ira/iso?asOf=2026-01-01',
    '/securities/sec-opt-1/changes',
    '/securities/sec-cs-1/changes',
  ]) {
    const theirs = await call('GET', path, holder)
    const viewed = await call('GET', path, admin, preview('sh-dev'))
    assert.equal(viewed.status, theirs.status, path)
    assert.equal(await viewed.text(), await theirs.text(), path)
  }
  const session = await (
    await call('GET', '/session', admin, preview('sh-dev'))
  ).json()
  assert.equal(session.role, 'holder')
  assert.equal(session.stakeholderId, 'sh-dev')
  assert.equal(session.viewing, true)
})

test('a stakeholder without an account can be viewed, and one that is gone has nothing', async () => {
  const view = async (id: string) =>
    (await call('GET', '/my-equity?asOf=2026-01-01', admin, preview(id))).json()
  assert.equal((await view('sh-ira')).stakeholder.id, 'sh-ira')
  assert.equal(await view('sh-é'), null)
  assert.equal(
    (await call('GET', '/session', admin, { viewAs: 'sh-dev' })).status,
    400,
  )
})

test('nothing can be changed while viewing', async () => {
  for (const [method, path] of [
    ['POST', '/my-equity/acceptances'],
    ['POST', '/my-equity/exercises'],
    ['PUT', '/package'],
    ['DELETE', '/session'],
  ] as const) {
    const refused = await call(method, path, admin, {
      ...preview('sh-dev'),
      body: {},
    })
    assert.equal(refused.status, 403, path)
    assert.match((await refused.json()).error, /viewing as a holder/)
  }
  assert.equal((await call('GET', '/users', admin)).status, 200)
})

test('the preview is not an account', async () => {
  assert.equal(
    (await call('GET', '/account', admin, preview('sh-dev'))).status,
    403,
  )
  assert.equal((await call('GET', '/account', admin)).status, 200)
})

test('only an admin can view as someone else', async () => {
  for (const [cookie, role] of [
    [holder, 'holder'],
    [viewer, 'viewer'],
  ] as const) {
    const session = await (
      await call('GET', '/session', cookie, preview('sh-ira'))
    ).json()
    assert.equal(session.role, role)
    assert.notEqual(session.stakeholderId, 'sh-ira')
    assert.equal(session.viewing, undefined)
  }
})
