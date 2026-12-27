import * as T from '../vendor/display.mjs'
import { planes, tool } from '../cad/cuts.mjs'
import { dispose } from './part.mjs'

const $ = id => document.getElementById(id)

export function cutter({ stage, model, part, hit, existing, apply, message }) {
  const { helpers, draw } = stage.study(model)
  const shape = $('cut-profile')
  const axis = $('cut-axis')
  const form = $('cut-form')
  const [u, v, width, height] = ['u', 'v', 'width', 'height'].map(id => $('cut-' + id))
  let piece, stock
  const length = key => stock[key + 'max'] - stock[key + 'min']
  const fixed = n => +n.toFixed(4)
  shape.value = existing?.width ? 'window' : 'hole'
  $('apply-cut').textContent = existing ? 'Update cut' : 'Apply cut'
  $('cut-heading').textContent = existing ? 'Edit through cut' : 'Through cut'
  $('cut-help').textContent = existing
    ? 'The orange shape replaces the existing cut when you update it.'
    : 'Pick a face on the model or enter the centre below. The orange shape shows the tool.'

  function place(point, offsets) {
    const [a, b] = planes[axis.value]
    for (const [input, key, offset] of [[u, a, offsets?.u], [v, b, offsets?.v]]) {
      input.labels[0].firstElementChild.textContent = key.toUpperCase() + ' offset'
      const span = length(key)
      const n = point ? point['xyz'.indexOf(key)] - stock[key + 'min'] : span / 2
      input.max = Math.ceil(span * 10000) / 10000
      input.value = offset ?? fixed(Math.min(Math.max(n, 0), span))
    }
    update()
  }

  function pick(hit) {
    const next = model.parts.find(p => p.id === hit?.id)
    if (!next) return
    const changed = next !== piece
    piece = next
    stock = piece.stock ?? piece.bounds
    part.value = piece.id
    const face = piece.mesh.surfaces[hit.face]
    if (changed) {
      axis.value = 'z'
      width.value = height.value = Math.max(0.05, Math.min(6, fixed(Math.min(length('x'), length('y')) / 3)))
    }
    const normal = face?.direction
    const along = normal && ['x', 'y', 'z'].find(key => Math.abs(normal[key]) > 0.999999)
    if (along) axis.value = along
    // A cylindrical face gives the exact axis for enlarging an existing bore.
    const point = along && face.type === 'cylinder' ? ['x','y','z'].map(k => face.origin[k]) : hit.point
    stage.highlight(piece.id, [])
    place(point)
  }

  function request() {
    const size = shape.value === 'hole' ? { diameter: width.valueAsNumber }
      : { width: width.valueAsNumber, height: height.valueAsNumber }
    return { part: piece.id, axis: axis.value, u: u.valueAsNumber, v: v.valueAsNumber, ...size }
  }

  function update() {
    message()
    const round = shape.value === 'hole'
    width.labels[0].firstElementChild.textContent = round ? 'Diameter' : 'Width'
    height.labels[0].hidden = height.disabled = round
    dispose(helpers)
    draw()
    if (!form.matches(':valid')) return
    const cut = request()
    let profile
    try { profile = tool(stock, cut) } catch (e) { return message(e.message) }
    const { size, centre } = profile
    const body = round
      ? new T.CylinderGeometry(cut.diameter / 2, cut.diameter / 2, size['xyz'.indexOf(cut.axis)], 48)
      : new T.BoxGeometry(...size)
    const mesh = new T.Mesh(body, new T.MeshBasicMaterial({
      color: 0xe35314, depthTest: false, transparent: true, opacity: 0.38, toneMapped: false,
    }))
    if (round && cut.axis === 'z') mesh.rotation.x = Math.PI / 2
    if (round && cut.axis === 'x') mesh.rotation.z = Math.PI / 2
    mesh.position.fromArray(centre)
    mesh.renderOrder = 1
    const edges = new T.LineSegments(new T.EdgesGeometry(body), new T.LineBasicMaterial({
      color: 0xc3440c, depthTest: false, transparent: true, opacity: 0.8, toneMapped: false,
    }))
    edges.renderOrder = 2
    mesh.add(edges)
    helpers.add(mesh)
  }

  $('centre-cut').onclick = () => place()
  axis.onchange = () => place()
  form.oninput = update
  form.onsubmit = event => {
    event.preventDefault()
    apply(request())
  }
  part.onchange = () => pick({ id: part.value })
  if (existing) {
    pick({ id: existing.part })
    axis.value = existing.axis
    width.value = existing.diameter ?? existing.width
    if (existing.height) height.value = existing.height
    place(null, existing)
  } else pick(hit?.id === part.value ? hit : { id: part.value })
  return {
    pick,
    close() {
      form.oninput = form.onsubmit = $('centre-cut').onclick = axis.onchange = null
    },
  }
}
