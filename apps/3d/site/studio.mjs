import { published } from './view/source.mjs'
import { engine, readPreview } from './view/engine.mjs'
import { saveView, readView } from './view/links.mjs'
import { scene } from './view/scene.mjs'
import { dimensions, fill } from './view/dimensions.mjs'
import { inspector, mm } from './view/inspect.mjs'
import { documents } from './view/documents.mjs'
import { printOptions } from './view/print.mjs'
import { workspace } from './view/workspace.mjs'
import { segments } from './view/segments.mjs'
import { cutLimit } from './cad/cuts.mjs'

const $ = id => document.getElementById(id)
const modes = Array.from(document.querySelectorAll('[data-view]'))
const tools = Array.from(document.querySelectorAll('[data-tool]'))
const mark = segments($('modes'))
$('about').onclick = () => $('info').showModal()
$('notice').querySelector('button').onclick = () => { $('notice').hidden = true }

function message(text) {
  $('notice').hidden = !text
  $('notice').firstElementChild.textContent = text || ''
}

let loadError
const [cache, saved] = await Promise.all([
  readPreview(published.hash),
  readView(published).catch(error => { loadError = error.message + ' Showing the default model.' }),
])
let stage, model, job, task, controls, tool, beforeTool
let doc, state, built, view, amount, initial
let busy = false, valid = false, sharing = false
try {
  stage = scene($('model'), hit => {
    if (!valid || busy) return
    if (tool) tool.pick?.(hit)
    else inspect.select(hit)
  })
} catch {
  loadError = '3D needs WebGL 2. Showing the default drawing. You can still export the default design.'
  for (const id of ['model','camera','modes','bottom','tools','open','settings']) $(id).hidden = true
  if (cache) $('fallback').hidden = false
  else {
    $('loading').textContent = '3D and the drawing are unavailable. Check the model and enable WebGL 2.'
    document.querySelector('aside').hidden = true
  }
}
const inspect = inspector(stage)
const home = {
  design: published, worker: engine(published, cache),
  history: { items: [{ values: stage && saved ? saved.values : published.defaults, cuts: stage && saved?.cuts || [] }], index: 0 },
  pose: stage && saved,
}

function activate(next, prepared) {
  doc = next
  initial = doc.pose
  view = initial?.view ?? 'assembled'
  amount = initial?.amount ?? 1
  built = model = undefined
  valid = false
  message()
  inspect.clear()
  const { design, history } = doc
  state = history.items[history.index]
  document.title = design.title + ' · Cool 3D'
  document.querySelector('h1').textContent = design.title
  $('close-file').hidden = $('local-note').hidden = doc === home
  $('share').hidden = doc !== home
  $('open').hidden = !stage || doc !== home
  if (stage) {
    controls = dimensions(design, history, next => {
      if (built && built.cuts === next.cuts) stage.slide(built.values, next.values)
      state = next
      schedule()
    }, actions, index => switchTool('cut', index))
  }
  if (prepared) {
    show(prepared)
    ready()
    if (doc !== home) stage.home()
  } else schedule()
}

function restoreHome() {
  const prepared = home.parked
  home.parked = undefined
  activate(home, prepared)
}

documents((design, worker, current, prepared) => {
  home.pose = pose()
  home.parked = model
  try {
    activate({ design, worker, history: { items: [current], index: 0 } }, prepared)
  } catch (error) {
    restoreHome()
    throw error
  }
}, () => {
  doc.worker.stop()
  restoreHome()
}, message)

function tab() {
  mark(modes.find(btn => btn.dataset.view === view))
}

function travel() {
  const section = view === 'section'
  $('travel').hidden = !section && view !== 'exploded'
  $('travel').firstElementChild.textContent = section ? 'Cut along Y' : 'Separation'
  Object.assign($('amount'), { min: section ? 1 : 0, max: section ? 99 : 100, value: Math.round(amount * 100) })
  fill($('amount'))
  const percent = Math.round(amount * 100) + '%'
  $('travel').lastElementChild.textContent = section && model
    ? mm(model.bounds.ymin + (model.bounds.ymax - model.bounds.ymin) * amount)
    : percent
  $('amount').setAttribute('aria-valuetext', $('travel').lastElementChild.textContent)
  $('tip').hidden = !$('travel').hidden
  $('tip').textContent = view === 'print' ? '10 mm grid · Check fit and supports in your slicer' : 'Drag to rotate · Select a face to inspect'
}

