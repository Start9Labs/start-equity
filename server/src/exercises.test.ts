import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import {
  dec,
  exercisable,
  exerciseRequestTerms,
  exerciseTermsKey,
  snapshot,
  type Package,
  type Transaction,
} from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from './app.ts'
import { hashPassword, setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const db = openDatabase(':memory:')
setUser(db, 'admin', 'correct horse battery', 'admin')
setUser(db, 'viewer', 'correct horse battery', 'viewer')
const mail: { to: string; subject: string }[] = []
let onMail: ((to: string) => void) | undefined
const server = createApp(db, {
  mailer: async (to, subject) => {
    mail.push({ to, subject })
    onMail?.(to)
  },
}).listen(0)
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

const signIn = async (username: string, password = 'correct horse battery') => {
  const res = await call('POST', '/session', { username, password })
  assert.equal(res.status, 200)
  return { cookie: res.headers.get('set-cookie')!.split(';')[0]! }
}

const latest = async (auth: { cookie: string }) =>
  (await (await call('GET', '/package', undefined, auth)).json()) as {
    seq: number
    package: Package
  }

type Session = Awaited<ReturnType<typeof signIn>>

/** The version a holder's equity view shows. */
const viewed = async (holder: Session) =>
  (
    (await (
      await call('GET', `/my-equity?asOf=${today()}`, undefined, holder)
    ).json()) as { seq: number }
  ).seq

const today = () => new Date().toISOString().slice(0, 10)

const replace = async (admin: Session) => {
  const res = await call(
    'PUT',
    '/package',
    { package: referenceCompany, note: 'Imported' },
    admin,
  )
  assert.equal(res.status, 200)
  return ((await res.json()) as { seq: number }).seq
}

const inviteHolder = async (
  admin: Session,
  email: string,
  packageSeq: number,
) => {
  const res = await call(
    'POST',
    '/users',
    { email, role: 'holder', stakeholderId: 'sh-dev', packageSeq },
    admin,
  )
  assert.equal(res.status, 201)
  const { inviteUrl } = await res.json()
  const password = 'a long holder password'
  await call('POST', `/invitations/${inviteUrl.split('/invite/')[1]}`, {
    password,
  })
  return await signIn(email, password)
}

const requestData = () => {
  const securityId = 'sec-opt-1'
  const available = exercisable(referenceCompany, securityId, today())
  assert.ok('terms' in available)
  return {
    securityId,
    quantity: '1000',
    payment: 'Wire',
    termsKey: exerciseTermsKey(available.terms),
  }
}

const approve = (
  admin: Session,
  id: number,
  basedOn: number,
  customId = 'CS-8',
  date = today(),
) =>
  call(
    'POST',
    `/exercises/${id}/approve`,
    { basedOn, date, customId, consideration: '$100.00 by wire' },
    admin,
  )

describe('exercise requests', () => {
  test('a holder requests, and an admin approves or rejects', async () => {
    const admin = await signIn('admin')
    const seq = await replace(admin)
    const dev = await inviteHolder(admin, 'dev@example.com', seq)
    const boss = await (
      await call(
        'POST',
        '/users',
        { email: 'boss@example.com', role: 'admin' },
        admin,
      )
    ).json()
    await call('POST', `/invitations/${boss.inviteUrl.split('/invite/')[1]}`, {
      password: 'a long admin password',
    })
    const basedOn = await viewed(dev)
    const request = (body: object) =>
      call('POST', '/my-equity/exercises', { basedOn, ...body }, dev)
    const ask = requestData()

    assert.equal((await request({ ...ask, payment: ' ' })).status, 400)
    assert.equal((await request({ ...ask, quantity: '999999' })).status, 422)
    assert.equal(
      (await request({ ...ask, quantity: '0.00000000001' })).status,
      422,
    )
    assert.equal(
      (await request({ ...ask, termsKey: 'stale terms' })).status,
      409,
    )
    assert.equal(
      (await request({ ...ask, securityId: 'sec-cs-1' })).status,
      404,
    )
    assert.equal(
      (await call('POST', '/my-equity/exercises', ask, admin)).status,
      403,
    )
    const made = await request(ask)
    assert.equal(made.status, 200)
    const { id } = await made.json()
    assert.equal((await request(ask)).status, 409)
    assert.deepEqual(
      mail.filter(m => m.subject.startsWith('Exercise')),
      [{ to: 'boss@example.com', subject: 'Exercise request for OPT-1' }],
    )

    assert.equal((await call('GET', '/exercises', undefined, dev)).status, 403)
    const queue = await (
      await call('GET', '/exercises', undefined, await signIn('viewer'))
    ).json()
    assert.deepEqual(
      queue.map((r: { status: string; quantity: string }) => [
        r.status,
        r.quantity,
      ]),
      [['pending', '1000']],
    )

    assert.equal((await approve(admin, id, seq - 1)).status, 409)
    assert.equal((await approve(admin, id, seq, 'CS-1')).status, 422)
    const approved = await approve(admin, id, seq)
    assert.equal(approved.status, 200)
    const result = (await approved.json()) as {
      seq: number
      transactions: Transaction[]
    }
    assert.equal((await approve(admin, id, result.seq)).status, 409)
    const now = await latest(admin)
    assert.equal(now.seq, result.seq)
    assert.deepEqual(now.package.transactions.slice(-2), result.transactions)
    const issued = [
      ...snapshot(now.package, '2100-01-01').securities.values(),
    ].find(s => s.customId === 'CS-8')!
    assert.equal(issued.stakeholderId, 'sh-dev')
    assert.equal(issued.outstanding.toFixed(), '1000')

    const mine = await (
      await call('GET', '/my-equity/exercises', undefined, dev)
    ).json()
    assert.deepEqual(
      mine.map((r: { status: string; decidedBy: string }) => [
        r.status,
        r.decidedBy,
      ]),
      [['approved', 'admin']],
    )

    const second = await (await request(ask)).json()
    const reject = (reason: string) =>
      call('POST', `/exercises/${second.id}/reject`, { reason }, admin)
    assert.equal((await reject(' ')).status, 400)
    assert.equal((await reject('Board approval pending')).status, 204)
    assert.equal((await reject('Again')).status, 409)

    const { entries } = await (
      await call('GET', '/activity', undefined, admin)
    ).json()
    assert.deepEqual(
      entries
        .map((e: { action: string }) => e.action)
        .filter((a: string) => a.startsWith('exercise.')),
      [
        'exercise.rejected',
        'exercise.requested',
        'exercise.approved',
        'exercise.requested',
      ],
    )
  })

  test('an exercise notice skips an admin demoted during an earlier send', async t => {
    const admin = await signIn('admin')
    const holder = await inviteHolder(
      admin,
      'notices@example.com',
      await replace(admin),
    )
    const recipients = ['one@example.com', 'two@example.com']
    const hash = hashPassword('a long admin password')
    const insert = db.prepare(
      "INSERT INTO user (username, role, password_hash) VALUES (?, 'admin', ?)",
    )
    for (const email of recipients) insert.run(email, hash)
    const demote = db.prepare(
      "UPDATE user SET role = 'viewer' WHERE username = ?",
    )
    onMail = to => {
      if (!recipients.includes(to)) return
      demote.run(recipients.find(email => email !== to)!)
    }
    t.after(() => {
      onMail = undefined
      db.prepare('DELETE FROM user WHERE username IN (?, ?)').run(...recipients)
    })

    const from = mail.length
    const res = await call(
      'POST',
      '/my-equity/exercises',
      { ...requestData(), basedOn: await viewed(holder) },
      holder,
    )
    assert.equal(res.status, 200)
    assert.equal(
      mail.slice(from).filter(({ to }) => recipients.includes(to)).length,
      1,
    )
  })

  test('a linked viewer requests an exercise only for the cap table they observed', async () => {
    const admin = await signIn('admin')
    const viewer = await signIn('viewer')
    const observed = await replace(admin)
    const seq = await replace(admin)
    const account = db
      .prepare("SELECT id FROM user WHERE username = 'viewer'")
      .get()
    assert.ok(account)
    const link = await call(
      'PUT',
      `/users/${account['id']}/stakeholder`,
      { stakeholderId: 'sh-dev', packageSeq: seq },
      admin,
    )
    assert.equal(link.status, 200)
    const request = (basedOn: number) =>
      call(
        'POST',
        '/my-equity/exercises',
        { ...requestData(), basedOn },
        viewer,
      )
    assert.equal((await request(observed)).status, 409)
    assert.equal((await request(seq)).status, 200)
    const own = await call('GET', '/my-equity/exercises', undefined, viewer)
    const entries = await own.json()
    assert.equal(entries.length, 1)
    assert.equal(entries[0].status, 'pending')
  })

  test('a pending request does not reserve the same ID in a replacement', async () => {
    const admin = await signIn('admin')
    const old = await inviteHolder(
      admin,
      'old-holder@example.com',
      await replace(admin),
    )
    const ask = { ...requestData(), basedOn: await viewed(old) }
    const made = await call('POST', '/my-equity/exercises', ask, old)
    assert.equal(made.status, 200)
    const { id } = await made.json()

    const seq = await replace(admin)
    const holder = await inviteHolder(admin, 'new-holder@example.com', seq)
    assert.equal((await approve(admin, id, seq)).status, 404)
    assert.equal(
      (await call('POST', '/my-equity/exercises', ask, old)).status,
      403,
    )
    const fresh = { ...ask, basedOn: seq }
    assert.equal(
      (await call('POST', '/my-equity/exercises', ask, holder)).status,
      409,
    )
    assert.equal(
      (await call('POST', '/my-equity/exercises', fresh, holder)).status,
      200,
    )
    assert.equal(
      (await call('POST', '/my-equity/exercises', fresh, holder)).status,
      409,
    )
  })

  test('approval cannot change the holder or strike price of a request', async () => {
    const admin = await signIn('admin')
    const holder = await inviteHolder(
      admin,
      'original-holder@example.com',
      await replace(admin),
    )
    const ask = { ...requestData(), basedOn: await viewed(holder) }
    const made = await call('POST', '/my-equity/exercises', ask, holder)
    assert.equal(made.status, 200)
    const { id } = await made.json()
    const amend = async (
      changes: Record<string, string>,
      reason = 'amendment',
    ) => {
      const { seq: basedOn } = await latest(admin)
      const res = await call(
        'PUT',
        `/securities/${ask.securityId}`,
        { changes, basedOn, reason },
        admin,
      )
      assert.equal(res.status, 200)
      return ((await res.json()) as { seq: number }).seq
    }

    const repriced = await amend({ exercise_price: '0.20' })
    assert.equal((await approve(admin, id, repriced)).status, 409)
    assert.equal((await latest(admin)).seq, repriced)
    // Lowering an ISO's price by amendment is a new grant below today's value (R-APPEND-19).
    const reassigned = await amend(
      { exercise_price: '0.10', stakeholder_id: 'sh-eve' },
      'clerical',
    )
    assert.equal((await approve(admin, id, reassigned)).status, 409)
    assert.equal((await latest(admin)).seq, reassigned)
    const queue = await (
      await call('GET', '/exercises', undefined, admin)
    ).json()
    assert.equal(queue[0].status, 'pending')
    assert.equal(queue[0].terms.price.amount, '0.1')
  })

  test('an early exercisable grant takes a request past its vested shares, and the stock keeps vesting', async () => {
    const admin = await signIn('admin')
    // Granted at the start of last year: past its one-year cliff, years from fully vested.
    const granted = `${Number(today().slice(0, 4)) - 1}-01-01`
    const grant = referenceCompany.transactions.find(
      tx =>
        tx.object_type === 'TX_EQUITY_COMPENSATION_ISSUANCE' &&
        tx.security_id === 'sec-opt-1',
    )!
    const start = referenceCompany.transactions.find(
      tx =>
        tx.object_type === 'TX_VESTING_START' && tx.security_id === 'sec-opt-1',
    )!
    const early: Package = {
      ...referenceCompany,
      transactions: [
        ...referenceCompany.transactions,
        {
          ...grant,
          id: 'tx-early-grant',
          security_id: 'sec-early',
          custom_id: 'OPT-EARLY',
          date: granted,
          quantity: '12000',
          expiration_date: `${Number(granted.slice(0, 4)) + 10}-01-01`,
          early_exercisable: true,
        } as Transaction,
        {
          ...start,
          id: 'tx-early-start',
          security_id: 'sec-early',
          date: granted,
        } as Transaction,
      ],
    }
    const saved = await call(
      'PUT',
      '/package',
      { package: early, note: 'Early exercisable grant' },
      admin,
    )
    assert.equal(saved.status, 200)
    const seq = ((await saved.json()) as { seq: number }).seq
    const dev = await inviteHolder(admin, 'early@example.com', seq)
    const available = exercisable(early, 'sec-early', today())
    assert.ok('terms' in available)
    assert.equal(available.quantity.toFixed(), '12000')
    assert.ok(available.vested.gt(0) && available.vested.lt(12000))
    const made = await call(
      'POST',
      '/my-equity/exercises',
      {
        securityId: 'sec-early',
        quantity: '12000',
        payment: 'Wire',
        termsKey: exerciseTermsKey(
          exerciseRequestTerms(available.terms, dec('12000'), available.vested),
        ),
        basedOn: await viewed(dev),
      },
      dev,
    )
    assert.equal(made.status, 200)
    const { id } = await made.json()
    const backdated = await approve(admin, id, seq, 'CS-EARLY', granted)
    assert.equal(backdated.status, 409)
    assert.equal((await latest(admin)).seq, seq)
    const approved = await approve(admin, id, seq, 'CS-EARLY')
    assert.equal(approved.status, 200)
    const { transactions } = (await approved.json()) as {
      transactions: Transaction[]
    }
    const stock = transactions.find(
      tx => tx.object_type === 'TX_STOCK_ISSUANCE',
    )
    assert.ok(stock && !('vestings' in stock))
    const stockId = stock && 'security_id' in stock ? stock.security_id : ''
    const shares = snapshot(
      (await latest(admin)).package,
      today(),
    ).securities.get(stockId)!
    assert.equal(shares.outstanding.toFixed(), '12000')
    assert.equal(shares.vested.toFixed(), available.vested.toFixed())
    assert.equal(
      shares.unvested.toFixed(),
      dec(12000).minus(available.vested).toFixed(),
    )
  })
})
