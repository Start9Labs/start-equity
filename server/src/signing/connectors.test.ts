import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, describe, test } from 'node:test'
import { docuseal } from './docuseal.ts'
import { documenso } from './documenso.ts'

/** Answers by `METHOD /path`, shaped as Documenso 2.23.1 and DocuSeal 3.4.4 gave them. */
let answers: Record<string, unknown> = {}
let asked: { route: string; body: string; key: string | undefined }[] = []
const server = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', chunk => chunks.push(chunk))
  req.on('end', () => {
    const route = `${req.method} ${req.url}`
    asked.push({
      route,
      body: Buffer.concat(chunks).toString(),
      key: String(req.headers['authorization'] ?? req.headers['x-auth-token']),
    })
    const answer = answers[route]
    if (answer === undefined) {
      res.writeHead(404).end('{"error":"Not found"}')
    } else if (typeof answer === 'number') {
      res.writeHead(answer, { location: 'http://127.0.0.1:1/' }).end()
    } else if (Buffer.isBuffer(answer)) {
      res.end(answer)
    } else {
      res.end(JSON.stringify(answer))
    }
  })
})
let address = ''
before(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
after(() => server.close())
beforeEach(() => {
  answers = {}
  asked = []
})

const signers = [
  { id: '1', name: 'Dev Patel', email: 'Dev@example.com' },
  { id: '2', name: 'Ada Boss', email: 'boss@example.com' },
]

describe('documenso', () => {
  const signing = () => documenso(`${address}/`, 'key')

  test('reads a template: which fields crop, and who is a placeholder', async () => {
    answers['GET /api/v2/envelope/envelope_t'] = {
      type: 'TEMPLATE',
      title: 'Options',
      fields: [
        {
          id: 1,
          type: 'TEXT',
          recipientId: 1,
          fieldMeta: { label: 'Holder', overflow: 'auto' },
        },
        { id: 2, type: 'TEXT', recipientId: 1, fieldMeta: { label: 'Shares' } },
        { id: 3, type: 'SIGNATURE', fieldMeta: null },
      ],
      recipients: [
        {
          id: 1,
          name: 'Holder',
          email: 'recipient.1@documenso.com',
          role: 'SIGNER',
        },
        { id: 2, name: 'Company', email: 'boss@example.com', role: 'SIGNER' },
        { id: 3, name: 'Lawyer', email: 'law@example.com', role: 'CC' },
        {
          id: 4,
          name: 'Reviewer',
          email: 'review@example.com',
          role: 'APPROVER',
        },
      ],
    }
    assert.deepEqual(await signing().template('envelope_t'), {
      id: 'envelope_t',
      name: 'Options',
      fields: [
        { id: '1', name: 'Holder', signerId: '1', crops: false },
        { id: '2', name: 'Shares', signerId: '1', crops: true },
      ],
      signers: [
        { id: '1', name: 'Holder', email: null },
        { id: '2', name: 'Company', email: 'boss@example.com' },
        {
          id: '4',
          name: 'Reviewer',
          email: 'review@example.com',
          requiresSignature: false,
        },
      ],
    })
    assert.equal(asked[0]!.key, 'key')
  })

  const sendTemplate = {
    type: 'TEMPLATE',
    fields: [
      {
        id: 1,
        type: 'TEXT',
        fieldMeta: { label: 'Holder name', overflow: 'auto' },
      },
    ],
    recipients: [
      { id: 1, role: 'SIGNER' },
      { id: 2, role: 'SIGNER' },
    ],
  }

  test('sends without email, and pairs each signer with their link', async () => {
    answers['GET /api/v2/envelope/envelope_t'] = sendTemplate
    answers['POST /api/v2/envelope/use'] = { id: 'envelope_d' }
    const place = { envelopeItemId: 'item', page: 2 }
    const fieldMeta = { label: 'Holder name', text: 'Dev Patel' }
    answers['GET /api/v2/envelope/envelope_d'] = {
      fields: [
        {
          ...place,
          id: 9,
          type: 'TEXT',
          recipientId: 7,
          positionX: '11.8',
          positionY: '20',
          width: '30',
          height: '5',
          fieldMeta,
        },
        { ...place, id: 10, type: 'SIGNATURE', recipientId: 8 },
      ],
      recipients: [
        { id: 7, role: 'SIGNER' },
        { id: 8, role: 'SIGNER' },
        { id: 9, role: 'CC' },
      ],
    }
    answers['POST /api/v2/envelope/field/update-many'] = { data: [] }
    answers['POST /api/v2/envelope/field/create-many'] = { data: [] }
    answers['POST /api/v2/envelope/distribute'] = {
      recipients: [
        { id: 8, email: 'boss@example.com', signingUrl: 'https://s/2' },
        { id: 7, email: 'dev@example.com', signingUrl: 'https://s/1' },
      ],
    }
    const sent = await signing().send({
      template: await signing().template('envelope_t'),
      reference: 'OPT-1',
      signers,
      values: { 1: 'Dev Patel' },
    })
    assert.deepEqual(sent, {
      id: 'envelope_d',
      links: { 1: 'https://s/1', 2: 'https://s/2' },
    })
    assert.match(
      asked[1]!.body,
      /"prefillFields":\[\{"id":1,"type":"text","value":"Dev Patel"\}\]/,
    )
    const locked = {
      ...fieldMeta,
      type: 'text',
      readOnly: true,
      required: false,
    }
    assert.deepEqual(JSON.parse(asked[3]!.body).data, [
      { id: 9, type: 'TEXT', fieldMeta: locked },
    ])
    assert.deepEqual(JSON.parse(asked[4]!.body), {
      envelopeId: 'envelope_d',
      data: [
        {
          ...place,
          recipientId: 8,
          type: 'TEXT',
          positionX: 11.8,
          positionY: 20,
          width: 30,
          height: 5,
          fieldMeta: locked,
        },
      ],
    })
    assert.match(asked[5]!.body, /"distributionMethod":"NONE"/)
  })

  test('wraps a designated field even with one grant', async () => {
    answers['GET /api/v2/envelope/envelope_t'] = sendTemplate
    answers['POST /api/v2/envelope/use'] = { id: 'envelope_d' }
    const fieldMeta = {
      label: 'Holder name',
      overflow: 'crop',
      text: 'One grant in a single line',
    }
    answers['GET /api/v2/envelope/envelope_d'] = {
      fields: [{ id: 9, type: 'TEXT', recipientId: 7, fieldMeta }],
      recipients: [{ id: 7, role: 'SIGNER' }],
    }
    answers['POST /api/v2/envelope/field/update-many'] = { data: [] }
    answers['POST /api/v2/envelope/distribute'] = {
      recipients: signers.map(({ email }) => ({ email, signingUrl: 'x' })),
    }
    await signing().send({
      template: await signing().template('envelope_t'),
      reference: 'OPT-1',
      signers,
      values: { 1: fieldMeta.text },
      wrapFields: ['1'],
    })
    assert.deepEqual(JSON.parse(asked[3]!.body).data, [
      {
        id: 9,
        type: 'TEXT',
        fieldMeta: {
          ...fieldMeta,
          type: 'text',
          readOnly: true,
          required: false,
          overflow: 'vertical',
        },
      },
    ])
  })

  test('says how many have signed so far', async () => {
    answers['GET /api/v2/envelope/envelope_d'] = {
      status: 'PENDING',
      recipients: [
        { role: 'SIGNER', signingStatus: 'SIGNED' },
        { role: 'SIGNER', signingStatus: 'NOT_SIGNED' },
        { role: 'CC', signingStatus: 'SIGNED' },
      ],
    }
    assert.deepEqual(await signing().status('envelope_d'), {
      state: 'pending',
      signed: 1,
    })
  })

  test('cancelling says when it was signed first, and does nothing twice', async () => {
    const route = 'GET /api/v2/envelope/envelope_d'
    answers[route] = {
      status: 'COMPLETED',
      completedAt: '2026-12-24T18:43:57.569Z',
    }
    assert.deepEqual(await signing().cancel('envelope_d'), {
      state: 'signed',
      on: '2026-12-24',
    })
    answers[route] = { status: 'CANCELLED' }
    assert.deepEqual(await signing().cancel('envelope_d'), {
      state: 'declined',
    })
    assert.ok(asked.every(({ route }) => route.startsWith('GET')))
  })
})

describe('docuseal', () => {
  const signing = () => docuseal(address, 'key')
  const template = {
    name: 'Options',
    slug: 'tpl',
    submitters: [
      { name: 'Holder', uuid: 'a' },
      { name: 'Company', uuid: 'b' },
    ],
    fields: [
      { name: 'Shares', type: 'text', submitter_uuid: 'a' },
      { name: 'Title', type: 'text', submitter_uuid: 'b' },
      { name: 'Signature', type: 'signature', submitter_uuid: 'a' },
    ],
  }

  test('a template role requires a signature only with an unconditional required signature field', async () => {
    answers['GET /api/templates/1'] = {
      ...template,
      schema: [{ attachment_uuid: 'document' }],
      fields: [
        ...template.fields,
        {
          type: 'signature',
          submitter_uuid: 'a',
          required: true,
          areas: [{ attachment_uuid: 'document' }],
        },
        {
          type: 'signature',
          submitter_uuid: 'b',
          required: false,
          areas: [{ attachment_uuid: 'document' }],
        },
      ],
    }
    const { signers } = await signing().template('1:tpl')
    assert.equal(signers[0]?.requiresSignature, undefined)
    assert.equal(signers[1]?.requiresSignature, false)
  })

  test('sends fields and returns links by template signer UUID', async () => {
    answers['GET /api/templates?limit=100&folder=StartEquity'] = {
      data: [{ id: 1, ...template }],
    }
    answers['GET /api/templates/1'] = template
    answers['POST /api/submissions'] = [
      {
        submission_id: 4,
        role: 'Company',
        uuid: 'b',
        slug: 'co',
        embed_src: 'https://s/c',
      },
      {
        submission_id: 4,
        role: 'Holder',
        uuid: 'a',
        slug: 'sub',
        embed_src: 'https://s/h',
      },
    ]
    const api = signing()
    const [listed] = await api.templates()
    assert.equal(listed?.id, '1:tpl')
    const selected = await api.template(listed!.id)
    const sent = await api.send({
      template: selected,
      reference: 'OPT-1',
      signers: [
        { ...signers[0]!, id: selected.signers[0]!.id },
        { ...signers[1]!, id: selected.signers[1]!.id },
      ],
      values: { Shares: '1,000', Title: 'CEO' },
    })
    assert.deepEqual(sent, {
      id: '4:co',
      links: { a: 'https://s/h', b: 'https://s/c' },
    })
    const body = JSON.parse(asked[2]!.body)
    assert.equal(body.template_id, 1)
    assert.equal(body.send_email, false)
    assert.deepEqual(
      body.submitters.map(
        ({ uuid, fields }: { uuid: string; fields: unknown }) => ({
          uuid,
          fields,
        }),
      ),
      [
        {
          uuid: 'a',
          fields: [{ name: 'Shares', default_value: '1,000', readonly: true }],
        },
        {
          uuid: 'b',
          fields: [{ name: 'Title', default_value: 'CEO', readonly: true }],
        },
      ],
    )
  })

  test('says how many have signed so far', async () => {
    answers['GET /api/submissions/4'] = {
      submitters: [
        { slug: 'sub', status: 'completed' },
        { slug: 'co', status: 'opened' },
      ],
      status: 'pending',
    }
    assert.deepEqual(await signing().status('4:sub'), {
      state: 'pending',
      signed: 1,
    })
  })

  test('an archived submission has ended, unless it was completed', async () => {
    const route = 'GET /api/submissions/4'
    answers[route] = {
      submitters: [{ slug: 'sub' }],
      status: 'pending',
      archived_at: '2026-12-24T18:56:14.493Z',
    }
    assert.deepEqual(await signing().status('4:sub'), { state: 'declined' })
    answers[route] = {
      submitters: [{ slug: 'sub' }],
      status: 'completed',
      completed_at: '2026-12-24T18:56:14.493Z',
      archived_at: '2026-12-24T19:00:00.000Z',
    }
    assert.deepEqual(await signing().status('4:sub'), {
      state: 'signed',
      on: '2026-12-24',
    })
  })

  test('a replaced installation’s records are never taken for this one’s', async () => {
    answers['GET /api/templates/1'] = template
    answers['GET /api/submissions/4'] = {
      submitters: [{ slug: 'theirs' }],
      status: 'completed',
      completed_at: '2026-12-24T18:56:14.493Z',
      documents: [{ name: 'x', url: 'https://s/x.pdf' }],
    }
    const api = signing()
    const unverified = /can’t verify this DocuSeal record/
    await assert.rejects(api.template('1:other'), unverified)
    await assert.rejects(api.status('4:sub'), unverified)
    await assert.rejects(api.signed('4:sub'), unverified)
    await assert.rejects(api.cancel('4:sub'), unverified)
    assert.ok(asked.every(({ route }) => route.startsWith('GET ')))
  })

  test('refuses legacy numeric IDs without calling DocuSeal', async () => {
    const api = signing()
    const unverified = /can’t verify this DocuSeal record/
    await assert.rejects(api.template('1'), unverified)
    await assert.rejects(api.status('4'), unverified)
    await assert.rejects(api.signed('4'), unverified)
    await assert.rejects(api.cancel('4'), unverified)
    assert.deepEqual(asked, [])
  })

  test('fetches the signed file from its own address, not the one signers use', async () => {
    answers['GET /api/submissions/4'] = {
      submitters: [{ slug: 'sub' }],
      status: 'completed',
      documents: [
        { name: 'grant', url: 'https://sign.example.com/file/x.pdf?a=1' },
      ],
    }
    answers['GET /file/x.pdf?a=1'] = Buffer.from('%PDF-1.7')
    const [file] = await signing().signed('4:sub')
    assert.equal(file!.bytes.toString(), '%PDF-1.7')
    answers['GET /file/x.pdf?a=1'] = Buffer.from('<html>')
    await assert.rejects(signing().signed('4:sub'), /didn't return a PDF/)
  })
})

test('offers the templates in the StartEquity folder, or the others without any there', async () => {
  const names = async (service: { templates(): Promise<{ name: string }[]> }) =>
    (await service.templates()).map(({ name }) => name)
  const seal = (name: string) => ({ data: [{ id: 1, slug: 's', name }] })
  answers['GET /api/templates?limit=100'] = seal('NDA')
  answers['GET /api/templates?limit=100&folder=StartEquity'] = { data: [] }
  assert.deepEqual(await names(docuseal(address, 'k')), ['NDA'])
  answers['GET /api/templates?limit=100&folder=StartEquity'] = seal('Options')
  assert.deepEqual(await names(docuseal(address, 'k')), ['Options'])

  const folders = (page: number) =>
    `GET /api/v2/folder?type=TEMPLATE&page=${page}&perPage=100`
  const listed = 'GET /api/v2/envelope?type=TEMPLATE&page=1&perPage=100'
  const enso = (title: string) => ({ data: [{ id: 'e', title }] })
  answers[listed] = enso('NDA')
  answers[`${listed}&folderId=f1`] = enso('Options')
  const otherFolders = Array.from({ length: 100 }, (_, index) => ({
    id: `other-${index}`,
    name: `StartEquity old ${index}`,
  }))
  answers[folders(1)] = { data: otherFolders.slice(0, 1), totalPages: 1 }
  assert.deepEqual(await names(documenso(address, 'k')), ['NDA'])
  answers[folders(1)] = { data: otherFolders, totalPages: 2 }
  answers[folders(2)] = {
    data: [{ id: 'f1', name: 'StartEquity' }],
    totalPages: 2,
  }
  assert.deepEqual(await names(documenso(address, 'k')), ['Options'])
  answers[`${listed}&folderId=f1`] = { data: [] }
  assert.deepEqual(await names(documenso(address, 'k')), ['NDA'])
})

test('failures say what to look at, and a redirect never gets the key', async () => {
  const list = 'GET /api/templates?limit=100&folder=StartEquity'
  answers[list] = 401
  await assert.rejects(
    docuseal(address, 'k').templates(),
    /refused the API key/,
  )
  answers[list] = 302
  await assert.rejects(docuseal(address, 'k').templates(), /can't be reached/)
  answers[list] = Buffer.from('<html>')
  await assert.rejects(docuseal(address, 'k').templates(), /Check the address/)
  await assert.rejects(
    documenso(address, 'k').template('x'),
    /Documenso: Not found/,
  )
})
