import assert from 'node:assert/strict'
import test from 'node:test'
import { OcctKernel } from 'occt-wasm'
import { estimate } from '../site/analysis/elasticity.mjs'
import { preview } from '../site/cad/preview.mjs'

test('static load estimates from the complete CAD preview', async t => {
  const k = await OcctKernel.init()
  t.after(() => k[Symbol.dispose]())
  function solid(shape) {
    const part = { shape, volume: k.getVolume(shape), bounds: k.getBoundingBox(shape) }
    return preview(k, { parts: [part] }).parts[0]
  }
  const beam = solid(k.translate(k.makeBox(100, 10, 10), -53, 12, -72))
  const load = { axis: 'x', direction: 'x', force: 10, modulus: 2000 }

  await t.test('distributes a total end load and projects stress onto the actual vertices', () => {
    const result = estimate(beam, load)
    assert.deepEqual(result.fixedCenter, [-53, 17, -67])
    assert.deepEqual(result.loadCenter, [47, 17, -67])
    assert.ok(result.residual <= 1e-6)
    assert.ok(result.stress instanceof Float32Array)
    assert.equal(result.stress.length, beam.mesh.positions.length / 3)
    // A slender bar in tension extends by FL/EA. Away from the clamp the
    // normal stress is F/A. The constrained lateral strain affects the root.
    const nominal = load.force / 100
    close(result.deflection, nominal * 100 / load.modulus, 0.01)
    result.stress.forEach((value, i) => {
      if (beam.mesh.positions[3 * i] === 47) close(value, nominal, 0.01)
    })
    close(result.peak, nominal, 0.1)
  })

  await t.test('the grid shows a fixed high end and a signed displacement at the low end', () => {
    const result = estimate(beam, { ...load, end: 'high', direction: '-x' })
    assert.deepEqual(result.fixedCenter, [47, 17, -67])
    assert.deepEqual(result.loadCenter, [-53, 17, -67])
    const { offsets, positions, stress } = result.skin
    assert.equal(offsets.length, positions.length)
    assert.equal(positions.length, stress.length * 3)
    let endNodes = 0
    for (let i = 0; i < positions.length; i += 3) {
      if (positions[i] === 47) assert.equal(offsets[i], 0)
      if (positions[i] === -53) {
        assert.ok(offsets[i] < 0)
        endNodes++
      }
    }
    assert.ok(endNodes > 0)
    close(result.deflection, 0.005, 0.01)
  })

  await t.test('approximates cantilever bending and responds to force and stiffness', () => {
    const side = { ...load, direction: 'z' }
    const result = estimate(beam, side)
    const inertia = 10 * 10 ** 3 / 12
    close(result.deflection, load.force * 100 ** 3 / (3 * load.modulus * inertia), 0.05)
    const stiff = estimate(beam, { ...side, modulus: 4000 })
    close(stiff.deflection, result.deflection / 2, 1e-5)
    close(stiff.peak, result.peak, 1e-5)
    const light = estimate(beam, { ...side, force: 5 })
    close(light.deflection, result.deflection / 2, 1e-5)
    close(light.peak, result.peak / 2, 1e-5)
    assert.throws(() => estimate(beam, { ...side, force: 100 }))
  })

  await t.test('resolves a bore in the loaded cross section', () => {
    const pin = k.makeCylinder(10, 50)
    const hole = k.translate(k.makeCylinder(5, 52), 0, 0, -1)
    const tube = solid(k.cut(pin, hole))
    const result = estimate(tube, { ...load, axis: 'z', direction: 'z' })
    const area = Math.PI * (10 ** 2 - 5 ** 2)
    close(result.deflection, load.force * 50 / (load.modulus * area), 0.1)
    assert.ok(result.stress.every(value => value > 0 && Number.isFinite(value)))
  })

  await t.test('rejects disconnected material, unresolved thickness and invalid loads', () => {
    const cube = k.makeBox(10, 10, 10)
    const separate = k.makeCompound([cube, k.translate(cube, 23, 0, 0)])
    assert.throws(() => estimate(solid(separate), load))
    assert.throws(() => estimate(solid(k.makeBox(100, 10, 0.05)), load))
    for (const input of [{ axis: 'a' }, { direction: 1 }, { force: 0 }, { modulus: Infinity }]) {
      assert.throws(() => estimate(beam, { ...load, ...input }))
    }
  })
})

function close(actual, expected, tolerance) {
  assert.ok(Math.abs(actual - expected) <= tolerance * expected, actual + ' vs ' + expected)
}
