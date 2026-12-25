// The video player: a page that plays. index.html holds the scenes and video.json the steps; everything on screen is
// worked out from one moment, so the page plays, pauses, steps and scrubs, and always shows the same picture for the
// same moment.
//
//   plan.js      video.json into moments
//   stage.js     the stage at a moment
//   words.js     the sentence at a moment
//   controls.js  the timeline and the buttons
//   pick.js      a part of it, picked on the timeline
//   editor.js    changing it on the page
//
// This file is the clock, and what ties them together. The drawings are not drawn here: they are handed to the Cool
// Computers comment script, which draws them with the same pen as a comment's drawing, as of the moment this page says
// it shows. No build step: edit and publish.

import { createControls } from './controls.js'
import { LEAST_MS, createPick } from './pick.js'
import { faults, list } from './plan.js'
import { createStage } from './stage.js'
import { createWords } from './words.js'

const KEPT = 'cool-video-place' // where a reload leaves the place it was at, and the steps it knew
const NEAR_MS = 300

const say = (type, message) => window.postMessage({ cool: 'video', type, ...message }, location.origin)
const clamp = (value, low, high) => Math.min(high, Math.max(low, value))

let stage
let words
let controls
let pick
let now = 0
let playing = false
let last = 0
let stop = null // a single step, or a part that was picked, plays until here
let asking = null // the step whose question is there to answer
let wasEditing = false // before the page loaded again
let rested = null // what waits for the video to rest

const steps = () => stage.timing.steps
const duration = () => stage.timing.duration
const current = () => stage.stepAt(now)
// A step's last moment: everything it does is done.
const settled = (index) => steps()[index].until - 1

function show(ms) {
  now = clamp(ms, 0, duration())
  stage.hold(now)
  words.hold(steps()[current()], now)
  say('now', { ms: Math.round(now) })
  ask()
  controls.draw()
}

// ask tells the comment script which step asks the viewer something, while all of its question is there. The Comment bar
// then offers Answer, and the answer is a comment on that step, so it reaches the agent that asked.
function ask() {
  const step = words.asks ? steps()[current()] : null
  if (step === asking) return
  asking = step
  say('question', { ms: step?.at, until: step?.until })
}

function tick(stamp) {
  if (!playing) return
  const end = stop ?? duration()
  const next = now + (stamp - last)
  last = stamp
  if (next >= end) {
    show(end)
    pause()
    return
  }
  show(next)
  requestAnimationFrame(tick)
}

// play plays on to the end. While a part is picked, it plays that part.
function play(until = null) {
  if (!duration()) return
  if (until === null && pick.part) {
    until = pick.part.until - 1
    if (now < pick.part.at || now >= until) show(pick.part.at)
  }
  stop = until
  if (now >= (stop ?? duration())) show(0)
  if (playing) return
  playing = true
  last = performance.now()
  requestAnimationFrame(tick)
  controls.draw()
}

function pause() {
  if (!playing) return
  playing = false
  stop = null
  controls.draw()
  rested?.()
  rested = null
}

function hold(ms) {
  pause()
  show(ms)
}

function seek(ms) {
  pick.clear()
  hold(ms)
}

// next and back move by a step. While the video plays it plays on from there. While it rests, the next step plays and
// rests at its end, so someone can go through it at their own pace, and the one before is shown as it ended.
function next() {
  pick.clear()
  const index = current() + 1
  if (index >= steps().length) return show(duration())
  const all = playing && stop === null
  show(steps()[index].at)
  play(all ? null : settled(index))
}

function back() {
  pick.clear()
  const index = current()
  const { at } = steps()[index]
  if (playing && stop === null) return show(now - at > 1200 || index === 0 ? at : steps()[index - 1].at)
  seek(index === 0 ? 0 : settled(index - 1))
}

