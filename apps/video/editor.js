// The timeline: for someone who may edit the site, an Edit button that opens the controls into two rows, Camera and
// Pen, over the same seconds as the rail below them. Each block is one camera move or drawing of video.json. Drag it to
// move its step; Delete removes it; every change is saved.
//
// Moving a step gives it an `at`. The steps after it that have none follow it, as they do when the video plays.

import { player } from './player.js'
import { createSaver } from './save.js'

const ROWS = [
  { part: 'camera', name: 'Camera' },
  { part: 'marks', name: 'Pen' }
]
const NUDGE_MS = 100
const HINT = 'Drag a block to move it'

// ---------------------------------------------------------------------------------------------------------------
// Changes to video.json: each takes the video and answers a new one.

// moveStep starts a step at a moment, between the step before it and the next step that has its own `at`.
function moveStep(video, timings, index, at) {
  const fixed = video.steps.findIndex((step, i) => i > index && typeof step.at === 'number')
  const latest = fixed < 0 ? Infinity : timings[index].at + timings[fixed].at - timings[fixed - 1].at
  const earliest = index > 0 ? timings[index - 1].at : 0
  const seconds = Math.round(Math.max(earliest, Math.min(at, latest)) / 100) / 10
  return { ...video, steps: video.steps.map((step, i) => (i === index ? { ...step, at: seconds } : step)) }
}

// removePart takes a camera move or a drawing out of its step, and the step with it when nothing else is left there.
function removePart(video, index, part) {
  const { [part]: _, ...rest } = video.steps[index]
  const left = ['camera', 'marks', 'clear', 'wait'].some((key) => rest[key])
  return { ...video, steps: video.steps.flatMap((step, i) => (i !== index ? [step] : left ? [rest] : [])) }
}

// format writes video.json with a step a line, as people and agents write it.
function format({ steps, ...rest }) {
  const spaced = (value) => JSON.stringify(value, null, 1).replace(/\n\s*/g, ' ')
  const fields = Object.entries(rest).map(([key, value]) => `  ${JSON.stringify(key)}: ${spaced(value)}`)
  fields.push(`  "steps": [\n${steps.map((step) => '    ' + spaced(step)).join(',\n')}\n  ]`)
  return `{\n${fields.join(',\n')}\n}\n`
}

// ---------------------------------------------------------------------------------------------------------------
// The rows and their blocks.

const bar = document.querySelector('.controls')
const screenButton = bar.querySelector('[data-screen]')
const editButton = document.createElement('button')
editButton.type = 'button'
editButton.className = 'edit'
editButton.textContent = 'Edit'

const timeline = document.createElement('div')
timeline.className = 'timeline'
timeline.inert = true
timeline.innerHTML = `
  <p class="note" role="status"></p>
  <div class="tools"><button type="button" data-undo>Undo</button><button type="button" data-delete>Delete</button></div>
  ${ROWS.map(({ part, name }, row) => `<span class="name" style="--row: ${row}">${name}</span><div class="row" style="--row: ${row}" data-row="${part}"></div>`).join('')}
  <div class="playhead"><i></i></div>`
const note = timeline.querySelector('.note')
const undoButton = timeline.querySelector('[data-undo]')
const deleteButton = timeline.querySelector('[data-delete]')
const playhead = timeline.querySelector('.playhead i')

const seconds = (ms) => `${Math.floor(ms / 60000)}:${(Math.floor(ms / 100) / 10 % 60).toFixed(1).padStart(4, '0')}`

function label(step, part) {
  if (part === 'camera') return `${(step.camera.el && step.camera.zoom) || 1}×`
  const words = step.marks.filter((mark) => mark.write).map((mark) => mark.write)
  const shape = step.marks.find((mark) => mark.shape)?.shape
  return words.join(', ') || (shape ? shape[0].toUpperCase() + shape.slice(1) : 'Drawing')
}

let chosen = null // { index, part }
const past = []
const future = []

const sameBlock = (block, { index, part }) => Number(block.dataset.index) === index && block.dataset.part === part
const blocks = () => [...timeline.querySelectorAll('.block')]

// draw makes a block for each camera move and drawing, and place puts the blocks where they are now.
function draw() {
  for (const { part } of ROWS) {
    const made = (player.video.steps || []).flatMap((step, index) => {
      if (!player.steps[index][part]) return []
      const block = document.createElement('div')
      block.className = 'block'
      block.tabIndex = 0
      block.setAttribute('role', 'slider')
      block.setAttribute('aria-label', `${part === 'camera' ? 'Zoom' : 'Pen'}: ${label(step, part)}`)
      block.dataset.index = index
      block.dataset.part = part
      if (part === 'marks') block.dataset.color = step.marks[0].color || 'amber'
      block.textContent = label(step, part)
      return [block]
    })
    timeline.querySelector(`[data-row="${part}"]`).replaceChildren(...made)
  }
  place()
}

function place() {
  const { duration, steps } = player
  for (const block of blocks()) {
    const { at, length } = steps[block.dataset.index][block.dataset.part]
    block.style.left = `${(at / duration) * 100}%`
    block.style.width = `${(Math.min(length, duration - at) / duration) * 100}%`
    block.setAttribute('aria-valuenow', String(at / 1000))
    block.setAttribute('aria-valuemax', String(duration / 1000))
    block.setAttribute('aria-valuetext', seconds(at))
    block.classList.toggle('is-chosen', Boolean(chosen) && sameBlock(block, chosen))
  }
  undoButton.disabled = !past.length
  deleteButton.disabled = !chosen
}

