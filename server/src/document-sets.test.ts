import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import {
  acceptance,
  emptyDraft,
  type DraftValue,
  type Package,
} from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'
import type { DocumentSet, GeneratedDocuments } from './document-sets.ts'
import { fillPdf } from './fill-pdf.ts'
import { pageText } from './pdf-text.ts'

const PASSWORD = 'correct horse battery'
const template = async (text: string) => {
  const document = await PDFDocument.create()
  document.addPage([900, 400]).drawText(text, { size: 12, x: 20, y: 300 })
  return document.save()
}

let whileConverting = async () => {}
const db = openDatabase(':memory:')
setUser(db, 'admin', PASSWORD, 'admin')
setUser(db, 'viewer', PASSWORD, 'viewer')
const data = mkdtempSync(join(tmpdir(), 'start-equity-'))
const app = createApp(db, {
  files: join(data, 'documents'),
  async fill(input, values) {
    await whileConverting()
    return fillPdf(input, values)
  },
}).listen(0)
after(() => {
  app.close()
  rmSync(data, { recursive: true, force: true })
})

const request = (method: string, path: string, init: RequestInit) =>
  fetch(`http://127.0.0.1:${(app.address() as AddressInfo).port}/_api${path}`, {
    method,
    ...init,
  })
const call = (method: string, path: string, body?: unknown, cookie = '') =>
  request(method, path, {
    headers: { 'content-type': 'application/json', cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const signIn = async (username: string) =>
  (await call('POST', '/session', { username, password: PASSWORD })).headers
    .get('set-cookie')!
    .split(';')[0]!
const admin = await signIn('admin')

const upload = async (bytes: Uint8Array) =>
  (
    (await (
      await request('PUT', '/files', {
        headers: { 'content-type': 'application/octet-stream', cookie: admin },
        body: Buffer.from(bytes),
      })
    ).json()) as { md5: string }
  ).md5
const latest = async () =>
  (await (await call('GET', '/package', undefined, admin)).json()) as {
    seq: number
    package: Package
  }
const sets = async () =>
  (await (await call('GET', '/document-sets', undefined, admin)).json()) as {
    sets: DocumentSet[]
    plans: Record<string, Record<string, string>>
    generated: Record<string, GeneratedDocuments>
  }
const save = (id: string, body: object, revision: number | null = null) =>
  call('PUT', `/document-sets/${id}`, { ...body, revision }, admin)
const errorOf = async (response: Response, status: number) => {
  const { error } = (await response.json()) as { error: string }
  assert.equal(response.status, status, error)
  return error
}
const textOf = async (response: Response) => {
  const document = await PDFDocument.load(await response.arrayBuffer())
  return pageText(document.getPage(0))
    .glyphs.sort((a, b) => a.x - b.x)
    .map(glyph => glyph.text)
    .join('')
}
const fileText = async (id: string) =>
  textOf(await call('GET', `/documents/${id}/file`, undefined, admin))

const draft = (fields: Partial<DraftValue> = {}): DraftValue => ({
  ...emptyDraft('stock', 'USD'),
  date: '2025-07-01',
  stakeholder_id: 'sh-dev',
  stock_class_id: 'cls-common',
  quantity: '1000',
  price: '0.35',
  document_set_id: 'set',
  custom_fields: { custom_title: 'Engineer' },
  ...fields,
})
const issue = async (id: string, fields: DraftValue) =>
  call(
    'POST',
    `/drafts/${id}/issue`,
    { basedOn: (await latest()).seq, fields, revision: null },
    admin,
  )

await call(
  'PUT',
  '/package',
  { package: referenceCompany, note: 'Imported' },
  admin,
)
const agreement = {
  name: 'Agreement.pdf',
  md5: await upload(
    await template(
      '{{quantity}} to a {{custom_title}} by {{holder_name_________________}}',
    ),
  ),
}
const plan = {
  name: 'Plan.pdf',
  md5: await upload(await template('The plan')),
  attachUnchanged: true,
}
const set = { kind: 'stock', name: 'US stock', files: [agreement, plan] }

test('an admin saves a set once its files are readable and name known fields', async () => {
  assert.equal((await save('set', set)).status, 200)
  assert.deepEqual((await sets()).sets[0]!.files, [
    { ...agreement, fields: ['quantity', 'custom_title', 'holder_name'] },
    { ...plan, fields: [] },
  ])
  assert.equal((await save('set', set)).status, 409)
  assert.match(
    await errorOf(
      await save('fieldless', {
        ...set,
        files: [{ ...plan, attachUnchanged: false }],
      }),
      422,
    ),
    /No fillable fields found/,
  )
  const unknown = await upload(await template('{{shares}}'))
  assert.match(
    await errorOf(
      await save('bad', { ...set, files: [{ name: 'A.pdf', md5: unknown }] }),
      422,
    ),
    /A\.pdf: \{\{shares\}\} is not a field/,
  )
  assert.match(
    await errorOf(
      await save('bad', {
        ...set,
        files: [agreement, { ...plan, name: 'agreement.pdf' }],
      }),
      422,
    ),
    /Two files would make agreement\.pdf/,
  )
  assert.equal(
    (await call('GET', '/document-sets', undefined, await signIn('viewer')))
      .status,
    403,
  )
})

test('unreadable PDFs need an unchanged attachment choice', async () => {
  const document = await PDFDocument.create()
  const font = await document.embedFont(StandardFonts.Symbol)
  document.addPage().drawText('α', { font })
  const bytes = await document.save()
  const file = { name: 'Plan appendix.pdf', md5: await upload(bytes) }
  assert.match(
    await errorOf(await save('appendix', { ...set, files: [file] }), 422),
    /unreadable text/,
  )
  const unchanged = { ...file, attachUnchanged: true }
  const saved = await save('appendix', { ...set, files: [unchanged] })
  assert.equal(saved.status, 200)
  assert.deepEqual(((await saved.json()) as DocumentSet).files, [
    { ...unchanged, fields: [] },
  ])
  const preview = await call(
    'POST',
    '/document-sets/preview',
    { kind: 'stock', ...unchanged },
    admin,
  )
  assert.equal(preview.status, 200)
  assert.deepEqual(new Uint8Array(await preview.arrayBuffer()), bytes)
})

test('a template previews with sample values', async () => {
  const response = await call(
    'POST',
    '/document-sets/preview',
    { kind: 'stock', ...agreement },
    admin,
  )
  assert.equal(response.headers.get('content-type'), 'application/pdf')
  assert.equal(
    await textOf(response),
    '10,000,000 to a Sample title by Alexandria Montgomery-Featherstone',
  )
})

test('issuing generates the set and attaches it in the same version', async () => {
  const before = await latest()
  const response = await issue('sec-a', draft())
  assert.equal(response.status, 200)
  const { package: pkg, seq } = await latest()
  assert.equal(seq, before.seq + 1)
  const { documentIds, values } = (await sets()).generated['sec-a']!
  assert.deepEqual(values, {
    quantity: '1,000',
    custom_title: 'Engineer',
    holder_name: 'Dev Patel',
  })
  assert.deepEqual(await Promise.all(documentIds.map(fileText)), [
    '1,000 to a Engineer by Dev Patel',
    'The plan',
  ])
  const doc = pkg.documents.find(d => d.id === documentIds[0])!
  assert.match(doc.path!, /\/Agreement\.pdf$/)
  assert.deepEqual(doc.related_objects, [
    { object_type: 'TX_STOCK_ISSUANCE', object_id: 'tx-sec-a' },
  ])
})

test('nothing is issued when a field has no value or can’t be printed', async () => {
  const { seq } = await latest()
  assert.match(
    await errorOf(await issue('sec-b', draft({ custom_fields: {} })), 422),
    /need a value for: Title/,
  )
  assert.match(
    await errorOf(
      await issue('sec-b', draft({ custom_fields: { custom_title: '株' } })),
      422,
    ),
    /Agreement\.pdf: \{\{custom_title\}\} can't be printed.*“株”/,
  )
  assert.match(
    await errorOf(await issue('sec-b', draft({ document_set_id: 'x' })), 422),
    /no longer exists/,
  )
  assert.equal((await latest()).seq, seq)
})

test('a change to the cap table while documents are made stops the issuance', async () => {
  whileConverting = async () => {
    whileConverting = async () => {}
    const response = await issue(
      'sec-other',
      draft({ document_set_id: '', custom_fields: {} }),
    )
    assert.equal(response.status, 200)
  }
  assert.equal((await issue('sec-c', draft())).status, 409)
  const { package: pkg } = await latest()
  assert.equal(
    pkg.transactions.some(tx => tx.id === 'tx-sec-c'),
    false,
  )
  assert.equal((await sets()).generated['sec-other'], undefined)
})

test('template edits during conversion roll back the issuance', async () => {
  assert.equal((await save('racing-set', set)).status, 200)
  const { seq } = await latest()
  whileConverting = async () => {
    whileConverting = async () => {}
    assert.equal(
      (await save('racing-set', { ...set, name: 'New edition' }, 1)).status,
      200,
    )
  }
  assert.match(
    await errorOf(
      await issue('sec-racing', draft({ document_set_id: 'racing-set' })),
      409,
    ),
    /document set has changed/,
  )
  assert.equal((await latest()).seq, seq)
  assert.equal((await sets()).generated['sec-racing'], undefined)
  assert.equal(
    (await call('DELETE', '/document-sets/racing-set', { revision: 2 }, admin))
      .status,
    204,
  )
})

test('deleting a set during regeneration leaves the old attachments in place', async () => {
  assert.equal((await save('fleeting-set', set)).status, 200)
  const { seq } = await latest()
  const before = (await sets()).generated['sec-a']
  whileConverting = async () => {
    whileConverting = async () => {}
    assert.equal(
      (
        await call(
          'DELETE',
          '/document-sets/fleeting-set',
          { revision: 1 },
          admin,
        )
      ).status,
      204,
    )
  }
  const result = await call(
    'POST',
    '/securities/sec-a/documents',
    {
      basedOn: seq,
      setId: 'fleeting-set',
      customFields: { custom_title: 'Designer' },
    },
    admin,
  )
  assert.match(await errorOf(result, 409), /document set has changed/)
  assert.equal((await latest()).seq, seq)
  assert.deepEqual((await sets()).generated['sec-a'], before)
})

test('reassigning an issuance removes the previous holder’s generated files', async () => {
  assert.equal((await issue('sec-moved', draft())).status, 200)
  const { documentIds } = (await sets()).generated['sec-moved']!
  const manual = {
    id: 'manual-sec-moved',
    object_type: 'DOCUMENT',
    path: 'Manual note.pdf',
    md5: plan.md5,
    related_objects: [
      { object_type: 'TX_STOCK_ISSUANCE', object_id: 'tx-sec-moved' },
    ],
  }
  const attached = await call(
    'POST',
    '/documents',
    { basedOn: (await latest()).seq, documents: [manual] },
    admin,
  )
  assert.equal(attached.status, 200)
  const response = await call(
    'PUT',
    '/securities/sec-moved',
    {
      basedOn: (await latest()).seq,
      changes: { stakeholder_id: 'sh-eve' },
      reason: 'clerical',
    },
    admin,
  )
  assert.equal(response.status, 200)
  const { package: pkg } = await latest()
  assert.equal(
    pkg.documents.some(doc => documentIds.includes(doc.id!)),
    false,
  )
  assert.ok(pkg.documents.some(doc => doc.id === manual.id))
  assert.deepEqual((await sets()).generated['sec-moved'], {
    setId: 'set',
    setRevision: 1,
    customFields: {},
    values: {},
    documentIds: [],
  })
})

test('documents can be made again until the holder accepts', async () => {
  const old = (await sets()).generated['sec-a']!
  const regenerate = async (title: string) =>
    call(
      'POST',
      '/securities/sec-a/documents',
      {
        basedOn: (await latest()).seq,
        setId: 'set',
        customFields: { custom_title: title },
      },
      admin,
    )
  assert.equal((await regenerate('Designer')).status, 200)
  const { documentIds } = (await sets()).generated['sec-a']!
  assert.equal(
    await fileText(documentIds[0]!),
    '1,000 to a Designer by Dev Patel',
  )
  const { package: pkg, seq } = await latest()
  assert.equal(
    pkg.documents.some(d => old.documentIds.includes(d.id!)),
    false,
  )
  const accepted = await call(
    'POST',
    '/transactions',
    {
      basedOn: seq,
      transactions: [
        acceptance({ id: 'sec-a', kind: 'stock' }, 'tx-accept', '2025-07-02'),
      ],
      note: 'Accepted',
    },
    admin,
  )
  assert.equal(accepted.status, 200)
  assert.match(
    await errorOf(await regenerate('Manager'), 409),
    /no longer awaiting acceptance/,
  )
})

test('changing a security remakes its documents, and its holder accepts only what they say', async () => {
  db.prepare(
    `INSERT INTO user (username, role, password_hash, stakeholder_id, stakeholder_lineage)
     SELECT 'dev', 'holder', password_hash, 'sh-dev', 1 FROM user WHERE username = 'admin'`,
  ).run()
  const dev = await signIn('dev')
  assert.equal((await issue('sec-b', draft())).status, 200)
  const modify = async (changes: Record<string, string>) =>
    call(
      'PUT',
      '/securities/sec-b',
      { basedOn: (await latest()).seq, changes, reason: 'clerical' },
      admin,
    )
  const accept = async () =>
    call(
      'POST',
      '/my-equity/acceptances',
      { basedOn: (await latest()).seq, securityId: 'sec-b' },
      dev,
    )
  const outdated = async () =>
    (
      (await (
        await call('GET', '/my-equity?asOf=2026-01-01', undefined, dev)
      ).json()) as { outdatedDocuments: string[] }
    ).outdatedDocuments
  const before = await latest()

  assert.equal((await modify({ quantity: '2000' })).status, 200)
  assert.equal((await latest()).seq, before.seq + 1)
  const { documentIds } = (await sets()).generated['sec-b']!
  assert.equal(
    await fileText(documentIds[0]!),
    '2,000 to a Engineer by Dev Patel',
  )
  assert.deepEqual(await outdated(), [])

  // Too long for its field: the change is kept, but the documents can't follow it.
  assert.equal((await modify({ quantity: '2000.0123456789' })).status, 200)
  assert.deepEqual(await outdated(), ['sec-b'])
  assert.match(
    await errorOf(await accept(), 409),
    /company is updating this security’s documents/,
  )

  assert.equal((await modify({ quantity: '3000' })).status, 200)
  assert.deepEqual(await outdated(), [])
  assert.equal((await accept()).status, 200)
})

test('R-ACCEPT-7: revised wording needs explicit regeneration before acceptance', async () => {
  const dev = await signIn('dev')
  assert.equal((await save('editions', set)).status, 200)
  const response = await issue(
    'sec-editions',
    draft({ document_set_id: 'editions' }),
  )
  assert.equal(response.status, 200)
  const original = (await sets()).generated['sec-editions']!
  const next = await upload(await template('New edition: {{quantity}}'))
  assert.equal(
    (
      await save(
        'editions',
        { ...set, files: [{ ...agreement, md5: next }] },
        1,
      )
    ).status,
    200,
  )
  const modified = await call(
    'PUT',
    '/securities/sec-editions',
    {
      basedOn: (await latest()).seq,
      changes: { quantity: '2000' },
      reason: 'clerical',
    },
    admin,
  )
  assert.equal(modified.status, 200)
  assert.deepEqual((await sets()).generated['sec-editions'], original)
  const accept = async () =>
    call(
      'POST',
      '/my-equity/acceptances',
      { basedOn: (await latest()).seq, securityId: 'sec-editions' },
      dev,
    )
  assert.equal((await accept()).status, 409)
  for (const id of original.documentIds) {
    const removed = await call(
      'DELETE',
      `/documents/${id}`,
      { basedOn: (await latest()).seq },
      admin,
    )
    assert.equal(removed.status, 200)
  }
  assert.equal((await accept()).status, 409)
  const regenerated = await call(
    'POST',
    '/securities/sec-editions/documents',
    { basedOn: (await latest()).seq, setId: 'editions' },
    admin,
  )
  assert.equal(regenerated.status, 200)
  const made = (await sets()).generated['sec-editions']!
  assert.equal(await fileText(made.documentIds[0]!), 'New edition: 2,000')
  assert.equal((await accept()).status, 200)
})

test('a plan’s default is a set of the same kind, and goes with the set', async () => {
  const { seq } = await latest()
  const choose = (kind: string, setId: string | null) =>
    call(
      'PUT',
      `/document-sets/plan/plan-2023/${kind}`,
      { basedOn: seq, setId },
      admin,
    )
  assert.equal((await choose('equity_compensation', 'set')).status, 422)
  assert.equal((await choose('stock', 'set')).status, 200)
  assert.deepEqual((await sets()).plans, { 'plan-2023': { stock: 'set' } })
  assert.equal((await save('set', { ...set, name: 'Stock' }, 1)).status, 200)
  const remove = (revision: number) =>
    call('DELETE', '/document-sets/set', { revision }, admin)
  assert.equal((await remove(1)).status, 409)
  assert.equal((await remove(2)).status, 204)
  const left = await sets()
  assert.equal(
    left.sets.some(({ id }) => id === 'set'),
    false,
  )
  assert.deepEqual(left.plans, {})
  assert.equal(left.generated['sec-a']!.setId, null)
})
