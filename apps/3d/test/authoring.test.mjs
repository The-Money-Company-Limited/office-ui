import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { strFromU8, unzipSync } from 'fflate'
import { OcctKernel } from 'occt-wasm'

const run = promisify(execFile)

function pinAndPlate(offset, min, max) {
  return `
export const title = 'Pin and plate'
export const dimensions = { offset: ['Pin offset', ${offset}, ${min}, ${max}, 0.25] }
export function build({ box, cylinder, cut, part }, { offset }) {
  const stock = box(12.5, 10, 2.5, -6.25, -5, 2)
  part('plate', cut(stock, cylinder(1.75, 5, 0, 0, 1)))
  part('pin', cylinder(1.5, 8, offset), { print: [0, 90, 0] })
}
`
}

test('author a new design in a standalone copy', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'cool-3d-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const site = join(dir, 'site')
  await run(process.execPath, ['stage.mjs', site], { cwd: new URL('../', import.meta.url) })
  const recipe = pinAndPlate(0, -0.25, 0.25)
  async function check(source, output) {
    await writeFile(join(site, 'model.mjs'), source)
    await run(process.execPath, ['tools/check.mjs', output], { cwd: site })
  }

  await t.test('keeps 0.25 mm clearance in STEP and lays the pin on its side in 3MF', async t => {
    const output = join(dir, 'exports')
    await check(recipe, output)
    const k = await OcctKernel.init()
    t.after(() => k[Symbol.dispose]())
    const shape = k.importStep(await readFile(join(output, 'result.step'), 'utf8'))
    assert.ok(k.isValid(shape))
    const solids = k.getSubShapes(shape, 'solid')
    assert.equal(solids.length, 2)
    assert.ok(Math.abs(k.distanceBetween(...solids) - 0.25) < 1e-6)
    const volume = (12.5 * 10 - Math.PI * 1.75 ** 2) * 2.5 + Math.PI * 1.5 ** 2 * 8
    assert.ok(Math.abs(k.getVolume(shape) - volume) < 1e-6)

    const archive = unzipSync(await readFile(join(output, 'result.3mf')))
    const model = strFromU8(archive['3D/3dmodel.model'])
    assert.equal([...model.matchAll(/<item\b/g)].length, 2)
    const heights = Array.from(model.matchAll(/<mesh>(.*?)<\/mesh>/gs), ([mesh]) => {
      assert.match(mesh, /<triangle\b/)
      const z = Array.from(mesh.matchAll(/<vertex\b[^>]*\bz="([^"]+)"/g), m => Number(m[1]))
      assert.ok(Math.abs(Math.min(...z)) < 0.001)
      return Math.max(...z)
    }).sort((a, b) => a - b)
    assert.equal(heights.length, 2)
    assert.ok(Math.abs(heights[0] - 2.5) < 0.001)
    assert.ok(Math.abs(heights[1] - 3) < 0.001)

    const preview = JSON.parse(gunzipSync(await readFile(join(site, 'preview.gz'))))
    assert.equal(preview.hash, createHash('sha256').update(recipe).digest('hex'))
    for (const [view, depth] of [[preview.solid, 10], [preview.section, 5]]) {
      assert.deepEqual(view.parts.map(p => p.id), ['plate', 'pin'])
      assert.ok(view.parts.every(p => p.mesh.indices.length > 0))
      const y = view.parts[0].mesh.positions.filter((_, i) => i % 3 === 1)
      assert.equal(Math.max(...y) - Math.min(...y), depth)
    }
    const png = await readFile(join(output, 'views.png'))
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.deepEqual(await readFile(join(site, 'views.png')), png)
  })

  for (const [name, source, output] of [
    ['overlapping material at the default', pinAndPlate(1, -8, 8), join(dir, 'clash')],
    ['overlap only at the upper limit', pinAndPlate(0, -0.25, 0.5), join(dir, 'limit')],
    ['exports inside the site', recipe, join(site, 'exports')],
  ]) {
    await t.test('rejects ' + name, async () => {
      await mkdir(output)
      await assert.rejects(check(source, output), { code: 1 })
      assert.deepEqual(await readdir(output), [])
    })
  }
})
