import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { OcctKernel } from 'occt-wasm'
import { assemble } from '../site/cad/assembly.mjs'
import { preview } from '../site/cad/preview.mjs'
import { readStep } from '../site/cad/read-step.mjs'

test('open a local STEP as editable solids', async t => {
  const k = await OcctKernel.init()
  t.after(() => k[Symbol.dispose]())
  function open(source) {
    const data = new TextEncoder().encode(source).buffer
    const build = ({ part }) => readStep(k, data, part)
    return assemble(k, { title: 'Fixture', fields: [], build }, {})
  }

  await t.test('flattens repeated subassemblies without losing their poses, names or colors on export', async t => {
    const site = await mkdtemp(join(tmpdir(), 'cool-3d-step-'))
    t.after(() => rm(site, { recursive: true, force: true }))
    await promisify(execFile)(process.execPath, ['stage.mjs', site], { cwd: new URL('../', import.meta.url) })
    const { step } = await import(pathToFileURL(join(site, 'cad', 'step.mjs')))

    const assembly = open(mounts(k))
    const exported = step(k, assembly)
    const reopened = open(new TextDecoder().decode(exported))
    for (const { parts } of [assembly, reopened]) {
      assert.equal(parts.length, 5)
      const positions = parts.filter(p => p.name === 'Front').map(({ bounds: b }) =>
        [b.xmin, b.ymin, b.zmin, b.xmax, b.ymax, b.zmax].map(n => +n.toFixed(5)))
      assert.deepEqual(positions, [[35, 86, 7, 38, 88, 11], [-54, -98, -28, -52, -95, -24]])
      const bases = parts.filter(p => p.name === 'Mount')
      assert.deepEqual(bases.map(p => p.color), ['#6633cc', '#6633cc'])
    }
  })

  await t.test('keeps per-body colors and a numeric product name inside a multi-solid part', () => {
    const doc = k.createXCAFDocument()
    try {
      const left = k.makeBox(8, 6, 5)
      const right = k.translate(k.makeBox(1, 5, 5), 18, 0, 0)
      const root = doc.addShape(k.makeCompound([left, right]), { name: '101' })
      doc.addSubShape(root, left, { color: [0.8, 0.6, 0.4] })
      doc.addSubShape(root, right, { color: [0.2, 0.4, 0.6] })
      const { parts } = open(doc.exportSTEP())
      assert.deepEqual(parts.map(p => [p.name, p.color]), [['101', '#cc9966'], ['101', '#336699']])
    } finally {
      doc.close()
    }
  })

  await t.test('rejects a partial assembly, malformed data and concatenated documents', () => {
    const box = k.makeBox(10, 4, 2)
    const line = k.makeLineEdge({ x: 0, y: 0, z: 0 }, { x: 20, y: 0, z: 0 })
    const mixed = k.exportStep(k.makeCompound([box, line]))
    const solid = k.exportStep(box)
    assert.throws(() => open(mixed))
    assert.throws(() => open(solid.slice(0, -10)))
    assert.throws(() => open(solid + solid))
    assert.throws(() => open('ISO-10303-21;\nEND-ISO-10303-21;'))
    assert.equal(open(solid).parts.length, 1)
  })

  await t.test('rejects excessive curved area on import while allowing large flat stock', () => {
    assert.throws(() => open(k.exportStep(k.makeSphere(5000))), /curved surfaces/)
    const ball = k.makeSphere(225)
    const pair = k.makeCompound([ball, k.translate(ball, 500, 0, 0)])
    assert.throws(() => open(k.exportStep(pair)), /curved surfaces/)
    assert.equal(open(k.exportStep(k.makeBox(2000, 1200, 4))).parts.length, 1)
  })

  await t.test('bounds the combined preview even when the STEP has few faces', () => {
    const parts = Array.from({ length: 7 }, (_, i) => k.translate(k.makeSphere(100), i * 220, 0, 0))
    const model = open(k.exportStep(k.makeCompound(parts)))
    assert.equal(model.parts.length, 7)
    assert.throws(() => preview(k, model), /triangles/)
  })

  await t.test('counts placed instances against the limit even when they share one prototype', () => {
    const doc = k.createXCAFDocument()
    try {
      const root = doc.addShape(k.makeBox(2, 2, 2))
      const pin = doc.addShape(k.makeCylinder(1, 3))
      for (let i = 1; i <= 32; i++) {
        doc.addReference(root, pin, { matrix: [1, 0, 0, 5 * i, 0, 1, 0, 0, 0, 0, 1, 0] })
      }
      const file = doc.exportSTEP()
      assert.throws(() => open(file))
    } finally {
      doc.close()
    }
  })
})

function mounts(k) {
  const doc = k.createXCAFDocument()
  try {
    const base = doc.addShape(k.makeBox(10, 8, 2), { name: 'Mount', color: [0.4, 0.2, 0.8] })
    const lug = doc.addShape(k.makeBox(2, 3, 4), { name: 'Lug' })
    doc.addReference(base, lug, { name: 'Front', matrix: [1, 0, 0, 6, 0, 1, 0, 2, 0, 0, 1, 2] })
    const root = doc.addShape(k.translate(k.makeBox(3, 6, 1), -10, -20, 0), { name: 'Foot' })
    doc.addReference(root, base, { matrix: [0, -1, 0, 40, 1, 0, 0, 80, 0, 0, 1, 5] })
    doc.addReference(root, base, { matrix: [1, 0, 0, -60, 0, 1, 0, -100, 0, 0, 1, -30] })
    return doc.exportSTEP()
  } finally {
    doc.close()
  }
}