for (const button of modes) {
  button.onclick = () => {
    if (view === button.dataset.view) return
    view = button.dataset.view
    amount = view === 'section' ? 0.5 : 1
    tab()
    travel()
    schedule()
  }
}
$('amount').oninput = () => {
  amount = $('amount').valueAsNumber / 100
  travel()
  schedule()
}
$('fit').onclick = () => stage.home()
$('in').onclick = () => stage.zoom(1.2)
$('out').onclick = () => stage.zoom(1 / 1.2)

function status(text, type = '') {
  $('status').textContent = text
  $('status').className = type
  $('progress').hidden = !busy || !model
  $('progress').textContent = text
  $('drawing').setAttribute('aria-busy', busy)
  actions()
}

function actions() {
  const invalid = $('inputs').matches(':invalid')
  const blocked = !model || (!valid && !busy) || invalid || !!tool
  $('export').disabled = blocked || (busy && valid)
  $('share').disabled = blocked || sharing || !stage || doc !== home
  $('measure').disabled = !valid
  $('open').disabled = blocked || sharing || busy || !stage
  $('close-file').disabled = busy || !!tool
  $('controls').disabled = busy
  for (const button of tools) {
    const atLimit = button.dataset.tool === 'cut' && state.cuts.length >= cutLimit
    button.disabled = busy || !valid || invalid || atLimit
    button.title = atLimit ? 'Edit or remove one of the ' + cutLimit + ' existing cuts first.' : ''
  }
  for (const button of $('features').querySelectorAll('[data-edit]')) button.disabled = busy || !valid || invalid
}

function ready() {
  busy = false
  if (!valid) return status(model ? 'Last good view · Fix the edit' : 'Check the model', 'error')
  status(model.parts.length === 1 ? 'One valid solid' : model.parts.length + ' solids · No overlap', 'ok')
}

function show(data) {
  const baseline = model ?? (doc === home && cache?.solid)
  if (baseline && (data.parts.length !== baseline.parts.length ||
      data.parts.some((p, i) => p.id !== baseline.parts[i].id))) {
    throw Error('Keep the same part ids and order at every size.')
  }
  if (!data.parts.some(p => p.mesh)) throw Error('This section is empty. Move the cut.')
  modes[1].hidden = data.parts.length === 1
  if (modes[1].hidden && view === 'exploded') view = 'assembled'
  tab()
  stage?.show(data, view, amount)
  model = data
  travel()
  inspect.show(model, view)
  controls?.parts(model.parts)
  if (initial) {
    stage.restore(initial.camera)
    inspect.select({ id: initial.selected, point: initial.point, face: initial.face })
    initial = undefined
  }
  $('loading').hidden = !!(cache || stage)
  built = state
  valid = true
}

function schedule(format, slicer) {
  job = { state, fraction: view === 'section' ? amount : undefined, format, slicer }
  message()
  if (!format) {
    valid = false
    $('point').hidden = true
  }
  if (!busy) task = processJobs()
  else status('Updating model…')
}

// Never let a delayed build or a failed edit replace a newer result.
async function processJobs() {
  busy = true
  while (job) {
    const next = job
    job = null
    status(next.format ? 'Preparing file…' : 'Checking model…')
    try {
      const data = await doc.worker.run(next)
      if (next.format) {
        if (next.state !== state || controls?.hasDraft()) {
          message('The dimensions changed. Export again to use the new values.')
        } else download(data, next.format)
      } else if (!job) show(data)
    } catch (error) {
      if (!job) {
        if (valid) message('Export failed. ' + error.message)
        else {
          if (built) stage?.slide(built.values, built.values)
          message(error.message)
          $('loading').hidden = true
        }
      }
    }
  }
  ready()
}

for (const button of tools) button.onclick = () => switchTool(button.dataset.tool)

