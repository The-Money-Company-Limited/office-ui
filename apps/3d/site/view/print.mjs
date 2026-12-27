import { outerBrim } from '../cad/plate.mjs'

const dialog = document.getElementById('print-options')
const list = dialog.querySelector('tbody')
document.getElementById('brim-size').textContent = outerBrim + ' mm'

// Each export starts with the design's own settings, including after a cancelled export.
export async function printOptions(parts) {
  list.replaceChildren()
  const rows = parts.map(({ id, name, color, brimWidth, supports }, index) => {
    const row = list.insertRow()
    const part = document.createElement('th')
    part.scope = 'row'
    part.id = 'print-part-' + index
    const swatch = document.createElement('i')
    swatch.style.backgroundColor = color
    part.append(swatch, name)
    row.append(part)
    const brim = choice(row, 'brim', !!brimWidth)
    const support = choice(row, 'supports', supports === 'auto')
    return { id, brim, support }
  })
  dialog.returnValue = ''
  dialog.showModal()
  document.getElementById('print-list').scrollTop = 0
  await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }))
  // Keep the layout intact through the exit transition, then release local part names.
  Promise.allSettled(dialog.getAnimations().map(a => a.finished)).then(() => {
    if (!dialog.open) list.replaceChildren()
  })
  if (dialog.returnValue !== 'download') return
  return new Map(rows.map(({ id, brim, support }) => [id, {
    brimWidth: brim.checked ? outerBrim : undefined,
    supports: support.checked ? 'auto' : undefined,
  }]))
}

function choice(row, column, checked) {
  const label = document.createElement('label')
  const input = document.createElement('input')
  input.type = 'checkbox'
  input.checked = checked
  input.setAttribute('aria-labelledby', row.firstChild.id + ' print-' + column)
  label.append(input)
  row.insertCell().append(label)
  return input
}
