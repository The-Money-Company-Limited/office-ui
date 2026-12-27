import * as T from '../vendor/display.mjs'
import { dispose, floor } from './part.mjs'

const colours = ['#284bb7', '#14aab4', '#f2d453', '#e63f1d'].map(c => new T.Color(c))
const axes = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }

export function showLoad({ objects, helpers, frame, ground }, settings, result, factor) {
  const [object] = objects
  const box = new T.Box3().setFromObject(object)
  const size = box.getSize(new T.Vector3())
  const span = size.length()
  const centre = box.getCenter(new T.Vector3())
  const along = settings.axis
  const fixed = result ? new T.Vector3(...result.fixedCenter) : centre.clone()
  const load = result ? new T.Vector3(...result.loadCenter) : centre.clone()
  if (!result) {
    fixed[along] = (settings.end === 'high' ? box.max : box.min)[along]
    load[along] = (settings.end === 'high' ? box.min : box.max)[along]
  }
  const slab = size.clone().addScalar(span * 0.06)
  slab[along] = span * 0.012
  const plate = new T.Mesh(new T.BoxGeometry(...slab.toArray()), new T.MeshBasicMaterial({
    color: '#33649c', opacity: 0.43, transparent: true, depthWrite: false, toneMapped: false,
  }))
  plate.position.copy(centre)
  plate.position[along] = fixed[along] + (settings.end === 'high' ? 0.5 : -0.5) * slab[along]
  const direction = new T.Vector3(...axes[settings.direction.at(-1)])
  if (settings.direction.startsWith('-')) direction.negate()
  const arrow = new T.ArrowHelper(direction, load, span * 0.32, 0xe35314, span * 0.084, span * 0.054)
  for (const node of arrow.children) {
    node.material.depthTest = false
    node.material.toneMapped = false
    node.renderOrder = 3
  }
  helpers.add(plate, arrow)
  if (factor !== undefined) {
    object.visible = false
    dispose(ground)
    helpers.add(gridSurface(result, factor))
  } else if (result) {
    object.geometry.setAttribute('color', field(result.stress, result.peak))
    object.material.dispose()
    object.material = new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false })
    object.children[0].material.opacity = 0.29
  }
  frame(box.expandByObject(helpers))
}

function field(stresses, peak) {
  const rgb = new Float32Array(stresses.length * 3)
  const color = new T.Color()
  for (const [i, stress] of stresses.entries()) {
    const x = peak > 0 ? Math.min(1, Math.max(0, stress / peak)) * (colours.length - 1) : 0
    const k = Math.min(Math.floor(x), colours.length - 2)
    color.lerpColors(colours[k], colours[k + 1], x - k).toArray(rgb, i * 3)
  }
  return new T.Float32BufferAttribute(rgb, 3)
}

function gridSurface({ skin, peak }, factor) {
  const { positions, offsets, stress } = skin
  const points = new T.Float32BufferAttribute(positions.map((v, i) => v + factor * offsets[i]), 3)
  const quads = new T.BufferGeometry()
  const wire = new T.BufferGeometry()
  const triangles = [], lines = []
  for (let a = 0; a < points.count; a += 4) {
    const b = a + 1, c = a + 2, d = a + 3
    triangles.push(a, b, c, a, c, d)
    lines.push(a, b, b, c, c, d, d, a)
  }
  quads.setAttribute('position', points)
  quads.setAttribute('color', field(stress, peak))
  quads.setIndex(triangles)
  wire.setAttribute('position', points)
  wire.setIndex(lines)
  const mesh = new T.Mesh(quads, new T.MeshBasicMaterial({
    vertexColors: true, toneMapped: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  }))
  mesh.add(new T.LineSegments(wire, new T.LineBasicMaterial({ color: 0x171e24, transparent: true, opacity: 0.21 })))
  return mesh
}

// Convert the poses about the centre of mass back to the model's coordinate system.
export function showDrop({ objects, helpers, ground, frame, draw }, part, frames) {
  const [object] = objects
  const origin = new T.Vector3(...part.center)
  const shift = new T.Vector3()
  function set(pose) {
    object.quaternion.fromArray(pose, 3)
    shift.copy(origin).applyQuaternion(object.quaternion)
    object.position.fromArray(pose).sub(shift)
    object.updateMatrixWorld()
  }
  const bounds = new T.Box3()
  for (const pose of frames) {
    set(pose)
    bounds.expandByObject(object)
  }
  bounds.min.z = 0
  const extent = bounds.getSize(new T.Vector3())
  const centre = bounds.getCenter(new T.Vector3())
  const span = Math.max(extent.x, extent.y)
  const bed = { width: extent.x + span * 0.45, depth: extent.y + span * 0.45 }
  dispose(ground)
  const table = floor({ bed }, 'print', span)
  table.position.x = centre.x
  table.position.y = centre.y
  helpers.add(table)
  frame(bounds)
  return index => {
    set(frames[index])
    draw()
  }
}
