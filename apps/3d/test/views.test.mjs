import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after, before } from 'node:test'
import { promisify } from 'node:util'
import { Miniflare } from 'miniflare'
import { release } from './worker.mjs'

const run = promisify(execFile)
const dir = await mkdtemp(join(tmpdir(), '3d-views-'))
const site = join(dir, 'site')
const recipe = `
export const title = 'Lid'
export const dimensions = { outerDiameter: ['Diameter', 32, 24, 40, 1], wall: ['Wall', 1.5, 1, 2, 0.25] }
export function build({ cylinder, part }, { outerDiameter, wall }) {
  part('lid-1', cylinder(outerDiameter / 2, wall))
}
`
let live, preview
before(async () => {
  await run(process.execPath, ['stage.mjs', site], { cwd: new URL('../', import.meta.url) })
  await writeFile(join(site, 'model.mjs'), recipe)
  await run(process.execPath, ['tools/check.mjs', dir], { cwd: site })
  live = await release(site)
  preview = await release(site, 'preview')
})
after(() => rm(dir, { recursive: true, force: true }))

const origin = 'https://cad.test'
const views = origin + '/api/views'
const view = {
  model: createHash('sha256').update(recipe).digest('hex'), values: { outerDiameter: 32, wall: 1.5 }, view: 'section',
  camera: [0, -0.6, 0.8, 1.3], selected: 'lid-1', point: [0, 2, 1.5], face: 1, amount: 0.5,
}

function start(t, options = live) {
  const worker = new Miniflare(options)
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
  const [name] = Object.keys(live.workers[0].config.exports)
  const [object] = await worker.listDurableObjectIds(name)
  await worker.unsafeEvictDurableObject('cad', name, { id: object })
  const loaded = await worker.dispatchFetch(address)
  assert.equal(loaded.status, 200)
  assert.equal(loaded.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await loaded.json(), view)
})

test('a shared edit stores just the two bounded cut profiles on named parts', async t => {
  const worker = start(t)
  const drill = { part: 'lid-1', axis: 'z', u: 12, v: 12, diameter: 4 }
  const slot = { part: 'lid-1', axis: 'z', u: 18, v: 12, width: 4, height: 3 }
  const save = cuts => post(worker, JSON.stringify({ ...view, cuts }))
  const response = await save([drill, slot])
  assert.equal(response.status, 201)
  const { id } = await response.json()
  const loaded = await worker.dispatchFetch(views + '/' + id)
  assert.deepEqual(await loaded.json(), { ...view, cuts: [drill, slot] })
  for (const bad of [
    null, {}, [null], Array(13).fill(drill), [{ ...drill, part: 'unrelated' }],
    [{ ...drill, axis: 'toString' }], [{ ...drill, u: -1 }], [{ ...drill, v: '1' }],
    [{ ...drill, diameter: 0 }], [{ ...slot, height: undefined }], [{ ...slot, diameter: 3 }],
    [{ ...slot, source: 'x' }], [{ ...slot, width: 100001 }],
  ]) assert.equal((await save(bad)).status, 400)
})

test('changing the model invalidates saved links at the API boundary', async t => {
  const worker = start(t)
  const { id } = await (await post(worker, JSON.stringify(view))).json()
  const url = views + '/' + id
  assert.equal((await worker.dispatchFetch(url)).status, 200)
  await writeFile(join(site, 'model.mjs'), recipe.replace('Lid', 'New lid'))
  await run(process.execPath, ['tools/check.mjs', dir], { cwd: site })
  await worker.setOptions(await release(site))
  const expired = await worker.dispatchFetch(url)
  assert.equal(expired.status, 410)
  assert.equal((await expired.json()).values, undefined)
})

test('rejects foreign origins, invalid values, arbitrary content and oversized streams', async t => {
  const worker = start(t)
  const body = JSON.stringify(view)
  assert.equal((await post(worker, body, { origin: 'https://other.test', 'content-type': 'application/json' })).status, 403)
  assert.equal((await post(worker, body, { 'content-type': 'application/json' })).status, 403)
  assert.equal((await post(worker, body, { origin, 'content-type': 'text/plain' })).status, 415)
  assert.equal((await post(worker, 'broken')).status, 400)
  for (const patch of [
    { model: 'b'.repeat(64) }, { values: {} }, { values: { ...view.values, wall: 1.6 } },
    { values: { ...view.values, outerDiameter: 50 } }, { selected: 'missing' }, { view: 'exploded' },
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
  const other = await post(worker, JSON.stringify(view), { origin, 'content-type': 'application/json', 'x-real-ip': '192.0.2.85' })
  assert.equal(other.status, 201)
  assert.deepEqual(await (await worker.dispatchFetch(views + '/' + ids[0])).json(), view)
})

test('a release preview without live storage cannot create links', async t => {
  const response = await post(start(t, preview), JSON.stringify(view))
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'no-store')
})
