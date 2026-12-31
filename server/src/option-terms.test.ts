import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, describe, test } from 'node:test'
import { isIssuance, type Package } from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import {
  optionWindowsKey,
  type OptionTerms,
} from '@start-equity/engine/option-terms'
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

const terms: OptionTerms = {
  windows: [
    { reason: 'VOLUNTARY_OTHER', period: 3, period_type: 'MONTHS' },
    { reason: 'INVOLUNTARY_DEATH', period: 12, period_type: 'MONTHS' },
  ],
  term: { period: 10, period_type: 'YEARS' },
}

const withoutWindows: Package = {
  ...referenceCompany,
  transactions: referenceCompany.transactions.map(tx =>
    isIssuance(tx) && 'termination_exercise_windows' in tx
      ? { ...tx, termination_exercise_windows: [] }
      : tx,
  ),
}

const planPath = '/option-terms/plan/plan-2023'
const utcToday = () => new Date().toISOString().slice(0, 10)
const apply = (
  basedOn: number,
  cookie: string,
  windowsKey = optionWindowsKey(terms.windows, utcToday()),
) => call('POST', `${planPath}/apply`, { basedOn, windowsKey }, cookie)

describe('option terms', () => {
  test('an admin sets a plan’s option terms and records its windows on options without any', async () => {
    const admin = await signIn('admin')
    const viewer = await signIn('viewer')
    const imported = await call(
      'PUT',
      '/package',
      { package: withoutWindows, note: 'Imported' },
      admin,
    )
    const { seq } = (await imported.json()) as { seq: number }
    const put = (id: string, body: object, cookie = admin) =>
      call('PUT', `/option-terms/plan/${id}`, { basedOn: seq, ...body }, cookie)
    assert.equal((await apply(seq, admin)).status, 404)
    assert.equal((await put('plan-2023', { terms }, viewer)).status, 403)
    assert.equal((await put('no-plan', { terms })).status, 404)
    const invalid = await put('plan-2023', {
      terms: { ...terms, term: { period: 0, period_type: 'YEARS' } },
    })
    assert.equal(invalid.status, 400)
    assert.equal((await put('plan-2023', { terms })).status, 200)
    const read = await call('GET', '/package', undefined, viewer)
    assert.deepEqual((await read.json()).optionTerms, {
      plans: { 'plan-2023': terms },
    })

    assert.equal((await apply(seq - 1, admin)).status, 409)
    const applied = await apply(seq, admin)
    assert.equal(applied.status, 200)
    const result = (await applied.json()) as { seq: number; package: Package }
    const { package: pkg } = (await (
      await call('GET', '/package', undefined, admin)
    ).json()) as { package: Package }
    assert.deepEqual(result.package, pkg)
    assert.deepEqual(
      pkg.transactions.find(
        tx => isIssuance(tx) && tx.security_id === 'sec-opt-1',
      ),
      {
        ...withoutWindows.transactions.find(
          tx => isIssuance(tx) && tx.security_id === 'sec-opt-1',
        ),
        termination_exercise_windows: terms.windows,
      },
    )
    const again = await apply(result.seq, admin)
    assert.equal(again.status, 409)

    const cleared = await call(
      'PUT',
      planPath,
      { basedOn: result.seq, terms: null },
      admin,
    )
    assert.deepEqual(await cleared.json(), { plans: {} })

    const { entries } = (await (
      await call('GET', '/activity', undefined, admin)
    ).json()) as {
      entries: {
        action: string
        label: string
        note: string
        changes: { after: string }[]
      }[]
    }
    assert.deepEqual(
      entries
        .filter(e => e.action !== 'cap_table.replaced')
        .map(e => [e.action, e.label, e.note, e.changes[0]?.after]),
      [
        [
          'option_terms.changed',
          '2023 Equity Incentive Plan',
          'No option terms',
          undefined,
        ],
        [
          'security.modified',
          'OPT-1',
          'From 2023 Equity Incentive Plan',
          'Voluntary: within 3 months; Death: within 12 months',
        ],
        [
          'option_terms.changed',
          '2023 Equity Incentive Plan',
          'Voluntary: within 3 months; Death: within 12 months. Expires after 10 years',
          undefined,
        ],
      ],
    )
  })

  test('R-PLAN-10: an apply needs a reviewed date and the same non-empty windows, even at the same ledger version', async () => {
    const admin = await signIn('admin')
    const current = await call('GET', '/package', undefined, admin)
    const { seq: basedOn } = await current.json()
    const imported = await call(
      'PUT',
      '/package',
      { package: withoutWindows, note: 'Imported', basedOn },
      admin,
    )
    const { seq } = (await imported.json()) as { seq: number }
    const put = (next: OptionTerms) =>
      call('PUT', planPath, { basedOn: seq, terms: next }, admin)

    assert.equal((await put({ ...terms, windows: [] })).status, 200)
    assert.equal(
      (await apply(seq, admin, optionWindowsKey([], utcToday()))).status,
      404,
    )
    assert.equal((await put(terms)).status, 200)
    const reviewed = optionWindowsKey(terms.windows, utcToday())
    assert.equal(
      (await apply(seq, admin, optionWindowsKey(terms.windows, '2025-01-01')))
        .status,
      409,
    )

    assert.equal(
      (await put({ ...terms, windows: terms.windows.slice(1) })).status,
      200,
    )
    assert.equal((await apply(seq, admin, reviewed)).status, 409)
    const read = await call('GET', '/package', undefined, admin)
    const still = (await read.json()) as { seq: number; package: Package }
    assert.equal(still.seq, seq)
    assert.deepEqual(still.package, withoutWindows)
  })
})
