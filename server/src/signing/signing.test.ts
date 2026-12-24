import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'
import {
  cancellation,
  emptyDraft,
  retraction,
  type DraftValue,
  type Package,
} from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from '../app.ts'
import { setUser } from '../auth.ts'
import { openDatabase } from '../db.ts'
import {
  SigningError,
  type DocumentStatus,
  type SendRequest,
  type SigningService,
} from './service.ts'

const PASSWORD = 'correct horse battery'
const today = new Date().toISOString().slice(0, 10)

/** A signing service held in memory. */
const service = {
  down: false,
  sent: new Map<string, { request: SendRequest; status: DocumentStatus }>(),
  crops: false,
  beforeSigned: undefined as ((id: string) => Promise<void>) | undefined,
  beforeTemplates: undefined as ((key: string) => Promise<void>) | undefined,
}
const fake: SigningService = {
  templates: async () => {
    if (service.down) throw new SigningError('The service can’t be reached')
    return [{ id: 't1', name: 'Stock agreement' }]
  },
  template: async id => {
    if (id !== 't1') throw new SigningError('No such template')
    return {
      id,
      name: 'Stock agreement',
      fields: [
        { id: 'f1', name: 'Holder', crops: false },
        { id: 'f2', name: 'Shares', crops: service.crops },
      ],
      signers: [
        { id: 'holder', name: 'Holder', email: null },
        { id: 'company', name: 'Company', email: null },
      ],
    }
  },
  async send(request) {
    if (service.down) throw new SigningError('The service can’t be reached')
    const id = `doc${service.sent.size + 1}`
    service.sent.set(id, { request, status: { state: 'pending' } })
    return {
      id,
      links: {
        holder: `https://sign.example.com/${id}/holder`,
        company: `https://sign.example.com/${id}/company`,
      },
    }
  },
  async status(id) {
    if (service.down) throw new SigningError('The service can’t be reached')
    return service.sent.get(id)!.status
  },
  async signed(id) {
    await service.beforeSigned?.(id)
    return [{ name: 'Stock agreement', bytes: Buffer.from(`%PDF-${id}`) }]
  },
  async cancel(id) {
    if (service.down) throw new SigningError('The service can’t be reached')
    const document = service.sent.get(id)!
    if (document.status.state === 'pending')
      document.status = { state: 'declined' }
    return document.status
  },
}

const db = openDatabase(':memory:')
setUser(db, 'admin', PASSWORD, 'admin')
const data = mkdtempSync(join(tmpdir(), 'start-equity-'))
const app = createApp(db, {
  files: join(data, 'documents'),
  connect: ({ apiKey }) => ({
    ...fake,
    async templates() {
      await service.beforeTemplates?.(apiKey)
      if (apiKey === 'wrong')
        throw new SigningError('The service refused the API key')
      return fake.templates()
    },
  }),
  signingInterval: 20,
}).listen(0)
after(() => {
  app.close()
  rmSync(data, { recursive: true, force: true })
})

const call = (method: string, path: string, body?: unknown, cookie = admin) =>
  fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}/_api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const signIn = async (username: string) =>
  (await call('POST', '/session', { username, password: PASSWORD }, '')).headers
    .get('set-cookie')!
    .split(';')[0]!
let admin = ''
let dev = ''
let eve = ''

const json = async <T>(path: string, cookie = admin): Promise<T> =>
  (await (await call('GET', path, undefined, cookie)).json()) as T
const latest = () => json<{ seq: number; package: Package }>('/package')
const refused = async (response: Response, status: number, reason: RegExp) => {
  const { error } = (await response.json()) as { error: string }
  assert.equal(response.status, status, error)
  assert.match(error, reason)
}
const done = async (response: Response) =>
  assert.ok(response.ok, `${response.status} ${await response.clone().text()}`)

interface Signing {
  service?: { revision: string }
  agreements: { id: string; revision: number }[]
  documents: {
    securityId: string
    state: string
    documentId: string | null
    problem: string | null
  }[]
}
const documentsOf = async (securityId: string) =>
  (await json<Signing>('/signing')).documents.filter(
    d => d.securityId === securityId,
  )
