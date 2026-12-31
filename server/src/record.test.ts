import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import {
  cancellation,
  classSplit,
  emptyDraft,
  exercise,
  snapshot,
  transferStock,
  windowsValue,
  type Package,
} from '@start-equity/engine'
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
  body: unknown,
  auth: { cookie: string },
) =>
  fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...auth },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

const signIn = async (username: string) => {
  const res = await call(
    'POST',
    '/session',
    { username, password: 'correct horse battery' },
    { cookie: '' },
  )
  assert.equal(res.status, 200)
  return { cookie: res.headers.get('set-cookie')!.split(';')[0]! }
}

const latest = async (auth: { cookie: string }) =>
  (await (await call('GET', '/package', undefined, auth)).json()) as {
    seq: number
    package: Package
  }

describe('recording against a security', () => {
  test('a cancellation is logged, and reversing it restores the security', async () => {
    const admin = await signIn('admin')
    await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported' },
      admin,
    )
    const { seq: basedOn } = await latest(admin)
    let n = 0
    const added = cancellation(
      referenceCompany,
      'sec-opt-1',
      {
        date: '2025-07-01',
        quantity: '60000',
        reason: 'Unvested at termination',
        returnToPool: true,
      },
      () => `tx-new-${++n}`,
    )
    const cancelled = await call(
      'POST',
      '/transactions',
      { basedOn, transactions: added, note: 'Cancelled OPT-1' },
      admin,
    )
    assert.equal(cancelled.status, 200)
    const { seq } = await cancelled.json()

    const reverse = (body: object, auth = admin) =>
      call('POST', '/reversals', body, auth)
    assert.equal(
      (
        await reverse({
          basedOn,
          transactionId: 'tx-new-1',
          reason: 'Entered by mistake',
        })
      ).status,
      409,
    )
    assert.equal(
      (await reverse({ basedOn: seq, transactionId: 'tx-new-1', reason: ' ' }))
        .status,
      400,
    )
    assert.equal(
      (
        await reverse(
          { basedOn: seq, transactionId: 'tx-new-1', reason: 'Mistake' },
          await signIn('viewer'),
        )
      ).status,
      403,
    )
    const notReversible = await reverse({
      basedOn: seq,
      transactionId: 'tx-sec-cs-1-transfer',
      reason: 'Mistake',
    })
    assert.equal(notReversible.status, 422)

    const reversed = await reverse({
      basedOn: seq,
      transactionId: 'tx-new-1',
      reason: 'Entered by mistake',
    })
    assert.equal(reversed.status, 200)
    const now = await latest(admin)
    assert.deepEqual(now.package.transactions, referenceCompany.transactions)
    assert.equal(
      snapshot(now.package, '2026-01-01')
        .securities.get('sec-opt-1')!
        .outstanding.toFixed(),
      '120000',
    )

    const { entries } = await (
      await call('GET', '/activity', undefined, admin)
    ).json()
    assert.deepEqual(
      entries
        .slice(0, 3)
        .map((e: { action: string; note: string }) => [e.action, e.note]),
      [
        [
          'security.reversed',
          'Reversed the cancellation of OPT-1 on 2025-07-01: Entered by mistake',
        ],
        ['security.returned_to_pool', 'Returned to the pool'],
        ['security.cancelled', 'Unvested at termination'],
      ],
    )
    const changes = await (
      await call('GET', '/securities/sec-opt-1/changes', undefined, admin)
    ).json()
    assert.deepEqual(
      changes.map((e: { action: string }) => e.action),
      ['security.reversed'],
    )
  })

  test('an early exercise appended directly leaves its unvested shares on the stock', async () => {
    const admin = await signIn('admin')
    const pkg: Package = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.map(tx =>
        tx.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE' &&
        tx.security_id === 'sec-opt-1'
          ? { ...tx, early_exercisable: true }
          : tx,
      ),
    }
    assert.equal(
      (await call('PUT', '/package', { package: pkg, note: 'Imported' }, admin))
        .status,
      200,
    )
    const { seq: basedOn } = await latest(admin)
    let n = 0
    const { transactions } = exercise(
      pkg,
      'sec-opt-1',
      {
        date: '2025-07-01',
        quantity: '70000',
        customId: 'CS-EARLY',
        consideration: '',
      },
      () => `early-${++n}`,
    )
    const append = (entries: unknown[]) =>
      call(
        'POST',
        '/transactions',
        { basedOn, transactions: entries, note: 'Exercised' },
        admin,
      )
    assert.equal((await append(transactions)).status, 200)
    const stock = transactions.find(
      tx => tx.object_type === 'TX_STOCK_ISSUANCE',
    )
    const id = stock && 'security_id' in stock ? stock.security_id : ''
    const saved = (await latest(admin)).package
    assert.equal(
      snapshot(saved, '2025-09-15').securities.get(id)!.unvested.toFixed(),
      '5000',
    )
  })

  test('the append endpoint rejects a start that invalidates a saved transfer', async () => {
    const admin = await signIn('admin')
    const pkg: Package = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.filter(
        tx => tx.id !== 'tx-sec-cs-2-vesting-start',
      ),
    }
    const imported = await call(
      'PUT',
      '/package',
      { package: pkg, note: 'Imported' },
      admin,
    )
    assert.equal(imported.status, 200)
    let n = 0
    const transactions = transferStock(
      pkg,
      'sec-cs-2',
      {
        date: '2024-01-31',
        quantity: '1000000',
        stakeholderId: 'sh-ira',
        price: '1.00',
        customId: 'CS-8',
        consideration: '',
      },
      () => `transfer-${++n}`,
    )
    const append = (basedOn: number, transactions: unknown[]) =>
      call(
        'POST',
        '/transactions',
        { basedOn, transactions, note: 'Recorded' },
        admin,
      )
    const saved = await append((await latest(admin)).seq, transactions)
    assert.equal(saved.status, 200)
    const { seq } = await saved.json()
    const start = await append(seq, [
      {
        id: 'late-start',
        object_type: 'TX_VESTING_START',
        security_id: 'sec-cs-2',
        vesting_condition_id: 'start',
        date: '2023-07-15',
      },
    ])
    assert.equal(start.status, 422)
    assert.match(
      (await start.json()).error,
      /Stock transactions exceed vested shares/,
    )
    assert.equal((await latest(admin)).seq, seq)
  })

  test('a repurchase reversal is logged against the original, even when the balance is listed first', async () => {
    const admin = await signIn('admin')
    const balanceId = 'tx-sec-cs-6'
    const pkg = {
      ...referenceCompany,
      transactions: [
        ...referenceCompany.transactions.filter(tx => tx.id === balanceId),
        ...referenceCompany.transactions.filter(tx => tx.id !== balanceId),
      ],
    }
    const imported = await call(
      'PUT',
      '/package',
      { package: pkg, note: 'Imported' },
      admin,
    )
    assert.equal(imported.status, 200)
    const { seq: basedOn } = await latest(admin)
    const reversed = await call(
      'POST',
      '/reversals',
      {
        basedOn,
        transactionId: 'tx-sec-cs-3-repurchase',
        reason: 'Wrong certificate',
      },
      admin,
    )
    assert.equal(reversed.status, 200)
    const changes = await (
      await call('GET', '/securities/sec-cs-3/changes', undefined, admin)
    ).json()
    assert.deepEqual(
      changes.map((entry: { action: string; note: string }) => [
        entry.action,
        entry.note,
      ]),
      [
        [
          'security.reversed',
          'Reversed the repurchase of CS-3 on 2025-02-28: Wrong certificate',
        ],
      ],
    )
  })

  test('a class event is logged under the class even if a plan uses the same ID', async () => {
    const admin = await signIn('admin')
    const pkg: Package = {
      ...referenceCompany,
      stockPlans: [
        ...referenceCompany.stockPlans,
        {
          ...referenceCompany.stockPlans[0]!,
          id: 'cls-common',
          plan_name: 'Other plan',
        },
      ],
    }
    const imported = await call(
      'PUT',
      '/package',
      { package: pkg, note: 'Imported' },
      admin,
    )
    assert.equal(imported.status, 200)
    const { seq: basedOn } = await latest(admin)
    const split = classSplit(
      pkg,
      'cls-common',
      { date: '2026-01-01', numerator: '2', denominator: '1' },
      () => 'tx-split',
    )
    const res = await call(
      'POST',
      '/transactions',
      { basedOn, transactions: [split], note: 'Split Common Stock 2 for 1' },
      admin,
    )
    assert.equal(res.status, 200)
    const { entries } = await (
      await call('GET', '/activity', undefined, admin)
    ).json()
    assert.deepEqual(
      [entries[0].action, entries[0].subject, entries[0].label],
      ['stock_class.split', 'cls-common', 'Common Stock'],
    )
  })

  test('an admin deletes a vesting schedule nothing uses', async () => {
    const admin = await signIn('admin')
    const { seq } = await latest(admin)
    const schedule = JSON.stringify([
      { portion: 'rest', length: 12, unit: 'MONTHS', installments: 12 },
    ])
    const added = await call(
      'PUT',
      '/objects/vestingTerms/vt-spare',
      { basedOn: seq, values: { name: 'Spare', schedule } },
      admin,
    )
    const addedSeq = (await added.json()).seq as number
    const remove = (id: string, basedOn: number, cookie = admin) =>
      call('DELETE', `/vesting-terms/${id}`, { basedOn }, cookie)
    assert.equal((await remove('vt-4y-1y', addedSeq)).status, 422)
    const fields = {
      ...emptyDraft('equity_compensation', 'USD'),
      vesting_terms_id: 'vt-spare',
    }
    const drafted = await call(
      'PUT',
      '/drafts/d-spare',
      { basedOn: addedSeq, fields, revision: null },
      admin,
    )
    assert.equal(drafted.status, 204)
    const blocked = await remove('vt-spare', addedSeq)
    assert.equal(blocked.status, 422)
    assert.match((await blocked.json()).error, /A draft uses this schedule/)
    assert.equal((await remove('vt-spare', addedSeq - 1)).status, 409)
    assert.equal(
      (await remove('vt-spare', addedSeq, await signIn('viewer'))).status,
      403,
    )
    const replaced = await call(
      'PUT',
      '/package',
      { package: (await latest(admin)).package, note: 'Reimported' },
      admin,
    )
    assert.equal(replaced.status, 200)
    const { seq: replacedSeq } = (await replaced.json()) as { seq: number }
    const drafts = (await (
      await call('GET', '/drafts', undefined, admin)
    ).json()) as { id: string; current: boolean }[]
    assert.equal(drafts.find(d => d.id === 'd-spare')?.current, false)
    assert.equal((await remove('vt-spare', replacedSeq)).status, 200)
    const now = await latest(admin)
    assert.equal(
      now.package.vestingTerms.some(t => t.id === 'vt-spare'),
      false,
    )
    const { entries } = await (
      await call('GET', '/activity', undefined, admin)
    ).json()
    assert.deepEqual(
      [entries[0].action, entries[0].label],
      ['object.removed', 'Spare'],
    )
  })

  test('an admin adds and edits a stakeholder at the observed version', async () => {
    const admin = await signIn('admin')
    const { seq } = await latest(admin)
    const save = (basedOn: number, values: object) =>
      call('PUT', '/objects/stakeholder/sh-new', { basedOn, values }, admin)
    const values = {
      legal_name: 'Noor Haddad',
      stakeholder_type: 'INDIVIDUAL',
      email: 'noor@example.com',
    }
    assert.equal((await save(seq - 1, values)).status, 409)
    assert.equal(
      (await save(seq, { ...values, stakeholder_type: 'ROBOT' })).status,
      422,
    )
    assert.equal(
      (
        await call(
          'PUT',
          '/objects/stakeholder/sh-new',
          { basedOn: seq, values },
          await signIn('viewer'),
        )
      ).status,
      403,
    )
    const added = await save(seq, values)
    assert.equal(added.status, 200)
    const edited = await save((await added.json()).seq, {
      legal_name: 'Noor Haddad-Kim',
    })
    assert.equal(edited.status, 200)
    const now = await latest(admin)
    assert.equal(
      now.package.stakeholders.find(s => s.id === 'sh-new')?.name.legal_name,
      'Noor Haddad-Kim',
    )
    const { entries } = await (
      await call('GET', '/activity', undefined, admin)
    ).json()
    assert.deepEqual(
      entries
        .slice(0, 2)
        .map((e: { action: string; label: string; changes: unknown[] }) => [
          e.action,
          e.label,
          e.changes.length,
        ]),
      [
        ['object.edited', 'Noor Haddad-Kim', 1],
        ['object.added', 'Noor Haddad', 3],
      ],
    )
  })

  test('a split cannot leave a fractional reserve before a same-day adjustment', async () => {
    const admin = await signIn('admin')
    const pkg: Package = {
      ...referenceCompany,
      stockPlans: [
        ...referenceCompany.stockPlans,
        {
          id: 'plan-seed',
          object_type: 'STOCK_PLAN',
          plan_name: 'Seed plan',
          board_approval_date: '2025-06-01',
          stock_class_ids: ['cls-seed'],
          initial_shares_reserved: '100000',
        },
      ],
    }
    const imported = await call(
      'PUT',
      '/package',
      { package: pkg, note: 'Imported' },
      admin,
    )
    assert.equal(imported.status, 200)
    const { seq: basedOn } = await latest(admin)
    const date = '2025-07-01'
    const result = await call(
      'POST',
      '/transactions',
      {
        basedOn,
        note: 'Recorded split and reserve adjustment',
        transactions: [
          {
            id: 'split',
            object_type: 'TX_STOCK_CLASS_SPLIT',
            date,
            stock_class_id: 'cls-seed',
            split_ratio: { numerator: '1', denominator: '3' },
          },
          {
            id: 'adjustment',
            object_type: 'TX_STOCK_PLAN_POOL_ADJUSTMENT',
            date,
            stock_plan_id: 'plan-seed',
            shares_reserved: '50000',
          },
        ],
      },
      admin,
    )
    assert.equal(result.status, 422)
    assert.match(
      (await result.json()).error,
      /fraction of a share on Seed plan/,
    )
    assert.equal((await latest(admin)).seq, basedOn)
  })

  test('R-ISO-12: the report does not assume eligibility after grant terms change', async () => {
    const admin = await signIn('admin')
    const granted = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.map(tx =>
        tx.id === 'tx-sec-opt-1'
          ? {
              ...tx,
              stakeholder_id: 'sh-ada',
              exercise_price: { amount: '0.40', currency: 'USD' },
              expiration_date: '2028-07-01',
            }
          : tx,
      ),
    }
    await call('PUT', '/package', { package: granted, note: 'Imported' }, admin)
    const report = async () => {
      const res = await call(
        'GET',
        '/stakeholders/sh-ada/iso?asOf=2026-06-30',
        undefined,
        admin,
      )
      assert.equal(res.status, 200)
      return res.json()
    }
    assert.deepEqual((await report()).ineligible, [])
    const amended = await call(
      'PUT',
      '/securities/sec-opt-1',
      {
        changes: { expiration_date: '2031-01-01' },
        basedOn: (await latest(admin)).seq,
        reason: 'amendment',
        effectiveDate: '2026-01-01',
      },
      admin,
    )
    assert.equal(amended.status, 200)
    const extended = await report()
    assert.deepEqual(extended.ineligible, [])
    assert.deepEqual(extended.grants, [])
    assert.match(
      extended.skipped[0].reason,
      /original terms changed by amendment/,
    )

    const { package: exported } = await latest(admin)
    await call(
      'PUT',
      '/package',
      { package: exported, note: 'Re-imported' },
      admin,
    )
    assert.match(
      (await report()).ineligible[0].reason,
      /exercisable after 2028-07-01, five years from 2023-07-01/,
      'a new cap table starts with no recorded amendments',
    )
  })

  test('R-ISO-12: editing consideration does not turn a below-market grant into an ISO', async () => {
    const admin = await signIn('admin')
    const pkg = {
      ...referenceCompany,
      transactions: referenceCompany.transactions.map(tx =>
        tx.id === 'tx-sec-opt-1'
          ? { ...tx, exercise_price: { amount: '0.05', currency: 'USD' } }
          : tx,
      ),
    }
    assert.equal(
      (await call('PUT', '/package', { package: pkg, note: 'Imported' }, admin))
        .status,
      200,
    )
    const report = async () => {
      const res = await call(
        'GET',
        '/stakeholders/sh-dev/iso?asOf=2026-06-30',
        undefined,
        admin,
      )
      assert.equal(res.status, 200)
      return res.json()
    }
    const before = await report()
    assert.match(before.ineligible[0].reason, /below the fair market value/)
    const amended = await call(
      'PUT',
      '/securities/sec-opt-1',
      {
        changes: { consideration_text: 'Services' },
        basedOn: (await latest(admin)).seq,
        reason: 'amendment',
        effectiveDate: '2026-01-01',
      },
      admin,
    )
    assert.equal(amended.status, 200)
    assert.deepEqual(await report(), before)
  })

  test('a termination cancels unvested awards and starts the window in one version', async () => {
    const admin = await signIn('admin')
    await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported' },
      admin,
    )
    const { seq: basedOn } = await latest(admin)
    const terminate = (body: object) =>
      call('POST', '/stakeholders/sh-dev/termination', body, admin)
    const report = (date: string) =>
      call('GET', `/stakeholders/sh-dev/iso?asOf=${date}`, undefined, admin)
    const input = {
      basedOn,
      date: '2025-07-01',
      type: 'VOLUNTARY_OTHER',
      relationship: 'EX_EMPLOYEE',
    }
    assert.equal((await terminate({ ...input, type: 'FIRED' })).status, 400)
    assert.equal(
      (await terminate({ ...input, date: '9999-01-01' })).status,
      422,
    )
    assert.equal(
      (await terminate({ ...input, basedOn: basedOn - 1 })).status,
      409,
    )
    const res = await terminate(input)
    assert.equal(res.status, 200)
    const now = await latest(admin)
    assert.equal(now.seq, basedOn + 1)
    assert.deepEqual(await res.json(), { seq: now.seq, package: now.package })
    assert.equal(
      now.package.stakeholders.find(s => s.id === 'sh-dev')
        ?.current_relationship,
      'EX_EMPLOYEE',
    )
    const { entries } = await (
      await call('GET', '/activity', undefined, admin)
    ).json()
    assert.deepEqual(
      entries
        .slice(0, 3)
        .map((e: { action: string }) => e.action)
        .sort(),
      [
        'security.cancelled',
        'security.returned_to_pool',
        'stakeholder.terminated',
      ],
    )
    assert.deepEqual(
      await (
        await call('GET', '/securities/sec-opt-1/changes', undefined, admin)
      ).json(),
      [],
      'R-TERM-4: the grant itself does not change',
    )
    const before = await (await report('2025-06-30')).json()
    assert.equal(before.grants[0].isoUntil, undefined)
    assert.equal((await report('not-a-date')).status, 400)
    const iso = await (await report('2025-07-01')).json()
    assert.equal(iso.grants[0].isoUntil, '2025-10-01')
    assert.equal(iso.grants[0].iso, '72500')
    assert.equal(iso.grants[0].nso, '0')

    const cancellation = now.package.transactions.find(
      tx =>
        tx.object_type === 'TX_EQUITY_COMPENSATION_CANCELLATION' &&
        tx.security_id === 'sec-opt-1' &&
        tx.date === input.date,
    )!
    const reversed = await call(
      'POST',
      '/reversals',
      {
        basedOn: now.seq,
        transactionId: cancellation.id,
        reason: 'Restore the cancelled shares',
      },
      admin,
    )
    assert.equal(reversed.status, 200)
    const restored = await (await report('2025-07-01')).json()
    assert.equal(restored.grants[0].isoUntil, '2025-10-01')
    assert.equal(restored.grants[0].iso, '72500')

    const current = await latest(admin)
    const undo = (basedOn: number, id: string, reason: string, auth = admin) =>
      call(
        'POST',
        '/stakeholders/sh-dev/termination/reversal',
        { basedOn, transactionId: id, reason },
        auth,
      )
    const status = current.package.transactions.find(
      tx =>
        tx.object_type === 'CE_STAKEHOLDER_STATUS' && tx.date === input.date,
    )!
    const duplicate = { ...status, id: 'other-status', comments: undefined }
    const recorded = await call(
      'POST',
      '/transactions',
      {
        basedOn: current.seq,
        transactions: [duplicate],
        note: 'Recorded a second status',
      },
      admin,
    )
    assert.equal(recorded.status, 200)
    const { seq: duplicateSeq } = await recorded.json()
    assert.equal(
      (await undo(duplicateSeq, duplicate.id, 'Duplicate')).status,
      200,
    )
    const ready = await latest(admin)
    assert.deepEqual(ready.package, current.package)
    assert.equal((await undo(ready.seq, status.id, ' ')).status, 400)
    assert.equal(
      (await undo(ready.seq, cancellation.id, 'Wrong date')).status,
      422,
    )
    assert.equal(
      (await undo(ready.seq, status.id, 'Wrong date', await signIn('viewer')))
        .status,
      403,
    )
    const undone = await undo(ready.seq, status.id, 'Wrong date')
    assert.equal(undone.status, 200)
    const back = await latest(admin)
    assert.deepEqual(back.package, (await undone.json()).package)
    assert.equal(
      back.package.stakeholders.find(s => s.id === 'sh-dev')
        ?.current_relationship,
      'EMPLOYEE',
    )
    assert.equal(
      (await (await report('2025-07-01')).json()).grants[0].isoUntil,
      undefined,
      'R-TERM-8: the ISO treatment no longer ends',
    )
  })
  test('R-TERM-8: a reversal keeps a superseding relationship with the same value', async () => {
    const admin = await signIn('admin')
    const imported = await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported' },
      admin,
    )
    assert.equal(imported.status, 200)
    const terminated = await call(
      'POST',
      '/stakeholders/sh-dev/termination',
      {
        basedOn: (await latest(admin)).seq,
        date: '2025-07-01',
        type: 'VOLUNTARY_OTHER',
        relationship: 'EX_EMPLOYEE',
      },
      admin,
    )
    assert.equal(terminated.status, 200)
    for (const relationship of ['ADVISOR', 'EX_EMPLOYEE']) {
      const edited = await call(
        'PUT',
        '/objects/stakeholder/sh-dev',
        {
          basedOn: (await latest(admin)).seq,
          values: { current_relationship: relationship },
        },
        admin,
      )
      assert.equal(edited.status, 200)
    }
    const { seq, package: pkg } = await latest(admin)
    const status = pkg.transactions.find(
      tx =>
        tx.object_type === 'CE_STAKEHOLDER_STATUS' &&
        tx.stakeholder_id === 'sh-dev',
    )!
    const reversed = await call(
      'POST',
      '/stakeholders/sh-dev/termination/reversal',
      { basedOn: seq, transactionId: status.id, reason: 'Wrong date' },
      admin,
    )
    assert.equal(reversed.status, 200)
    assert.equal(
      (await latest(admin)).package.stakeholders.find(s => s.id === 'sh-dev')
        ?.current_relationship,
      'EX_EMPLOYEE',
    )
  })
  test('R-APPEND-17: an amended extension after termination disqualifies the ISO from its effective date', async () => {
    const admin = await signIn('admin')
    await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported' },
      admin,
    )
    const terminated = await call(
      'POST',
      '/stakeholders/sh-dev/termination',
      {
        basedOn: (await latest(admin)).seq,
        date: '2025-07-01',
        type: 'VOLUNTARY_OTHER',
        relationship: '',
      },
      admin,
    )
    assert.equal(terminated.status, 200)
    const amend = async (effectiveDate: string) =>
      call(
        'PUT',
        '/securities/sec-opt-1',
        {
          basedOn: (await latest(admin)).seq,
          changes: {
            termination_exercise_windows: windowsValue([
              { reason: 'VOLUNTARY_OTHER', period: 12, period_type: 'MONTHS' },
            ]),
          },
          reason: 'amendment',
          effectiveDate,
          note: 'Board extension',
        },
        admin,
      )
    const future = await amend('9999-01-01')
    assert.equal(future.status, 422)
    assert.match(
      (await future.json()).error,
      /Effective date must be on or before today/,
    )
    const res = await amend('2025-08-01')
    assert.equal(res.status, 200)
    const saved = await res.json()
    assert.deepEqual(saved.package, (await latest(admin)).package)
    const lastIsoDay = '2025-07-31'
    const changes = await (
      await call('GET', '/securities/sec-opt-1/changes', undefined, admin)
    ).json()
    assert.equal(changes[0].reason, 'amendment')
    assert.equal(changes[0].effectiveDate, '2025-08-01')
    assert.deepEqual(changes[0].changes, [
      {
        key: 'termination_exercise_windows',
        label: 'Exercise windows',
        before:
          'Voluntary: within 90 days; Involuntary: within 90 days; For cause: through the termination date',
        after: 'Voluntary: within 12 months',
      },
      {
        key: 'iso_disqualification_date',
        label: 'ISO disqualification date',
        before: '',
        after: lastIsoDay,
      },
    ])
    const iso = await (
      await call(
        'GET',
        '/stakeholders/sh-dev/iso?asOf=2025-07-01',
        undefined,
        admin,
      )
    ).json()
    assert.deepEqual(
      [
        iso.grants[0].isoUntil,
        iso.grants[0].expires,
        iso.grants[0].disqualified,
        iso.grants[0].iso,
      ],
      ['2025-10-01', '2026-07-01', lastIsoDay, '72500'],
    )
  })
})
