import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import type { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { referenceCompany } from '@start-equity/engine/fixture/reference-company'
import { createApp } from '../app.ts'
import { setUser } from '../auth.ts'
import { openDatabase } from '../db.ts'
import { SigningError, type DocumentStatus } from './service.ts'
import { connect, hostedSigning, templateRef } from './store.ts'

const PASSWORD = 'correct horse battery'
const documenso = (port: number, apiKey: string) => ({
  SIGNING_SERVICE: 'documenso',
  SIGNING_ADDRESS: `http://sign:${port}`,
  SIGNING_API_KEY: apiKey,
})
const docuseal = {
  ...documenso(1, 'other'),
  SIGNING_SERVICE: 'docuseal',
}

function host(t: TestContext) {
  const db = openDatabase(':memory:')
  setUser(db, 'admin', PASSWORD, 'admin')
  const service = {
    down: false,
    cancel: undefined as ((id: string) => Promise<DocumentStatus>) | undefined,
  }
  /** Restarts the app with this environment. */
  const run = async (env: Record<string, string>) => {
    const app = createApp(db, {
      hostedSigning: hostedSigning(env),
      connect: settings => ({
        ...connect(settings),
        templates: async () => [{ id: '1', name: settings.address }],
        async cancel(id) {
          if (service.cancel) return service.cancel(id)
          if (service.down) throw new SigningError('down')
          return { state: 'declined' }
        },
      }),
    }).listen(0)
    t.after(() => app.close())
    let cookie = ''
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(
        `http://127.0.0.1:${(app.address() as AddressInfo).port}/_api${path}`,
        {
          method,
          headers: { 'content-type': 'application/json', cookie },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
      )
      if (path === '/session')
        cookie = response.headers.get('set-cookie')!.split(';')[0]!
      const text = await response.text()
      return {
        status: response.status,
        body:
          text.startsWith('{') || text.startsWith('[')
            ? JSON.parse(text)
            : text,
      }
    }
    await call('POST', '/session', { username: 'admin', password: PASSWORD })
    return {
      call,
      signing: async () => (await call('GET', '/signing')).body,
      close: () => new Promise(resolve => app.close(resolve)),
    }
  }
  return { db, service, run }
}

test('the host’s service is connected by itself, and followed when it moves or changes its key', async t => {
  const { run } = host(t)
  const first = await run(documenso(1, 'a'))
  const { service, host: configured } = await first.signing()
  assert.deepEqual(service, {
    id: service.id,
    kind: 'documenso',
    address: null,
  })
  assert.deepEqual(configured, {
    kind: 'documenso',
    available: true,
    superseded: false,
    away: false,
  })
  assert.equal(
    (
      await first.call('PUT', '/signing/service', {
        kind: 'documenso',
        address: 'http://x',
        apiKey: 'k',
      })
    ).status,
    409,
  )
  await first.close()

  for (const env of [documenso(2, 'a'), documenso(2, 'b')]) {
    const next = await run(env)
    assert.equal((await next.signing()).service.id, service.id)
    assert.equal(
      (await next.call('GET', '/signing/templates')).body[0].name,
      'http://sign:2',
    )
    await next.close()
  }

  // Away for now, which says nothing about its data, but its address may be another's.
  const away = await run({ SIGNING_SERVICE: 'documenso' })
  assert.equal((await away.signing()).service.id, service.id)
  assert.equal((await away.call('GET', '/signing/templates')).status, 422)
  await away.close()

  // Another address and key are another installation, whose templates reuse the same IDs.
  const other = await run(documenso(3, 'c'))
  assert.notEqual((await other.signing()).service.id, service.id)
  await other.close()
  const none = await run({ SIGNING_SERVICE: 'none' })
  assert.equal((await none.signing()).service, undefined)
})

function queueCancellation(db: DatabaseSync, connectionId: string, id: string) {
  db.prepare(
    `INSERT INTO signing_document (lineage, security_id, template, state, document_id)
     VALUES (1, ?, ?, 'cancelling', ?)`,
  ).run(id, templateRef(connectionId, '1'), id)
}

test('queued agreements stay open while the connected host service is away', async t => {
  const { db, service, run } = host(t)
  const env = documenso(1, 'a')
  const first = await run(env)
  const { status } = await first.call('PUT', '/package', {
    package: referenceCompany,
    note: 'Imported',
  })
  assert.equal(status, 200)
  const { service: connected } = await first.signing()
  await first.close()

  queueCancellation(db, connected.id, 'queued')
  const attempted: string[] = []
  service.cancel = async id => {
    attempted.push(id)
    return { state: 'declined' }
  }

  const away = await run({ SIGNING_SERVICE: 'documenso' })
  assert.equal((await away.signing()).open.length, 1)
  assert.deepEqual(attempted, [])
  await away.close()

  const back = await run(env)
  assert.equal((await back.signing()).open.length, 0)
  assert.deepEqual(attempted, ['queued'])
})

test('a service is replaced only once nothing is open there, or an admin gives that up', async t => {
  const { db, service, run } = host(t)
  const first = await run(documenso(1, 'a'))
  const { status } = await first.call('PUT', '/package', {
    package: referenceCompany,
    note: 'Imported',
  })
  assert.equal(status, 200)
  const { service: connected } = await first.signing()
  await first.close()

  service.down = true
  queueCancellation(db, connected.id, 'gone')
  const waiting = await run(docuseal)
  const before = await waiting.signing()
  assert.deepEqual(
    [before.service.kind, before.host.superseded, before.open.length],
    ['documenso', true, 1],
  )
  const disconnect = { connectionId: before.service.id }
  assert.equal(
    (await waiting.call('DELETE', '/signing/service', disconnect)).status,
    409,
  )
  const abandon = { ...disconnect, abandon: before.open }
  assert.equal(
    (await waiting.call('DELETE', '/signing/service', abandon)).status,
    204,
  )
  const after = await waiting.signing()
  assert.deepEqual(
    [after.service.kind, after.host.superseded, after.open],
    ['docuseal', false, []],
  )
  assert.equal(
    (await waiting.call('DELETE', '/signing/service', abandon)).status,
    409,
  )
  assert.equal((await waiting.signing()).service.id, after.service.id)
  await waiting.close()

  queueCancellation(db, after.service.id, 'next')
  const back = await run(documenso(1, 'a'))
  assert.equal((await back.signing()).service.kind, 'docuseal')
  service.down = false
  for (let i = 0; i < 100; i++) {
    // Any write has the app look at its open agreements.
    await back.call('DELETE', '/account/sessions')
    if ((await back.signing()).service.kind === 'documenso') break
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.equal((await back.signing()).service.kind, 'documenso')
})

test('the service before a change is asked nothing while it is gone, and followed where it moved', async t => {
  const { db, service, run } = host(t)
  const first = await run(documenso(1, 'a'))
  await first.call('PUT', '/package', { package: referenceCompany, note: 'x' })
  const { id } = (await first.signing()).service
  await first.close()
  queueCancellation(db, id, 'sec-old')
  const asked: string[] = []
  service.cancel = async document => {
    asked.push(document)
    throw new SigningError('down')
  }
  const state = async (
    others: Record<string, string | null>,
    primary: Record<string, string> = documenso(1, 'replacement'),
  ) => {
    const app = await run({
      ...primary,
      SIGNING_OTHERS: JSON.stringify(others),
    })
    // Any change makes StartEquity ask the service what is still open there.
    const { seq: basedOn } = (await app.call('GET', '/package')).body
    await app.call('PUT', '/package', {
      package: referenceCompany,
      note: 'x',
      basedOn,
    })
    const { service, host: configured, open } = await app.signing()
    const templates = await app.call('GET', '/signing/templates')
    await app.close()
    return { service, configured, open, templates }
  }

  const gone = await state({ a: null })
  assert.equal(gone.service.id, id)
  assert.equal(gone.configured.superseded, true)
  assert.equal(gone.configured.away, true)
  assert.equal(gone.open.length, 1)
  assert.equal(gone.templates.status, 422)
  assert.deepEqual(asked, [])

  const moved = await state({ a: 'http://sign:9', unrelated: null })
  assert.equal(moved.service.id, id)
  assert.equal(moved.configured.away, false)
  assert.equal(moved.templates.body[0].name, 'http://sign:9')
  assert.equal(asked[0], 'sec-old')

  const primaryAway = await state(
    { a: 'http://sign:10' },
    { SIGNING_SERVICE: 'documenso' },
  )
  assert.equal(primaryAway.service.id, id)
  assert.equal(primaryAway.configured.superseded, true)
  assert.equal(primaryAway.configured.away, false)
  assert.equal(primaryAway.templates.body[0].name, 'http://sign:10')

  service.cancel = async () => ({ state: 'declined' })
  const switched = await state({ a: 'http://sign:10' })
  assert.notEqual(switched.service.id, id)
  assert.equal(switched.configured.superseded, false)
  assert.deepEqual(switched.open, [])
  assert.equal(switched.templates.body[0].name, 'http://sign:1')
})

test('a service an admin connected stays when the host wants none', async t => {
  const { run } = host(t)
  const manual = await run({})
  assert.equal((await manual.signing()).host, undefined)
  assert.equal(
    (
      await manual.call('PUT', '/signing/service', {
        kind: 'docuseal',
        address: 'http://sign:1',
        apiKey: 'k',
      })
    ).status,
    204,
  )
  const { id } = (await manual.signing()).service
  await manual.close()
  const none = await run({ SIGNING_SERVICE: 'none' })
  assert.equal((await none.signing()).service.id, id)
  await none.close()
  // The same installation, now configured by the host.
  const taken = await run(docuseal)
  assert.deepEqual((await taken.signing()).service, {
    id,
    kind: 'docuseal',
    address: null,
  })
})

test('an abandoned connection does not act on queued stops or late cancellation replies', async t => {
  const { db, service, run } = host(t)
  const app = await run(documenso(1, 'a'))
  assert.equal(
    (
      await app.call('PUT', '/package', {
        package: referenceCompany,
        note: 'Imported',
      })
    ).status,
    200,
  )
  const { service: connected } = await app.signing()
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const attempted: string[] = []
  service.cancel = async id => {
    attempted.push(id)
    started.resolve()
    await release.promise
    return { state: 'signed', on: '2025-01-01' }
  }
  queueCancellation(db, connected.id, 'first')
  queueCancellation(db, connected.id, 'second')
  try {
    await app.call('DELETE', '/account/sessions')
    await started.promise
    const { open } = await app.signing()
    assert.equal(
      (
        await app.call('DELETE', '/signing/service', {
          connectionId: connected.id,
          abandon: open,
        })
      ).status,
      204,
    )
  } finally {
    release.resolve()
  }
  assert.deepEqual((await app.signing()).documents, [])
  assert.deepEqual(attempted, ['first'])
})

test('an admin can rotate the key once the host stops configuring signing', async t => {
  const { run } = host(t)
  const first = await run(documenso(1, 'a'))
  const {
    service: { id },
  } = await first.signing()
  await first.close()

  const manual = await run({})
  assert.deepEqual((await manual.signing()).service, {
    id,
    kind: 'documenso',
    address: 'http://sign:1',
  })
  assert.equal(
    (
      await manual.call('PUT', '/signing/service', {
        kind: 'documenso',
        address: 'http://sign:1',
        apiKey: 'b',
      })
    ).status,
    204,
  )
  await manual.close()
  const none = await run({ SIGNING_SERVICE: 'none' })
  assert.equal((await none.signing()).service.id, id)
})

test('an upgraded connection with no saved address matches only its previous key', async t => {
  for (const key of ['old', 'new']) {
    const { db, run } = host(t)
    db.exec(
      `INSERT INTO signing_service (singleton, id, kind, api_key, hosted)
       VALUES (1, 'legacy', 'documenso', 'old', 1)`,
    )
    const app = await run(documenso(1, key))
    assert.equal((await app.signing()).service.id === 'legacy', key === 'old')
    await app.close()
  }
})

test('the environment names a whole service, an unavailable one, none, or says nothing', () => {
  assert.equal(
    hostedSigning({ SIGNING_SERVICE: '', SIGNING_ADDRESS: '' }),
    undefined,
  )
  assert.deepEqual(hostedSigning({ SIGNING_SERVICE: 'none' }), { kind: null })
  assert.deepEqual(hostedSigning({ SIGNING_SERVICE: 'docuseal' }), {
    kind: 'docuseal',
  })
  assert.deepEqual(
    hostedSigning({ ...docuseal, SIGNING_ADDRESS: ' HTTP://D:3000/// ' }),
    {
      kind: 'docuseal',
      settings: { kind: 'docuseal', address: 'http://d:3000', apiKey: 'other' },
    },
  )
  for (const env of [
    { ...docuseal, SIGNING_SERVICE: 'other' },
    { ...docuseal, SIGNING_SERVICE: 'none' },
    { ...docuseal, SIGNING_SERVICE: '' },
    { ...docuseal, SIGNING_API_KEY: '' },
    { ...docuseal, SIGNING_ADDRESS: '' },
    ...['d:3000', 'http://u:p@d', 'http://d?', 'http://d#x'].map(address => ({
      ...docuseal,
      SIGNING_ADDRESS: address,
    })),
  ])
    assert.throws(() => hostedSigning(env), /SIGNING_SERVICE must be/)

  assert.deepEqual(
    hostedSigning({
      SIGNING_SERVICE: 'none',
      SIGNING_OTHERS: '{"a":"http://d:3000/","b":null}',
    })?.others,
    new Map([
      ['a', 'http://d:3000'],
      ['b', null],
    ]),
  )
  for (const SIGNING_OTHERS of [
    'x',
    'null',
    'true',
    '[]',
    '[null]',
    '{"a":"d:3000"}',
    '{"a":1}',
    '{"":null}',
  ])
    assert.throws(
      () => hostedSigning({ SIGNING_SERVICE: 'none', SIGNING_OTHERS }),
      /SIGNING_OTHERS must be/,
    )
  assert.throws(
    () => hostedSigning({ SIGNING_OTHERS: '{"a":null}' }),
    /SIGNING_SERVICE must be/,
  )
  assert.throws(
    () => hostedSigning({ ...documenso(1, 'a'), SIGNING_OTHERS: '{"a":null}' }),
    /SIGNING_OTHERS must not list the SIGNING_API_KEY/,
  )
})
