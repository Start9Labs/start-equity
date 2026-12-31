import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  addDays,
  documentsForHolder,
  emptyDraft,
  issuanceOf,
  type DraftValue,
  type Package,
} from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from '../app.ts'
import { setUser } from '../auth.ts'
import { openDatabase } from '../db.ts'
import { readConsentTemplate } from './consents.ts'
import type {
  DocumentStatus,
  SendRequest,
  SigningService,
  TemplateDetails,
} from './service.ts'

const PASSWORD = 'correct horse battery'
const today = new Date().toISOString().slice(0, 10)
const directors = [
  { id: 'd1', name: 'Director 1', email: 'one@example.com' },
  { id: 'd2', name: 'Director 2', email: 'two@example.com' },
]
const boardTemplate: TemplateDetails = {
  id: 't1',
  name: 'Board consent',
  fields: [
    { id: 'f1', name: 'Company name', signerId: 'd1', crops: false },
    { id: 'f2', name: 'Grants', signerId: 'd1', crops: false },
  ],
  signers: directors,
}
const option: DraftValue = {
  ...emptyDraft('equity_compensation', 'USD'),
  stakeholder_id: 'sh-dev',
  date: today,
  stock_plan_id: 'plan-2023',
  compensation_type: 'OPTION_NSO',
  quantity: '1000',
  price: '0.35',
  expiration_date: '2035-01-15',
}

interface Row {
  id: string
  revision: number
  problem: string | null
  board: { consentId: number; state: string; approvedOn: string | null } | null
}
interface Open {
  id: number
  state: string
  signed: number
  problem: string | null
  notice: string | null
  links: { name: string; url: string }[] | null
  drafts: string[]
}

