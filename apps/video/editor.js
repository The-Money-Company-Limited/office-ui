// The timeline: for someone who may edit the site, an Edit button. The rail opens into the film, and two lanes unfold
// under it: the zooms, each a swell from the moment the camera sets off until it is back, and the drawings, each in its
// own ink with a line for as long as it stays on the page. Drag one to move it, drag a zoom's end to hold it longer or
// shorter, delete it, undo. Every change is saved to video.json.

import { createFilm } from './film.js'
import { player } from './player.js'
import { createSaver } from './save.js'

const CAMERA_MS = 1200 // a camera move, as player.js eases it
const EDGE_PX = 9 // how much of a zoom's end is its handle
const LANE_PX = 30

// ---------------------------------------------------------------------------------------------------------------
// The video as the timeline holds it: every step with its own `at`, in the order of their moments, and a drawing in a
// step of its own, so whatever is dragged is all that moves.

const round = (ms, to = 10) => Math.round(ms / to) * to
const byTime = (steps) => [...steps].sort((one, other) => one.at - other.at)

function apart(video, timings) {
  const steps = (video.steps || []).flatMap((step, index) => {
    const at = round(timings[index].at) / 1000
    if (!step.camera || !step.marks) return [{ ...step, at }]
    const { marks, ...rest } = step
    return [{ ...rest, at }, { at: round(timings[index].marks.at) / 1000, marks }]
  })
  return { ...video, steps: byTime(steps.map(({ at, ...step }) => ({ at, ...step }))) }
}

// moved starts some steps at other moments (a Map of step to milliseconds) and answers the new video, and what each
// step became.
function moved(video, moments) {
  const became = new Map(video.steps.map((step) => [step, moments.has(step) ? { ...step, at: round(moments.get(step), 100) / 1000 } : step]))
  return { video: { ...video, steps: byTime([...became.values()]) }, became }
}

// without takes a camera move or a drawing out. A step that also wipes the board stays for that.
function without(video, taken) {
  return {
    ...video,
    steps: video.steps.flatMap((step) => {
      if (!taken.includes(step)) return [step]
      const { camera, marks, ...rest } = step
      return rest.clear ? [rest] : []
    })
  }
}

// format writes video.json with a step a line, as people and agents write it.
function format({ steps, ...rest }) {
  const spaced = (value) => JSON.stringify(value, null, 1).replace(/\n\s*/g, ' ')
  const fields = Object.entries(rest).map(([key, value]) => `  ${JSON.stringify(key)}: ${spaced(value)}`)
  fields.push(`  "steps": [\n${steps.map((step) => '    ' + spaced(step)).join(',\n')}\n  ]`)
  return `{\n${fields.join(',\n')}\n}\n`
}

// ---------------------------------------------------------------------------------------------------------------
// What the lanes show.

const zoomed = (step) => Boolean(step.camera?.el) && (step.camera.zoom || 1) !== 1

// zooms are the times the camera is close: from a move in, to the end of the next move.
function zooms() {
  const moves = player.video.steps.flatMap((step, index) => (step.camera ? [{ step, at: player.steps[index].at }] : []))
  return moves.flatMap(({ step, at }, index) => {
    if (!zoomed(step)) return []
    const next = moves[index + 1]
    const back = next && !zoomed(next.step) ? next : null
    const before = moves[index - 1]
    const after = back ? moves[index + 2] : next
    return [{
      kind: 'zoom',
      step,
      back: back?.step,
      at,
      end: back ? back.at + CAMERA_MS : next ? next.at : player.duration,
      from: before ? before.at + (zoomed(before.step) ? 0 : CAMERA_MS) : 0,
      to: after ? after.at : player.duration
    }]
  })
}

function drawings() {
  const all = player.video.steps.flatMap((step, index) => {
    const marks = player.steps[index].marks
    return marks ? [{ kind: 'drawing', step, at: marks.at, end: marks.at + marks.length, until: marks.drawing.until }] : []
  })
  return all.map((one, index) => ({ ...one, from: all[index - 1]?.end ?? 0, to: all[index + 1]?.at ?? player.duration }))
}

function name({ kind, step }) {
  if (kind === 'zoom') return `${step.camera.zoom}×`
  const words = step.marks.filter((mark) => mark.write).map((mark) => mark.write)
  const shape = step.marks.find((mark) => mark.shape)?.shape
  return words.join(', ') || (shape ? shape[0].toUpperCase() + shape.slice(1) : 'Drawing')
}

const seconds = (ms) => `${Math.floor(ms / 60000)}:${((round(ms, 100) / 1000) % 60).toFixed(1).padStart(4, '0')}`

// ---------------------------------------------------------------------------------------------------------------
// The page's parts.

