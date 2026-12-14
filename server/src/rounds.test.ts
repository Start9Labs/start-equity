import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import { dec, isIssuance, type Package } from '@start-equity/engine'
import { closingDraft } from '@start-equity/engine/closing'
import { emptyRoundModel, type RoundModel } from '@start-equity/engine/round'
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

/** The reference company before its Series Seed, with both SAFEs outstanding. */
const beforeSeed: Package = (() => {
  const issued = new Set(
    referenceCompany.transactions
      .filter(tx => isIssuance(tx) && tx.date < '2024-06-01')
      .map(tx => (tx as { security_id: string }).security_id),
  )
  return {
    ...referenceCompany,
    financings: [],
    stockClasses: referenceCompany.stockClasses.filter(
      c => c.class_type === 'COMMON',
    ),
    transactions: referenceCompany.transactions.filter(
      tx =>
        tx.date < '2024-06-01' &&
        (!('security_id' in tx) || issued.has(tx.security_id)),
    ),
  }
})()

const seedModel: RoundModel = {
  date: '2024-06-01',
  currency: 'USD',
  preMoneyValuation: '10000000',
  newMoney: '1500000',
  investors: [{ name: 'New Angel LLC', amount: '1500000' }],
  pool: { planId: 'plan-2023', target: '15', promised: '' },
  convertiblesIn: 'PRE_MONEY',
  convertibles: [],
}

describe('closing a pro forma', () => {
  test('records the round once, at the observed version, and takes later closings', async () => {
    const admin = await signIn('admin')
    const imported = await call(
      'PUT',
      '/package',
      { package: beforeSeed, note: 'Imported' },
      admin,
    )
    assert.equal(imported.status, 200)
    const basedOn = ((await imported.json()) as { seq: number }).seq
    const created = await call(
      'POST',
      '/rounds',
      { name: 'Series Seed', model: seedModel, basedOn },
      admin,
    )
    const { id, revision } = (await created.json()) as {
      id: number
      revision: number
    }
    const closing = closingDraft(beforeSeed, seedModel, 'Series Seed')
    const roundClass = closing.classes[0]!
    roundClass.authorized = dec(roundClass.authorized).plus(1000).toFixed()
    const close = (body: object) =>
      call('POST', `/rounds/${id}/close`, body, admin)
    const hypothetical = await call(
      'POST',
      '/rounds',
      {
        basedOn,
        name: 'With a hypothetical bridge',
        model: {
          ...seedModel,
          convertibles: [
            {
              name: 'Bridge',
              amount: '1',
              terms: 'POST_MONEY_SAFE',
              include: true,
            },
          ],
        },
      },
      admin,
    )
    assert.equal(hypothetical.status, 201)
    const unclosed = (await hypothetical.json()) as {
      id: number
      revision: number
    }
    const refused = await call(
      'POST',
      `/rounds/${unclosed.id}/close`,
      { basedOn, revision: unclosed.revision, closing },
      admin,
    )
    assert.equal(refused.status, 422)
    assert.match(
      ((await refused.json()) as { error: string }).error,
      /only recorded ones convert/,
    )

    assert.equal(
      (await close({ basedOn: basedOn - 1, revision, closing })).status,
      409,
    )
    assert.equal(
      (
        await close({
          basedOn,
          revision,
          closing: { ...closing, financingName: ' ' },
        })
      ).status,
      422,
    )
    assert.equal((await close({ basedOn, revision: 9, closing })).status, 409)
    const wrongSources = await close({
      basedOn,
      revision,
      closing: {
        ...closing,
        issues: closing.issues.filter(issue => !issue.securityId),
      },
    })
    assert.equal(wrongSources.status, 422)
    assert.match(
      ((await wrongSources.json()) as { error: string }).error,
      /must keep the pro forma/,
    )
    const closed = await close({ basedOn, revision, closing })
    assert.equal(closed.status, 200)
    const { seq, package: pkg } = (await closed.json()) as {
      seq: number
      package: Package
    }
    assert.equal(pkg.financings.length, 1)
    assert.equal(
      (await close({ basedOn: seq, revision: revision + 1, closing })).status,
      409,
    )
    const listed = (await (
      await call('GET', `/rounds?basedOn=${seq}`, undefined, admin)
    ).json()) as {
      id: number
      closedSeq: number | null
      financingId: string | null
    }[]
    const written = listed.find(round => round.id === id)!
    assert.equal(written.closedSeq, seq)
    assert.equal(written.financingId, pkg.financings[0]!.id)
    assert.equal(
      listed.find(round => round.id === unclosed.id)!.closedSeq,
      null,
    )
    assert.equal(
      (
        await call(
          'PUT',
          `/rounds/${id}`,
          {
            name: 'Changed',
            model: seedModel,
            revision: revision + 1,
            basedOn: seq,
          },
          admin,
        )
      ).status,
      409,
    )

    const round = pkg.stockClasses.find(c => c.default_id_prefix === 'PS-')!
    const later = await call(
      'POST',
      `/financings/${pkg.financings[0]!.id}/closings`,
      {
        basedOn: seq,
        closing: {
          date: '2024-07-01',
          issues: [
            {
              name: 'Late Fund LP',
              stakeholderType: 'INSTITUTION',
              classKey: round.id,
              shares: '1000',
              price: round.price_per_share!.amount,
              customId: 'PS-9',
            },
          ],
        },
      },
      admin,
    )
    assert.equal(later.status, 200)
    const activity = (await (
      await call('GET', '/activity', undefined, admin)
    ).json()) as { entries: { action: string }[] }
    for (const action of ['round.closed', 'object.added']) {
      assert.ok(
        activity.entries.some(e => e.action === action),
        action,
      )
    }
  })
})
