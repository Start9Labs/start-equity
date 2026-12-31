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
  type TemplateDetails,
} from './service.ts'

const PASSWORD = 'correct horse battery'
const today = new Date().toISOString().slice(0, 10)

/** A signing service held in memory. */
const service = {
  down: false,
  sent: new Map<string, { request: SendRequest; status: DocumentStatus }>(),
  template: {} as Partial<TemplateDetails>,
  beforeSigned: undefined as ((id: string) => Promise<void>) | undefined,
  beforeTemplates: undefined as ((key: string) => Promise<void>) | undefined,
}
const fake: SigningService = {
  templates: async () => {
    if (service.down) throw new SigningError('The service can’t be reached')
    return [{ id: 't1', name: 'Stock agreement' }]
  },
  template: async id => {
    if (service.down) throw new SigningError('The service can’t be reached')
    if (id !== 't1') throw new SigningError('No such template')
    return {
      id,
      name: 'Stock agreement',
      fields: [
        { id: 'f1', name: 'Holder name', signerId: 'holder', crops: false },
        { id: 'f2', name: 'Quantity', signerId: 'holder', crops: false },
      ],
      signers: [
        { id: 'holder', name: 'Holder', email: null },
        { id: 'company', name: 'Company', email: 'boss@example.com' },
      ],
      ...service.template,
    }
  },
  async send(request) {
    if (service.down) throw new SigningError('The service can’t be reached')
    const id = `doc${service.sent.size + 1}`
    service.sent.set(id, { request, status: { state: 'pending', signed: 0 } })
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
/** The service's one template, as StartEquity names it. */
let template = ''

const json = async <T>(path: string, cookie = admin): Promise<T> =>
  (await (await call('GET', path, undefined, cookie)).json()) as T
const latest = () =>
  json<{ seq: number; lineage: number; package: Package }>('/package')
const refused = async (response: Response, status: number, reason: RegExp) => {
  const { error } = (await response.json()) as { error: string }
  assert.equal(response.status, status, error)
  assert.match(error, reason)
}
const done = async (response: Response) =>
  assert.ok(response.ok, `${response.status} ${await response.clone().text()}`)

interface Signing {
  service?: { id: string; kind: string; address: string }
  open: string[]
  stuck: boolean
  plans: Record<string, Record<string, string>>
  documents: {
    securityId: string
    state: string
    documentId: string | null
    problem: string | null
    amendment: boolean
  }[]
}

interface SignedTerms {
  changes: {
    name: string
    before: string
    after: string
    effective?: string
  }[]
}
const documentsOf = async (securityId: string) =>
  (await json<Signing>('/signing')).documents.filter(
    d => d.securityId === securityId,
  )
const ownAgreement = async (
  securityId: string,
  cookie = dev,
  previewStakeholder?: string,
) => {
  const { seq, lineage } = await latest()
  const query = new URLSearchParams({ basedOn: String(seq) })
  if (previewStakeholder)
    query.set('viewAs', `${lineage}:${previewStakeholder}`)
  return call(
    'GET',
    `/securities/${securityId}/agreement?${query}`,
    undefined,
    cookie,
  )
}
const mine = async (
  securityId: string,
  cookie = dev,
  previewStakeholder?: string,
) => {
  const response = await ownAgreement(securityId, cookie, previewStakeholder)
  await done(response)
  return (await response.json()) as {
    state: string | null
    amendment: boolean
    signing: { url: string | null } | null
    mismatch?: true
  } | null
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
  agreement_template: template,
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
    service.template = {}
  })

  test('an admin connects a service that answers, and its key is never sent back', async () => {
    const connect = (apiKey: string, address = 'https://sign.example.com/') =>
      call('PUT', '/signing/service', { kind: 'documenso', address, apiKey })
    await refused(await connect('wrong'), 422, /refused the API key/)
    await refused(await connect('key', 'sign.example.com'), 400, /web address/)
    await refused(await connect(''), 400, /API key/)
    const stall = (keyToHold: string) => {
      const checking = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      service.beforeTemplates = async key => {
        if (key !== keyToHold) return
        checking.resolve()
        await release.promise
      }
      return {
        checking: checking.promise,
        release: () => {
          release.resolve()
          service.beforeTemplates = undefined
        },
      }
    }
    const initial = stall('slower-key')
    const slow = connect('slower-key', 'https://other.example.com')
    try {
      await initial.checking
      await done(await connect('secret-key'))
    } finally {
      initial.release()
    }
    await refused(await slow, 409, /signing service changed/)
    await refused(
      await connect('key', 'https://other.example.com'),
      409,
      /Disconnect the current service first/,
    )
    const rotation = stall('earlier-key')
    const earlier = connect('earlier-key')
    try {
      await rotation.checking
      await done(await connect('rotated-key'))
    } finally {
      rotation.release()
    }
    await refused(await earlier, 409, /signing service changed/)
    assert.doesNotMatch(
      await (await call('GET', '/signing')).text(),
      /secret-key|rotated-key/,
    )
    assert.equal((await call('GET', '/signing', undefined, dev)).status, 403)
  })

  test('a template is read by what its fields and signers are called', async () => {
    const [listed] =
      await json<{ id: string; name: string }[]>('/signing/templates')
    assert.equal(listed!.name, 'Stock agreement')
    template = listed!.id
    const read = (kind = 'stock') =>
      json(`/signing/templates/${encodeURIComponent(template)}/${kind}`)
    assert.deepEqual(await read(), {
      name: 'Stock agreement',
      fills: ['holder_name', 'quantity'],
      left: [],
      others: [{ name: 'Company', email: 'boss@example.com' }],
    })
    const problem = async (
      change: Partial<TemplateDetails>,
      reason: RegExp,
    ) => {
      service.template = change
      assert.match(((await read()) as { problem: string }).problem, reason)
    }
    const field = { id: 'f', signerId: 'holder', crops: false }
    const holder = { id: 'holder', name: 'Holder', email: null }
    await problem(
      { fields: [{ ...field, name: 'Quantity', crops: true }] },
      /Quantity would cut off a long value/,
    )
    await problem(
      { fields: [{ ...field, name: 'Quantiy' }] },
      /None of the template’s text fields/,
    )
    await problem(
      {
        signers: [
          { ...holder, name: 'First party' },
          { ...holder, id: 'b' },
        ].map(s => ({ ...s, name: s.id === 'b' ? 'Second party' : s.name })),
      },
      /Name the signer who is the holder “Holder”/,
    )
    await problem(
      { signers: [holder, { id: 'company', name: 'Company', email: null }] },
      /Give Company an email address/,
    )
    service.template = {
      fields: [
        { ...field, name: 'Quantity' },
        { ...field, id: 'g', name: 'Job title' },
      ],
      signers: [{ ...holder, name: 'Anyone' }],
    }
    assert.deepEqual(await read(), {
      name: 'Stock agreement',
      fills: ['quantity'],
      left: [{ id: 'holder', signer: 'Anyone', fields: ['Job title'] }],
      others: [],
    })
    service.template = {
      fields: [
        { ...field, name: 'Quantity' },
        { ...field, id: 'g', name: 'Job title' },
        { ...field, id: 'h', name: 'Title', signerId: 'company' },
      ],
    }
    assert.deepEqual(await read(), {
      name: 'Stock agreement',
      fills: ['quantity'],
      left: [
        { id: 'holder', signer: 'Holder', fields: ['Job title'] },
        { id: 'company', signer: 'Company', fields: ['Title'] },
      ],
      others: [{ name: 'Company', email: 'boss@example.com' }],
    })
  })

  test('issuing sends the agreement, and signing it accepts the security', async () => {
    await done(await issue('sec-a'))
    const { id, request } = await sentFor('sec-a')
    assert.deepEqual(request.values, { f1: 'Dev Patel', f2: '1,000' })
    assert.deepEqual(request.signers, [
      { id: 'holder', name: 'Dev Patel', email: 'sh-dev@example.com' },
      { id: 'company', name: 'Company', email: 'boss@example.com' },
    ])
    assert.deepEqual(await mine('sec-a'), {
      state: 'pending',
      amendment: false,
      signing: { url: `https://sign.example.com/${id}/holder` },
    })
    assert.deepEqual(await mine('sec-a', admin, 'sh-dev'), {
      state: 'pending',
      amendment: false,
      signing: { url: null },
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
      (await mine('sec-b', eve))?.signing?.url,
      `https://sign.example.com/${third.id}/holder`,
    )
  })

  test('terms signed just as they changed are not accepted', async () => {
    await done(await issue('sec-c'))
    const first = await sentFor('sec-c')
    service.down = true
    await done(await modify('sec-c', { quantity: '2000' }))
    assert.equal((await mine('sec-c'))?.signing, null)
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
            template: null,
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
        amendment: false,
        signing: null,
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
    assert.deepEqual(await mine('sec-d'), {
      state: 'sending',
      amendment: false,
      signing: null,
    })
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
      await issue(
        'sec-e',
        draft({ agreement_template: 'another-connection:t1' }),
      ),
      422,
      /no longer available/,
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
    const put = async (chosen: string | null) =>
      call('PUT', '/securities/sec-f/agreement', {
        basedOn: (await latest()).seq,
        template: chosen,
      })
    await done(await put(template))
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

  test('a changed template affects only what is sent afterwards', async () => {
    await done(await issue('sec-h'))
    const { id } = await sentFor('sec-h')
    service.template = {
      fields: [{ id: 'f9', name: 'Quantity', signerId: 'holder', crops: true }],
    }
    sign(id)
    await eventually(async () => assert.ok(await isAccepted('sec-h')))
    await done(await issue('sec-i'))
    await eventually(async () =>
      assert.match(
        (await documentsOf('sec-i'))[0]!.problem ?? '',
        /would cut off a long value/,
      ),
    )
    service.template = {}
    await sentFor('sec-i')
  })

  test('a plan’s default is a template of the connected service', async () => {
    const choose = async (chosen: string | null) =>
      call('PUT', '/plans/plan-2023/agreement/stock', {
        basedOn: (await latest()).seq,
        template: chosen,
        name: 'Stock agreement',
      })
    await refused(
      await choose('another-connection:t1'),
      422,
      /no longer available/,
    )
    await done(await choose(template))
    assert.deepEqual((await json<Signing>('/signing')).plans, {
      'plan-2023': { stock: template },
    })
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

  describe('amending a signed agreement', () => {
    const amendmentFields = [
      { id: 'a1', name: 'Changes', signerId: 'holder', crops: false },
      { id: 'a2', name: 'Effective date', signerId: 'holder', crops: false },
    ]
    const change = async (
      id: string,
      changes: Record<string, string>,
      rest: Record<string, unknown> = {},
    ) =>
      call('PUT', `/securities/${id}`, {
        basedOn: (await latest()).seq,
        changes,
        reason: 'amendment',
        effectiveDate: today,
        ...rest,
      })
    const send = async (id: string, ref: string | null = template) =>
      call('PUT', `/securities/${id}/agreement`, {
        basedOn: (await latest()).seq,
        template: ref,
      })
    const waiting = async (cookie = dev) =>
      json<string[]>(
        `/my-equity/amendments?basedOn=${(await latest()).seq}`,
        cookie,
      )
    const signedState = async (id: string) =>
      json<SignedTerms | null>(
        `/securities/${id}/amendment?basedOn=${(await latest()).seq}`,
      )
    const signed = async (id: string) => {
      await done(await issue(id))
      const { id: documentId } = await sentFor(id)
      sign(documentId)
      await eventually(async () => assert.ok(await isAccepted(id)))
      return documentId
    }
    const effective = new Intl.DateTimeFormat('en-US', {
      dateStyle: 'long',
      timeZone: 'UTC',
    }).format(new Date(`${today}T00:00:00Z`))

    test('R-AMEND-1: a change to a signed term shows until its amendment is signed', async () => {
      const original = await signed('sec-am')
      assert.deepEqual((await signedState('sec-am'))?.changes, [])
      await refused(await send('sec-am'), 409, /nothing to be signed/)

      await done(await change('sec-am', { share_price: '0.40' }))
      assert.deepEqual((await signedState('sec-am'))?.changes, [])

      service.template = { fields: amendmentFields }
      const previous = (await latest()).seq
      await done(
        await change(
          'sec-am',
          { quantity: '1200' },
          { amendment: { template } },
        ),
      )
      assert.deepEqual((await signedState('sec-am'))?.changes, [
        { name: 'quantity', before: '1,000', after: '1,200', effective: today },
      ])
      const first = await sentFor('sec-am', original)
      assert.deepEqual(first.request.values, {
        a1: `Quantity changes from “1,000” to “1,200”, effective ${effective}.`,
        a2: effective,
      })
      assert.equal((await mine('sec-am'))?.amendment, true)
      assert.deepEqual(await mine('sec-am', admin, 'sh-dev'), {
        state: 'pending',
        amendment: true,
        signing: { url: null },
        mismatch: true,
      })
      assert.deepEqual(await waiting(), ['sec-am'])
      assert.deepEqual(await waiting(eve), [])
      await refused(
        await call(
          'GET',
          `/my-equity/amendments?basedOn=${previous}`,
          undefined,
          dev,
        ),
        409,
        /cap table has changed/,
      )

      await done(await change('sec-am', { quantity: '1300' }))
      const second = await sentFor('sec-am', first.id)
      assert.equal(service.sent.get(first.id)!.status.state, 'declined')
      assert.match(second.request.values['a1']!, /from “1,000” to “1,300”/)

      const acceptance = await isAccepted('sec-am')
      const documents = (await latest()).package.documents.length
      sign(second.id)
      await eventually(async () =>
        assert.deepEqual((await signedState('sec-am'))?.changes, []),
      )
      const { package: pkg } = await latest()
      assert.equal(pkg.documents.length, documents + 1)
      assert.deepEqual(await isAccepted('sec-am'), acceptance)
      assert.equal(await mine('sec-am'), null)
      assert.deepEqual(await waiting(), [])

      // The amendment didn't show the quantity in a field of its own, and still agreed it.
      await done(await change('sec-am', { quantity: '1000' }))
      assert.deepEqual(
        (await signedState('sec-am'))?.changes.map(c => [c.before, c.after]),
        [['1,300', '1,000']],
      )
    })

    test('R-AMEND-2: an amendment stops when the terms match again, or when an admin stops it', async () => {
      const original = await signed('sec-back')
      service.template = { fields: amendmentFields }
      await done(await change('sec-back', { quantity: '900' }))
      assert.deepEqual(await mine('sec-back'), {
        state: null,
        amendment: false,
        signing: null,
        mismatch: true,
      })
      await done(await send('sec-back'))
      const { id } = await sentFor('sec-back', original)
      await done(await change('sec-back', { quantity: '1000' }))
      await eventually(async () => {
        assert.equal(service.sent.get(id)!.status.state, 'declined')
        assert.deepEqual(await documentsOf('sec-back'), [])
      })
      await done(await change('sec-back', { quantity: '800' }))
      const { seq } = await latest()
      assert.deepEqual(await waiting(), [])
      await done(await send('sec-back'))
      await sentFor('sec-back', id)
      assert.deepEqual(await waiting(), ['sec-back'])
      await done(await send('sec-back', null))
      assert.deepEqual(await waiting(), [])
      assert.equal((await latest()).seq, seq)
      assert.deepEqual(await documentsOf('sec-back'), [])
      assert.equal((await signedState('sec-back'))?.changes.length, 1)
      assert.equal((await mine('sec-back'))?.mismatch, true)
    })

    test('R-AMEND-2: a template showing only the new value and date is not sent', async () => {
      const original = await signed('sec-out')
      service.template = {
        fields: [
          { id: 'f2', name: 'Quantity', signerId: 'holder', crops: false },
          amendmentFields[1]!,
        ],
      }
      const { problem } = await json<{ problem: string }>(
        `/signing/templates/${encodeURIComponent(template)}/stock?amendment`,
      )
      assert.match(problem, /text field named “Changes”/)
      await done(await change('sec-out', { quantity: '700' }))
      await done(await send('sec-out'))
      await eventually(async () => {
        const [document] = await documentsOf('sec-out')
        assert.match(document?.problem ?? '', /text field named “Changes”/)
        assert.equal(document?.documentId, null)
      })
      assert.equal(service.sent.get(original)?.status.state, 'signed')
      await done(await send('sec-out', null))
    })

    test('R-AMEND-2: an amendment to a countersigned agreement needs a countersigner', async () => {
      const id = 'sec-amendment-countersigners'
      const original = await signed(id)
      service.template = {
        fields: amendmentFields,
        signers: [{ id: 'holder', name: 'Holder', email: null }],
      }
      await done(await change(id, { quantity: '900' }))
      await done(await send(id))
      await eventually(async () => {
        const [document] = await documentsOf(id)
        assert.match(document?.problem ?? '', /Add a signer for the company/)
        assert.equal(document?.documentId, null)
      })
      // Whoever signs for the company now may not be who did then.
      service.template = {
        fields: amendmentFields,
        signers: [
          { id: 'holder', name: 'Holder', email: null },
          { id: 'company', name: 'Company', email: 'new-boss@example.com' },
        ],
      }
      const sent = await sentFor(id, original)
      assert.equal(sent.request.signers.length, 2)
      await done(await send(id, null))
    })

    test('R-AMEND-2: a completed amendment is recorded before its replacement is sent', async () => {
      const id = 'sec-concurrent-amendment'
      const original = await signed(id)
      const acceptance = await isAccepted(id)
      const attachments = (await latest()).package.documents.length
      service.template = { fields: amendmentFields }
      await done(await change(id, { quantity: '1200' }))
      await done(await send(id))
      const first = await sentFor(id, original)
      service.down = true
      try {
        sign(first.id)
        await done(await change(id, { quantity: '1300' }))
      } finally {
        service.down = false
      }
      const second = await sentFor(id, first.id)
      assert.match(second.request.values['a1']!, /from “1,200” to “1,300”/)
      assert.equal((await latest()).package.documents.length, attachments + 1)
      assert.deepEqual(await isAccepted(id), acceptance)
      await done(await send(id, null))
    })

    test('R-AMEND-2: a change whose edit names no date is dated the day it was saved', async () => {
      const id = 'sec-undated'
      const classId = 'cls-common'
      const name = (await latest()).package.stockClasses.find(
        c => c.id === classId,
      )!.name
      const rename = async (name: string) =>
        done(
          await call('PUT', `/objects/stockClass/${classId}`, {
            basedOn: (await latest()).seq,
            values: { name },
          }),
        )
      service.template = {
        fields: [
          {
            id: 'class',
            name: 'Stock class',
            signerId: 'holder',
            crops: false,
          },
          {
            id: 'quantity',
            name: 'Quantity',
            signerId: 'holder',
            crops: false,
          },
        ],
      }
      await signed(id)
      await done(
        await change(id, { quantity: '1100' }, { effectiveDate: '2025-08-01' }),
      )
      await rename(`${name} renamed`)
      try {
        const status = await signedState(id)
        assert.deepEqual(status?.changes, [
          {
            name: 'stock_class',
            before: name,
            after: `${name} renamed`,
            effective: today,
          },
          {
            name: 'quantity',
            before: '1,000',
            after: '1,100',
            effective: '2025-08-01',
          },
        ])
        service.template = { fields: amendmentFields }
        await done(await send(id))
        await eventually(async () => {
          const [document] = await documentsOf(id)
          assert.match(document?.problem ?? '', /value for: Effective date/)
        })
        service.template = { fields: [amendmentFields[0]!] }
        await eventually(async () =>
          assert.equal((await documentsOf(id))[0]?.state, 'pending'),
        )
        await done(await send(id, null))
      } finally {
        await rename(name)
      }
    })

    test('R-AMEND-1: the Modify preview reads signed terms at its own ledger version', async () => {
      const id = 'sec-amendment-preview'
      await signed(id)
      const { seq } = await latest()
      assert.deepEqual((await signedState(id))?.changes, [])
      await done(await change(id, { quantity: '800' }))
      const outdated = await call(
        'GET',
        `/securities/${id}/amendment?basedOn=${seq}`,
      )
      assert.equal(outdated.status, 409)
      assert.equal((await signedState(id))?.changes[0]?.after, '800')
    })

    test('nothing changes when the amendment sent with it can’t be', async () => {
      await signed('sec-same')
      const { seq } = await latest()
      await refused(
        await change(
          'sec-same',
          { share_price: '0.50' },
          { amendment: { template } },
        ),
        422,
        /match its signed agreement/,
      )
      assert.equal((await latest()).seq, seq)
    })
  })

  test('a service is disconnected once nothing waits to be signed', async () => {
    const { service: connected } = await json<Signing>('/signing')
    assert.ok(connected)
    const disconnect = () =>
      call('DELETE', '/signing/service', { connectionId: connected.id })
    await refused(await disconnect(), 409, /waiting to be signed/)
    for (const id of ['sec-b', 'sec-d', 'sec-i'])
      await done(
        await call('PUT', `/securities/${id}/agreement`, {
          basedOn: (await latest()).seq,
          template: null,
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
    // One declined before it was paused must not outlive the connection either.
    await done(await issue('sec-declined'))
    const declined = await sentFor('sec-declined')
    service.sent.get(declined.id)!.status = { state: 'declined' }
    await eventually(async () =>
      assert.equal((await documentsOf('sec-declined'))[0]!.state, 'declined'),
    )
    service.down = true
    await done(await issue('sec-unsent'))
    await eventually(async () =>
      assert.match(
        (await documentsOf('sec-unsent'))[0]?.problem ?? '',
        /can’t be reached/,
      ),
    )
    assert.equal((await json<Signing>('/signing')).stuck, true)
    const unsent = await latest()
    await done(
      await call('POST', '/transactions', {
        basedOn: unsent.seq,
        transactions: cancellation(
          unsent.package,
          'sec-unsent',
          {
            date: today,
            quantity: '1000',
            reason: 'Cancelled before sending',
            returnToPool: false,
          },
          () => 'tx-cancel-unsent',
        ),
        note: 'Cancelled before sending',
      }),
    )
    service.down = false
    await eventually(async () => {
      const { open, stuck, documents } = await json<Signing>('/signing')
      assert.deepEqual(open, [])
      assert.ok(documents.find(d => d.securityId === 'sec-unsent')?.problem)
      assert.equal(stuck, false)
    })
    await done(await disconnect())
    assert.equal(await mine('sec-declined'), null)
    const { service: after, plans, documents } = await json<Signing>('/signing')
    assert.deepEqual([after, plans], [undefined, {}])
    assert.equal(
      documents.some(({ securityId }) =>
        ['sec-paused', 'sec-unsent'].includes(securityId),
      ),
      false,
    )
    // A template chosen from the old connection isn't taken for the new one's.
    await done(
      await call('PUT', '/signing/service', {
        kind: 'docuseal',
        address: 'https://new.example.com',
        apiKey: 'k',
      }),
    )
    await refused(await issue('sec-j'), 422, /no longer available/)
  })

  test('a document still open at the service blocks disconnecting, even while paused', async () => {
    const [listed] = await json<{ id: string }[]>('/signing/templates')
    await done(await issue('sec-k', draft({ agreement_template: listed!.id })))
    await sentFor('sec-k')
    const row = await latest()
    service.down = true
    await done(
      await call('POST', '/transactions', {
        basedOn: row.seq,
        transactions: cancellation(
          row.package,
          'sec-k',
          { date: today, quantity: '1000', reason: 'x', returnToPool: false },
          () => 'tx-cancel-k',
        ),
        note: 'x',
      }),
    )
    const { service: connected } = await json<Signing>('/signing')
    assert.ok(connected)
    await refused(
      await call('DELETE', '/signing/service', { connectionId: connected.id }),
      409,
      /waiting to be signed/,
    )
  })

  test('a service gone for good is disconnected by abandoning its agreements', async () => {
    const [{ id }] = await json<[{ id: string }]>('/signing/templates')
    await done(await issue('sec-abandoned', draft({ agreement_template: id })))
    await sentFor('sec-abandoned')
    await eventually(async () =>
      assert.equal((await json<Signing>('/signing')).open.length, 1),
    )
    const { service: connected, open } = await json<Signing>('/signing')
    assert.ok(connected)
    const connectionId = connected.id
    await done(await issue('sec-later', draft({ agreement_template: id })))
    await sentFor('sec-later')
    service.down = true
    await refused(
      await call('DELETE', '/signing/service', { connectionId }),
      409,
      /waiting to be signed/,
    )
    await refused(
      await call('DELETE', '/signing/service', { connectionId, abandon: open }),
      409,
      /open documents changed/,
    )
    const { open: abandon } = await json<Signing>('/signing')
    assert.equal(abandon.length, 2)
    await done(
      await call('DELETE', '/signing/service', { connectionId, abandon }),
    )
    const after = await json<Signing>('/signing')
    assert.deepEqual([after.service, after.open], [undefined, []])
    assert.deepEqual(await documentsOf('sec-abandoned'), [])
    // Nothing is left to sign, so the holder accepts as if there had been no agreement.
    assert.equal(await mine('sec-abandoned'), null)
    await done(
      await call(
        'POST',
        '/my-equity/acceptances',
        { securityId: 'sec-abandoned', basedOn: (await latest()).seq },
        dev,
      ),
    )
  })

  test('a retired holder link cannot observe the replacement ledger’s version', async () => {
    const prior = (await latest()).seq
    const replacement = await call('PUT', '/package', {
      package: referenceCompany,
      note: 'Reimported',
      basedOn: prior,
    })
    await done(replacement)
    const { seq } = (await replacement.json()) as { seq: number }

    for (const basedOn of [prior, seq]) {
      const response = await call(
        'GET',
        `/my-equity/amendments?basedOn=${basedOn}`,
        undefined,
        dev,
      )
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), [])
    }
  })
})
