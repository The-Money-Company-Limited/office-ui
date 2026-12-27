import { mm } from './inspect.mjs'

const $ = id => document.getElementById(id)

export function fill(input) {
  const percent = 100 * (input.valueAsNumber - +input.min) / (+input.max - +input.min)
  input.style.setProperty('--end', percent + '%')
}

// A history entry contains both the stock dimensions and the cuts made on it.
export function dimensions({ fields, defaults }, history, update, refresh, editCut) {
  let current = history.items[history.index]
  const controls = new Map()
  let partNames = new Map()
  $('inputs').replaceChildren()
  $('inputs').onsubmit = event => event.preventDefault()
  $('settings').hidden = false

  function commit() {
    const saved = history.items[history.index]
    if (saved.cuts === current.cuts && equal(current.values, saved.values)) return
    history.items.splice(history.index + 1)
    history.items.push(current)
    if (history.items.length > 80) history.items.shift()
    history.index = history.items.length - 1
    buttons()
  }

  function buttons() {
    $('undo').disabled = history.index < 1
    $('redo').disabled = history.index === history.items.length - 1
    $('reset').disabled = !current.cuts.length && equal(current.values, defaults) && !$('inputs').matches(':invalid')
    refresh()
  }

  function apply(next, changed) {
    current = next
    for (const [key, { field, slider }] of controls) {
      if (changed && changed !== key) continue
      field.value = slider.value = current.values[key]
      field.removeAttribute('aria-invalid')
      fill(slider)
    }
    if (!changed) listCuts()
    buttons()
    update(current)
  }

  function change(key, n) {
    apply({ ...current, values: { ...current.values, [key]: n } }, key)
  }

  function edit(next) {
    apply(next)
    commit()
  }

  function listCuts() {
    const list = $('features')
    list.replaceChildren()
    list.hidden = !current.cuts.length
    $('settings-title').textContent = fields.length ? 'Dimensions' : 'Through cuts'
    $('no-fields').hidden = !!fields.length || !!current.cuts.length
    for (const [index, cut] of current.cuts.entries()) {
      const item = document.createElement('div')
      const label = document.createElement('button')
      const size = cut.diameter ? 'Ø' + mm(cut.diameter) : cut.width + ' × ' + mm(cut.height)
      label.dataset.edit = index
      const name = partNames.get(cut.part) ?? cut.part
      const axes = 'xyz'.replace(cut.axis, '').toUpperCase()
      const at = axes[0] + ' ' + mm(cut.u) + ' · ' + axes[1] + ' ' + mm(cut.v)
      const description = document.createElement('span')
      const offsets = document.createElement('small')
      offsets.textContent = at
      description.append(size + ' · ' + name, offsets)
      label.append(description)
      label.setAttribute('aria-label', 'Edit cut ' + (index + 1) + ' on ' + name + ', ' + size + ', ' + at)
      label.onclick = () => editCut(index)
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.dataset.remove = index
      remove.setAttribute('aria-label', 'Remove cut ' + (index + 1) + ' on ' + name + ', ' + at)
      remove.textContent = '×'
      remove.onclick = () => edit({ ...current, cuts: current.cuts.filter((_, i) => i !== index) })
      item.append(label, remove)
      list.append(item)
    }
  }

  function equal(a, b) {
    return fields.every(({ key }) => a[key] === b[key])
  }

  for (const { key, label, min, max, step } of fields) {
    const wrapper = document.createElement('div')
    wrapper.innerHTML = '<div class="field"><label></label><span><input type="number" required>mm</span></div><input type="range">'
    const [field, slider] = wrapper.querySelectorAll('input')
    const caption = wrapper.querySelector('label')
    caption.textContent = label
    caption.htmlFor = field.id = 'dim-' + key
    for (const input of [field, slider]) {
      Object.assign(input, { min, max, step, value: current.values[key] })
      input.title = min + ' to ' + max + ' mm'
    }
    slider.setAttribute('aria-label', label + ' in millimetres')
    fill(slider)
    const hint = document.createElement('small')
    hint.id = 'error-' + key
    hint.textContent = 'Enter ' + min + ' to ' + max + ' mm in steps of ' + step + '.'
    hint.setAttribute('role', 'alert')
    field.setAttribute('aria-describedby', hint.id)
    wrapper.append(hint)
    slider.oninput = () => change(key, slider.valueAsNumber)
    slider.onchange = commit
    field.oninput = () => {
      field.setAttribute('aria-invalid', !field.validity.valid)
      buttons()
    }
    field.onkeydown = event => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        field.value = current.values[key]
        field.removeAttribute('aria-invalid')
        buttons()
      }
      if (event.key === 'Enter' && !field.reportValidity()) return
      if (event.key === 'Enter' || event.key === 'Escape') field.blur()
    }
    field.onchange = () => {
      if (!field.validity.valid || current.values[key] === field.valueAsNumber) return
      change(key, field.valueAsNumber)
      commit()
    }
    controls.set(key, { field, slider })
    $('inputs').append(wrapper)
  }
  $('undo').onclick = () => apply(history.items[--history.index])
  $('redo').onclick = () => apply(history.items[++history.index])
  $('reset').onclick = () => edit({ values: defaults, cuts: [] })
  listCuts()
  buttons()
  return {
    edit,
    parts(items) {
      if (items.every(p => partNames.get(p.id) === p.name)) return
      partNames = new Map(items.map(p => [p.id, p.name]))
      listCuts()
    },
    hasDraft: () => fields.some(({ key }) => controls.get(key).field.valueAsNumber !== current.values[key]),
  }
}
