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
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'
import type { DocumentSet, GeneratedDocuments } from './document-sets.ts'

const PASSWORD = 'correct horse battery'
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const template = (text: string) =>
  zipSync({
    'word/document.xml': strToU8(
      `<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
    ),
  })

let whileConverting = async () => {}
const db = openDatabase(':memory:')
setUser(db, 'admin', PASSWORD, 'admin')
setUser(db, 'viewer', PASSWORD, 'viewer')
const data = mkdtempSync(join(tmpdir(), 'start-equity-'))
const app = createApp(db, {
  files: join(data, 'documents'),
  pdf: {
    async convert({ bytes }) {
      await whileConverting()
      const xml = strFromU8(unzipSync(bytes)['word/document.xml']!)
      return Buffer.from(`%PDF-${xml.replace(/<[^>]+>/g, '')}`)
    },
    undrawable: async text => [...text].filter(c => c === '株'),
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
const fileText = async (id: string) =>
  (await call('GET', `/documents/${id}/file`, undefined, admin)).text()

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
  name: 'Agreement.docx',
  md5: await upload(template('{{quantity}} to a {{custom_title}}')),
}
const plan = { name: 'Plan.pdf', md5: await upload(strToU8('%PDF-plan')) }
const set = { kind: 'stock', name: 'US stock', files: [agreement, plan] }

test('an admin saves a set once its files are readable and name known fields', async () => {
  assert.equal((await save('set', set)).status, 200)
  assert.deepEqual((await sets()).sets[0]!.files, [
    { ...agreement, format: 'docx', fields: ['quantity', 'custom_title'] },
    { ...plan, format: 'pdf', fields: [] },
  ])
  assert.equal((await save('set', set)).status, 409)
  const unknown = await upload(template('{{shares}}'))
  assert.match(
    await errorOf(
      await save('bad', { ...set, files: [{ name: 'A.docx', md5: unknown }] }),
      422,
    ),
    /A\.docx: \{\{shares\}\} is not a field/,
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

test('a template previews with each field’s label', async () => {
  const response = await call(
    'POST',
    '/document-sets/preview',
    { kind: 'stock', ...agreement },
    admin,
  )
  assert.equal(response.headers.get('content-type'), 'application/pdf')
  assert.equal(await response.text(), '%PDF-[Quantity] to a [Title]')
})

test('issuing generates the set and attaches it in the same version', async () => {
  const before = await latest()
  const response = await issue('sec-a', draft())
  assert.equal(response.status, 200)
  const { package: pkg, seq } = await latest()
  assert.equal(seq, before.seq + 1)
  const { documentIds, values } = (await sets()).generated['sec-a']!
  assert.deepEqual(values, { quantity: '1,000', custom_title: 'Engineer' })
  assert.deepEqual(await Promise.all(documentIds.map(fileText)), [
    '%PDF-1,000 to a Engineer',
    '%PDF-plan',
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
    /Agreement\.docx: No font on this server can print “株”/,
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
  assert.equal(await fileText(documentIds[0]!), '%PDF-1,000 to a Designer')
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
  assert.deepEqual([left.sets, left.plans], [[], {}])
  assert.equal(left.generated['sec-a']!.setId, null)
})
