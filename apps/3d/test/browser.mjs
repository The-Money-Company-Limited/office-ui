// Run against the exact staged site after tools/check.mjs.
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { context } from 'esbuild'
import { chromium } from 'playwright-core'
import { OcctKernel } from 'occt-wasm'
import { Miniflare } from 'miniflare'
import { release } from './worker.mjs'
import { workbench } from './workbench.mjs'

const server = await context({ write: false })
const servedir = await mkdtemp(join(tmpdir(), '3d-browser-'))
let browser, worker
try {
  await cp(resolve(process.argv[2]), servedir, { recursive: true })
  const { port } = await server.serve({ host: '127.0.0.1', port: 0, servedir })
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:' + port)
  await page.locator('#status.ok').waitFor()
  assert.ok(await page.locator('canvas').isVisible())
  assert.equal(await page.locator('#parts button').count(), 6)
  const opening = page.getByRole('spinbutton').first()
  const lastPart = page.locator('#parts button').last()
  await lastPart.click()
  await opening.fill('35')
  await opening.press('Escape')
  assert.equal(await opening.inputValue(), '24')
  assert.equal(await lastPart.getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Escape')
  assert.equal(await lastPart.getAttribute('aria-pressed'), 'false')
  await opening.fill('36.1')
  await opening.press('Tab')
  assert.ok(await page.locator('#inputs [role=alert]').first().isVisible())
  assert.ok(await page.locator('#share').isDisabled())
  assert.ok(await page.locator('#export').isDisabled())

  // Republish before the first export starts the worker. This tab must keep its original design.
  await writeFile(join(servedir, 'model.mjs'), `
export const title = 'Next design'
export const dimensions = {}
export function build({ box, part }) { part('new', box(10, 82, 20)) }
`)
  await opening.press('Escape')
  const downloads = []
  page.on('download', file => downloads.push(file.suggestedFilename()))
  const kernel = Promise.withResolvers()
  await page.route('**/kernel.gz', route => kernel.resolve(route), { times: 1 })
  await page.locator('#export').click()
  await page.locator('[data-format=step]').click()
  const request = await kernel.promise
  await opening.fill('30')
  await request.continue()
  await page.locator('#notice').waitFor()
  await opening.press('Enter')
  await page.locator('#readings').getByText('30 mm', { exact: true }).waitFor()
  assert.deepEqual(downloads, [])
  await page.locator('#undo').click()
  await page.locator('#readings').getByText('24 mm', { exact: true }).waitFor()

  await opening.fill('36')
  await page.locator('#export').click()
  const [drawing] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-format=svg]').click(),
  ])
  assert.match(await readFile(await drawing.path(), 'utf8'), /<svg\b/)
  await page.locator('#readings').getByText('36 mm', { exact: true }).waitFor()
  await page.locator('[data-view=exploded]').click()
  await page.locator('[data-view=section]').click()
  assert.equal(await page.locator('#amount').getAttribute('max'), '99')
  await page.locator('#amount').waitFor()
  await page.locator('#amount').press('ArrowRight')
  await page.locator('#status.ok').waitFor()
  assert.equal(await page.locator('#amount').inputValue(), '51')

  // Leave room for the published site's touch controls and the margin below them.
  const commentBar = 68
  await lastPart.click()
  const travel = await page.locator('#travel').boundingBox()
  assert.ok(travel.y + travel.height <= page.viewportSize().height - commentBar)
  await page.keyboard.press('Escape')

  // The cut and the exploded pose are for display. A download keeps full assembled solids.
  await page.locator('#export').click()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-format=step]').click(),
  ])
  const k = await OcctKernel.init()
  try {
    const shape = k.importStep(await readFile(await file.path(), 'utf8'))
    assert.ok(k.isValid(shape))
    const solids = k.getSubShapes(shape, 'solid')
    assert.equal(solids.length, 6)
    const pads = solids.filter(p => Math.abs(k.getBoundingBox(p).zmin - 25) < 0.001)
    assert.equal(pads.length, 2)
    assert.ok(Math.abs(k.distanceBetween(...pads) - 36) < 0.001)
    const bounds = k.getBoundingBox(shape)
    assert.ok(Math.abs(bounds.ymax - bounds.ymin - 76) < 0.001)
  } finally {
    k[Symbol.dispose]()
  }

  // The spindle rests on its head and the wheel on its unrecessed face.
  // Either part upside down loses at least a third of its contact area.
  for (const [name, height, minArea] of [['Spindle', 97, 250], ['Handwheel', 14, 450]]) {
    await page.locator('#parts button').filter({ hasText: name }).click()
    await page.locator('#export').click()
    const [part] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-format=stl]').click(),
    ])
    assert.equal(part.suggestedFilename(), name.toLowerCase() + '.stl')
    const { area, top } = printDimensions(await readFile(await part.path()))
    assert.ok(Math.abs(top - height) < 0.01, name + ' should print ' + height + ' mm tall.')
    assert.ok(area > minArea, name + ' has only ' + area + ' mm² on the bed.')
  }

  await page.setViewportSize({ width: 320, height: 568 })
  await page.locator('#undo').click()
  await page.locator('#readings').getByText('24 mm', { exact: true }).waitFor()
  for (const mode of ['exploded', 'print', 'assembled']) {
    await page.locator('[data-view=' + mode + ']').click()
    await page.locator('#status.ok').waitFor()
    assert.ok(await page.locator('main').evaluate(main =>
      document.documentElement.scrollWidth <= innerWidth && main.scrollWidth <= main.clientWidth))
  }
  const notices = page.locator('footer a')
  await notices.scrollIntoViewIfNeeded()
  const link = await notices.boundingBox()
  assert.ok(link.y + link.height <= page.viewportSize().height - commentBar)

  // Delay a real save response until the user changes their view.
  worker = new Miniflare(await release(servedir))
  const saved = Promise.withResolvers()
  const deliver = Promise.withResolvers()
  await page.route('**/api/views', async route => {
    const request = route.request()
    const response = await worker.dispatchFetch(request.url(), {
      method: request.method(), headers: request.headers(), body: request.postData(),
    })
    const body = await response.text()
    saved.resolve(response.status)
    await deliver.promise
    await route.fulfill({ status: response.status, contentType: 'application/json', body })
  })
  await page.locator('#share').click()
  assert.equal(await saved.promise, 201)
  assert.ok(await page.locator('#open').isDisabled())
  await page.locator('#in').click()
  await notices.scrollIntoViewIfNeeded()
  deliver.resolve()
  const notice = page.locator('#notice')
  await notice.waitFor()
  const box = await notice.boundingBox()
  assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height - commentBar)
  assert.ok(await page.locator('#link').isHidden())
  await page.locator('#share').click()
  await page.locator('#link').waitFor()
  await page.keyboard.press('Escape')
  // Escape closes the dialog before its close event returns focus to Share.
  await page.locator('#share:focus').waitFor()

  await page.locator('[data-view=section]').click()
  await lastPart.click()
  for (const [width, height] of [[320, 320], [568, 320], [320, 568], [1001, 568], [1280, 568]]) {
    await page.setViewportSize({ width, height })
    const canvas = await page.locator('#model').boundingBox()
    const camera = await page.locator('#camera').boundingBox()
    const readout = await page.locator('#bottom').boundingBox()
    assert.ok(canvas.x + canvas.width <= camera.x)
    assert.ok(camera.y + camera.height <= readout.y)
  }
  assert.equal(await page.locator('#fit').evaluate(button => getComputedStyle(button).transitionDuration), '0s')
  await cp(resolve(process.argv[2], 'model.mjs'), join(servedir, 'model.mjs'))
  await page.route('**/api/views/*', async route => {
    const response = await worker.dispatchFetch(route.request().url())
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() })
  })
  await workbench(page)
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await worker?.dispose()
  await server.dispose()
  await rm(servedir, { recursive: true, force: true })
}

// Project the bed triangles in a binary STL onto XY.
function printDimensions(file) {
  let area = 0, top = 0
  for (let offset = 84; offset < file.length; offset += 50) {
    const [a, b, c] = [12, 24, 36].map(vertex =>
      [0, 4, 8].map(axis => file.readFloatLE(offset + vertex + axis)))
    top = Math.max(top, a[2], b[2], c[2])
    if (a[2] || b[2] || c[2]) continue
    area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2
  }
  return { area, top }
}
