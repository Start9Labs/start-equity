import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { after, before, describe, test } from 'node:test'
import type { Document, Package } from '@start-equity/engine'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from './app.ts'
import { setUser } from './auth.ts'
import { openDatabase } from './db.ts'

const db = openDatabase(':memory:')
setUser(db, 'admin', 'correct horse battery', 'admin')
setUser(db, 'reader', 'correct horse battery', 'viewer')
const data = mkdtempSync(join(tmpdir(), 'start-equity-'))
const server = createApp(db, {
  files: relative(process.cwd(), join(data, 'documents')),
}).listen(0)
let base = ''

before(() => {
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/_api`
})
after(() => {
  server.close()
  rmSync(data, { recursive: true, force: true })
})

const call = (
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) =>
  fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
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
    lineage: number
    package: Package
  }

const upload = async (
  auth: { cookie: string },
  text: string,
  type = 'application/pdf',
) => {
  const res = await fetch(`${base}/files`, {
    method: 'PUT',
    headers: { 'content-type': type, ...auth },
    body: text,
  })
  assert.equal(res.status, 200)
  return (await res.json()) as { md5: string; size: number }
}

const document = (
  id: string,
  path: string,
  md5: string,
  object_type: NonNullable<Document['related_objects']>[number]['object_type'],
  object_id: string,
): Document => ({
  id,
  object_type: 'DOCUMENT',
  path,
  md5,
  related_objects: [{ object_type, object_id }],
})

describe('documents', () => {
  test('an admin uploads files and attaches them; everyone allowed downloads them', async () => {
    const admin = await signIn('admin')
    await call(
      'PUT',
      '/package',
      { package: referenceCompany, note: 'Imported' },
      admin,
    )
    const grant = await upload(admin, 'the grant agreement')
    assert.deepEqual(await upload(admin, 'the grant agreement'), grant)
    const json = '{"consent": true}\n'
    const opaque = await fetch(`${base}/files`, {
      method: 'PUT',
      headers: { ...admin, origin: 'null', 'content-type': 'application/json' },
      body: json,
    })
    assert.equal(opaque.status, 403)
    const consent = await upload(admin, json, 'application/json')
    const { seq } = await latest(admin)
    const docs = [
      document(
        'doc-grant',
        'Securities/OPT-1/grant.pdf',
        grant.md5,
        'TX_EQUITY_COMPENSATION_ISSUANCE',
        'tx-sec-opt-1',
      ),
      document(
        'doc-consent',
        'Board approvals/consent.json',
        consent.md5.toUpperCase(),
        'ISSUER',
        'issuer',
      ),
    ]
    assert.equal(
      (
        await call(
          'POST',
          '/documents',
          { basedOn: seq, documents: [{ ...docs[0], md5: 'f'.repeat(32) }] },
          admin,
        )
      ).status,
      422,
    )
    const malformed = await call(
      'POST',
      '/documents',
      { basedOn: seq, documents: [{ ...docs[0], related_objects: 'issuer' }] },
      admin,
    )
    assert.equal(malformed.status, 422)
    const attached = await call(
      'POST',
      '/documents',
      { basedOn: seq, documents: docs },
      admin,
    )
    assert.equal(attached.status, 200)
    assert.equal(
      (
        await call(
          'POST',
          '/documents',
          { basedOn: seq, documents: docs },
          admin,
        )
      ).status,
      409,
    )
    assert.deepEqual(
      (await latest(admin)).package.documents.map(d => d.id),
      ['doc-grant', 'doc-consent'],
    )

    const reader = await signIn('reader')
    const download = await call(
      'GET',
      '/documents/doc-grant/file',
      undefined,
      reader,
    )
    assert.equal(download.status, 200)
    assert.equal(download.headers.get('cache-control'), 'no-store')
    assert.match(
      download.headers.get('content-disposition')!,
      /attachment; filename="grant.pdf"/,
    )
    assert.equal(await download.text(), 'the grant agreement')
    const raw = await call(
      'GET',
      '/documents/doc-consent/file',
      undefined,
      reader,
    )
    assert.equal(raw.status, 200)
    assert.equal(await raw.text(), json)
  })

  test('holder and preview downloads stay in the selected lineage', async () => {
    const admin = await signIn('admin')
    const { seq, lineage } = await latest(admin)
    const created = await (
      await call(
        'POST',
        '/users',
        {
          email: 'dev@example.com',
          role: 'holder',
          stakeholderId: 'sh-dev',
          packageSeq: seq,
        },
        admin,
      )
    ).json()
    await call(
      'POST',
      `/invitations/${created.inviteUrl.split('/invite/')[1]}`,
      {
        password: 'a long holder password',
      },
    )
    const dev = await signIn('dev@example.com', 'a long holder password')
    assert.equal(
      (await call('GET', '/documents/doc-grant/file', undefined, dev)).status,
      200,
    )
    assert.equal(
      (await call('GET', '/documents/doc-consent/file', undefined, dev)).status,
      404,
    )
    assert.equal((await call('PUT', '/files', undefined, dev)).status, 403)

    const scope = new URLSearchParams({ viewAs: `${lineage}:sh-dev` })
    const previewFile = (id: string) =>
      call('GET', `/documents/${id}/file?${scope}`, undefined, admin)
    const grant = await previewFile('doc-grant')
    assert.equal(grant.status, 200)
    assert.equal(await grant.text(), 'the grant agreement')
    assert.equal((await previewFile('doc-consent')).status, 404)

    const { package: pkg, seq: basedOn } = await latest(admin)
    const replacement = await call(
      'PUT',
      '/package',
      { package: pkg, note: 'Re-imported', basedOn },
      admin,
    )
    assert.equal(replacement.status, 200)
    assert.equal(
      (await call('GET', '/documents/doc-grant/file', undefined, dev)).status,
      404,
    )
    assert.equal((await previewFile('doc-grant')).status, 404)
  })

  test('removing a document is recorded and ends its downloads', async () => {
    const admin = await signIn('admin')
    const { seq } = await latest(admin)
    assert.equal(
      (await call('DELETE', '/documents/doc-consent', { basedOn: seq }, admin))
        .status,
      200,
    )
    assert.equal(
      (await call('GET', '/documents/doc-consent/file', undefined, admin))
        .status,
      404,
    )
    const activity = (await (
      await call('GET', '/activity', undefined, admin)
    ).json()) as {
      entries: { action: string; label: string }[]
    }
    assert.deepEqual(
      activity.entries
        .filter(e => e.action.startsWith('document.'))
        .map(e => [e.action, e.label]),
      [
        ['document.removed', 'consent.json'],
        ['document.added', 'consent.json'],
        ['document.added', 'grant.pdf'],
      ],
    )
  })

  test('same-name files get separate saved paths in a single version', async () => {
    const admin = await signIn('admin')
    const imported = await call(
      'PUT',
      '/package',
      {
        package: referenceCompany,
        note: 'Imported',
        basedOn: (await latest(admin)).seq,
      },
      admin,
    )
    assert.equal(imported.status, 200)
    const { seq } = await latest(admin)
    const first = await upload(admin, 'first agreement')
    const second = await upload(admin, 'second agreement')
    const documents = [
      document('first', 'agreement.pdf', first.md5, 'ISSUER', 'issuer'),
      document('second', 'agreement.pdf', second.md5, 'ISSUER', 'issuer'),
    ]
    const reply = await call(
      'POST',
      '/documents',
      { basedOn: seq, documents },
      admin,
    )
    assert.equal(reply.status, 200)
    const saved = await latest(admin)
    assert.deepEqual(await reply.json(), {
      seq: saved.seq,
      documents: saved.package.documents,
    })
    assert.deepEqual(
      saved.package.documents.map(d => d.path),
      ['agreement.pdf', 'agreement (2).pdf'],
    )
    const file = '/documents/second/file'
    assert.equal(
      (await call('GET', `${file}?basedOn=${seq}`, undefined, admin)).status,
      409,
    )
    const current = await call(
      'GET',
      `${file}?basedOn=${saved.seq}`,
      undefined,
      admin,
    )
    assert.equal(current.status, 200)
    assert.equal(await current.text(), 'second agreement')
  })

  test('a report attaches to its valuation', async () => {
    const admin = await signIn('admin')
    const { seq } = await latest(admin)
    const report = await upload(admin, 'the valuation report')
    const attach = (object_id: string) =>
      call(
        'POST',
        '/documents',
        {
          basedOn: seq,
          documents: [
            document('report', '409A.pdf', report.md5, 'VALUATION', object_id),
          ],
        },
        admin,
      )
    assert.equal((await attach('val-1999')).status, 422)
    assert.equal((await attach('val-2024')).status, 200)
    assert.deepEqual(
      (await latest(admin)).package.documents.find(d => d.id === 'report')
        ?.related_objects,
      [{ object_type: 'VALUATION', object_id: 'val-2024' }],
    )
  })

  test("a document attaches to a transaction in the package, and the security's holder downloads it", async () => {
    const admin = await signIn('admin')
    const { seq } = await latest(admin)
    const notice = await upload(admin, 'the exercise notice')
    const attach = (
      object_type: Parameters<typeof document>[3],
      object_id: string,
    ) =>
      call(
        'POST',
        '/documents',
        {
          basedOn: seq,
          documents: [
            document(
              'exercise-notice',
              'exercise notice.pdf',
              notice.md5,
              object_type,
              object_id,
            ),
          ],
        },
        admin,
      )
    assert.equal(
      (await attach('TX_EQUITY_COMPENSATION_EXERCISE', 'tx-sec-opt-9-exercise'))
        .status,
      422,
    )
    assert.equal(
      (await attach('TX_STOCK_REPURCHASE', 'tx-sec-opt-3-exercise')).status,
      422,
    )
    assert.equal(
      (await attach('TX_EQUITY_COMPENSATION_EXERCISE', 'tx-sec-opt-3-exercise'))
        .status,
      200,
    )

    const download = async (auth: { cookie: string }) =>
      (await call('GET', '/documents/exercise-notice/file', undefined, auth))
        .status
    assert.equal(
      await download(await holder(admin, 'eve@example.com', 'sh-eve')),
      200,
    )
    assert.equal(
      await download(await holder(admin, 'cleo@example.com', 'sh-cleo')),
      404,
    )
  })

  test("a financing's documents download to the holders of its issuances", async () => {
    const admin = await signIn('admin')
    const { seq } = await latest(admin)
    const agreement = await upload(admin, 'the stock purchase agreement')
    const attached = await call(
      'POST',
      '/documents',
      {
        basedOn: seq,
        documents: [
          document(
            'purchase-agreement',
            'Series Seed/purchase agreement.pdf',
            agreement.md5,
            'FINANCING',
            'fin-seed',
          ),
        ],
      },
      admin,
    )
    assert.equal(attached.status, 200)
    const download = async (auth: { cookie: string }) =>
      (await call('GET', '/documents/purchase-agreement/file', undefined, auth))
        .status
    assert.equal(
      await download(await holder(admin, 'halo@example.com', 'sh-halo')),
      200,
    )
    assert.equal(
      await download(await holder(admin, 'ada@example.com', 'sh-ada')),
      404,
    )
  })

  test('a plan return-to-pool document stays hidden from the retired security holder', async () => {
    const admin = await signIn('admin')
    const { seq } = await latest(admin)
    const resolution = await upload(admin, 'board return to pool resolution')
    const attached = await call(
      'POST',
      '/documents',
      {
        basedOn: seq,
        documents: [
          document(
            'pool-return-resolution',
            'Plans/return to pool.pdf',
            resolution.md5,
            'TX_STOCK_PLAN_RETURN_TO_POOL',
            'tx-sec-cs-3-return',
          ),
        ],
      },
      admin,
    )
    assert.equal(attached.status, 200)
    const cleo = await signIn('cleo@example.com', 'a long holder password')
    const download = await call(
      'GET',
      '/documents/pool-return-resolution/file',
      undefined,
      cleo,
    )
    assert.equal(download.status, 404)
  })
})

async function holder(
  admin: { cookie: string },
  email: string,
  stakeholderId: string,
) {
  const created = await (
    await call(
      'POST',
      '/users',
      {
        email,
        role: 'holder',
        stakeholderId,
        packageSeq: (await latest(admin)).seq,
      },
      admin,
    )
  ).json()
  await call('POST', `/invitations/${created.inviteUrl.split('/invite/')[1]}`, {
    password: 'a long holder password',
  })
  return signIn(email, 'a long holder password')
}

test('a document imported without its file is missing until the file is uploaded', async () => {
  const admin = await signIn('admin')
  const text = 'a grant kept on another server'
  const md5 = createHash('md5').update(text).digest('hex')
  const moved = document(
    'doc-moved',
    'ES-1/grant.pdf',
    md5.toUpperCase(),
    'ISSUER',
    'issuer',
  )
  const replace = async () => {
    const res = await call(
      'PUT',
      '/package',
      {
        package: {
          ...referenceCompany,
          documents: [
            moved,
            {
              ...moved,
              id: 'doc-link',
              path: undefined,
              uri: 'https://a.test',
            },
          ],
        },
        note: 'Imported',
        basedOn: (await latest(admin)).seq,
      },
      admin,
    )
    assert.equal(res.status, 200)
    return ((await res.json()) as { seq: number }).seq
  }
  const missing = (seq: number) =>
    call('GET', `/documents/missing?basedOn=${seq}`, undefined, admin)
  const restore = (seq: number) =>
    fetch(`${base}/files?basedOn=${seq}`, {
      method: 'PUT',
      headers: { ...admin, 'content-type': 'application/pdf' },
      body: text,
    })

  const stale = await replace()
  assert.deepEqual(await (await missing(stale)).json(), ['doc-moved'])
  const seq = await replace()
  assert.equal((await missing(stale)).status, 409)
  assert.equal((await restore(stale)).status, 409)
  assert.deepEqual(await (await missing(seq)).json(), ['doc-moved'])

  assert.equal((await restore(seq)).status, 200)
  assert.deepEqual(await (await missing(seq)).json(), [])
  assert.equal((await latest(admin)).seq, seq)
  const file = await call('GET', '/documents/doc-moved/file', undefined, admin)
  assert.equal(await file.text(), text)
})
