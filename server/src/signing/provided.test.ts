import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { setUser } from '../auth.ts'
import { createApp } from '../app.ts'
import { openDatabase } from '../db.ts'
import {
  connect,
  providedService,
  type ProvidedService,
  type ServiceSettings,
} from './store.ts'

const PASSWORD = 'correct horse battery'
const db = openDatabase(':memory:')
setUser(db, 'admin', PASSWORD, 'admin')

/** Runs the app on the one database, as a restart with this configuration would. */
async function run(t: TestContext, signingService?: ProvidedService) {
  const asked: ServiceSettings[] = []
  const app = createApp(db, {
    signingService,
    connect: settings => {
      asked.push(settings)
      return {
        ...connect(settings),
        async templates() {
          if (!settings.address) return connect(settings).templates()
          return [{ id: '1', name: 'Option agreement' }]
        },
      }
    },
  }).listen(0)
  t.after(() => app.close())
  let cookie = ''
  const call = (method: string, path: string, body?: unknown) =>
    fetch(
      `http://127.0.0.1:${(app.address() as AddressInfo).port}/_api${path}`,
      {
        method,
        headers: { 'content-type': 'application/json', cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
    )
  cookie = (
    await call('POST', '/session', { username: 'admin', password: PASSWORD })
  ).headers
    .get('set-cookie')!
    .split(';')[0]!
  const put = (kind: string, address: string | null) =>
    call('PUT', '/signing/service', { kind, address, apiKey: 'key' })
  const status = async () => {
    const response = await call('GET', '/signing')
    assert.equal(response.status, 200)
    return (await response.json()) as {
      service?: {
        id: string
        kind: string
        address: string | null
        configured: boolean
      }
      provided?: string
    }
  }
  return { asked, call, put, status }
}

test('a configured service is connected by key alone, and followed when it moves', async t => {
  const first = await run(t, { kind: 'documenso', address: 'http://a:1' })
  assert.equal((await first.put('docuseal', null)).status, 400)
  assert.equal((await first.put('documenso', 'http://a:1?')).status, 400)
  assert.equal((await first.put('documenso', null)).status, 204)
  assert.equal(first.asked.at(-1)!.address, 'http://a:1')
  assert.equal((await first.put('documenso', null)).status, 204)
  assert.equal((await first.put('documenso', 'http://a:1')).status, 409)
  const { service, provided } = await first.status()
  assert.ok(service?.id)
  assert.deepEqual(service, {
    id: service.id,
    kind: 'documenso',
    address: null,
    configured: true,
  })
  assert.equal(provided, 'documenso')

  const moved = await run(t, { kind: 'documenso', address: 'http://b:2' })
  assert.equal((await moved.call('GET', '/signing/templates')).status, 200)
  assert.equal(moved.asked.at(-1)!.address, 'http://b:2')
  assert.deepEqual((await moved.status()).service, service)

  // Its key must not reach the service configured in its place.
  const other = await run(t, { kind: 'docuseal', address: 'http://c:3' })
  assert.deepEqual((await other.status()).service, {
    ...service,
    configured: false,
  })
  const answer = await other.call('GET', '/signing/templates')
  assert.equal(answer.status, 422)
  assert.match(
    ((await answer.json()) as { error: string }).error,
    /no longer configured with Documenso/,
  )
  assert.equal((await other.put('docuseal', null)).status, 409)
  assert.equal((await other.call('DELETE', '/signing/service')).status, 204)
  assert.equal((await other.put('docuseal', null)).status, 204)
  const { service: replacement } = await other.status()
  assert.ok(replacement?.id)
  assert.notEqual(replacement.id, service.id)

  assert.equal((await other.call('DELETE', '/signing/service')).status, 204)
  assert.equal((await other.put('docuseal', null)).status, 204)
  const { service: reconnected } = await other.status()
  assert.ok(reconnected?.id)
  assert.notEqual(reconnected.id, replacement.id)
})

test('the configuration names a known service at an address, or nothing', () => {
  assert.equal(providedService({}), undefined)
  assert.equal(
    providedService({ SIGNING_SERVICE: '', SIGNING_ADDRESS: '' }),
    undefined,
  )
  assert.deepEqual(
    providedService({
      SIGNING_SERVICE: 'docuseal',
      SIGNING_ADDRESS: ' HTTP://D:3000/// ',
    }),
    { kind: 'docuseal', address: 'http://d:3000' },
  )
  for (const env of [
    { SIGNING_SERVICE: 'other', SIGNING_ADDRESS: 'http://d:3000' },
    { SIGNING_SERVICE: 'docuseal' },
    { SIGNING_SERVICE: 'docuseal', SIGNING_ADDRESS: 'd:3000' },
    {
      SIGNING_SERVICE: 'docuseal',
      SIGNING_ADDRESS: 'http://user:password@d:3000',
    },
    { SIGNING_SERVICE: 'docuseal', SIGNING_ADDRESS: 'http://d:3000?query' },
    { SIGNING_SERVICE: 'docuseal', SIGNING_ADDRESS: 'http://d:3000?' },
    { SIGNING_SERVICE: 'docuseal', SIGNING_ADDRESS: 'http://d:3000#fragment' },
    { SIGNING_SERVICE: 'docuseal', SIGNING_ADDRESS: 'http://d:3000#' },
  ])
    assert.throws(() => providedService(env), /SIGNING_SERVICE must be/)
})
