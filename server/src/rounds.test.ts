import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import { emptyRoundModel } from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const db = openDatabase(':memory:')
setUser(db, 'admin', 'correct horse battery', 'admin')
setUser(db, 'viewer', 'correct horse battery', 'viewer')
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
  auth: { cookie: string } = { cookie: '' },
) =>
  fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...auth },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

const signIn = async (username: string) => {
  const res = await call('POST', '/session', {
    username,
    password: 'correct horse battery',
  })
  assert.equal(res.status, 200)
  return { cookie: res.headers.get('set-cookie')!.split(';')[0]! }
}

const replace = async (admin: { cookie: string }) => {
  const response = await call(
    'PUT',
    '/package',
    { package: referenceCompany, note: 'Imported' },
    admin,
  )
  assert.equal(response.status, 200)
  return ((await response.json()) as { seq: number }).seq
}

const model = { ...emptyRoundModel('USD', '2026-01-01'), newMoney: '1000000' }

describe('pro forma models', () => {
  test('admins save, revise and delete them; others cannot see them', async () => {
    const admin = await signIn('admin')
    const viewer = await signIn('viewer')
    assert.equal(
      (await call('POST', '/rounds', { name: 'Seed', model }, admin)).status,
      409,
    )
    const basedOn = await replace(admin)

    const edit = { name: 'Seed', model, basedOn }
    const created = await call('POST', '/rounds', edit, admin)
    assert.equal(created.status, 201)
    const { id, revision } = (await created.json()) as {
      id: number
      revision: number
    }
    assert.equal(
      (await call('POST', '/rounds', { name: ' ', model }, admin)).status,
      400,
    )
    assert.equal(
      (
        await call(
          'POST',
          '/rounds',
          { name: 'Bad', model: { ...model, convertiblesIn: 'LATER' } },
          admin,
        )
      ).status,
      400,
    )
    const append = await call(
      'POST',
      '/transactions',
      {
        basedOn,
        note: 'Raised authorized common shares',
        transactions: [
          {
            id: 'tx-round-test-authorization',
            object_type: 'TX_STOCK_CLASS_AUTHORIZED_SHARES_ADJUSTMENT',
            date: '2025-03-01',
            stock_class_id: 'cls-common',
            new_shares_authorized: '100000000',
          },
        ],
      },
      admin,
    )
    assert.equal(append.status, 200)

    const list = `/rounds?basedOn=${basedOn}`
    assert.equal((await call('GET', list, undefined, viewer)).status, 403)

    const saved = await call(
      'PUT',
      `/rounds/${id}`,
      {
        ...edit,
        name: 'Series Seed',
        model: { ...model, newMoney: '2000000' },
        revision,
      },
      admin,
    )
    assert.deepEqual(await saved.json(), { revision: 2 })
    assert.equal(
      (
        await call(
          'PUT',
          `/rounds/${id}`,
          { ...edit, name: 'Stale', revision },
          admin,
        )
      ).status,
      409,
    )
    const [listed] = (await (
      await call('GET', list, undefined, admin)
    ).json()) as { name: string; current: boolean; model: typeof model }[]
    assert.equal(listed!.name, 'Series Seed')
    assert.equal(listed!.current, true)
    assert.equal(listed!.model.newMoney, '2000000')

    const replacement = await replace(admin)
    assert.equal((await call('POST', '/rounds', edit, admin)).status, 409)
    assert.equal((await call('GET', list, undefined, admin)).status, 409)
    const [replaced, ...others] = (await (
      await call('GET', `/rounds?basedOn=${replacement}`, undefined, admin)
    ).json()) as { current: boolean }[]
    assert.equal(replaced!.current, false)
    assert.deepEqual(others, [])
    assert.equal(
      (
        await call(
          'PUT',
          `/rounds/${id}`,
          { ...edit, basedOn: replacement, name: 'Later', revision: 2 },
          admin,
        )
      ).status,
      409,
    )

    assert.equal(
      (await call('DELETE', `/rounds/${id}`, { revision: 1 }, admin)).status,
      409,
    )
    assert.equal(
      (await call('DELETE', `/rounds/${id}`, { revision: 2 }, admin)).status,
      204,
    )
    const activity = (await (
      await call('GET', '/activity', undefined, admin)
    ).json()) as { entries: { action: string; label: string }[] }
    assert.ok(
      activity.entries.some(
        e => e.action === 'round.deleted' && e.label === 'Series Seed',
      ),
    )
  })
})