const make = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props)
  element.append(...children)
  return element
}
const icon = (path) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`

const controls = document.querySelector('.controls')
const line = controls.querySelector('.line')
const screenButton = line.querySelector('[data-screen]')
const frames = make('div', { className: 'frames' })
frames.setAttribute('aria-hidden', 'true')
const zoomLane = make('div', { className: 'lane' })
const penLane = make('div', { className: 'lane' })
const lanes = make('div', { className: 'lanes', inert: true }, zoomLane, penLane)
const note = make('span', { className: 'note' })
note.setAttribute('role', 'status')
const deleteButton = make('button', { type: 'button', className: 'tool', title: 'Delete', innerHTML: icon('<path d="M5 7h14M10 7V4.8h4V7M7 7l.8 12h8.4L17 7"/>') })
deleteButton.setAttribute('aria-label', 'Delete')
const undoButton = make('button', { type: 'button', className: 'tool', title: 'Undo', innerHTML: icon('<path d="M8 5 4 9l4 4"/><path d="M4 9h10a5 5 0 0 1 0 10h-3"/>') })
undoButton.setAttribute('aria-label', 'Undo')
const editButton = make('button', { type: 'button', className: 'edit', textContent: 'Edit' })

let film = null
let chosen = null // the step of the zoom or drawing chosen

// swell is a zoom's shape: the camera going in, staying close, and coming back.
function swell(width, ramp, back) {
  const top = 1
  const low = LANE_PX - 1
  const half = ramp / 2
  const out = back ? `H${width - ramp} C${width - half} ${top} ${width - half} ${low} ${width} ${low}` : `H${width} V${low}`
  return `<svg width="${width}" height="${LANE_PX}" aria-hidden="true"><path d="M0 ${low} C${half} ${low} ${half} ${top} ${ramp} ${top} ${out}"/></svg>`
}

function draw() {
  const px = zoomLane.clientWidth / player.duration
  const place = (item) => {
    const block = make('div', { className: `block ${item.kind}`, tabIndex: 0 })
    const width = Math.max(12, (item.end - item.at) * px)
    block.item = item
    block.style.left = `${item.at * px}px`
    block.style.width = `${width}px`
    block.setAttribute('role', 'slider')
    block.setAttribute('aria-label', `${item.kind === 'zoom' ? 'Zoom' : 'Drawing'}: ${name(item)}`)
    block.setAttribute('aria-valuemin', '0')
    block.setAttribute('aria-valuemax', String(player.duration / 1000))
    block.setAttribute('aria-valuenow', String(item.at / 1000))
    block.setAttribute('aria-valuetext', seconds(item.at))
    block.classList.toggle('is-chosen', item.step === chosen)
    const label = make('span', { textContent: name(item) })
    if (item.kind === 'zoom') {
      const ramp = Math.min(CAMERA_MS * px, width / 2)
      block.innerHTML = swell(width, ramp, item.back)
      label.style.marginLeft = `${ramp}px`
    } else block.dataset.ink = item.step.marks[0].color || 'amber'
    block.append(label)
    if (item.kind !== 'drawing') return [block]
    const stay = make('i', { className: item.until ? 'stay is-wiped' : 'stay' })
    stay.dataset.ink = block.dataset.ink
    stay.style.left = `${item.end * px}px`
    stay.style.width = `${Math.max(0, (item.until ?? player.duration) - item.end) * px}px`
    return [stay, block]
  }
  const focused = document.activeElement?.closest?.('.block')
  zoomLane.replaceChildren(...zooms().flatMap(place))
  // Every line first, so a later drawing lies over an earlier one's.
  penLane.replaceChildren(...drawings().flatMap(place).sort((one, other) => other.matches('.stay') - one.matches('.stay')))
  if (focused) chosenBlock()?.focus({ preventScroll: true })
  undoButton.disabled = !past.length
  deleteButton.classList.toggle('is-shown', Boolean(chosen))
  deleteButton.disabled = !chosen
}

const chosenBlock = () => [...lanes.querySelectorAll('.block')].find((block) => block.item.step === chosen)

// Choosing one shows the moment it is done: the camera close, the drawing drawn.
function choose(item) {
  chosen = item?.step ?? null
  draw()
  if (item) player.seek(done(item))
}
const done = (item) => (item.kind === 'zoom' ? item.at + CAMERA_MS : item.end)

// ---------------------------------------------------------------------------------------------------------------
// Editing.

let saver = null
let ended = false
const past = []
const future = []

function put(video) {
  player.load(video)
  if (!video.steps.includes(chosen)) chosen = null
  draw()
  film.update()
  saver.save(format(video))
}

function change(video, from = player.video) {
  past.push(from)
  future.length = 0
  put(video)
}

function undo(from = past, to = future) {
  if (!from.length) return
  to.push(player.video)
  put(from.pop())
}

function removeChosen() {
  const item = chosenBlock()?.item
  if (item) change(without(player.video, [item.step, item.back]))
}

// dragged is the video with an item, or one end of a zoom, moved by some milliseconds, kept between its neighbours.
function dragged(video, item, end, by) {
  const within = (low, high) => Math.max(low, Math.min(by, Math.max(low, high)))
  const length = item.end - item.at
  if (end === 'start') return moved(video, new Map([[item.step, item.at + within(item.from - item.at, length - 2 * CAMERA_MS)]]))
  if (end === 'end') return moved(video, new Map([[item.back, item.end - CAMERA_MS + within(2 * CAMERA_MS - length, item.to - item.end)]]))
  const shift = within(item.from - item.at, item.to - item.end)
  const moments = new Map([[item.step, item.at + shift]])
  if (item.back) moments.set(item.back, item.end - CAMERA_MS + shift)
  return moved(video, moments)
}

// endAt is the end of a zoom under the pointer. One that stays close to the end of the video has no end to drag.
function endAt(block, x) {
  if (block?.item.kind !== 'zoom') return null
  const box = block.getBoundingClientRect()
  if (x - box.left < EDGE_PX) return 'start'
  return box.right - x < EDGE_PX && block.item.back ? 'end' : null
}

lanes.addEventListener('pointermove', (event) => {
  if (!event.buttons) lanes.style.cursor = endAt(event.target.closest('.block'), event.clientX) ? 'ew-resize' : ''
})

lanes.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return
  const block = event.target.closest('.block')
  const box = zoomLane.getBoundingClientRect()
  const held = player.duration
  const toMs = (px) => (px / box.width) * held
  const item = block?.item
  const end = endAt(block, event.clientX)
  const video = player.video
  choose(item)
  if (block) chosenBlock().focus({ preventScroll: true })
  event.preventDefault()
  lanes.setPointerCapture(event.pointerId)
  let latest = null
  const move = (moving) => {
    if (!item) return player.seek(toMs(moving.clientX - box.left))
    const px = moving.clientX - event.clientX
    if (!latest && Math.abs(px) < 3) return
    lanes.classList.add('is-dragging')
    const { video: next, became } = dragged(video, item, end, toMs(px))
    latest = next
    chosen = became.get(item.step)
    // The video keeps its length while something moves, so the seconds under the pointer stay where they are.
    player.load({ ...next, duration: held / 1000 })
    draw()
    const now = chosenBlock().item
    player.seek(end === 'end' ? now.end : done(now))
  }
  const drop = () => {
    lanes.classList.remove('is-dragging')
    lanes.removeEventListener('pointermove', move)
    lanes.removeEventListener('lostpointercapture', drop)
    if (latest) change(latest, video)
  }
  if (!item) move(event)
  lanes.addEventListener('pointermove', move)
  lanes.addEventListener('lostpointercapture', drop)
})

lanes.addEventListener('focusin', (event) => {
  const item = event.target.item
  if (item && item.step !== chosen && event.target.matches(':focus-visible')) choose(item)
})

lanes.addEventListener('keydown', (event) => {
  const item = event.target.item
  if (!item || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.stopPropagation()
  const by = (event.key === 'ArrowLeft' ? -100 : 100) * (event.shiftKey ? 10 : 1)
  const { video, became } = dragged(player.video, item, null, by)
  chosen = became.get(item.step)
  change(video)
  player.seek(done(chosenBlock().item))
})

document.addEventListener('keydown', (event) => {
  if (lanes.inert || ended || event.target.closest?.('input, textarea, [contenteditable]')) return
  if (event.key === 'Backspace' || event.key === 'Delete') removeChosen()
  else if (event.key === 'Escape' && chosen) choose(null)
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

async function open() {
  if (!film) {
    try {
      // Edit what the release this page came from holds, not what is live by now.
      player.load(JSON.parse(await saver.read()))
      player.load(apart(player.video, player.steps))
    } catch (error) {
      console.error(error)
      say({ text: "Couldn't open the timeline.", ended: true })
      return
    }
    film = createFilm(frames)
    film.open()
  }
  draw()
  setOpen(true)
}

function setOpen(open) {
  lanes.inert = !open || ended
  editButton.textContent = open ? 'Done' : 'Edit'
  document.body.classList.toggle('is-editing', open)
  if (!open) chosen = null
}
editButton.addEventListener('click', () => (document.body.classList.contains('is-editing') ? setOpen(false) : open()))

window.addEventListener('resize', () => {
  if (!film) return
  draw()
  film.open()
})

// say shows what saving says. When it has ended, the timeline holds still and the page can be loaded again.
function say({ text, ended: over = false }) {
  note.textContent = text
  if (!over) return
  ended = true
  lanes.inert = true
  undoButton.disabled = deleteButton.disabled = true
  const reload = make('button', { type: 'button', textContent: 'Reload' })
  reload.addEventListener('click', () => location.reload())
  note.append(reload)
}

await player.ready
saver = createSaver({
  path: 'video.json',
  onStatus: say,
  onAccess(canSave) {
    if (canSave && !editButton.isConnected) {
      controls.querySelector('[data-film]').prepend(frames)
      controls.querySelector('#timeline').append(lanes)
      line.querySelector('[data-time]').after(note)
      screenButton.before(deleteButton, undoButton, editButton)
    }
    editButton.hidden = !canSave && lanes.inert
  }
})
