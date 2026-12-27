import { cutter } from './cutter.mjs'
import { guide } from './guide.mjs'
import { tests } from './tests.mjs'
import { segments } from './segments.mjs'

const $ = id => document.getElementById(id)
const launch = { cut: cutter, guide, test: tests }
const labels = { cut: 'Pick a face to place the cut', test: 'Test one part', guide: 'Assembly guide' }
const mark = segments($('tools'))

export function workspace(name, context) {
  const { model, hit } = context
  mark($('tools').querySelector('[data-tool="' + name + '"]'))
  for (const key of ['settings', 'catalog', 'checks', 'modes', 'measure', 'bottom']) $(key).hidden = name !== 'design'
  for (const key of Object.keys(launch)) $(key).hidden = name !== key
  $('workspace').hidden = $('tool-caption').hidden = name === 'design'
  document.querySelector('aside').scrollTop = 0
  if (name === 'design') return

  $('tool-caption').textContent = labels[name]
  $('work-selection').hidden = name === 'guide'
  const part = $('work-part')
  part.replaceChildren(...model.parts.map(p => new Option(p.name, p.id, false, p.id === hit?.id)))
  const tool = launch[name]({ ...context, part })
  return {
    name, pick: tool.pick,
    close() {
      tool.close?.()
      part.onchange = null
      part.replaceChildren()
    },
  }
}
