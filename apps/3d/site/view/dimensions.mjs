import { fields, defaults } from './source.mjs'

const $ = id => document.getElementById(id)

export function fill(input) {
  const percent = 100 * (input.valueAsNumber - +input.min) / (+input.max - +input.min)
  input.style.setProperty('--end', percent + '%')
}

export function dimensions(initial, update, refresh) {
  let values = initial
  const history = [initial]
  let index = 0
  const controls = new Map()
  $('settings').hidden = !fields.length
  $('inputs').onsubmit = event => event.preventDefault()

  function commit() {
    if (equal(values, history[index])) return
    history.splice(index + 1)
    history.push(values)
    if (history.length > 80) history.shift()
    index = history.length - 1
    buttons()
  }

  function buttons() {
    $('undo').disabled = index < 1
    $('redo').disabled = index === history.length - 1
    $('reset').disabled = equal(values, defaults) && !$('inputs').matches(':invalid')
    refresh()
  }

  function apply(next, changed) {
    values = next
    for (const [key, { field, slider }] of controls) {
      if (changed && changed !== key) continue
      field.value = slider.value = values[key]
      field.removeAttribute('aria-invalid')
      fill(slider)
    }
    buttons()
    update(values)
  }

  for (const { key, label, min, max, step } of fields) {
    const wrapper = document.createElement('div')
    wrapper.innerHTML = '<div class="field"><label></label><span><input type="number" required>mm</span></div><input type="range">'
    const [field, slider] = wrapper.querySelectorAll('input')
    const caption = wrapper.querySelector('label')
    caption.textContent = label
    caption.htmlFor = field.id = 'dim-' + key
    for (const input of [field, slider]) {
      Object.assign(input, { min, max, step, value: values[key] })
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
    slider.oninput = () => apply({ ...values, [key]: slider.valueAsNumber }, key)
    slider.onchange = commit
    field.oninput = () => {
      field.setAttribute('aria-invalid', !field.validity.valid)
      buttons()
    }
    field.onkeydown = event => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        field.value = values[key]
        field.removeAttribute('aria-invalid')
        buttons()
      }
      if (event.key === 'Enter' && !field.reportValidity()) return
      if (event.key === 'Enter' || event.key === 'Escape') field.blur()
    }
    field.onchange = () => {
      if (!field.validity.valid || values[key] === field.valueAsNumber) return
      apply({ ...values, [key]: field.valueAsNumber }, key)
      commit()
    }
    controls.set(key, { field, slider })
    $('inputs').append(wrapper)
  }
  $('undo').onclick = () => apply(history[--index])
  $('redo').onclick = () => apply(history[++index])
  $('reset').onclick = () => {
    apply(defaults)
    commit()
  }
  document.addEventListener('keydown', event => {
    if (event.target.matches('input[type=number], dialog *')) return
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault()
      $(event.shiftKey ? 'redo' : 'undo').click()
    }
  })
  buttons()
  return () => fields.some(({ key }) => controls.get(key).field.valueAsNumber !== values[key])
}

function equal(a, b) {
  return fields.every(({ key }) => a[key] === b[key])
}
