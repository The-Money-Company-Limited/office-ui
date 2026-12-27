import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { Miniflare } from 'miniflare'

const site = new URL('../site/', import.meta.url)
const declaration = JSON.parse(await readFile(new URL('cool.json', site), 'utf8'))
const contents = await readFile(new URL(declaration.functions, site), 'utf8')
const [name] = declaration.objects
const origin = 'https://cad.test'
const views = origin + '/api/views'
const view = {
  model: 'a'.repeat(64), values: { outerDiameter: 32, wall: 1.5 }, view: 'section',
  camera: [0, -0.6, 0.8, 1.3], selected: 'lid-1', point: [0, 2, 4], face: 7, amount: 0.5,
}

function start(t, mode = 'live') {
  const config = {
    name: 'cad', compatibilityDate: '2026-07-13',
    manifest: { mainModule: 'views.js', modules: { 'views.js': { type: 'esm', contents } } },
    exports: { [name]: { type: 'durable-object', storage: 'sqlite' } },
    env: mode === 'live' ? { [name.toUpperCase()]: { type: 'durable-object', worker: 'cad', exportName: name } } : {},
  }
  const worker = new Miniflare({ cf: false, logRequests: false, unsafeInspectDurableObjects: true, workers: [{ config }] })
  t.after(() => worker.dispose())
  return worker
}

function post(worker, body, headers = { origin, 'content-type': 'application/json' }) {
  return worker.dispatchFetch(views, { method: 'POST', headers, body, duplex: 'half' })
}

test('a link survives object eviction, stays immutable and cannot be read from a copy', async t => {
  const worker = start(t)
  const response = await post(worker, JSON.stringify(view))
  assert.equal(response.status, 201)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const { id } = await response.json()
  assert.match(id, /^[A-Za-z0-9_-]{22}$/)
  const address = views + '/' + id
  assert.equal((await worker.dispatchFetch(views)).status, 405)
  assert.equal((await worker.dispatchFetch(address, { method: 'PUT', body: '{}' })).status, 405)
  const copy = start(t)
  assert.equal((await copy.dispatchFetch(address)).status, 404)
  const [object] = await worker.listDurableObjectIds(name)
  await worker.unsafeEvictDurableObject('cad', name, { id: object })
  const loaded = await worker.dispatchFetch(address)
  assert.equal(loaded.status, 200)
  assert.equal(loaded.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await loaded.json(), view)
})

test('rejects foreign origins, invalid values, arbitrary content and oversized streams', async t => {
  const worker = start(t)
  const body = JSON.stringify(view)
  assert.equal((await post(worker, body, { origin: 'https://other.test', 'content-type': 'application/json' })).status, 403)
  assert.equal((await post(worker, body, { 'content-type': 'application/json' })).status, 403)
  assert.equal((await post(worker, body, { origin, 'content-type': 'text/plain' })).status, 415)
  assert.equal((await post(worker, 'broken')).status, 400)
  for (const patch of [
    { model: 'a' }, { view: 'hidden' }, { amount: 2 }, { code: 'file' }, { values: [] },
    { values: { width: '1' } }, { values: { constructor: 0 } }, { values: { 'bad name': 3 } },
    { values: Object.fromEntries(Array.from({ length: 25 }, (_, i) => ['d' + i, i])) },
    { camera: [0, 1, 0, 0.49] }, { camera: [0, 1, 0, 6.01] }, { amount: 0 }, { amount: 1 },
    { face: 1.2 }, { face: -1 }, { point: undefined }, { face: '7' },
    { camera: [1, 2, 1, 3] }, { camera: [0, 1, 0, 0] }, { selected: undefined }, { point: [1, 2] },
  ]) {
    const response = await post(worker, JSON.stringify({ ...view, ...patch }))
    assert.equal(response.status, 400, JSON.stringify(patch))
  }
  assert.equal((await post(worker, body.padEnd(4096))).status, 201)
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body.padEnd(4096)))
      controller.enqueue(new Uint8Array([32]))
      controller.close()
    },
  })
  assert.equal((await post(worker, stream)).status, 413)
})

test('concurrent saves share a write limit and leave earlier links readable', async t => {
  const worker = start(t)
  const replies = await Promise.all(Array.from({ length: 13 }, () => post(worker, JSON.stringify(view))))
  const accepted = replies.filter(r => r.status === 201)
  assert.equal(accepted.length, 12)
  const limited = replies.find(r => r.status === 429)
  assert.ok(Number(limited.headers.get('retry-after')) > 0)
  const ids = await Promise.all(accepted.map(async r => (await r.json()).id))
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(await (await worker.dispatchFetch(views + '/' + ids[0])).json(), view)
})

test('a release preview without live storage cannot create links', async t => {
  const response = await post(start(t, 'preview'), JSON.stringify(view))
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'no-store')
})
