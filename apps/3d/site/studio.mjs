import { title, defaults, hash } from './view/source.mjs'
import { engine, readPreview } from './view/engine.mjs'
import { saveView, readView } from './view/links.mjs'
import { scene } from './view/scene.mjs'
import { dimensions, fill } from './view/dimensions.mjs'
import { inspector, mm } from './view/inspect.mjs'

const $ = id => document.getElementById(id)
const modes = Array.from(document.querySelectorAll('[data-view]'))
document.title = title + ' · Cool 3D'
document.querySelector('h1').textContent = title
$('about').onclick = () => $('info').showModal()
$('notice').querySelector('button').onclick = () => { $('notice').hidden = true }

function message(text) {
  $('notice').hidden = !text
  $('notice').firstElementChild.textContent = text
}

const [cache, saved] = await Promise.all([
  readPreview(hash),
  readView(hash).catch(error => { message(error.message + ' Showing the default model.') }),
])
const run = engine(cache)
let stage
try {
  stage = scene($('model'), hit => { if (valid) inspect.select(hit) })
} catch {
  message('3D needs WebGL 2. Showing the default drawing. You can still export the default design.')
  $('model').hidden = $('camera').hidden = $('modes').hidden = $('bottom').hidden = true
  if (cache) $('fallback').hidden = false
  else {
    $('loading').textContent = '3D and the drawing are unavailable. Check the model and enable WebGL 2.'
    document.querySelector('aside').hidden = true
  }
}
const inspect = inspector(stage)
const initial = stage ? saved : null
let values = initial?.values ?? defaults
let view = initial?.view ?? 'assembled'
let amount = initial?.amount ?? 1
let built, task, hasDraft
let job, busy = false, valid = false, sharing = false, model

if (stage) {
  hasDraft = dimensions(values, next => {
    if (built) stage.slide(built, next)
    values = next
    schedule()
  }, actions)
} else $('settings').hidden = true

function tab() {
  const selected = modes.find(btn => btn.dataset.view === view)
  for (const button of modes) button.setAttribute('aria-pressed', button === selected)
  const slider = $('modes').firstElementChild
  slider.style.width = selected.offsetWidth + 'px'
  slider.style.transform = 'translateX(' + selected.offsetLeft + 'px)'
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
new ResizeObserver(tab).observe($('modes'))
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
  const blocked = !model || (!valid && !busy) || $('inputs').matches(':invalid')
  $('export').disabled = blocked || (busy && valid)
  $('share').disabled = blocked || sharing || !stage
  $('measure').disabled = !valid
}

function schedule(format) {
  job = { values, fraction: view === 'section' ? amount : undefined, format }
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
      const data = await run(next)
      if (next.format) {
        if (next.values !== values || hasDraft?.()) {
          message('The dimensions changed. Export again to use the new values.')
        } else download(data, next.format)
      } else if (!job) {
        const first = !model
        const previous = cache?.solid ?? model
        if (previous && (data.parts.length !== previous.parts.length ||
            data.parts.some((p, i) => p.id !== previous.parts[i].id))) {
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
        if (first && initial) {
          stage.restore(initial.camera)
          inspect.select({ id: initial.selected, point: initial.point, face: initial.face })
        }
        $('loading').hidden = !!(cache || stage)
        $('modes').classList.add('ready')
        built = next.values
        valid = true
      }
    } catch (error) {
      if (!job) {
        if (valid) message('Export failed. ' + error.message)
        else {
          if (built) stage?.slide(built, built)
          message(error.message)
          $('loading').hidden = true
        }
      }
    }
  }
  busy = false
  if (!valid) return status(model ? 'Last good view · Fix the edit' : 'Check the model', 'error')
  status(model.parts.length === 1 ? 'One valid solid' : model.parts.length + ' solids · No overlap', 'ok')
}

$('files').onclick = async event => {
  const button = event.target.closest('[data-format]')
  if (!button || button.disabled) return
  $('files').hidePopover()
  const requested = values
  if (busy) await task
  if (requested !== values || !valid || busy || button.disabled || $('export').disabled) return
  let format = button.dataset.format
  if (format === 'stl') format = (inspect.snapshot().selected || model.parts[0].id) + '.stl'
  schedule(format)
}

function download(bytes, format) {
  const a = document.createElement('a')
  const name = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  a.download = format.endsWith('.stl') ? format : (name || 'model') + '.' + format
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

const link = $('link').querySelector('input')
const copied = $('link').querySelector('[role=status]')
function snapshot() {
  return JSON.stringify({ model: hash, values, view, amount, camera: stage.pose(), ...inspect.snapshot() })
}

$('share').onclick = async () => {
  const requested = values
  sharing = $('share').disabled = true
  message()
  try {
    if (busy) await task
    if (!valid || busy || requested !== values || hasDraft()) return
    const state = snapshot()
    const url = await saveView(state)
    if (!valid || busy || hasDraft() || state !== snapshot()) {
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

job = { values, fraction: view === 'section' ? amount : undefined }
task = processJobs()
