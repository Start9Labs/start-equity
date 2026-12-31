import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, describe, test } from 'node:test'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import type { RepurchaseTerms } from '@start-equity/engine/repurchase'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const PASSWORD = 'correct horse battery'

const db = openDatabase(':memory:')
setUser(db, 'admin', PASSWORD, 'admin')
setUser(db, 'viewer', PASSWORD, 'viewer')
const app = createApp(db).listen(0)
after(() => app.close())

const call = (method: string, path: string, body?: unknown, cookie = '') =>
  fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}/_api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const signIn = async (username: string) =>
  (await call('POST', '/session', { username, password: PASSWORD })).headers
    .get('set-cookie')!
    .split(';')[0]!

const terms: RepurchaseTerms = {
  unvested: { price: 'COST', period: 90, period_type: 'DAYS' },
  vested: { price: 'FMV', period: 6, period_type: 'MONTHS' },
}

describe('repurchase terms', () => {
  test('an admin sets a plan’s terms and a certificate’s own; a viewer reads them', async () => {
    const admin = await signIn('admin')
    const viewer = await signIn('viewer')
    const empty = await call('GET', '/package', undefined, viewer)
    assert.deepEqual((await empty.json()).repurchaseTerms, {
      plans: {},
      securities: {},
    })
    const imported = await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported' },
      admin,
    )
    const { seq } = (await imported.json()) as { seq: number }
    const put = (path: string, body: object, cookie = admin) =>
      call(
        'PUT',
        `/repurchase-terms/${path}`,
        { basedOn: seq, ...body },
        cookie,
      )

    assert.equal((await put('plan/plan-2023', { terms }, viewer)).status, 403)
    assert.equal((await put('pool/plan-2023', { terms })).status, 404)
    assert.equal((await put('plan/no-plan', { terms })).status, 404)
    assert.equal((await put('security/sec-opt-1', { terms })).status, 404)
    const invalid = await put('plan/plan-2023', {
      terms: { ...terms, vested: { ...terms.vested, price: 'FORFEIT' } },
    })
    assert.equal(invalid.status, 400)
    assert.deepEqual(await invalid.json(), {
      error: 'Invalid price for vested shares',
    })
    assert.equal(
      (await put('plan/plan-2023', { terms, basedOn: seq - 1 })).status,
      409,
    )

    assert.equal((await put('plan/plan-2023', { terms })).status, 200)
    const forfeit: RepurchaseTerms = {
      unvested: { price: 'FORFEIT', period: 0, period_type: 'DAYS' },
      vested: null,
    }
    assert.equal(
      (await put('security/sec-cs-3', { terms: forfeit })).status,
      200,
    )
    const read = await call('GET', '/package', undefined, viewer)
    assert.deepEqual((await read.json()).repurchaseTerms, {
      plans: { 'plan-2023': terms },
      securities: { 'sec-cs-3': forfeit },
    })

    const cleared = await put('security/sec-cs-3', { terms: null })
    assert.equal(cleared.status, 200)
    assert.deepEqual(await cleared.json(), {
      plans: { 'plan-2023': terms },
      securities: {},
    })

    const { entries } = (await (
      await call('GET', '/activity', undefined, admin)
    ).json()) as { entries: { action: string; label: string; note: string }[] }
    assert.deepEqual(
      entries
        .filter(e => e.action === 'repurchase_terms.changed')
        .map(e => [e.label, e.note]),
      [
        ['CS-3', 'Inherits repurchase terms'],
        ['CS-3', 'Unvested forfeited; vested: no right'],
        [
          '2023 Equity Incentive Plan',
          'Unvested at cost, within 90 days; vested at fair market value, within 6 months',
        ],
      ],
    )
  })

  test('a replaced cap table starts without terms', async () => {
    const admin = await signIn('admin')
    const prior = await call('GET', '/package', undefined, admin)
    const { seq: basedOn } = await prior.json()
    const replaced = await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported again', basedOn },
      admin,
    )
    assert.equal(replaced.status, 200)
    const read = await call('GET', '/package', undefined, admin)
    assert.deepEqual((await read.json()).repurchaseTerms, {
      plans: {},
      securities: {},
    })
  })
})
