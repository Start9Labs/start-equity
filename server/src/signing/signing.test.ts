import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, describe, test } from 'node:test'
import {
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
  signed: async id => [
    { name: 'Stock agreement', bytes: Buffer.from(`%PDF-${id}`) },
  ],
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
  connect: ({ apiKey }) =>
    apiKey === 'wrong'
      ? {
          ...fake,
          templates: async () => {
            throw new SigningError('The service refused the API key')
          },
        }
      : fake,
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
  service?: object
  agreements: { id: string; revision: number }[]
  documents: {
    securityId: string
    state: string
    documentId: string | null
    problem: string | null
    holderLink: string | null
  }[]
}
const documentsOf = async (securityId: string) =>
  (await json<Signing>('/signing')).documents.filter(
    d => d.securityId === securityId,
  )
const mine = async (securityId: string) =>
  (
    await json<{ signing: Record<string, { url: string | null }> }>(
      `/my-equity?asOf=${today}`,
      dev,
    )
  ).signing[securityId]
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
    dev = await signIn('dev')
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
    await done(await connect('secret-key'))
    await done(await connect(''))
    assert.doesNotMatch(
      await (await call('GET', '/signing')).text(),
      /secret-key/,
    )
    assert.equal((await call('GET', '/signing', undefined, dev)).status, 403)
  })

  test('an agreement is saved once its signers and fields fit its template', async () => {
    const save = (changes: object) =>
      call('PUT', '/agreements/stock', { ...agreement, ...changes })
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
      url: `https://sign.example.com/${id}/holder`,
    })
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
    assert.equal(await mine('sec-a'), undefined)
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
    assert.equal(await mine('sec-b'), undefined)
  })

  test('terms signed just as they changed are not accepted', async () => {
    await done(await issue('sec-c'))
    const first = await sentFor('sec-c')
    service.down = true
    await done(await modify('sec-c', { quantity: '2000' }))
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

  test('a service that is down holds nothing up, and is tried again', async () => {
    service.down = true
    await done(await issue('sec-d'))
    await eventually(async () =>
      assert.match(
        (await documentsOf('sec-d'))[0]!.problem ?? '',
        /can’t be reached/,
      ),
    )
    assert.deepEqual(await mine('sec-d'), { url: null })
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
    await done(
      await call('PUT', '/agreements/short-lived', {
        ...agreement,
        name: 'Short-lived',
      }),
    )
    await done(await issue('sec-h', draft({ agreement_id: 'short-lived' })))
    const { id } = await sentFor('sec-h')
    await done(await call('DELETE', '/agreements/short-lived', { revision: 1 }))
    assert.equal(
      (await mine('sec-h'))!.url,
      `https://sign.example.com/${id}/holder`,
    )
    sign(id)
    await eventually(async () => assert.ok(await isAccepted('sec-h')))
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
    await refused(await disconnect(), 409, /waiting to be signed/)
    for (const id of ['sec-b', 'sec-d'])
      await done(
        await call('PUT', `/securities/${id}/agreement`, {
          basedOn: (await latest()).seq,
          agreementId: null,
        }),
      )
    await eventually(async () => done(await disconnect()))
    const { service: connected, agreements } = await json<Signing>('/signing')
    assert.deepEqual([connected, agreements], [undefined, []])
  })
})
