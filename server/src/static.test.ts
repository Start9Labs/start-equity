import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { createApp } from './app.ts'
import { openDatabase } from './db.ts'

const web = mkdtempSync(join(tmpdir(), 'start-equity-web-'))
mkdirSync(join(web, 'assets'))
writeFileSync(join(web, 'index.html'), '<!doctype html>')
writeFileSync(join(web, 'chunk-B1x_-9.js'), 'export {};'.repeat(500))
writeFileSync(join(web, 'assets', 'icon.svg'), '<svg/>')
const server = createApp(openDatabase(':memory:'), { web }).listen(0)
after(() => {
  server.close()
  rmSync(web, { recursive: true })
})
const get = (path: string, init?: RequestInit) =>
  fetch(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`,
    init,
  )

test('scripts named by their content are compressed and kept', async () => {
  const res = await get('/chunk-B1x_-9.js')
  assert.equal(res.headers.get('content-encoding'), 'gzip')
  assert.match(res.headers.get('cache-control')!, /immutable/)
  assert.equal((await res.text()).length, 5000)
})

test('byte ranges are not compressed', async () => {
  const res = await get('/chunk-B1x_-9.js', {
    headers: { 'accept-encoding': 'gzip', range: 'bytes=1000-3999' },
  })
  assert.equal(res.status, 206)
  assert.equal(res.headers.get('content-range'), 'bytes 1000-3999/5000')
  assert.equal(res.headers.get('content-encoding'), null)
  assert.equal((await res.text()).length, 3000)
})

test('no response makes the browser require HTTPS of the hostname', async () => {
  for (const path of ['/assets/icon.svg', '/_api/health']) {
    const res = await get(path)
    assert.equal(res.status, 200, path)
    assert.equal(res.headers.get('strict-transport-security'), null, path)
    await res.text()
  }
})

test('a script an update replaced is not found', async () => {
  assert.equal((await get('/chunk-gone.js')).status, 404)
})

test('everything else, the page naming them included, is revalidated on every load', async () => {
  for (const path of ['/', '/index.html', '/securities', '/assets/icon.svg']) {
    const res = await get(path)
    assert.equal(res.headers.get('cache-control'), 'no-cache', path)
    await res.text()
  }
})