// choose shows the moment a block is done, so the picture is what it makes.
function choose(block) {
  chosen = block && { index: Number(block.dataset.index), part: block.dataset.part }
  place()
  if (chosen) showChosen()
}
function showChosen() {
  const { at, length } = player.steps[chosen.index][chosen.part]
  player.seek(at + length)
}

// ---------------------------------------------------------------------------------------------------------------
// Editing.

let saver = null
let before = null // the video as a drag found it

function change(next, { redraw = false } = {}) {
  past.push(before || player.video)
  before = null
  future.length = 0
  put(next, redraw)
}

function put(next, redraw) {
  player.load(next)
  if (redraw) {
    chosen = null
    draw()
  } else place()
  saver.save(format(next))
}

function undo(from = past, to = future) {
  if (!from.length) return
  to.push(player.video)
  put(from.pop(), true)
}

function removeChosen() {
  if (chosen) change(removePart(player.video, chosen.index, chosen.part), { redraw: true })
}

timeline.addEventListener('pointerdown', (event) => {
  const row = event.target.closest('.row')
  if (!row || event.button !== 0) return
  const block = event.target.closest('.block')
  choose(block)
  const box = row.getBoundingClientRect()
  const toMs = (px) => (px / box.width) * player.duration
  row.setPointerCapture(event.pointerId)
  let move
  if (block) {
    // The video keeps its length while a block moves, so the seconds under the pointer stay where they are.
    const { index } = chosen
    const video = player.video
    const timings = player.steps
    const held = player.duration / 1000
    move = (moved) => {
      if (!before && Math.abs(moved.clientX - event.clientX) < 3) return
      before = video
      player.load({ ...moveStep(video, timings, index, Math.min(timings[index].at + toMs(moved.clientX - event.clientX), held * 1000)), duration: held })
      place()
      showChosen()
      note.textContent = `Starts at ${seconds(player.steps[index][block.dataset.part].at)}`
    }
  } else {
    move = (moved) => player.seek(toMs(moved.clientX - box.left))
    move(event)
  }
  const end = () => {
    row.removeEventListener('pointermove', move)
    row.removeEventListener('lostpointercapture', end)
    if (!before) return
    const { duration: _, ...moved } = player.video
    change('duration' in before ? { ...moved, duration: before.duration } : moved)
    showChosen()
  }
  row.addEventListener('pointermove', move)
  row.addEventListener('lostpointercapture', end)
})

timeline.addEventListener('focusin', (event) => {
  if (event.target.matches('.block:focus-visible') && !(chosen && sameBlock(event.target, chosen))) choose(event.target)
})

timeline.addEventListener('keydown', (event) => {
  if (!chosen || !event.target.matches('.block') || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.stopPropagation()
    const by = (event.key === 'ArrowLeft' ? -1 : 1) * NUDGE_MS * (event.shiftKey ? 10 : 1)
    change(moveStep(player.video, player.steps, chosen.index, player.steps[chosen.index].at + by))
    showChosen()
  }
})

document.addEventListener('keydown', (event) => {
  if (timeline.inert || ended || event.target.closest?.('input, textarea, [contenteditable]')) return
  if (event.key === 'Backspace' || event.key === 'Delete') removeChosen()
  else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    if (event.shiftKey) undo(future, past)
    else undo()
  }
})

undoButton.addEventListener('click', () => undo())
deleteButton.addEventListener('click', removeChosen)

// ---------------------------------------------------------------------------------------------------------------
// Opening and closing.

let opened = false
async function open() {
  if (!opened) {
    // Edit what the release this page came from holds, not what is live by now.
    try {
      player.load(JSON.parse(await saver.read()))
    } catch (error) {
      console.error(error)
      say({ text: "Couldn't open the timeline.", ended: true })
    }
    opened = true
  }
  draw()
  setOpen(true)
}

function setOpen(open) {
  timeline.inert = !open
  editButton.textContent = open ? 'Done' : 'Edit'
  document.body.classList.toggle('is-editing', open)
  // The room the open controls take, up to the window's bottom, and a little air.
  player.makeRoom(open ? innerHeight - bar.getBoundingClientRect().bottom + 48 + timeline.scrollHeight + 16 : 0)
  if (!open) chosen = null
}
editButton.addEventListener('click', () => (timeline.inert ? open() : setOpen(false)))

// say shows what saving says. When it has ended, the blocks hold still and the page can be loaded again.
let ended = false
function say({ text, ended: over = false }) {
  note.textContent = text
  if (!over) return
  ended = true
  for (const part of timeline.querySelectorAll('.row, .tools')) part.inert = true
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'Reload'
  button.addEventListener('click', () => location.reload())
  note.append(button)
}

player.watch(() => (playhead.style.left = `${player.duration ? (player.now / player.duration) * 100 : 0}%`))
await player.ready
note.textContent = HINT
saver = createSaver({
  path: 'video.json',
  onStatus: say,
  onAccess(canSave) {
    if (canSave && !editButton.isConnected) {
      bar.prepend(timeline)
      screenButton.before(editButton)
      bar.classList.add('can-edit')
    }
    editButton.hidden = !canSave && timeline.inert
  }
})