async function fixture(t: TestContext, mail?: { to: string; text: string }[]) {
  const sent = new Map<
    string,
    { request: SendRequest; status: DocumentStatus }
  >()
  const state = { template: boardTemplate, signsFirst: false }
  const service: SigningService = {
    templates: async () => [{ id: 't1', name: 'Board consent' }],
    template: async () => state.template,
    async send(request) {
      const id = `doc${sent.size + 1}`
      sent.set(id, { request, status: { state: 'pending', signed: 0 } })
      return {
        id,
        links: Object.fromEntries(
          request.signers.map(s => [s.id, `https://sign.example.com/${s.id}`]),
        ),
      }
    },
    status: async id => sent.get(id)!.status,
    signed: async id => [
      { name: 'Board consent', bytes: Buffer.from(`%PDF-${id}`) },
    ],
    async cancel(id) {
      const document = sent.get(id)!
      if (state.signsFirst) document.status = { state: 'signed', on: today }
      if (document.status.state === 'pending')
        document.status = { state: 'declined' }
      return document.status
    },
  }
  const db = openDatabase(':memory:')
  setUser(db, 'admin', PASSWORD, 'admin')
  const data = mkdtempSync(join(tmpdir(), 'start-equity-'))
  const app = createApp(db, {
    files: data,
    connect: () => service,
    signingInterval: 20,
    ...(mail && {
      mailer: async (to: string, _subject: string, text: string) => {
        if (to === 'two@example.com') throw new Error('refused')
        mail.push({ to, text })
      },
    }),
  }).listen(0)
  t.after(() => {
    app.close()
    rmSync(data, { recursive: true, force: true })
  })
  const url = `http://127.0.0.1:${(app.address() as AddressInfo).port}/_api`
  let cookie = ''
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    status = 0,
  ) => {
    const response = await fetch(url + path, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await response.text()
    if (status) assert.equal(response.status, status, text)
    else assert.ok(response.ok, `${response.status} ${text}`)
    cookie ||= response.headers.get('set-cookie')?.split(';')[0] ?? ''
    return text && text !== 'OK' && /^[[{"n]/.test(text) && JSON.parse(text)
  }
  await call('POST', '/session', { username: 'admin', password: PASSWORD })
  await call('PUT', '/package', { package: referenceCompany, note: 'x' })
  await call('PUT', '/signing/service', {
    kind: 'docuseal',
    address: 'https://sign.example.com',
    apiKey: 'key',
  })
  const [{ id: template }] = await call('GET', '/signing/templates')

  const latest = (): Promise<{ seq: number; package: Package }> =>
    call('GET', '/package')
  const rows = (): Promise<Row[]> => call('GET', '/drafts')
  const row = async (id: string) => (await rows()).find(r => r.id === id)!
  const open = (): Promise<Open[]> => call('GET', '/board-consents')
  const save = async (
    id: string,
    fields: DraftValue,
    more: object = {},
    status = 0,
  ) =>
    call(
      'PUT',
      `/drafts/${id}`,
      {
        fields,
        revision: (await row(id))?.revision ?? null,
        basedOn: (await latest()).seq,
        ...more,
      },
      status,
    )
  const consent = async (ids: string[], body: object, status = 0) => {
    const all = await rows()
    return call(
      'POST',
      '/board-consents',
      {
        basedOn: (await latest()).seq,
        drafts: ids.map(id => {
          const { revision, board } = all.find(r => r.id === id)!
          return {
            id,
            revision,
            approvedConsent:
              board?.state === 'approved' ? board.consentId : null,
          }
        }),
        ...body,
      },
      status,
    )
  }
  const issue = async (
    id: string,
    fields: DraftValue,
    approvedOn: string | null,
    status = 0,
  ) =>
    call(
      'POST',
      `/drafts/${id}/issue`,
      {
        basedOn: (await latest()).seq,
        fields,
        revision: (await row(id)).revision,
        approvedOn,
      },
      status,
    )
  return {
    sent,
    state,
    call,
    latest,
    row,
    open,
    save,
    consent,
    issue,
    template,
    byTemplate: { template, signers: directors },
  }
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

test('a consent template names its directors and a Grants field', () => {
  const problem = (change: Partial<TemplateDetails>, reason: RegExp) => {
    const reading = readConsentTemplate({ ...boardTemplate, ...change })
    assert.ok('problem' in reading)
    assert.match(reading.problem, reason)
  }
  problem({ fields: boardTemplate.fields.slice(0, 1) }, /named “Grants”/)
  problem(
    { fields: [{ ...boardTemplate.fields[0]!, crops: true }] },
    /cut off a long value/,
  )
  problem(
    {
      signers: [
        { ...directors[0]!, email: null },
        { id: 'd2', name: 'Director 1', email: null },
      ],
    },
    /Give them different names/,
  )
  problem(
    {
      signers: [directors[0]!, { ...directors[1]!, email: 'One@example.com' }],
    },
    /Two signers/,
  )
  problem({ signers: [] }, /signer for everyone/)
  problem(
    {
      signers: [directors[0]!, { ...directors[1]!, requiresSignature: false }],
    },
    /Require a signature from Director 2/,
  )
})

test('R-BOARD-4, R-BOARD-5: everyone signs, then an admin issues with the approval date', async t => {
  const f = await fixture(t)
  assert.deepEqual(
    await f.call(
      'GET',
      `/signing/templates/${encodeURIComponent(f.template)}/board_consent`,
    ),
    {
      name: 'Board consent',
      fills: ['company_name', 'grants'],
      left: [],
      others: directors.map(({ name, email }) => ({ name, email })),
    },
  )
  await f.save('a', option)
  await f.save('b', { ...option, stakeholder_id: 'sh-eve', quantity: '2000' })
  await f.consent(['a', 'b'], { ...f.byTemplate, signers: [directors[0]] }, 409)
  await f.consent(['a', 'b'], f.byTemplate)
  await eventually(async () =>
    assert.equal((await f.open())[0]?.state, 'pending'),
  )
  const { entries }: { entries: { action: string; note: string | null }[] } =
    await f.call('GET', '/activity')
  assert.equal(
    entries.find(({ action }) => action === 'board_consent.sent')?.note,
    '“Board consent”, to Director 1 (one@example.com), Director 2 (two@example.com)',
  )
  const { request } = f.sent.get('doc1')!
  assert.equal(request.values['f1'], referenceCompany.issuer.legal_name)
  assert.match(request.values['f2']!, /^1\. Dev Patel; .*\n2\. /)
  assert.deepEqual(request.wrapFields, ['f2'])
  assert.deepEqual((await f.open())[0]!.drafts, ['a', 'b'])
  await f.issue('a', option, null, 409)
  await f.consent(['a'], f.byTemplate, 409)

  f.sent.get('doc1')!.status = { state: 'pending', signed: 1 }
  await eventually(async () => assert.equal((await f.open())[0]?.signed, 1))
  f.sent.get('doc1')!.status = { state: 'signed', on: today }
  await eventually(async () =>
    assert.equal((await f.row('a')).board?.approvedOn, today),
  )
  assert.deepEqual(await f.open(), [])

  await f.issue('a', option, null, 409)
  await f.issue('a', option, today)
  const { package: pkg } = await f.latest()
  assert.equal(issuanceOf(pkg, 'a')?.board_approval_date, today)
  const kept = pkg.documents.filter(d => d.path?.startsWith('Board consents/'))
  assert.equal(kept.length, 1)
  assert.equal(kept[0]!.path, `Board consents/${today} Board consent.pdf`)
  assert.ok(
    !documentsForHolder(pkg, 'sh-dev').some(
      ({ doc }) => doc.id === kept[0]!.id,
    ),
  )
  assert.equal((await f.row('b')).board?.approvedOn, today)
})

test('R-BOARD-4: whoever sends a consent gives the email addresses its template lacks', async t => {
  const mail: { to: string; text: string }[] = []
  const f = await fixture(t, mail)
  const [one, two] = directors as [
    (typeof directors)[number],
    (typeof directors)[number],
  ]
  f.state.template = {
    ...boardTemplate,
    signers: [
      { ...one, email: null },
      { ...two, name: one.name },
    ],
  }
  await f.save('a', option)
  const send = (entered: string, fixed: string, status = 0) =>
    f.consent(
      ['a'],
      {
        template: f.template,
        signers: [
          { name: one.name, email: fixed },
          { name: one.name, email: entered, enteredEmail: true },
        ],
      },
      status,
    )
  await send('', two.email, 422)
  await send('nobody', two.email, 422)
  await send('TWO@example.com', two.email, 422)
  await send('three@example.com', 'four@example.com', 409)
  assert.deepEqual(await f.open(), [])
  await send(' three@example.com ', two.email)
  await eventually(async () =>
    assert.equal((await f.open())[0]?.state, 'pending'),
  )
  assert.deepEqual(f.sent.get('doc1')!.request.signers, [
    { id: 'd1', name: one.name, email: 'three@example.com' },
    { id: 'd2', name: one.name, email: two.email },
  ])
  await eventually(async () =>
    assert.deepEqual(
      mail.map(({ to }) => to),
      ['three@example.com'],
    ),
  )
  assert.match(mail[0]!.text, /\/d1\b/)
})

test('R-BOARD-4: a change to a listed term ends the consent for every draft in it', async t => {
  const f = await fixture(t)
  await f.save('a', option)
  await f.save('b', { ...option, stakeholder_id: 'sh-eve' })
  await f.consent(['a', 'b'], f.byTemplate)
  await eventually(async () =>
    assert.equal((await f.open())[0]?.state, 'pending'),
  )
  const [{ id }] = (await f.open()) as [Open]
  await f.save('a', { ...option, custom_id: 'OPT-77' })
  assert.equal((await f.row('a')).board?.consentId, id)
  const changed = { ...option, quantity: '1500' }
  await f.save('a', changed, {}, 409)
  await f.save('a', changed, { endConsent: id })
  assert.equal((await f.row('a')).board, null)
  assert.equal((await f.row('b')).board, null)
  await eventually(async () =>
    assert.equal(f.sent.get('doc1')!.status.state, 'declined'),
  )
  await f.issue('b', { ...option, stakeholder_id: 'sh-eve' }, null)
  assert.ok(
    !('board_approval_date' in issuanceOf((await f.latest()).package, 'b')!),
  )
})

test('R-BOARD-4: once approved, a change ends one draft’s approval alone', async t => {
  const f = await fixture(t)
  await f.save('a', option)
  await f.save('b', { ...option, stakeholder_id: 'sh-eve' })
  await f.consent(['a', 'b'], { approvedOn: addDays(today, 1) }, 422)
  await f.consent(['a', 'b'], { approvedOn: addDays(today, -1) })
  const consentId = (await f.row('a')).board!.consentId
  const changed = { ...option, price: '0.36' }
  await f.save('a', changed, {}, 409)
  await f.save('a', changed, { endConsent: consentId })
  assert.equal((await f.row('a')).board, null)
  assert.equal((await f.row('b')).board?.state, 'approved')
})

test('R-BOARD-4: a selection cannot replace an approval the admin did not review', async t => {
  const f = await fixture(t)
  await f.save('a', option)
  const { revision } = await f.row('a')
  const { seq: basedOn } = await f.latest()
  await f.consent(['a'], { approvedOn: today })
  await f.call(
    'POST',
    '/board-consents',
    {
      basedOn,
      drafts: [{ id: 'a', revision, approvedConsent: null }],
      ...f.byTemplate,
    },
    409,
  )
  assert.equal((await f.row('a')).board?.approvedOn, today)
  await f.consent(['a'], f.byTemplate)
})

test('R-BOARD-2: a draft approved after its issue date takes the approval date', async t => {
  const f = await fixture(t)
  const earlier = { ...option, date: addDays(today, -5) }
  await f.save('a', earlier)
  await f.consent(['a'], { approvedOn: today })
  assert.match((await f.row('a')).problem!, /It was approved on/)
  await f.issue('a', earlier, today, 422)
  await f.save('a', option)
  assert.equal((await f.row('a')).problem, null)
  await f.issue('a', option, today)
})

test('a list too long for a page is refused', async t => {
  const f = await fixture(t)
  const ids = Array.from({ length: 25 }, (_, index) => `d${index}`)
  for (const id of ids) await f.save(id, option)
  assert.match(
    (await f.consent(ids, f.byTemplate, 422)).error,
    /Send fewer at once/,
  )
  await f.consent(ids.slice(0, 10), f.byTemplate)
  await f.consent(ids.slice(10), { approvedOn: today })
})

test('one refusal ends a consent, and its drafts can be sent again or issued', async t => {
  const f = await fixture(t)
  await f.save('a', option)
  await f.consent(['a'], f.byTemplate)
  await eventually(async () => assert.equal(f.sent.size, 1))
  f.sent.get('doc1')!.status = { state: 'declined' }
  await eventually(async () =>
    assert.equal((await f.row('a')).board?.state, 'declined'),
  )
  const [declined] = await f.open()
  assert.equal(declined!.state, 'declined')
  await f.consent(['a'], f.byTemplate)
  await eventually(async () => assert.equal(f.sent.size, 2))
  const [{ id }] = (await f.open()) as [Open]
  await f.call('DELETE', `/board-consents/${id}`)
  assert.equal((await f.row('a')).board, null)
  await f.call('DELETE', `/board-consents/${id}`, undefined, 409)
  await f.issue('a', option, null)
})

test('a consent signed before it could be stopped is kept but approves nothing', async t => {
  const f = await fixture(t)
  await f.save('a', option)
  await f.consent(['a'], f.byTemplate)
  await eventually(async () =>
    assert.equal((await f.open())[0]?.state, 'pending'),
  )
  const [{ id }] = (await f.open()) as [Open]
  f.state.signsFirst = true
  await f.call('DELETE', `/board-consents/${id}`)
  await eventually(async () =>
    assert.ok(
      (await f.latest()).package.documents.some(d =>
        d.path?.startsWith('Board consents/'),
      ),
    ),
  )
  assert.equal((await f.row('a')).board, null)
  await f.issue('a', option, null)
})

test('a recorded approval keeps its document with the company', async t => {
  const f = await fixture(t)
  await f.save('a', option)
  const document = { name: 'Minutes.pdf', md5: 'a'.repeat(32) }
  await f.consent(['a'], { approvedOn: today, document }, 400)
  const { md5 } = await f.call('PUT', '/files', 'bytes')
  const version = await f.consent(['a'], {
    approvedOn: today,
    document: { ...document, md5 },
  })
  const { seq, package: pkg } = await f.latest()
  assert.deepEqual(version, { seq, package: pkg })
  const added = pkg.documents.at(-1)!
  assert.equal(added.path, `Board consents/${today} Minutes.pdf`)
  assert.equal(added.related_objects?.[0]?.object_type, 'ISSUER')
  await f.call('POST', '/drafts/a/issue', {
    basedOn: version.seq,
    revision: (await f.row('a')).revision,
    fields: option,
    approvedOn: today,
  })
})

test('an unfinished draft can’t go to the board, and signers changed since stop the sending', async t => {
  const f = await fixture(t)
  await f.save('a', { ...option, quantity: '' })
  await f.consent(['a'], f.byTemplate, 422)
  await f.save('a', option)
  let reads = 0
  Object.defineProperty(f.state, 'template', {
    get: () =>
      ++reads > 1
        ? { ...boardTemplate, signers: directors.slice(0, 1) }
        : boardTemplate,
  })
  await f.consent(['a'], f.byTemplate)
  await eventually(async () =>
    assert.match((await f.open())[0]?.problem ?? '', /signers changed/),
  )
  assert.equal(f.sent.size, 0)
})

test('R-BOARD-4: removing a template address invalidates confirmation before queueing and dispatch', async t => {
  const f = await fixture(t)
  await f.save('a', option)
  const withoutAddress = {
    ...boardTemplate,
    signers: [{ ...directors[0]!, email: null }, directors[1]!],
  }
  f.state.template = withoutAddress
  await f.consent(['a'], f.byTemplate, 409)
  assert.deepEqual(await f.open(), [])

  let reads = 0
  Object.defineProperty(f.state, 'template', {
    get: () => (++reads === 1 ? boardTemplate : withoutAddress),
  })
  await f.consent(['a'], f.byTemplate)
  await eventually(async () =>
    assert.match((await f.open())[0]?.problem ?? '', /signers changed/),
  )
  assert.equal(f.sent.size, 0)
})

test('directors receive their own links after template reordering, and a failure is shown', async t => {
  const mail: { to: string; text: string }[] = []
  const f = await fixture(t, mail)
  await f.save('a', option)
  let reads = 0
  Object.defineProperty(f.state, 'template', {
    get: () =>
      ++reads === 1
        ? boardTemplate
        : { ...boardTemplate, signers: [...directors].reverse() },
  })
  await f.consent(['a'], f.byTemplate)
  await eventually(async () =>
    assert.match(
      (await f.open())[0]?.notice ?? '',
      /Couldn’t email Director 2/,
    ),
  )
  assert.deepEqual(
    mail.map(({ to }) => to),
    ['one@example.com'],
  )
  assert.match(mail[0]!.text, /https:\/\/sign\.example\.com\/d1\b/)
})

test('disconnecting counts an open consent, and abandoning frees its drafts', async t => {
  const f = await fixture(t)
  await f.save('a', option)
  await f.consent(['a'], f.byTemplate)
  await eventually(async () => assert.equal(f.sent.size, 1))
  const { service, open } = await f.call('GET', '/signing')
  assert.equal(open.length, 1)
  await f.call('DELETE', '/signing/service', { connectionId: service.id }, 409)
  await f.call('DELETE', '/signing/service', {
    connectionId: service.id,
    abandon: open,
  })
  assert.equal((await f.row('a')).board, null)
  assert.deepEqual(await f.open(), [])
})

test('replacing the cap table ends an open consent', async t => {
  const f = await fixture(t)
  await f.save('a', option)
  await f.consent(['a'], f.byTemplate)
  await eventually(async () => assert.equal(f.sent.size, 1))
  const { seq: basedOn } = await f.call('GET', '/package')
  await f.call('PUT', '/package', {
    package: referenceCompany,
    note: 'again',
    basedOn,
  })
  await eventually(async () =>
    assert.equal(f.sent.get('doc1')!.status.state, 'declined'),
  )
})