async function switchTool(name, editIndex) {
  if (busy || !valid || controls.hasDraft() || tool?.name === name) return
  message()
  if (name === 'design') {
    if (!tool) return
    tool.close()
    tool = undefined
    workspace('design', { model })
    show(model)
    stage.restore(beforeTool.camera)
    inspect.select({ id: beforeTool.selected, point: beforeTool.point, face: beforeTool.face })
    beforeTool = undefined
    actions()
    return
  }

  if (!tool) {
    beforeTool = pose()
    if (model.cut !== null) {
      busy = true
      document.querySelector('main').inert = true
      status('Opening the full assembly…')
      try {
        beforeTool.full = await doc.worker.run({ state })
      } catch (error) {
        message(error.message)
        return
      } finally {
        document.querySelector('main').inert = false
        ready()
      }
    } else beforeTool.full = model
  }
  const hit = { id: tool ? tool.currentPart() : beforeTool.selected }
  if (!tool && beforeTool.view !== 'section') {
    hit.point = beforeTool.point
    hit.face = beforeTool.face
  }
  tool?.close()
  tool = workspace(name, { stage, model: beforeTool.full, design: doc.design, state, hit,
    message, existing: state.cuts[editIndex], apply: cut => applyCut(cut, editIndex), finish: () => switchTool('design') })
  actions()
}

async function applyCut(cut, index = state.cuts.length) {
  if (busy) return
  const next = { values: state.values, cuts: state.cuts.slice() }
  next.cuts[index] = cut
  busy = true
  status('Checking the cut…')
  try {
    await doc.worker.run({ state: next })
  } catch (error) {
    ready()
    message(error.message)
    return
  }
  busy = false
  initial = { camera: stage.pose(), selected: cut.part }
  tool.close()
  tool = beforeTool = undefined
  workspace('design', { model })
  view = 'assembled'
  amount = 1
  controls.edit(next)
  await task
  tools[0].focus({ preventScroll: true })
}

document.addEventListener('keydown', event => {
  if (document.querySelector('main').inert || document.querySelector('dialog[open],:popover-open')) return
  if (tool && event.key === 'Escape') {
    switchTool('design')
    return
  }
  if (!tool && !event.target.matches('input[type=number]') && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    $(event.shiftKey ? 'redo' : 'undo').click()
  }
})

$('files').onclick = async event => {
  const button = event.target.closest('[data-format]')
  if (!button || button.disabled) return
  $('files').hidePopover()
  const requested = state
  if (busy) await task
  if (requested !== state || !valid || busy || button.disabled || $('export').disabled) return
  let format = button.dataset.format
  if (format === 'stl') format = (inspect.snapshot().selected || model.parts[0].id) + '.stl'
  if (format === '3mf') {
    if (document.querySelector('dialog[open]')) return
    const slicer = await printOptions(model.parts)
    if (slicer && requested === state && !busy && valid) {
      schedule(format, slicer)
      await task
    }
    if (document.activeElement === document.body) $('export').focus({ preventScroll: true })
    return
  }
  schedule(format)
}

function download(bytes, format) {
  const a = document.createElement('a')
  const name = doc.design.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  a.download = format.endsWith('.stl') ? format : (name || 'model') + '.' + format
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

const link = $('link').querySelector('input')
const copied = $('link').querySelector('[role=status]')
function pose() {
  return { view, amount, camera: stage.pose(), ...inspect.snapshot() }
}

function snapshot() {
  return JSON.stringify({ model: published.hash, values: state.values,
    cuts: state.cuts.length ? state.cuts : undefined, ...pose() })
}

$('share').onclick = async () => {
  const requested = state
  sharing = true
  actions()
  message()
  try {
    if (busy) await task
    if (!valid || busy || requested !== state || controls.hasDraft() || tool || doc !== home) return
    const stateText = snapshot()
    const url = await saveView(stateText)
    if (document.querySelector('dialog[open]')) return
    if (!valid || busy || controls.hasDraft() || tool || doc !== home || stateText !== snapshot()) {
      message('The view changed while saving. Share again to get a link to this view.')
      return
    }
    link.value = url
    copied.textContent = ''
    $('link').showModal()
    link.select()
  } catch (error) {
    message('Could not save the view. ' + error.message)
  } finally {
    sharing = false
    actions()
  }
}
$('link').onclose = () => $('share').focus()
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(link.value)
    copied.textContent = 'Link copied.'
  } catch {
    link.select()
    copied.textContent = 'Copy the selected link with your keyboard or touch menu.'
  }
}

activate(home)
if (loadError) message(loadError)