// go shows what a comment is about: the moment it was left at, or, for one about a part of the video, the step that part
// begins in, with all of it there. A part chosen by hand may begin a little before its step does.
function go({ ms, until }) {
  if (until === undefined) seek(ms)
  else seek(Math.min(settled(stage.stepAt(ms + NEAR_MS)), until - 1))
}

// A link may be about a moment, #t=22, or a part, #t=12.4,19: in the hash, so that it stays the same page for its
// comments.
function address() {
  const seconds = (ms) => Math.round(ms) / 1000
  const { part } = pick
  const t = part ? `${seconds(part.at)},${seconds(part.until)}` : now > 0 && now < duration() ? seconds(Math.round(now / 100) * 100) : null
  return location.origin + location.pathname + (t === null ? '' : `#t=${t}`)
}

function linked() {
  const [at, until] = (new URLSearchParams(location.hash.slice(1)).get('t') || '0').split(',').map((seconds) => clamp(Number(seconds) * 1000 || 0, 0, duration()))
  return until - at >= LEAST_MS ? { at, until } : { at }
}

function follow({ at, until }) {
  seek(at)
  if (until) pick.set({ at, until })
}

// Pressing the picture plays and pauses, but for a press on something in it that takes one, or one that selects words.
function pressable(element) {
  let wasWriting = false
  element.addEventListener('pointerdown', () => (wasWriting = document.activeElement === words.sentence))
  element.addEventListener('click', (event) => {
    if (event.defaultPrevented || wasWriting || !getSelection().isCollapsed || event.target.closest('a, button, input, select, textarea, summary, video, audio')) return
    if (playing) pause()
    else play()
  })
}

function load(video) {
  pick.clear()
  stage.load(video)
  words.load(video)
  // A drawing goes with its step; the last step's stays, as the video rests on it.
  say('ink', { drawings: steps().filter(({ pen }) => pen).map(({ index, step, pen, until }) => ({ at: pen.at, ...(index < steps().length - 1 && { until }), by: video.by, marks: list(step.marks) })) })
  // Where the comment script lets people choose the part they comment on, and what is being said in each.
  say('timeline', { el: 'body > .controls > #timeline', words: 'body > .said > #say', ms: duration(), parts: steps().map(({ step, at, until }) => ({ at, until, says: step.say || '' })) })
  controls.load()
}

// fit makes the stage as large as the window lets it be above its sentence and the controls.
function fit() {
  const { element } = stage
  words.fit()
  const narrow = window.innerWidth < 760 && window.innerHeight > 520 // as in player.css
  const side = narrow ? 0 : 24
  const top = narrow ? 0 : 20
  const below = words.element.offsetHeight + controls.element.offsetHeight
  const width = window.innerWidth - side * 2
  const height = window.innerHeight - top - below
  const scale = Math.max(0.05, Math.min(width / element.offsetWidth, height / element.offsetHeight))
  const tall = element.offsetHeight * scale
  // The picture and its sentence stand together in the middle of the room above the controls.
  const from = top + Math.max(0, (height - tall) / 2)
  element.style.transform = `translate(${(window.innerWidth - element.offsetWidth * scale) / 2}px, ${from}px) scale(${scale})`
  words.element.style.top = `${from + tall}px`
  controls.start.style.top = `${from + tall * 0.9}px`
}

function refit() {
  fit()
  stage.measure()
  show(now)
}

