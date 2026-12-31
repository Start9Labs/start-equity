import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import {
  acceptance,
  addDays,
  classAuthorization,
  emptyDraft,
  retraction,
  type DraftValue,
  type HolderEquity,
} from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const db = openDatabase(':memory:')
setUser(db, 'admin', 'correct horse battery', 'admin')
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

const signIn = async (username: string, password = 'correct horse battery') => {
  const res = await call('POST', '/session', { username, password })
  assert.equal(res.status, 200)
  return { cookie: res.headers.get('set-cookie')!.split(';')[0]! }
}

const latestSeq = async (auth: { cookie: string }) =>
  (await (await call('GET', '/package', undefined, auth)).json()).seq as number

const fields: DraftValue = {
  ...emptyDraft('stock', 'USD'),
  date: '2025-07-01',
  stakeholder_id: 'sh-dev',
  stock_class_id: 'cls-common',
  quantity: '1000',
  price: '0.35',
}

type SavedDraft = {
  id: string
  fields: DraftValue
  revision: number
  current: boolean
  problem: string | null
  updatedBy: string
}

const listDrafts = async (auth: { cookie: string }): Promise<SavedDraft[]> =>
  (await call('GET', '/drafts', undefined, auth)).json()

describe('security lifecycle', () => {
  test('incomplete drafts reopen unchanged and only the observed revision is issued', async () => {
    const admin = await signIn('admin')
    assert.equal(
      (
        await call(
          'PUT',
          '/package',
          { package: referenceCompany, note: 'Imported' },
          admin,
        )
      ).status,
      200,
    )
    const basedOn = await latestSeq(admin)
    const unfinished = { ...fields, quantity: '' }
    const save = (fields: DraftValue, revision: number | null) =>
      call('PUT', '/drafts/new', { basedOn, fields, revision }, admin)
    const issue = (fields: DraftValue, revision: number) =>
      call('POST', '/drafts/new/issue', { basedOn, fields, revision }, admin)

    assert.equal((await save(unfinished, null)).status, 204)
    const [incomplete] = await listDrafts(admin)
    assert.deepEqual(incomplete.fields, unfinished)
    assert.match(incomplete.problem ?? '', /Quantity must be a number/)
    assert.equal(incomplete.updatedBy, 'admin')
    assert.equal((await issue(unfinished, incomplete.revision)).status, 422)

    const invalidPrice = { ...fields, price: '0.12345678901' }
    assert.equal((await save(invalidPrice, incomplete.revision)).status, 204)
    const [invalid] = await listDrafts(admin)
    assert.match(invalid.problem ?? '', /Not valid OCF/)
    assert.equal((await issue(invalidPrice, invalid.revision)).status, 422)

    const started = {
      ...fields,
      vesting_terms_id: 'vt-4y-1y',
      vesting_start: '2025-05-01',
    }
    assert.equal((await save(started, invalid.revision)).status, 204)
    const [ready] = await listDrafts(admin)
    assert.equal(ready.problem, null)
    const { vesting_start: _, ...beforeUpgrade } = started
    for (const stale of [save, issue]) {
      const result = await stale(beforeUpgrade, ready.revision)
      assert.equal(result.status, 409)
      assert.match((await result.json()).error, /Reload this draft/)
    }
    assert.equal((await issue(started, incomplete.revision)).status, 409)
    assert.equal((await save(unfinished, incomplete.revision)).status, 409)
    assert.equal(
      (
        await call(
          'DELETE',
          '/drafts/new',
          { revision: incomplete.revision },
          admin,
        )
      ).status,
      409,
    )
    assert.deepEqual((await listDrafts(admin))[0].fields, started)
    assert.equal(await latestSeq(admin), basedOn)

    const issued = await issue(started, ready.revision)
    assert.equal(issued.status, 200)
    const {
      seq,
      transactions: [issuance, start],
    } = await issued.json()
    assert.equal(start.object_type, 'TX_VESTING_START')
    assert.equal(start.date, '2025-05-01')
    assert.equal(seq, basedOn + 1)
    assert.equal(issuance.custom_id, 'CS-8')
    assert.deepEqual(await listDrafts(admin), [])
    assert.equal((await save(unfinished, ready.revision)).status, 409)
    const { entries } = await (
      await call('GET', '/activity', undefined, admin)
    ).json()
    assert.deepEqual(
      entries
        .filter((entry: { packageSeq: number }) => entry.packageSeq === seq)
        .map(({ action, subject }: { action: string; subject: string }) => [
          action,
          subject,
        ]),
      [
        ['security.vesting', 'new'],
        ['security.issued', 'new'],
      ],
    )

    assert.equal(
      (
        await call(
          'POST',
          '/transactions',
          {
            basedOn,
            transactions: [
              acceptance({ id: 'new', kind: 'stock' }, 'a', '2025-07-02'),
            ],
            note: 'late',
          },
          admin,
        )
      ).status,
      409,
    )
  })

  test('R-NOTE-3: a form without note fields cannot replace or issue the reviewed note draft', async () => {
    const admin = await signIn('admin')
    const basedOn = await latestSeq(admin)
    const draft: DraftValue = {
      ...emptyDraft('convertible', 'USD'),
      convertible_type: 'NOTE',
      stakeholder_id: 'sh-dev',
      date: '2025-07-01',
      price: '100000',
      interest_rate: '8',
      maturity_date: '2028-07-01',
    }
    const save = (fields: DraftValue, revision: number | null) =>
      call('PUT', '/drafts/note', { basedOn, fields, revision }, admin)
    const issue = (fields: DraftValue, revision: number) =>
      call('POST', '/drafts/note/issue', { basedOn, fields, revision }, admin)
    assert.equal((await save(draft, null)).status, 204)
    const [saved] = await listDrafts(admin)
    assert.equal(saved.problem, null)
    const {
      convertible_type,
      interest_rate: _,
      day_count: __,
      maturity_date: ___,
      ...legacy
    } = draft
    for (const fields of [legacy, { ...legacy, convertible_type }]) {
      for (const submit of [save, issue]) {
        const result = await submit(fields, saved.revision)
        assert.equal(result.status, 409)
        assert.match((await result.json()).error, /Reload this draft/)
      }
    }
    assert.deepEqual((await listDrafts(admin))[0], saved)
    assert.equal(await latestSeq(admin), basedOn)
    const issued = await issue(draft, saved.revision)
    assert.equal(issued.status, 200)
    assert.equal((await issued.json()).transactions[0].convertible_type, 'NOTE')
  })

  test('an append the engine cannot fold is refused, and nothing is saved', async () => {
    const admin = await signIn('admin')
    const basedOn = await latestSeq(admin)
    const accepted = acceptance(
      { id: 'new', kind: 'stock' },
      'acc',
      '2025-07-02',
    )
    assert.equal(
      (
        await call(
          'POST',
          '/transactions',
          { basedOn, transactions: [accepted], note: 'Accepted on paper' },
          admin,
        )
      ).status,
      200,
    )
    const res = await call(
      'POST',
      '/transactions',
      {
        basedOn: basedOn + 1,
        transactions: [
          retraction(
            { id: 'new', kind: 'stock' },
            'ret',
            '2025-07-03',
            'Wrong holder',
          ),
        ],
        note: 'Retract',
      },
      admin,
    )
    assert.equal(res.status, 422)
    assert.match((await res.json()).error, /can only be cancelled/)
    assert.equal(await latestSeq(admin), basedOn + 1)
  })

  test('a holder accepts their own securities as of today, and appends keep their access', async () => {
    const admin = await signIn('admin')
    const created = await (
      await call(
        'POST',
        '/users',
        {
          email: 'eve@example.com',
          role: 'holder',
          stakeholderId: 'sh-eve',
          packageSeq: await latestSeq(admin),
        },
        admin,
      )
    ).json()
    await call(
      'POST',
      `/invitations/${created.inviteUrl.split('/invite/')[1]}`,
      {
        password: 'a long holder password',
      },
    )
    const eve = await signIn('eve@example.com', 'a long holder password')
    const today = new Date().toISOString().slice(0, 10)
    assert.equal(
      (
        await call(
          'POST',
          '/transactions',
          {
            basedOn: await latestSeq(admin),
            note: 'Scheduled cancellation',
            transactions: [
              {
                id: 'cancel-tomorrow',
                object_type: 'TX_STOCK_CANCELLATION',
                date: addDays(today, 2),
                security_id: 'sec-cs-7',
                quantity: '34000',
                reason_text: 'Scheduled cancellation',
              },
            ],
          },
          admin,
        )
      ).status,
      200,
    )
    const view = async () =>
      (await (
        await call('GET', '/my-equity?asOf=2026-01-01', undefined, eve)
      ).json()) as (HolderEquity & { seq: number }) | null
    const accept = async (securityId: string) =>
      call(
        'POST',
        '/my-equity/acceptances',
        { securityId, basedOn: (await view())?.seq ?? 0 },
        eve,
      )

    assert.equal(
      (await view())?.securities.find(s => s.id === 'sec-cs-7')?.accepted,
      null,
    )
    assert.equal((await accept('sec-cs-1')).status, 404)
    assert.equal((await accept('sec-opt-2')).status, 404)
    assert.equal((await accept('sec-cs-7')).status, 200)
    assert.equal((await accept('sec-cs-7')).status, 409)
    const after = (await (
      await call('GET', `/my-equity?asOf=${today}`, undefined, eve)
    ).json()) as HolderEquity
    assert.equal(
      after.securities.find(s => s.id === 'sec-cs-7')?.accepted,
      today,
    )

    const users = async () =>
      (await (await call('GET', '/users', undefined, admin)).json()) as {
        username: string
        current: boolean
      }[]
    assert.equal(
      (await users()).find(u => u.username === 'eve@example.com')?.current,
      true,
    )
    const oldVersion = await latestSeq(admin)
    assert.equal(
      (
        await call(
          'PUT',
          '/drafts/old',
          {
            fields,
            revision: null,
            basedOn: oldVersion,
          },
          admin,
        )
      ).status,
      204,
    )

    assert.equal(
      (
        await call(
          'PUT',
          '/package',
          {
            package: referenceCompany,
            note: 'Imported again',
            basedOn: oldVersion,
          },
          admin,
        )
      ).status,
      200,
    )
    assert.equal(await view(), null)
    assert.equal((await accept('sec-cs-7')).status, 403)
    assert.equal(
      (await users()).find(u => u.username === 'eve@example.com')?.current,
      false,
    )
    const [old] = await listDrafts(admin)
    assert.equal(old.current, false)
    assert.match(old.problem ?? '', /previous cap table/)
    const basedOn = await latestSeq(admin)
    assert.equal(
      (
        await call(
          'POST',
          '/drafts/old/issue',
          {
            fields,
            revision: old.revision,
            basedOn,
          },
          admin,
        )
      ).status,
      409,
    )
    assert.equal(await latestSeq(admin), basedOn)
    assert.equal(
      (await call('DELETE', '/drafts/old', { revision: old.revision }, admin))
        .status,
      204,
    )
    assert.deepEqual(await listDrafts(admin), [])
  })

  test('draft readiness and issuance both respect an earlier authorized-share adjustment', async () => {
    const admin = await signIn('admin')
    const imported = await call(
      'PUT',
      '/package',
      {
        package: referenceCompany,
        note: 'Imported',
        basedOn: await latestSeq(admin),
      },
      admin,
    )
    assert.equal(imported.status, 200)
    const authorization = classAuthorization(
      referenceCompany,
      'cls-seed',
      {
        date: '2025-07-01',
        shares: '1500000',
        boardApproval: '',
        stockholderApproval: '',
      },
      () => 'seed-authorization',
    )
    const saved = await call(
      'POST',
      '/transactions',
      {
        basedOn: await latestSeq(admin),
        transactions: [authorization],
        note: 'Set the Seed limit',
      },
      admin,
    )
    assert.equal(saved.status, 200)
    const { seq: basedOn } = await saved.json()
    const draft = { ...fields, date: '2025-07-02', stock_class_id: 'cls-seed' }
    const edited = await call(
      'PUT',
      '/drafts/over-limit',
      { fields: draft, basedOn, revision: null },
      admin,
    )
    assert.equal(edited.status, 204)
    const [pending] = await listDrafts(admin)
    assert.match(pending.problem ?? '', /1501000 are outstanding on 2025-07-02/)
    const issued = await call(
      'POST',
      '/drafts/over-limit/issue',
      { basedOn, fields: draft, revision: pending.revision },
      admin,
    )
    assert.equal(issued.status, 422)
    assert.equal(await latestSeq(admin), basedOn)
  })

  test('R-ISO-11: an ISO draft below fair market value is refused on issue', async () => {
    const admin = await signIn('admin')
    const imported = await call(
      'PUT',
      '/package',
      {
        package: referenceCompany,
        note: 'Imported',
        basedOn: await latestSeq(admin),
      },
      admin,
    )
    assert.equal(imported.status, 200)
    const basedOn = await latestSeq(admin)
    const draft: DraftValue = {
      ...emptyDraft('equity_compensation', 'USD'),
      date: '2025-07-01',
      stakeholder_id: 'sh-dev',
      stock_plan_id: 'plan-2023',
      compensation_type: 'OPTION_ISO',
      quantity: '1000',
      price: '0.30',
      expiration_date: '2035-06-30',
    }
    const edited = await call(
      'PUT',
      '/drafts/iso-below',
      { fields: draft, basedOn, revision: null },
      admin,
    )
    assert.equal(edited.status, 204)
    const pending = (await listDrafts(admin)).find(d => d.id === 'iso-below')!
    assert.match(
      pending.problem ?? '',
      /Exercise price must be at least \$0\.35, the fair market value on 2025-07-01/,
    )
    const issued = await call(
      'POST',
      '/drafts/iso-below/issue',
      { basedOn, fields: draft, revision: pending.revision },
      admin,
    )
    assert.equal(issued.status, 422)
    assert.equal(await latestSeq(admin), basedOn)
  })
})
