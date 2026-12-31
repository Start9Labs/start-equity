import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import {
  acceptance,
  addDays,
  isIssuance,
  transferStock,
  withTransactions,
  type Package,
  type Transaction,
} from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const PASSWORD = 'correct horse battery'
const HOLDER = 'ira@example.com'

// The fixture's founder stock starts vesting later than a 2024 transfer allows.
const pkg: Package = {
  ...referenceCompany,
  transactions: referenceCompany.transactions.filter(
    tx => tx.id !== 'tx-sec-cs-2-vesting-start',
  ),
}

function transfer(date = '2024-01-31') {
  let n = 0
  const transactions = transferStock(
    pkg,
    'sec-cs-2',
    {
      date,
      quantity: '1000000',
      stakeholderId: 'sh-ira',
      price: '1.00',
      customId: 'CS-8',
      consideration: '',
    },
    () => `transfer-${++n}`,
  )
  const issuance = transactions.find(isIssuance)
  assert.ok(issuance)
  return { transactions, securityId: issuance.security_id, date }
}

async function fixture(t: TestContext) {
  const db = openDatabase(':memory:')
  setUser(db, 'admin', PASSWORD, 'admin')
  const mail: { to: string; subject: string; text: string }[] = []
  const app = createApp(db, {
    publicOrigin: 'https://equity.example.com',
    mailer: async (to, subject, text) => {
      mail.push({ to, subject, text })
    },
  }).listen(0)
  t.after(() => {
    app.close()
    db.close()
  })

  const url = `http://127.0.0.1:${(app.address() as AddressInfo).port}/_api`
  const session = await fetch(`${url}/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: PASSWORD }),
  })
  assert.equal(session.status, 200)
  const cookie = session.headers.get('set-cookie')!.split(';')[0]!
  const call = (method: string, path: string, body?: unknown) =>
    fetch(url + path, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  const seqOf = async (saved: Response) => {
    assert.equal(saved.status, 200)
    const { seq } = (await saved.json()) as { seq: number }
    return seq
  }
  const replace = (next: Package, basedOn: number | null) =>
    call('PUT', '/package', { package: next, note: 'Imported', basedOn }).then(
      seqOf,
    )
  const link = async (packageSeq: number, email = HOLDER) => {
    const invited = await call('POST', '/users', {
      email,
      role: 'holder',
      stakeholderId: 'sh-ira',
      packageSeq,
    })
    assert.equal(invited.status, 201)
    mail.length = 0
  }
  const append = (basedOn: number, transactions: readonly Transaction[]) =>
    call('POST', '/transactions', {
      basedOn,
      transactions,
      note: 'Recorded',
    }).then(seqOf)
  const remind = (securityId: string, basedOn: number) =>
    call('POST', `/securities/${securityId}/acceptance-reminder`, { basedOn })
  const seq = await replace(pkg, null)
  await link(seq)
  return { seq, mail, call, replace, link, append, remind }
}

test('an issuance emails only the linked holder without identifying the security', async t => {
  const { seq, mail, append } = await fixture(t)
  await append(seq, transfer().transactions)
  assert.deepEqual(
    mail.map(m => m.to),
    [HOLDER],
  )
  assert.match(mail[0]!.text, /https:\/\/equity\.example\.com\//)
  assert.doesNotMatch(mail[0]!.text, /CS-8|1,?000,?000/)
})

test('an issuance accepted in the same append sends no notice', async t => {
  const { seq, mail, append } = await fixture(t)
  const { transactions, securityId, date } = transfer()
  await append(seq, [
    ...transactions,
    acceptance({ id: securityId, kind: 'stock' }, 'accepted-on-paper', date),
  ])
  assert.deepEqual(mail, [])
})

test('a recorded future acceptance suppresses issuance mail and reminders', async t => {
  const { seq, mail, append, remind } = await fixture(t)
  const { transactions, securityId } = transfer()
  const future = addDays(new Date().toISOString().slice(0, 10), 2)
  const recorded = await append(seq, [
    ...transactions,
    acceptance({ id: securityId, kind: 'stock' }, 'accepted-on-paper', future),
  ])
  assert.equal((await remind(securityId, recorded)).status, 409)
  assert.deepEqual(mail, [])
})

test('an issuance not effective today sends no notice', async t => {
  const { seq, mail, append } = await fixture(t)
  const future = addDays(new Date().toISOString().slice(0, 10), 2)
  await append(seq, transfer(future).transactions)
  assert.deepEqual(mail, [])
})

test('a reminder is audited and stops once the holder has accepted', async t => {
  const { seq, mail, append, remind, call } = await fixture(t)
  const { transactions, securityId, date } = transfer()
  const issued = await append(seq, transactions)
  mail.length = 0
  assert.equal((await remind(securityId, issued)).status, 204)
  assert.deepEqual(
    mail.map(m => m.to),
    [HOLDER],
  )
  assert.match(mail[0]!.subject, /Reminder/)
  assert.equal((await remind('no-such', issued)).status, 404)
  const accepted = await append(issued, [
    acceptance({ id: securityId, kind: 'stock' }, 'accepted-on-paper', date),
  ])
  const settled = await remind(securityId, accepted)
  assert.equal(settled.status, 409)
  assert.deepEqual(await settled.json(), {
    error: 'This security has nothing to accept',
  })
  assert.equal(mail.length, 1)
  const activity = (await (await call('GET', '/activity')).json()) as {
    entries: {
      action: string
      note: string | null
      packageSeq: number | null
    }[]
  }
  assert.ok(
    activity.entries.some(
      e =>
        e.action === 'security.acceptance_reminded' &&
        e.note === HOLDER &&
        e.packageSeq === issued,
    ),
  )
})

test('a stale reminder cannot address the replacement cap table', async t => {
  const { seq, mail, append, replace, link, remind } = await fixture(t)
  const { transactions, securityId } = transfer()
  const issued = await append(seq, transactions)
  const replacement = await replace(withTransactions(pkg, transactions), issued)
  await link(replacement, 'new-holder@example.com')

  assert.equal((await remind(securityId, issued)).status, 409)
  assert.deepEqual(mail, [])
  assert.equal((await remind(securityId, replacement)).status, 204)
  assert.deepEqual(
    mail.map(m => m.to),
    ['new-holder@example.com'],
  )
})