const ownAgreement = async (securityId: string, cookie = dev) =>
  call(
    'GET',
    `/securities/${securityId}/agreement?basedOn=${(await latest()).seq}`,
    undefined,
    cookie,
  )
const mine = async (securityId: string, cookie = dev) => {
  const response = await ownAgreement(securityId, cookie)
  await done(response)
  return (await response.json()) as { state: string; url: string | null } | null
}
const eventually = async (check: () => Promise<void>) => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await check()
    } catch (error) {
      if (attempt === 100) throw error
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  }
}
/** The security's one open document, once it has been sent. */
const sentFor = async (securityId: string, notId?: string) => {
  let id = ''
  await eventually(async () => {
    const open = (await documentsOf(securityId)).find(
      d => d.state === 'pending' && d.documentId !== notId,
    )
    assert.ok(open?.documentId)
    id = open.documentId
  })
  return { id, ...service.sent.get(id)! }
}
const sign = (id: string) => {
  service.sent.get(id)!.status = { state: 'signed', on: today }
}

const draft = (fields: Partial<DraftValue> = {}): DraftValue => ({
  ...emptyDraft('stock', 'USD'),
  date: '2025-07-01',
  stakeholder_id: 'sh-dev',
  stock_class_id: 'cls-common',
  quantity: '1000',
  price: '0.35',
  agreement_id: 'stock',
  ...fields,
})
const issue = async (id: string, fields = draft()) =>
  call('POST', `/drafts/${id}/issue`, {
    basedOn: (await latest()).seq,
    fields,
    revision: null,
  })
const modify = async (id: string, changes: Record<string, string>) =>
  call('PUT', `/securities/${id}`, {
    basedOn: (await latest()).seq,
    changes,
    reason: 'clerical',
  })
const isAccepted = async (securityId: string) =>
  (await latest()).package.transactions.find(
    tx =>
      tx.object_type === 'TX_STOCK_ACCEPTANCE' && tx.security_id === securityId,
  )

const agreement = {
  securityKind: 'stock',
  name: 'Stock agreement',
  templateId: 't1',
  holderSigner: 'holder',
  signers: { company: { name: 'Ada Boss', email: 'boss@example.com' } },
  fields: { f1: 'holder_name', f2: 'quantity' },
  revision: null,
}
const saveAgreement = async (id: string, edit: object = {}) =>
  call('PUT', `/agreements/${id}`, {
    ...agreement,
    connectionRevision: (await json<Signing>('/signing')).service?.revision,
    ...edit,
  })

