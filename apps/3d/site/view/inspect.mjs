import { Vector3 } from '../vendor/display.mjs'

const $ = id => document.getElementById(id)
const volume = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
function length(n) {
  if (n !== 0 && Math.abs(n) < 0.001) return n > 0 ? '<0.001' : '>−0.001'
  return +n.toFixed(3)
}

export const mm = n => length(n) + ' mm'
const size = b => ['x', 'y', 'z'].map(axis => length(b[axis + 'max'] - b[axis + 'min'])).join(' × ') + ' mm'

export function inspector(stage) {
  let model, mode, selected, markers = [], measuring = false

  function show(next, view) {
    const pin = next === model && !measuring ? markers[0] : undefined
    model = next
    mode = view
    const { parts, bounds, measurements, bed } = model
    $('count').textContent = parts.length
    if (!$('parts').childElementCount) {
      for (const p of parts) {
        const button = document.createElement('button')
        button.innerHTML = '<i></i><span></span><small></small>'
        button.onclick = () => {
          measuring = false
          select(p.id === selected ? undefined : { id: p.id })
        }
        $('parts').append(button)
      }
    }
    for (const [i, p] of parts.entries()) {
      const button = $('parts').children[i]
      button.firstChild.style.backgroundColor = p.color
      const label = button.querySelector('span')
      label.textContent = p.name
      label.dataset.size = size(p.bounds)
      button.lastChild.textContent = p.volume < 0.01 ? '<0.01' : volume.format(p.volume)
      button.disabled = !p.mesh
      button.title = p.mesh ? size(p.bounds) : 'Outside this section'
    }
    const rows = [['Overall', size(bounds)]]
    if (view === 'print') {
      rows.push(['Plate with margin', [bed.width + 8, bed.depth + 8].map(length).join(' × ') + ' mm'])
      const supported = parts.filter(p => p.supports === 'auto')
      if (supported.length) rows.push(['3MF · PrusaSlicer auto supports', supported.map(p => p.name).join(', ')])
      const brims = parts.filter(p => p.brimWidth)
      if (brims.length) rows.push(['3MF · PrusaSlicer outer brim', brims.map(p => p.name + ' (' + mm(p.brimWidth) + ')').join(', ')])
    } else {
      for (const [label, value] of measurements) rows.push([label, mm(value)])
    }
    $('readings').replaceChildren()
    for (const [label, number] of rows) {
      const term = document.createElement('dt'), value = document.createElement('dd')
      term.textContent = label
      value.textContent = number
      $('readings').append(term, value)
    }
    measuring = false
    select(pin ?? { id: selected })
  }

  function select(hit) {
    if (!model) return
    const p = model.parts.find(p => p.id === hit?.id && p.mesh)
    const point = p && hit.point
    const surface = point && p.mesh.surfaces[hit.face]
    if (point && hit.face !== undefined && !surface) return select()
    if (point && ['x', 'y', 'z'].some((axis, i) =>
      point[i] < p.bounds[axis + 'min'] - 0.001 || point[i] > p.bounds[axis + 'max'] + 0.001)) {
      return select()
    }
    selected = p?.id
    let text = ''
    if (measuring) {
      selected = undefined
      if (!point || markers.length === 2) markers = []
      if (point) markers.push({ ...hit, surface })
      text = markers.length ? 'Select a second point' : 'Select two points on the model'
      if (markers.length === 2) {
        const [a, b] = markers.map(stage.position)
        const spacing = mode === 'print' ? '' : assembledSpacing(markers)
        text = (spacing ? spacing + ' · ' : '') + 'Points ≈ ' + mm(a.distanceTo(b))
      }
    } else {
      markers = point ? [hit] : []
      if (p) {
        const diameter = surface?.diameter
        text = p.name + ' · ' + (diameter ? '⌀ ' + mm(diameter) : size(p.bounds))
      }
    }
    for (const [i, part] of model.parts.entries()) {
      $('parts').children[i].setAttribute('aria-pressed', part.id === selected)
    }
    $('point').hidden = !text
    $('point').textContent = text
    $('tip').hidden = !!text || !$('travel').hidden
    $('measure').setAttribute('aria-pressed', measuring)
    $('model').classList.toggle('measuring', measuring)
    stage?.highlight(selected, markers)
    const stl = (selected && p) || (model.parts.length === 1 && model.parts[0])
    $('stl').textContent = stl ? stl.name : 'Select a part'
    $('stl').parentNode.disabled = !stl
  }

  $('measure').onclick = () => {
    measuring = !measuring
    select()
  }
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && model && $('workspace').hidden && !document.querySelector('dialog[open], :popover-open')) {
      measuring = false
      select()
    }
  })
  function clear() {
    measuring = false
    select()
    model = undefined
    $('parts').replaceChildren()
    $('stl').textContent = 'Select a part'
    $('stl').parentNode.disabled = true
  }

  return {
    show, select, clear,
    snapshot: () => ({ selected, point: selected ? markers[0]?.point : undefined, face: selected ? markers[0]?.face : undefined }),
  }
}

// CAD surfaces live in assembled coordinates, even when a part is shown lifted away.
function assembledSpacing([{ surface: a }, { surface: b }]) {
  if (!a?.direction || !b?.direction || a.type !== b.type) return ''
  const axis = new Vector3().copy(a.direction)
  if (axis.clone().cross(b.direction).length() > 1e-7) return ''
  const delta = new Vector3().subVectors(a.origin, b.origin)
  if (a.type === 'plane') return 'Assembled planes ' + mm(Math.abs(axis.dot(delta)))
  return 'Assembled axes ' + mm(delta.cross(axis).length())
}