async function start() {
  const main = document.querySelector('main')
  const video = await fetch('video.json', { cache: 'no-cache' }).then((response) => response.json())
  const wrong = faults(video)
  if (wrong.length) console.error(wrong.join('\n'))
  if (!list(video.steps).length) throw new Error(wrong[0])
  await document.fonts.ready
  stage = createStage(main)
  words = createWords()
  const playback = {
    get playing() { return playing },
    get now() { return now },
    get duration() { return duration() },
    get steps() { return steps() },
    get index() { return current() },
    get part() { return pick?.part ?? null },
    toggle: () => (playing ? pause() : play()),
    play, hold, seek, next, back, address
  }
  controls = createControls(playback)
  // The comment script comments on the part that is picked.
  pick = createPick(playback, controls, () => {
    say('part', { ms: pick.part?.at, until: pick.part?.until })
    controls.draw()
  })
  stage.element.after(controls.start, words.element, controls.element)
  pressable(stage.element)
  load(video)
  fit()
  stage.measure()

  // A reload comes back to the step it left; any other visit starts where the link says.
  const kept = takePlace()
  wasEditing = Boolean(kept?.editing)
  if (kept) {
    controls.changed(kept.changed)
    show(Math.min(kept.ms, duration()))
  } else {
    const part = linked()
    if (part.until) controls.cover(part)
    follow(part)
  }
  window.addEventListener('hashchange', () => follow(linked()))
  window.addEventListener('pagehide', keepPlace)
  window.addEventListener('resize', refit)
  document.addEventListener('fullscreenchange', refit)
  new ResizeObserver(refit).observe(controls.element)
  document.body.classList.add('is-ready')

  // The comment script asks for a moment and to stay there, and says which moments and stretches the comments are about.
  window.addEventListener('message', (event) => {
    const message = event.data
    if (event.source !== window || event.origin !== location.origin || message?.cool !== 'video') return
    if (message.type === 'go' && typeof message.ms === 'number') go(message)
    else if (message.type === 'comments' && Array.isArray(message.moments)) controls.mark(message)
  })
  // For tools/, which look at the video and film it: show a moment, and say what is wrong.
  window.__video = {
    duration: duration(), seek,
    steps: steps().map(({ step, at, until }, index) => ({ say: step.say, at, until, settled: settled(index) })),
    problems: () => [...faults(video), ...stage.problems()]
  }
}

// A page that loads again, after the agent changed the video or the person did, opens where it was: the same step, by
// its sentence when steps were moved. The steps that are new to it light up on the timeline.
function keepPlace() {
  const index = current()
  try {
    sessionStorage.setItem(KEPT, JSON.stringify({ path: location.pathname, index, into: now - steps()[index].at, rests: now >= settled(index), editing: document.body.classList.contains('is-editing'), steps: steps().map(({ step }) => JSON.stringify(step)) }))
  } catch {}
}

function takePlace() {
  let kept
  try {
    kept = JSON.parse(sessionStorage.getItem(KEPT))
    sessionStorage.removeItem(KEPT)
  } catch {}
  if (!kept || kept.path !== location.pathname || performance.getEntriesByType('navigation')[0]?.type !== 'reload') return null
  const known = steps().map(({ step }) => JSON.stringify(step))
  const same = known.indexOf(kept.steps[kept.index])
  const index = Math.min(same === -1 ? kept.index : same, known.length - 1)
  const { at, until } = steps()[index]
  return { editing: kept.editing, ms: kept.rests ? until - 1 : Math.min(at + kept.into, until - 1), changed: known.flatMap((step, at) => (kept.steps.includes(step) ? [] : [at])) }
}

// A page with no video to play says so, with the one thing that may help.
function broken(error) {
  const again = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Try again' })
  again.addEventListener('click', () => location.reload())
  const note = Object.assign(document.createElement('div'), { className: 'broken', textContent: "This video can't be opened." })
  note.append(again)
  document.body.replaceChildren(note)
  document.body.classList.add('is-ready')
  throw error
}

export const player = {
  ready: start().catch(broken),
  get stage() { return stage },
  get words() { return words },
  get controls() { return controls },
  get now() { return now },
  get index() { return current() },
  get wasEditing() { return wasEditing },
  // load shows a changed video at the end of a step, where all of it is there.
  load(video, index) {
    pause()
    load(video)
    show(settled(Math.min(index, video.steps.length - 1)))
  },
  seek, settled,
  // whenResting does something that would stop the video once it rests.
  whenResting(then) {
    if (playing) rested = then
    else then()
  }
}