describe('signing agreements', () => {
  before(async () => {
    admin = await signIn('admin')
    const withEmail: Package = {
      ...referenceCompany,
      stakeholders: referenceCompany.stakeholders.map(s =>
        s.id === 'sh-dev' || s.id === 'sh-eve'
          ? {
              ...s,
              contact_info: {
                emails: [
                  { email_type: 'OTHER', email_address: `${s.id}@example.com` },
                ],
              },
            }
          : s,
      ),
    }
    await done(await call('PUT', '/package', { package: withEmail, note: 'x' }))
    db.prepare(
      `INSERT INTO user (username, role, password_hash, stakeholder_id, stakeholder_lineage)
       SELECT 'dev', 'holder', password_hash, 'sh-dev', 1 FROM user WHERE username = 'admin'`,
    ).run()
    db.prepare(
      `INSERT INTO user (username, role, password_hash, stakeholder_id, stakeholder_lineage)
       SELECT 'eve', 'viewer', password_hash, 'sh-eve', 1 FROM user WHERE username = 'admin'`,
    ).run()
    dev = await signIn('dev')
    eve = await signIn('eve')
  })
  beforeEach(() => {
    service.down = false
  })

  test('an admin connects a service that answers, and its key is never sent back', async () => {
    const connect = (apiKey: string, address = 'https://sign.example.com/') =>
      call('PUT', '/signing/service', { kind: 'documenso', address, apiKey })
    await refused(await connect('wrong'), 422, /refused the API key/)
    await refused(await connect('key', 'sign.example.com'), 400, /web address/)
    await refused(await connect(''), 422, /API key is required/)
    const checking = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    service.beforeTemplates = async key => {
      if (key !== 'slower-key') return
      checking.resolve()
      await release.promise
    }
    const slow = connect('slower-key', 'https://other.example.com')
    try {
      await checking.promise
      await done(await connect('secret-key'))
    } finally {
      release.resolve()
      service.beforeTemplates = undefined
    }
    await refused(await slow, 409, /signing service changed/)
    await done(await connect(''))
    assert.doesNotMatch(
      await (await call('GET', '/signing')).text(),
      /secret-key/,
    )
    assert.equal((await call('GET', '/signing', undefined, dev)).status, 403)
  })

  test('the editor cannot save a template selected at another connection', async () => {
    const connectionRevision = (await json<Signing>('/signing')).service!
      .revision
    await done(
      await call('PUT', '/signing/service', {
        kind: 'documenso',
        address: 'https://replacement.example.com',
        apiKey: 'replacement-key',
      }),
    )
    await refused(
      await saveAgreement('stale', { connectionRevision }),
      409,
      /signing service changed/,
    )
  })

  test('an agreement is saved once its signers and fields fit its template', async () => {
    const save = (changes: object) => saveAgreement('stock', changes)
    await refused(await save({ signers: {} }), 422, /Company needs a name/)
    await refused(await save({ fields: {} }), 422, /at least one field/)
    await refused(
      await save({ fields: { f1: 'valuation_cap' } }),
      422,
      /can't show that/,
    )
    service.crops = true
    await refused(await save({}), 422, /Shares would cut off a long value/)
    service.crops = false
    await done(await save({}))
    await refused(await save({}), 409, /has changed/)
    await refused(
      await call('PUT', '/signing/service', {
        kind: 'docuseal',
        address: 'https://other.example.com',
        apiKey: 'k',
      }),
      409,
      /Disconnect the current service first/,
    )
  })

  test('issuing sends the agreement, and signing it accepts the security', async () => {
    await done(await issue('sec-a'))
    const { id, request } = await sentFor('sec-a')
    assert.deepEqual(request.values, { f1: 'Dev Patel', f2: '1,000' })
    assert.deepEqual(request.signers, [
      { id: 'holder', name: 'Dev Patel', email: 'sh-dev@example.com' },
      { id: 'company', name: 'Ada Boss', email: 'boss@example.com' },
    ])
    assert.deepEqual(await mine('sec-a'), {
      state: 'pending',
      url: `https://sign.example.com/${id}/holder`,
    })
    await refused(
      await ownAgreement('sec-a', eve),
      404,
      /No such security of yours/,
    )
    await refused(
      await call(
        'POST',
        '/my-equity/acceptances',
        { basedOn: (await latest()).seq, securityId: 'sec-a' },
        dev,
      ),
      409,
      /Sign the security’s agreement/,
    )
    sign(id)
    await eventually(async () => assert.ok(await isAccepted('sec-a')))
    assert.equal((await isAccepted('sec-a'))!.date, today)
    const { documents } = (await latest()).package
    const attached = documents.filter(
      d => d.related_objects?.[0]?.object_id === 'tx-sec-a',
    )
    assert.equal(attached.length, 1)
    assert.match(attached[0]!.path!, /\/Stock agreement\.pdf$/)
    const file = await call('GET', `/documents/${attached[0]!.id}/file`)
    assert.equal(await file.text(), `%PDF-${id}`)
    assert.equal(await mine('sec-a'), null)
  })

  test('a changed security stops its agreement and sends a new one', async () => {
    await done(await issue('sec-b'))
    const first = await sentFor('sec-b')
    await done(await modify('sec-b', { quantity: '10000' }))
    const second = await sentFor('sec-b', first.id)
    assert.equal(second.request.values['f2'], '10,000')
    assert.equal(service.sent.get(first.id)!.status.state, 'declined')

    await done(await modify('sec-b', { stakeholder_id: 'sh-eve' }))
    const third = await sentFor('sec-b', second.id)
    assert.equal(third.request.signers[0]!.email, 'sh-eve@example.com')
    await refused(await ownAgreement('sec-b'), 404, /No such security of yours/)
    assert.equal(
      (await mine('sec-b', eve))?.url,
      `https://sign.example.com/${third.id}/holder`,
    )
  })

  test('terms signed just as they changed are not accepted', async () => {
    await done(await issue('sec-c'))
    const first = await sentFor('sec-c')
    service.down = true
    await done(await modify('sec-c', { quantity: '2000' }))
    assert.equal((await mine('sec-c'))?.url, null)
    sign(first.id)
    service.down = false
    const second = await sentFor('sec-c', first.id)
    assert.equal(second.request.values['f2'], '2,000')
    await eventually(async () =>
      assert.ok(
        (await documentsOf('sec-c')).some(d =>
          /signed before it could be stopped/.test(d.problem ?? ''),
        ),
      ),
    )
    assert.equal(await isAccepted('sec-c'), undefined)
    sign(second.id)
    await eventually(async () => assert.ok(await isAccepted('sec-c')))
  })

  test(
    'R-ACCEPT-7: stopping an attempt while its PDF downloads prevents acceptance',
    { timeout: 5_000 },
    async () => {
      const securityId = 'sec-stop-during-download'
      await done(await issue(securityId))
      const { id } = await sentFor(securityId)
      const downloading = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      service.beforeSigned = async current => {
        if (current !== id) return
        downloading.resolve()
        await release.promise
      }
      sign(id)
      try {
        await downloading.promise
        await done(
          await call('PUT', `/securities/${securityId}/agreement`, {
            basedOn: (await latest()).seq,
            agreementId: null,
          }),
        )
      } finally {
        release.resolve()
        service.beforeSigned = undefined
      }
      await eventually(async () => {
        assert.equal((await documentsOf(securityId))[0]?.state, 'cancelled')
      })
      assert.equal(await isAccepted(securityId), undefined)
    },
  )

  test('R-ACCEPT-7: reversing a removal preserves the agreement requirement', async () => {
    const securityId = 'sec-reversed-removal'
    await done(await issue(securityId))
    const original = await sentFor(securityId)
    const row = await latest()
    const transactionId = 'tx-cancel-with-agreement'
    const reason = 'Reversed removal fixture'
    const transactions = cancellation(
      row.package,
      securityId,
      {
        date: today,
        quantity: '1000',
        reason,
        returnToPool: false,
      },
      () => transactionId,
    )
    await done(
      await call('POST', '/transactions', {
        basedOn: row.seq,
        transactions,
        note: reason,
      }),
    )
    await eventually(async () => {
      assert.equal(service.sent.get(original.id)!.status.state, 'declined')
      assert.deepEqual(await mine(securityId), {
        state: 'suspended',
        url: null,
      })
    })
    await done(
      await call('POST', '/reversals', {
        basedOn: (await latest()).seq,
        transactionId,
        reason,
      }),
    )
    await refused(
      await call(
        'POST',
        '/my-equity/acceptances',
        {
          basedOn: (await latest()).seq,
          securityId,
        },
        dev,
      ),
      409,
      /Sign the security’s agreement/,
    )
    const replacement = await sentFor(securityId, original.id)
    assert.deepEqual(replacement.request.values, original.request.values)
    sign(replacement.id)
    await eventually(async () => assert.ok(await isAccepted(securityId)))
  })

  test('a service that is down holds nothing up, and is tried again', async () => {
    service.down = true
    await done(await issue('sec-d'))
    await eventually(async () =>
      assert.match(
        (await documentsOf('sec-d'))[0]!.problem ?? '',
        /can’t be reached/,
      ),
    )
    assert.deepEqual(await mine('sec-d'), { state: 'sending', url: null })
    service.down = false
    await sentFor('sec-d')
    assert.equal((await documentsOf('sec-d'))[0]!.problem, null)
  })

  test('nothing is issued when the agreement can’t be made', async () => {
    const { seq } = await latest()
    await refused(
      await issue('sec-e', draft({ stakeholder_id: 'sh-ada' })),
      422,
      /Add an email address for/,
    )
    await refused(
      await issue('sec-e', draft({ agreement_id: 'gone' })),
      422,
      /no longer exists/,
    )
    assert.equal((await latest()).seq, seq)
    await done(
      await call('PUT', '/drafts/sec-e', {
        basedOn: seq,
        fields: draft({ stakeholder_id: 'sh-ada' }),
        revision: null,
      }),
    )
    const drafts =
      await json<{ id: string; problem: string | null }[]>('/drafts')
    assert.match(
      drafts.find(({ id }) => id === 'sec-e')?.problem ?? '',
      /Add an email address for/,
    )
  })

  test('a declined agreement waits for an admin, who sends it again or stops it', async () => {
    await done(await issue('sec-f'))
    const { id } = await sentFor('sec-f')
    service.sent.get(id)!.status = { state: 'declined' }
    await eventually(async () =>
      assert.equal((await documentsOf('sec-f'))[0]!.state, 'declined'),
    )
    const put = async (agreementId: string | null) =>
      call('PUT', '/securities/sec-f/agreement', {
        basedOn: (await latest()).seq,
        agreementId,
      })
    await done(await put('stock'))
    const again = await sentFor('sec-f', id)
    await done(await put(null))
    await eventually(async () =>
      assert.equal(service.sent.get(again.id)!.status.state, 'declined'),
    )
    // Without an agreement, the holder accepts as before.
    await done(
      await call(
        'POST',
        '/my-equity/acceptances',
        { basedOn: (await latest()).seq, securityId: 'sec-f' },
        dev,
      ),
    )
  })

  test('a deleted agreement leaves the copies already sent to be signed', async () => {
    await done(await saveAgreement('short-lived', { name: 'Short-lived' }))
    const fields = draft({ agreement_id: 'short-lived' })
    await done(await issue('sec-h', fields))
    const { id } = await sentFor('sec-h')
    await done(await issue('sec-deleted-template', fields))
    const outdated = await sentFor('sec-deleted-template')
    await done(await call('DELETE', '/agreements/short-lived', { revision: 1 }))
    assert.equal(
      (await mine('sec-h'))!.url,
      `https://sign.example.com/${id}/holder`,
    )
    sign(id)
    await eventually(async () => assert.ok(await isAccepted('sec-h')))
    service.down = true
    await done(await modify('sec-deleted-template', { quantity: '3000' }))
    sign(outdated.id)
    service.down = false
    const replacement = await sentFor('sec-deleted-template', outdated.id)
    assert.equal(replacement.request.values['f2'], '3,000')
    assert.equal(await isAccepted('sec-deleted-template'), undefined)
    sign(replacement.id)
    await eventually(async () =>
      assert.ok(await isAccepted('sec-deleted-template')),
    )
  })

  test('retracting a security stops its agreement', async () => {
    await done(await issue('sec-g'))
    const { id } = await sentFor('sec-g')
    await done(
      await call('POST', '/transactions', {
        basedOn: (await latest()).seq,
        transactions: [
          retraction(
            { id: 'sec-g', kind: 'stock' },
            'tx-retract',
            today,
            'Mistake',
          ),
        ],
        note: 'Retracted',
      }),
    )
    await eventually(async () =>
      assert.equal(service.sent.get(id)!.status.state, 'declined'),
    )
  })

  test('a service is disconnected once nothing waits to be signed', async () => {
    const disconnect = () => call('DELETE', '/signing/service')
    await refused(await disconnect(), 409, /still need a signing agreement/)
    for (const id of ['sec-b', 'sec-d'])
      await done(
        await call('PUT', `/securities/${id}/agreement`, {
          basedOn: (await latest()).seq,
          agreementId: null,
        }),
      )
    // A cancelled security's paused agreement has no document at the service to wait for.
    await done(await issue('sec-paused'))
    await sentFor('sec-paused')
    const row = await latest()
    await done(
      await call('POST', '/transactions', {
        basedOn: row.seq,
        transactions: cancellation(
          row.package,
          'sec-paused',
          {
            date: today,
            quantity: '1000',
            reason: 'Never signed',
            returnToPool: false,
          },
          () => 'tx-cancel-paused',
        ),
        note: 'Never signed',
      }),
    )
    await eventually(async () => done(await disconnect()))
    const {
      service: connected,
      agreements,
      documents,
    } = await json<Signing>('/signing')
    assert.deepEqual([connected, agreements], [undefined, []])
    assert.equal(
      documents.some(({ securityId }) => securityId === 'sec-paused'),
      false,
    )
  })
})
