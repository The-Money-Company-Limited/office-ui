import { mm } from './inspect.mjs'

const $ = id => document.getElementById(id)

export function guide({ stage, model, design, state, finish, part, hit }) {
  const { objects, illustrate } = stage.study(model)
  let active = 0
  const sequence = model.instructions ?? model.parts.map(p => [p.id])
  const entries = sequence.map(([id, instruction]) => {
    const item = model.parts.find(p => p.id === id)
    const size = ['x','y','z'].map(a => +(item.bounds[a+'max'] - item.bounds[a+'min']).toFixed(3))
    return { item, instruction, size: size.join(' × ') + ' mm' }
  })
  const steps = $('steps')
  const sheet = $('sheet')
  const note = $('guide-note')
  const summary = document.createElement('p')
  const heading = document.createElement('h2')
  const list = document.createElement('ol')
  heading.textContent = design.title
  const details = design.fields.map(f => f.label + ' ' + mm(state.values[f.key]))
  if (state.cuts.length) details.push(state.cuts.length === 1 ? '1 through cut' : state.cuts.length + ' through cuts')
  summary.textContent = details.join(' · ')
  note.textContent = (state.cuts.length && model.instructions ? 'Check the fit again after cutting. ' : '') +
    (model.instructions ? 'Each step shows the seated position. Check access, fit and fastening separately.'
      : 'This model has no assembly instructions. Review the parts in file order before planning assembly.')
  const warning = document.createElement('p')
  warning.textContent = note.textContent
  sheet.replaceChildren(heading, summary, list, warning)
  steps.replaceChildren()

  for (const [i, { item, instruction, size }] of entries.entries()) {
    const line = document.createElement('li')
    const next = document.createElement('button')
    const number = document.createElement('b')
    number.textContent = i + 1
    next.append(number, item.name)
    next.onclick = () => show(i)
    line.append(next)
    steps.append(line)

    const row = document.createElement('li')
    const name = document.createElement('strong')
    name.textContent = item.name
    const dims = document.createElement('span')
    dims.textContent = size + ' · ' + +item.volume.toFixed(2) + ' mm³'
    row.append(name, dims, instruction || '')
    list.append(row)
  }

  function arrange(index) {
    const seated = new Set(entries.slice(0, index + 1).map(entry => entry.item.id))
    for (const object of objects) object.visible = seated.has(object.name)
    stage.highlight(entries[index].item.id, [])
  }

  function show(index) {
    active = index
    arrange(index)
    const { item, instruction, size } = entries[index]
    part.value = item.id
    const current = (model.instructions ? 'Step ' : 'Part ') + (index + 1) + ' of ' + entries.length
    $('tool-caption').textContent = current + ' · ' + item.name
    $('step-number').textContent = current
    $('step-name').textContent = item.name
    $('instruction').textContent = instruction || size
    const end = index + 1 === entries.length
    $('previous').disabled = index === 0
    $('previous').onclick = () => show(index - 1)
    $('next').textContent = end ? 'Done' : model.instructions ? 'Next step' : 'Next part'
    $('next').onclick = end ? finish : () => show(index + 1)
    Array.from(steps.children).forEach((row, n) => row.firstChild.setAttribute('aria-current', n === index ? 'step' : 'false'))
  }

  function pictures() {
    try {
      illustrate(list.children, arrange)
    } finally {
      arrange(active)
    }
  }
  function clearPictures() {
    for (const image of list.querySelectorAll('canvas')) image.remove()
  }
  window.addEventListener('beforeprint', pictures)
  window.addEventListener('afterprint', clearPictures)
  $('print-guide').textContent = model.instructions ? 'Print parts list and steps' : 'Print parts list'
  $('print-guide').onclick = () => window.print()
  show(Math.max(0, sequence.findIndex(([id]) => id === hit?.id)))
  return {
    pick(hit) {
      const i = sequence.findIndex(([id]) => id === hit?.id)
      if (i >= 0 && objects.find(o => o.name === hit.id).visible) show(i)
    },
    close() {
      $('previous').onclick = $('next').onclick = $('print-guide').onclick = null
      window.removeEventListener('beforeprint', pictures)
      window.removeEventListener('afterprint', clearPictures)
      sheet.replaceChildren()
      steps.replaceChildren()
    },
  }
}
