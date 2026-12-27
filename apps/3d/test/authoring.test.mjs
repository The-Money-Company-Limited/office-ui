import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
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
  async function check(source, output, ...formats) {
    await writeFile(join(site, 'model.mjs'), source)
    await run(process.execPath, ['tools/check.mjs', output, ...formats], { cwd: site })
  }

  await t.test('refuses to overwrite a populated staging directory', async () => {
    const prior = await readFile(join(site, 'model.mjs'))
    await assert.rejects(run(process.execPath, ['stage.mjs', site], { cwd: new URL('../', import.meta.url) }), { code: 1 })
    assert.deepEqual(await readFile(join(site, 'model.mjs')), prior)
  })
  await t.test('rejects new export directories inside the site, including symlinks', async () => {
    const alias = join(dir, 'alias')
    await symlink(site, alias, 'dir')
    for (const parent of [site, alias]) {
      await assert.rejects(check(recipe, join(parent, 'do-not-create', 'exports')), { code: 1 })
      await assert.rejects(readdir(join(site, 'do-not-create')), { code: 'ENOENT' })
    }
  })

  await t.test('keeps 0.25 mm clearance in STEP and lays the pin on its side in 3MF', async t => {
    const output = join(dir, 'exports')
    await check(recipe, output, 'views.svg')
    assert.match(await readFile(join(output, 'views.svg'), 'utf8'), /<svg\b/)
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

  await t.test('a failed rerun preserves earlier exports away from the delivery paths', async () => {
    const output = join(dir, 'exports')
    const original = await readFile(join(output, 'result.step'))
    await assert.rejects(check(pinAndPlate(1, -8, 8), output, 'views.svg'), { code: 1 })
    const files = await readdir(output)
    assert.equal(files.length, 1)
    const backup = join(output, files[0])
    assert.deepEqual(await readFile(join(backup, 'result.step')), original)
    assert.deepEqual((await readdir(backup)).sort(), ['result.3mf', 'result.step', 'views.png', 'views.svg'])
  })

  await t.test('an export symlink cannot overwrite the model', async () => {
    const output = join(dir, 'linked')
    await mkdir(output)
    await symlink(join(site, 'model.mjs'), join(output, 'result.step'))
    await assert.rejects(check(recipe, output), { code: 1 })
    assert.equal(await readFile(join(site, 'model.mjs'), 'utf8'), recipe)
  })

  await t.test('prints sphere poles, cone tips and a horizontal roller on the bed', async () => {
    const output = join(dir, 'round')
    await check(`
export const title = 'Curved surfaces'
export const dimensions = {}
export function build({ k, move, cylinder, part }) {
  part('ball', k.makeSphere(6))
  part('tip', move(k.makeCone(5, 0, 10), 20, 0, 0), { brim: 'outer' })
  part('roller', cylinder(5, 3, 40), { print: [0, -90, 0], name: 'Axle & "wheel"', supports: 'auto', brim: 'outer' })
}`, output, 'roller.stl')
    const archive = unzipSync(await readFile(join(output, 'result.3mf')))
    const model = strFromU8(archive['3D/3dmodel.model'])
    const meshes = Array.from(model.matchAll(/<mesh>(.*?)<\/mesh>/gs), m => m[1])
    assert.equal(meshes.length, 3)

    const config = strFromU8(archive['Metadata/Slic3r_PE_model.config'])
    const objects = Array.from(config.matchAll(/<object id="(\d+)">(.*?)<\/object>/gs))
    assert.equal(objects.length, 3)
    for (const [, id, settings] of objects) {
      const last = [...meshes[id - 1].matchAll(/<triangle\b/g)].length - 1
      assert.ok(settings.includes(`<volume firstid="0" lastid="${last}">`))
      if (id === '1') {
        assert.doesNotMatch(settings, /brim_/)
      } else {
        assert.match(settings, /key="brim_type" value="outer_only"/)
        assert.match(settings, /key="brim_width" value="3"/)
      }
      if (id === '3') {
        assert.match(settings, /Axle &amp; &quot;wheel&quot;/)
        assert.match(settings, /key="support_material" value="1"/)
        assert.match(settings, /key="support_material_auto" value="1"/)
      } else {
        assert.doesNotMatch(settings, /support_material/)
      }
    }
    assert.deepEqual(objects.map(m => m[1]), ['1', '2', '3'])
    for (const mesh of meshes) {
      const z = Array.from(mesh.matchAll(/<vertex\b[^>]*\bz="([^"]+)"/g), m => Number(m[1]))
      assert.equal(Math.min(...z), 0)
      const edges = new Set()
      for (const [, a, b, c] of mesh.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)) {
        assert.equal(new Set([a, b, c]).size, 3)
        for (const edge of [a + ',' + b, b + ',' + c, c + ',' + a]) {
          assert.ok(!edges.has(edge))
          edges.add(edge)
        }
      }
      assert.ok(edges.size > 0)
      for (const edge of edges) assert.ok(edges.has(edge.split(',').reverse().join(',')))
    }
    const file = await readFile(join(output, 'roller.stl'))
    const triangles = file.readUInt32LE(80)
    assert.equal(file.length, 84 + triangles * 50)
    const heights = []
    for (let i = 84; i < file.length; i += 50) {
      for (const z of [20, 32, 44]) heights.push(file.readFloatLE(i + z))
    }
    assert.equal(Math.min(...heights), 0)
    assert.ok(Math.abs(Math.max(...heights) - 10) < 0.025)
  })

  for (const [name, source, output] of [
    ['an off-grid value', pinAndPlate(0.00000001, -0.25, 0.25), join(dir, 'between')],
    ['a control character in the title', recipe.replace('Pin and plate', 'Pin\\u0000plate'), join(dir, 'title')],
    ['unknown brim settings', recipe.replace('print: [0, 90, 0]', "brim: 'both'"), join(dir, 'brim')],
    ['unknown support settings', recipe.replace('print: [0, 90, 0]', "supports: 'off'"), join(dir, 'support')],
    ['a non-string color', recipe.replace('print: [0, 90, 0]', "color: ['#abcdef']"), join(dir, 'color')],
    ['an extra value in a dimension', recipe.replace('0.25] }', '0.25, 2] }'), join(dir, 'tuple')],
    ['a blank control label', recipe.replace('Pin offset', '  '), join(dir, 'label')],
    ['a non-finite profile coordinate', `
export const title = 'Broken profile'
export const dimensions = {}
export function build({ prism, part }) { part('plate', prism([[0, 0], [2, 0], [NaN, 3]], 5)) }
`, join(dir, 'profile')],
    ['a control character in a part name', recipe.replace('print: [0, 90, 0]', "name: 'Pin\\u000btip'"), join(dir, 'bad-xml')],
    ['steps that duplicate one part and omit another',
      recipe + "\nexport const instructions = [['pin', 'Start'], ['pin', 'Finish']]", join(dir, 'bad-guide')],
    ['a gap in the assembly steps', recipe + "\nexport const instructions = [['plate', 'Start'], ,]", join(dir, 'sparse-guide')],
    ['a negative length', recipe.replace('box(12.5', 'box(-12.5'), join(dir, 'negative')],
    ['coincident micrometre solids', `
export const title = 'Tiny'
export const dimensions = {}
export function build({ box, part }) {
  part('top', box(0.001, 0.001, 0.001))
  part('bottom', box(0.001, 0.001, 0.001))
}`, join(dir, 'tiny')],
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
