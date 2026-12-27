import { Euler, Matrix3, Matrix4, Quaternion, Vector3 } from '../vendor/display.mjs'

const gravity = 9810 // mm/s²
const fps = 60
const substeps = 8
const radians = Math.PI / 180
const vertical = new Vector3(0, 0, 1)
let physics

export function releasePose(part, options) {
  const { contact, pose } = release(part, options)
  return [0, 0, contact + options.height, ...pose.toArray()]
}

function release(part, { height, tilt }) {
  if (!Number.isFinite(height) || height < 1 || height > 500) throw Error('Choose a drop height from 1 to 500 mm.')
  if (!Number.isFinite(tilt) || Math.abs(tilt) > 180) throw Error('Choose a tilt from −180° to 180°.')
  if (part.mesh.positions.length > 300000) throw Error('Choose a simpler part with up to 100,000 vertices.')
  const print = new Euler(...part.print.map(angle => angle * radians), 'ZYX')
  const pose = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), tilt * radians)
    .multiply(new Quaternion().setFromEuler(print))
  const points = Float32Array.from(part.mesh.positions, (n, i) => n - part.center[i % 3])
  const contact = floorHeight(points, pose)
  if (!Number.isFinite(contact) || points.length < 12 || points.length % 3) {
    throw Error('Choose a complete solid for the drop test.')
  }
  return { contact, points, pose }
}

// One uniformly dense, unbreakable part falling onto an immovable plane.
export async function drop(part, { height, tilt }) {
  const { pose, points, contact } = release(part, { height, tilt })
  const { moments, axes } = principalAxes(part)
  physics ??= import('../vendor/rapier.mjs').then(async ({ default: R }) => {
    await R.init()
    return R
  })
  const R = await physics
  const world = new R.World({ x: 0, y: 0, z: -gravity })
  try {
    world.lengthUnit = 1000
    world.integrationParameters.normalizedAllowedLinearError = 1e-6
    world.numSolverIterations = 8
    world.maxCcdSubsteps = 4

    // Against a plane, any path through every hull vertex has the same support
    // as the mesh. Separate segment contacts keep a rounded corner from taking
    // all four solver points of an entire face.
    const outline = R.ColliderDesc.convexHull(points)
    if (!outline) throw Error('The drop test needs a three-dimensional solid.')
    const shell = world.createCollider(outline)
    const vertices = shell.vertices()
    world.removeCollider(shell, false)
    if (vertices.length > 30000) throw Error('Choose a simpler part with up to 10,000 hull vertices.')
    const hull = R.ColliderDesc.polyline(vertices)
    hull.setMassProperties(1, new Vector3(), moments, axes)
    const impactTime = Math.sqrt(2 * height / gravity)
    const speed = gravity * impactTime
    const release = R.RigidBodyDesc.dynamic().setCcdEnabled(true)
      .setRotation(pose).setTranslation(0, 0, contact).setLinvel(0, 0, -speed)
    if (balanced(points, pose, contact)) release.lockRotations()
    const body = world.createRigidBody(release)
    const ground = new R.ColliderDesc(new R.HalfSpace(vertical))
    world.createCollider(ground.setFriction(0.5).setRestitution(0.2))
    world.createCollider(hull.setFriction(0.5).setRestitution(0.2), body)

    // Fall analytically to first contact so no timestep crosses the impact.
    const frames = []
    let time = impactTime
    for (let frame = 0; frame <= fps * 3; frame++) {
      const target = frame / fps
      if (target <= impactTime + 1e-8) {
        const clearance = Math.max(0, height - gravity * target ** 2 / 2)
        frames.push([0, 0, contact + clearance, ...pose.toArray()])
        continue
      }
      world.timestep = (target - time) / substeps
      for (let i = 0; i < substeps; i++) world.step()
      time = target
      const p = body.translation(), q = body.rotation()
      // Contact constraints are compliant. Keep the rendered surface above the floor.
      const z = Math.max(p.z, floorHeight(vertices, q))
      const sample = [p.x, p.y, z, q.x, q.y, q.z, q.w]
      if (!sample.every(Number.isFinite)) throw Error('This drop became unstable. Try a smaller height.')
      frames.push(sample)
      if (body.isSleeping()) break
    }
    return { frames, fps, impactTime, impactSpeed: speed / 1000, settled: body.isSleeping() }
  } finally {
    world.free()
  }
}

function floorHeight(points, { x, y, z, w }) {
  const up = vertical.clone().applyQuaternion(new Quaternion(-x, -y, -z, w))
  let bottom = Infinity
  for (let i = 0; i < points.length; i += 3) {
    bottom = Math.min(bottom, points[i] * up.x + points[i + 1] * up.y + points[i + 2] * up.z)
  }
  return -bottom
}

// A vertical impact through the centre of mass has no torque. Constrain that
// symmetry only when the centre lies strictly inside the contact polygon.
// Equivalently, no semicircle contains all the contact directions.
function balanced(points, pose, contact) {
  const p = new Vector3()
  const angles = []
  for (let i = 0; i < points.length; i += 3) {
    p.fromArray(points, i).applyQuaternion(pose)
    if (p.z + contact <= 1e-5 && Math.hypot(p.x, p.y) > 1e-5) angles.push(Math.atan2(p.y, p.x))
  }
  if (angles.length < 3) return false
  angles.sort((a, b) => a - b)
  angles.push(angles[0] + 2 * Math.PI)
  return angles.every((a, i) => !i || a - angles[i - 1] < Math.PI - 1e-7)
}

// Rapier takes principal moments and their frame. Jacobi rotations diagonalize
// the CAD tensor about the centre of mass. Unit mass cancels from this drop.
function principalAxes({ inertia, volume }) {
  const matrix = new Matrix4().setFromMatrix3(new Matrix3().set(...inertia))
  const frame = new Matrix4()
  const a = matrix.elements
  const axis = new Vector3()
  const rotation = new Matrix4()
  for (let sweep = 0; sweep < 8; sweep++) {
    for (const [i, j, k] of [[0, 1, 2], [1, 2, 0], [2, 0, 1]]) {
      const b = a[4 * i + j]
      if (Math.abs(b) <= 1e-12 * Math.max(a[5 * i], a[5 * j])) continue
      const angle = 0.5 * Math.atan2(2 * b, a[5 * i] - a[5 * j])
      rotation.makeRotationAxis(axis.set(0, 0, 0).setComponent(k, 1), angle)
      frame.multiply(rotation)
      matrix.multiply(rotation).premultiply(rotation.transpose())
    }
  }
  const moments = new Vector3(a[0], a[5], a[10]).divideScalar(volume)
  if (!moments.toArray().every(n => Number.isFinite(n) && n > 0)) {
    throw Error('The drop test needs a solid with measurable rotational inertia.')
  }
  return { moments, axes: new Quaternion().setFromRotationMatrix(frame).normalize() }
}
