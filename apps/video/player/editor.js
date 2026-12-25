// Changing the video on the page, for someone who may edit the site. Edit opens the timeline: its parts grow into
// pictures of their steps, and the sentence under the picture can be written in. Click a step to see it, drag it to
// another place, drag its end to make it longer or shorter, remove it, undo. Anything else is a comment away: the agent
// that made the video changes it. Every change is saved to video.json.

import { button, make } from './controls.js'
import { createFilm } from './film.js'
import { list } from './plan.js'
import { player } from './player.js'
import { createSaver } from './save.js'

const HEIGHT = 56 // a step's picture, open
const END_PX = 10 // how much of a step's end is its handle
const LEAST_S = 1

// format writes video.json with a step a line, as people and agents write it.
function format({ steps, ...rest }) {
  const spaced = (value) => JSON.stringify(value, null, 1).replace(/\n\s*/g, ' ')
  const fields = Object.entries(rest).map(([key, value]) => `  ${JSON.stringify(key)}: ${spaced(value)}`)
  fields.push(`  "steps": [\n${steps.map((step) => '    ' + spaced(step)).join(',\n')}\n  ]`)
  return `{\n${fields.join(',\n')}\n}\n`
}

await player.ready
const { stage, controls, words } = player
const { timeline, track, parts, right } = controls
const { sentence } = words

const undoButton = button('Undo', '<path d="M8 5 4 9l4 4"/><path d="M4 9h10a5 5 0 0 1 0 10h-3"/>', () => undo())
const removeButton = button('Remove this step', '<path d="M5 7h14M10 7V4.8h4V7M7 7l.8 12h8.4L17 7"/>', () => remove(player.index))
const editButton = make('button', { type: 'button', className: 'edit', textContent: 'Edit' })
const note = make('span', { className: 'note' })
note.setAttribute('role', 'status')
undoButton.classList.add('tool')
removeButton.classList.add('tool')

let isOpen = false
let ended = false
let strips = [] // the pictures of each step, in the order of the steps
let source = null // video.json as the release this page came from holds it, on its way
let createStrip = null
const past = []
const future = []

const steps = () => stage.video.steps

// ---------------------------------------------------------------------------------------------------------------
// The pictures.

function draw() {
  undoButton.disabled = ended || !past.length
  removeButton.disabled = ended || steps().length < 2
  if (!isOpen) return
  while (strips.length > steps().length) strips.pop().host.remove()
  while (strips.length < steps().length) strips.push(createStrip())
  stage.timing.steps.forEach((timing, index) => {
    const bar = parts.children[index].firstChild
    if (strips[index].host.parentElement !== bar) bar.prepend(strips[index].host)
    strips[index].draw(timing, stage.video, stage.timing, parts.children[index].clientWidth - 3, HEIGHT)
  })
}

// ---------------------------------------------------------------------------------------------------------------
// Changes.

function put(video, index) {
  player.load(video, index)
  draw()
  saver.save(format(video))
}

function change(video, index, from = stage.video) {
  past.push(from)
  future.length = 0
  put(video, index)
}

function undo(from = past, to = future) {
  sentence.blur()
  if (!from.length || ended) return
  to.push(stage.video)
  const video = from.pop()
  put(video, Math.max(0, video.steps.findIndex((step, index) => step !== to.at(-1).steps[index])))
}

const withStep = (index, fields) => {
  const step = Object.fromEntries(Object.entries({ ...steps()[index], ...fields }).filter(([, value]) => value !== undefined))
  return { ...stage.video, steps: steps().with(index, step) }
}

function remove(index) {
  if (ended || steps().length < 2) return
  strips.splice(index, 1)[0].host.remove()
  change({ ...stage.video, steps: steps().toSpliced(index, 1) }, index)
}

// The sentence. A visit to it is one change to undo, from its first letter.
let before = null
sentence.addEventListener('focus', () => {
  before = stage.video
  player.seek(player.settled(player.index))
})
sentence.addEventListener('blur', draw)
sentence.addEventListener('input', () => {
  if (before) {
    past.push(before)
    future.length = 0
    before = null
  }
  const index = player.index
  const video = withStep(index, { say: words.written() || undefined })
  player.load(video, index)
  draw()
  saver.save(format(video))
})
sentence.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== 'Escape') return
  event.preventDefault()
  sentence.blur()
})

// ---------------------------------------------------------------------------------------------------------------
// The timeline under the pointer. It is heard before the controls hear it, so a press here is never a scrub.

const partAt = (target) => [...parts.children].findIndex((part) => part.contains(target))
const atEnd = (part, x) => part.getBoundingClientRect().right - x < END_PX

timeline.addEventListener('pointermove', (event) => {
  if (!isOpen || event.buttons) return
  const index = partAt(event.target)
  timeline.style.cursor = index >= 0 && !ended && atEnd(parts.children[index], event.clientX) ? 'ew-resize' : ''
}, true)

timeline.addEventListener('pointerdown', (event) => {
  if (!isOpen || event.button !== 0) return
  const index = partAt(event.target)
  if (index < 0) return
  event.preventDefault()
  timeline.focus({ preventScroll: true })
  player.seek(player.settled(index))
  if (ended) return
  timeline.setPointerCapture(event.pointerId)
  const held = atEnd(parts.children[index], event.clientX) ? lengthen(index, event.clientX) : carry(index, event.clientX)
  const move = (moving) => held.move(moving.clientX)
  const drop = () => {
    timeline.removeEventListener('pointermove', move)
    timeline.removeEventListener('lostpointercapture', drop)
    held.drop()
  }
  timeline.addEventListener('pointermove', move)
  timeline.addEventListener('lostpointercapture', drop)
}, true)

