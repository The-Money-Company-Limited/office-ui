import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { OcctKernel } from 'occt-wasm'
import { Quaternion, Vector3 } from 'three'

test('drop a rigid solid in the standalone template', async t => {
  const site = await mkdtemp(join(tmpdir(), '3d-drop-'))
  t.after(() => rm(site, { recursive: true, force: true }))
  await promisify(execFile)(process.execPath, ['stage.mjs', site], { cwd: new URL('../', import.meta.url) })
  const { drop } = await import(pathToFileURL(join(site, 'analysis/drop.mjs')))
  const k = await OcctKernel.init()
  t.after(() => k[Symbol.dispose]())

  function solid(shape, print = [0, 0, 0]) {
    const { x, y, z } = k.getCenterOfMass(shape)
    return {
      center: [x, y, z], volume: k.getVolume(shape), inertia: k.getInertia(shape), print,
      mesh: k.meshShape(shape, { linearDeflection: 0.03, angularDeflection: 0.18 }),
    }
  }

  const cube = solid(k.translate(k.makeBox(20, 20, 20), 150, -90, 60))
  await t.test('a centred impact bounces vertically with the specified restitution', async () => {
    const { frames, fps, settled, impactTime, impactSpeed } = await drop(cube, { height: 500, tilt: 0 })
    assert.equal(frames[0][2], 510)
    assert.ok(Math.abs(impactTime - 0.319275) < 0.000001)
    assert.ok(Math.abs(impactSpeed - 3.13209) < 0.00001)
    assert.ok(Math.abs(frames[fps / 4][2] - (510 - 9810 / 32)) < 0.001)
    assert.ok(frames.every(([x, y, z]) => Math.hypot(x, y) < 0.01 && z >= 9.999))
    const rebound = Math.max(...frames.slice(Math.ceil(impactTime * fps)).map(f => f[2])) - 10
    // Sampled at 60 Hz, the nearest frame to the apex can miss by 0.34 mm.
    assert.ok(Math.abs(rebound - 500 * 0.2 ** 2) < 0.6)
    assert.ok(settled && Math.abs(frames.at(-1)[2] - 10) < 0.01)
  })

  await t.test('the print pose is applied before tilt around world Y', async () => {
    const part = solid(k.makeBox(10, 20, 80), [90, 0, 90])
    const { frames } = await drop(part, { height: 60, tilt: 90 })
    assert.ok(Math.abs(frames[0][2] - 100) < 0.001)
    assert.ok(Math.abs(frames.at(-1)[2] - 40) < 0.01)
  })

  await t.test('a tilted post tips onto its side without crossing the floor', async () => {
    const post = solid(k.makeBox(10, 10, 100))
    const result = await drop(post, { height: 60, tilt: 20 })
    assert.deepEqual(await drop(post, { height: 60, tilt: 20 }), result)
    const { frames, settled } = result
    assert.ok(settled && Math.abs(frames.at(-1)[2] - 5) < 0.1)
    const center = new Vector3(...post.center)
    for (const pose of frames) {
      const rotation = new Quaternion().fromArray(pose, 3)
      for (let i = 0; i < post.mesh.positions.length; i += 3) {
        const corner = new Vector3().fromArray(post.mesh.positions, i).sub(center)
        assert.ok(corner.applyQuaternion(rotation).z + pose[2] > -0.001)
      }
    }
  })

  await t.test('a flat foot cannot balance an overhanging weight', async () => {
    const arm = solid(k.fuse(k.makeBox(8, 8, 50), k.translate(k.makeBox(90, 8, 8), 0, 0, 50)))
    const { frames } = await drop(arm, { height: 5, tilt: 0 })
    assert.ok(frames.at(-1)[2] < arm.center[2] - 10)
  })

  await assert.rejects(drop(cube, { height: 501, tilt: 0 }))
  await assert.rejects(drop(cube, { height: 20, tilt: NaN }))
})
