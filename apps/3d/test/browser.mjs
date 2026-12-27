// Run against the exact staged site after tools/check.mjs.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { context } from 'esbuild'
import { chromium } from 'playwright-core'
import { OcctKernel } from 'occt-wasm'

const server = await context({ write: false })
let browser
try {
  const { port } = await server.serve({ host: '127.0.0.1', port: 0, servedir: resolve(process.argv[2]) })
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:' + port)
  await page.locator('#status.ok').waitFor()
  assert.ok(await page.locator('canvas').isVisible())
  assert.equal(await page.locator('#parts button').count(), 6)
  const opening = page.getByRole('spinbutton').first()
  await opening.fill('36')
  await opening.press('Enter')
  await page.locator('#readings').getByText('36 mm', { exact: true }).waitFor()
  await page.locator('[data-view=section]').click()
  await page.locator('#amount').waitFor()
  await page.locator('#amount').press('ArrowRight')
  await page.locator('#status.ok').waitFor()
  assert.equal(await page.locator('#amount').inputValue(), '51')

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

  await page.setViewportSize({ width: 375, height: 812 })
  await page.locator('#undo').click()
  await page.locator('#readings').getByText('24 mm', { exact: true }).waitFor()
  for (const mode of ['exploded', 'print', 'assembled']) {
    await page.locator('[data-view=' + mode + ']').click()
    await page.locator('#status.ok').waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.dispose()
}