// lengthen drags a step's end. Everything keeps its size on the screen until it is let go, so the end stays under the
// pointer; then the timeline fits the page again.
function lengthen(index, from) {
  const video = stage.video
  const long = stage.timing.duration
  const pixel = long / timeline.clientWidth
  const { length } = stage.timing.steps[index]
  let latest = null
  return {
    move(x) {
      const seconds = Math.max(LEAST_S, Math.round((length + (x - from) * pixel) / 100) / 10)
      if (!latest && Math.abs(x - from) < 3) return
      latest = withStep(index, { seconds })
      player.load(latest, index)
      track.style.width = `${(stage.timing.duration / long) * 100}%`
      draw()
      controls.point(parts.children[index].getBoundingClientRect().right, `${seconds.toFixed(1)} s`)
    },
    drop() {
      track.classList.add('is-settling')
      track.style.width = ''
      setTimeout(() => {
        track.classList.remove('is-settling')
        draw()
      }, 260)
      controls.point(null)
      if (latest) change(latest, index, video)
    }
  }
}

// carry takes a step along the timeline; the others make room.
function carry(index, from) {
  const all = [...parts.children]
  const boxes = all.map((part) => ({ left: part.offsetLeft, width: part.offsetWidth }))
  const own = boxes[index]
  let to = index
  let by = 0
  let carried = false
  return {
    move(x) {
      by = Math.min(timeline.clientWidth - own.left - own.width, Math.max(-own.left, x - from))
      if (!carried && Math.abs(x - from) < 4) return
      carried = true
      timeline.classList.add('is-carrying')
      all[index].classList.add('is-carried')
      all[index].style.translate = `${by}px 0`
      // Without the one carried the others stand close together; it goes after each whose middle it has passed.
      const packed = boxes.map(({ left, width }, each) => left - (each > index ? own.width : 0) + width / 2)
      to = packed.filter((middle, each) => each !== index && middle < own.left + by).length
      all.forEach((part, each) => {
        if (each === index) return
        const place = each - (each > index ? 1 : 0)
        const shift = (place >= to ? own.width : 0) - (each > index ? own.width : 0)
        part.style.translate = shift ? `${shift}px 0` : ''
      })
    },
    drop() {
      const rest = own.left + by
      timeline.classList.remove('is-carrying')
      all[index].classList.remove('is-carried')
      for (const part of all) part.style.translate = ''
      if (!carried) return
      if (to !== index) {
        strips.splice(to, 0, ...strips.splice(index, 1))
        const moved = steps().toSpliced(index, 1)
        change({ ...stage.video, steps: moved.toSpliced(to, 0, steps()[index]) }, to)
      }
      const part = parts.children[to]
      part.animate([{ translate: `${rest - part.offsetLeft}px 0`, zIndex: 1 }, { translate: '0 0', zIndex: 1 }], { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' })
    }
  }
}

document.addEventListener('keydown', (event) => {
  if (!isOpen || ended || event.target.closest?.('input, textarea, [contenteditable]:focus')) return
  // Only on the timeline: someone whose sentence lost the caret may still be writing.
  if ((event.key === 'Backspace' || event.key === 'Delete') && event.target === timeline) remove(player.index)
  else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault()
    if (event.shiftKey) undo(future, past)
    else undo()
  }
})

// ---------------------------------------------------------------------------------------------------------------
// Opening and closing.

async function open() {
  if (!createStrip) {
    try {
      const video = JSON.parse(await source)
      player.load({ ...video, steps: list(video.steps) }, player.index)
    } catch (error) {
      console.error(error)
      stop("Couldn't open the video to edit.")
      return
    }
    createStrip = createFilm(stage)
  }
  setOpen(true)
}

function setOpen(open) {
  isOpen = open
  if (!open) sentence.blur()
  editButton.textContent = open ? 'Done' : 'Edit'
  document.body.classList.toggle('is-editing', open)
  words.edit(open)
  if (open && !ended) sentence.contentEditable = 'plaintext-only'
  else sentence.removeAttribute('contenteditable')
  timeline.style.cursor = ''
  player.seek(player.settled(player.index))
  draw()
}
editButton.addEventListener('click', () => {
  editButton.blur()
  if (isOpen) setOpen(false)
  else open()
})
window.addEventListener('resize', () => isOpen && draw())

// stop ends the changes, and says why. The page can be loaded again, and what could not be saved kept as a file.
function stop(text, unsaved) {
  ended = true
  sentence.removeAttribute('contenteditable')
  draw()
  const reload = make('button', { type: 'button', textContent: 'Reload' })
  reload.addEventListener('click', () => location.reload())
  note.replaceChildren(make('span', { textContent: text }))
  if (unsaved) note.append(make('a', { download: 'video.json', href: URL.createObjectURL(new Blob([unsaved], { type: 'application/json' })), textContent: 'Download a copy' }))
  note.append(reload)
}

const saver = createSaver({
  path: 'video.json',
  onStatus({ text, unsaved }) {
    if (unsaved) stop(text, unsaved)
    else note.textContent = text
  },
  onAccess(canSave) {
    if (canSave && !editButton.isConnected) {
      // Read now, not when Edit is pressed: a private site lets a page read for a few minutes, and a page stays open longer.
      source = saver.read()
      source.catch(() => {}) // told when Edit is pressed
      controls.time.after(note)
      right.append(undoButton, removeButton, editButton)
      if (player.wasEditing) open()
    }
    editButton.hidden = !canSave && !isOpen
  },
  // The agent changed the video: once it rests, the page loads again and opens at the same step (player.js).
  onChanged: () => player.whenResting(saver.reload)
})
