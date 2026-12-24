// The video player: a page that plays. Everything on the stage is a function of one clock, so the page plays, pauses,
// scrubs, and shows the same picture for the same moment every time.
//
// It owns three things: the clock, the camera, and the page's own animations (CSS animations and Web Animations on
// the stage, held paused and set to the clock). The drawings in video.json are not drawn here. They are handed to the
// Cool Computers comment script, which draws them with the same pen and handwriting as a comment's drawing, as of the
// moment this page says it shows. That script also asks this page to go to a moment: when someone opens a comment left
// at one, or begins to comment and the page should hold still.
//
// `player`, at the end, is what the page's other files work with: film.js draws its frames, editor.js edits it.
//
// No build step: edit this file and publish.

const CAMERA_MS = 1200 // a camera move eases over this long
const GAP_MS = 700 // between one step and the next, when a step gives no time of its own
const TAIL_MS = 1500 // the video runs on this long after its last step
const IDLE_MS = 2200 // while playing, the controls fade after the pointer rests this long
const SKIP_MS = 5000
const FRAME_MS = 1000 / 30

// How long the pen takes over a drawing, near enough to space steps that give no time: it flies in, draws each mark
// (a shape in about a second, words at about a letter every 160 ms), rests, and leaves. The comment script holds the
// exact paces; a step that must start at an exact moment says `at`.
function drawingMs(marks) {
  const drawing = marks.reduce((sum, mark) => sum + (mark.write ? 400 + 160 * mark.write.length : 900), 0)
  return 950 + Math.min(drawing, 9000) + 900
}

const stage = document.querySelector('.stage')
const camera = document.querySelector('.camera')
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const clock = (ms) => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')

// ---------------------------------------------------------------------------------------------------------------
// The video: video.json read into drawings (for the comment script), camera shots, a duration, and when each step's
// camera move and drawing happen.

function plan(video) {
  const drawings = []
  const shots = [{ at: 0, el: null, zoom: 1 }]
  const steps = []
  let next = 0 // when the next step starts, if it gives no time of its own
  let end = 0
  for (const step of video.steps || []) {
    const at = typeof step.at === 'number' ? step.at * 1000 : next
    const timing = { at, length: 0 }
    let length = 0
    if (step.camera) {
      timing.camera = { at, length: CAMERA_MS }
      shots.push({ at, el: step.camera.el || null, zoom: step.camera.zoom || 1 })
      length = Math.max(length, CAMERA_MS)
    }
    if (step.clear) {
      // Wipe the board: every drawing still on it goes.
      for (const drawing of drawings) if (drawing.until === undefined && drawing.at < at) drawing.until = at
      length = Math.max(length, 400)
    }
    if (step.marks && step.marks.length) {
      // A drawing waits for a camera move in the same step to land.
      const start = at + (step.camera ? CAMERA_MS : 0)
      drawings.push({ at: Math.round(start), by: video.by, marks: step.marks })
      timing.marks = { at: start, length: drawingMs(step.marks), drawing: drawings.at(-1) }
      length = Math.max(length, start - at + timing.marks.length)
    }
    if (typeof step.wait === 'number') length = Math.max(length, step.wait * 1000)
    next = at + length + GAP_MS
    end = Math.max(end, at + length)
    timing.length = length
    steps.push(timing)
  }
  return { drawings, shots, steps, end }
}

// unmatched lists the `el` selectors of video.json that do not match exactly one element of the page: a mark on one
// is not drawn, and a camera shot on one stays out.
function unmatched(video) {
  const selectors = (video.steps || []).flatMap((step) => [step.camera && step.camera.el, ...(step.marks || []).map((mark) => mark.el)])
  return [...new Set(selectors.filter(Boolean))].filter((selector) => {
    try {
      return document.querySelectorAll(selector).length !== 1
    } catch {
      return true
    }
  })
}

// ---------------------------------------------------------------------------------------------------------------
// The picture as of a moment.

let video = {}
let planned = { drawings: [], shots: [], steps: [], end: 0 }
let duration = 0
let animations = []
let now = 0

// The stage is drawn at its own size (1280 by 720) and scaled to fit the window above the controls, which never cover
// it. Watched in full screen, and when there are no controls (an export films the picture alone), it fills the window.
function fit() {
  const bar = document.querySelector('.controls')
  const { classList } = document.body
  const bare = (Boolean(document.fullscreenElement) && !classList.contains('is-editing')) || !bar.offsetHeight
  classList.toggle('is-bare', bare)
  const side = bare || window.innerWidth < 760 ? 0 : 24
  const top = bare ? 0 : 16
  const width = window.innerWidth - side * 2
  const height = window.innerHeight - top - (bare ? 0 : bar.offsetHeight)
  const scale = Math.max(0.05, Math.min(width / stage.offsetWidth, height / stage.offsetHeight))
  stage.style.transform = `translate(-50%, -50%) translateY(${top + height / 2 - window.innerHeight / 2}px) scale(${scale})`
}

// load takes the video as video.json holds it: at the start, and again whenever it is edited.
function load(next) {
  video = next
  planned = plan(video)
  const animated = animations.reduce((end, animation) => Math.max(end, animation.effect.getComputedTiming().endTime || 0), 0)
  duration = typeof video.duration === 'number' ? video.duration * 1000 : Math.max(planned.end + TAIL_MS, animated)
  frame()
  window.postMessage({ cool: 'video', type: 'ink', drawings: planned.drawings }, location.origin)
  // Where the comment script lets people choose the part of the video they comment on.
  window.postMessage({ cool: 'video', type: 'timeline', el: '#timeline', ms: Math.round(duration) }, location.origin)
  controls.mark()
}

// frame works out where each shot puts the camera: its element's centre in the middle of the stage, zoomed, resting
// against the stage's edges rather than past them. Elements are measured once, with the camera at rest and the page's
// animations at their end, so a shot never chases something moving.
function frame() {
  camera.style.transform = 'none'
  for (const animation of animations) animation.currentTime = duration
  const width = stage.offsetWidth
  const height = stage.offsetHeight
  const stageBox = stage.getBoundingClientRect()
  const scale = stageBox.width / width
  for (const shot of planned.shots) {
    const element = shot.el && stage.querySelector(shot.el)
    if (!element || shot.zoom === 1) {
      shot.frame = { x: 0, y: 0, zoom: element ? shot.zoom : 1 }
      continue
    }
    const box = element.getBoundingClientRect()
    const centreX = (box.left - stageBox.left + box.width / 2) / scale
    const centreY = (box.top - stageBox.top + box.height / 2) / scale
    shot.frame = {
      x: clamp(width / 2 - centreX * shot.zoom, width - width * shot.zoom, 0),
      y: clamp(height / 2 - centreY * shot.zoom, height - height * shot.zoom, 0),
      zoom: shot.zoom
    }
  }
}

function cameraAt(ms) {
  const { shots } = planned
  let index = 0
  while (index + 1 < shots.length && shots[index + 1].at <= ms) index++
  const to = shots[index].frame
  if (index === 0) return to
  const from = shots[index - 1].frame
  const part = easeInOut(clamp((ms - shots[index].at) / CAMERA_MS, 0, 1))
  return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part, zoom: from.zoom + (to.zoom - from.zoom) * part }
}

function cameraTransform(ms) {
  const { x, y, zoom } = cameraAt(ms)
  return `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${zoom.toFixed(4)})`
}

// show puts everything where it is at a moment. It keeps nothing from the frame before, so any moment can follow any
// other.
function show(ms) {
  now = clamp(ms, 0, duration)
  for (const animation of animations) animation.currentTime = now
  camera.style.transform = cameraTransform(now)
  // The comment script draws the video's drawings as of this moment.
  window.postMessage({ cool: 'video', type: 'now', ms: Math.round(now) }, location.origin)
  controls.draw()
  for (const watcher of watchers) watcher()
}

// Told after every moment shown, and whenever the video is loaded.
const watchers = new Set()

// ---------------------------------------------------------------------------------------------------------------
// The clock.

let playing = false
let last = 0

function tick(stamp) {
  if (!playing) return
  const next = now + (stamp - last)
  last = stamp
  if (next >= duration) {
    show(duration)
    pause()
    return
  }
  show(next)
  requestAnimationFrame(tick)
}

function play() {
  // Until video.json is read there is nothing to play.
  if (playing || !duration) return
  if (now >= duration) show(0)
  playing = true
  last = performance.now()
  requestAnimationFrame(tick)
  controls.draw()
  controls.wake()
}

function pause() {
  if (!playing) return
  playing = false
  controls.draw()
  controls.wake()
}

const toggle = () => (playing ? pause() : play())
const seek = (ms) => show(ms)

// The comment script asks for a moment (hold it there), and says which moments the page's comments start at, and which
// stretches of the video they are about.
window.addEventListener('message', (event) => {
  const message = event.data
  if (event.source !== window || event.origin !== location.origin || !message || message.cool !== 'video') return
  if (message.type === 'go' && typeof message.ms === 'number') {
    pause()
    show(message.ms)
  } else if (message.type === 'comments' && Array.isArray(message.moments)) {
    controls.mark(message)
  }
})

// ---------------------------------------------------------------------------------------------------------------
// The controls: the rail, and one line under it that leaves its middle to the Comment bar. They fade while the video
// plays and the pointer rests.

const ICONS = {
  play: '<path fill="currentColor" stroke="none" d="M8 5.2v13.6a.9.9 0 0 0 1.37.77l11-6.8a.9.9 0 0 0 0-1.54l-11-6.8A.9.9 0 0 0 8 5.2Z"/>',
  pause: '<g fill="currentColor" stroke="none"><rect x="6.5" y="4.5" width="4" height="15" rx="1.2"/><rect x="13.5" y="4.5" width="4" height="15" rx="1.2"/></g>',
  replay: '<path d="M4.5 12a7.5 7.5 0 1 0 2.6-5.7L4.5 8.6"/><path d="M4.5 4.2v4.4h4.4"/>',
  enter: '<path d="M9 4.5H4.5V9M15 4.5h4.5V9M9 19.5H4.5V15M15 19.5h4.5V15"/>',
  leave: '<path d="M4.5 9H9V4.5M19.5 9H15V4.5M4.5 15H9v4.5M19.5 15H15v4.5"/>'
}
const icon = (name) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`

const controls = (() => {
  const bar = document.querySelector('.controls')
  const playButton = bar.querySelector('[data-play]')
  const time = bar.querySelector('[data-time]')
  const rail = bar.querySelector('[data-rail]')
  const fill = bar.querySelector('[data-fill]')
  const thumb = bar.querySelector('[data-thumb]')
  const screenButton = bar.querySelector('[data-screen]')
  const start = document.querySelector('.start')
  let idle = 0
  let started = false

  const asleep = () => document.body.classList.add('is-resting')
  function wake() {
    document.body.classList.remove('is-resting')
    clearTimeout(idle)
    if (playing && !bar.matches(':hover, :focus-within')) idle = setTimeout(asleep, IDLE_MS)
  }

  function draw() {
    const ended = !playing && duration > 0 && now >= duration
    playButton.innerHTML = icon(playing ? 'pause' : ended ? 'replay' : 'play')
    playButton.setAttribute('aria-label', playing ? 'Pause' : ended ? 'Play again' : 'Play')
    time.innerHTML = `${clock(now)}<span> / ${clock(duration)}</span>`
    const part = duration ? (now / duration) * 100 : 0
    fill.style.width = part + '%'
    thumb.style.left = part + '%'
    rail.setAttribute('aria-valuenow', String(Math.round(now / 1000)))
    rail.setAttribute('aria-valuetext', clock(now))
    // The large play button is for the first frame only: playing or moving through the video puts it away.
    if ((playing || now > 0) && !started) {
      started = true
      start.classList.add('is-gone')
    }
  }

  function drawScreen() {
    const full = Boolean(document.fullscreenElement)
    screenButton.innerHTML = icon(full ? 'leave' : 'enter')
    screenButton.setAttribute('aria-label', full ? 'Exit full screen' : 'Full screen')
  }
  const fullScreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})

  playButton.addEventListener('click', toggle)
  start.addEventListener('click', play)
  screenButton.addEventListener('click', fullScreen)
  document.addEventListener('fullscreenchange', drawScreen)
  if (!document.fullscreenEnabled) screenButton.hidden = true
  drawScreen()

  // Scrubbing: the picture follows the pointer; a video that was playing plays on when it lets go.
  let resume = false
  const scrub = (event) => {
    const box = rail.getBoundingClientRect()
    seek(((event.clientX - box.left) / box.width) * duration)
  }
  rail.addEventListener('pointerdown', (event) => {
    resume = playing
    pause()
    rail.setPointerCapture(event.pointerId)
    scrub(event)
  })
  rail.addEventListener('pointermove', (event) => rail.hasPointerCapture(event.pointerId) && scrub(event))
  rail.addEventListener('pointerup', (event) => {
    if (!rail.hasPointerCapture(event.pointerId)) return
    rail.releasePointerCapture(event.pointerId)
    if (resume) play()
  })
  rail.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') event.stopPropagation()
    if (event.key === 'ArrowLeft') seek(now - SKIP_MS)
    if (event.key === 'ArrowRight') seek(now + SKIP_MS)
  })

  for (const type of ['pointermove', 'pointerdown', 'keydown']) document.addEventListener(type, wake, { passive: true })
  bar.addEventListener('pointerleave', wake)

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]')) return
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
    if (key === ' ' || key === 'k') {
      // Space on a focused button presses it; anywhere else it plays and pauses.
      if (key === ' ' && event.target instanceof HTMLButtonElement) return
      event.preventDefault()
      toggle()
    } else if (key === 'ArrowLeft' || key === 'j') {
      pause()
      seek(now - (event.shiftKey ? FRAME_MS : SKIP_MS))
    } else if (key === 'ArrowRight' || key === 'l') {
      pause()
      seek(now + (event.shiftKey ? FRAME_MS : SKIP_MS))
    } else if (key === 'Home') {
      seek(0)
    } else if (key === 'End') {
      seek(duration)
    } else if (key === 'f') {
      fullScreen()
    }
  })

  // On the timeline, a dot at each moment a comment starts at, and a line along each stretch one is about. Pressing a dot
  // goes there, where the comment's pin shows.
  const dots = bar.querySelector('[data-dots]')
  let marked = { moments: [] }
  function mark(comments = marked) {
    marked = comments
    const place = (ms) => (duration ? clamp(ms / duration, 0, 1) * 100 : 0)
    const lines = (comments.stretches || []).map(({ at, until }) => {
      const line = document.createElement('i')
      line.style.left = place(at) + '%'
      line.style.width = place(until) - place(at) + '%'
      return line
    })
    const starts = comments.moments.map((ms) => {
      const dot = document.createElement('button')
      dot.type = 'button'
      dot.style.left = place(ms) + '%'
      dot.setAttribute('aria-label', 'Comment at ' + clock(ms))
      dot.addEventListener('pointerdown', (event) => event.stopPropagation())
      dot.addEventListener('click', () => {
        pause()
        seek(ms)
      })
      return dot
    })
    dots.replaceChildren(...lines, ...starts)
  }

  return { draw, wake, mark }
})()

// ---------------------------------------------------------------------------------------------------------------
// Start: read the video, hold the page's own animations, hand the drawings over, show the first moment.

async function start() {
  const file = await fetch('video.json', { cache: 'no-cache' }).then((response) => response.json())
  await document.fonts.ready
  // The page's own motion: every CSS animation and Web Animation on the stage, from now on moved only by the clock.
  animations = document.getAnimations().filter((animation) => animation.effect && stage.contains(animation.effect.target))
  for (const animation of animations) animation.pause()
  fit()
  load(file)
  // The controls open and close around the timeline: the stage follows them.
  new ResizeObserver(() => {
    fit()
    show(now)
  }).observe(document.querySelector('.controls'))
  document.addEventListener('fullscreenchange', () => {
    fit()
    show(now)
  })
  const missing = unmatched(video)
  if (missing.length) console.warn('video.json: each el must match exactly one element; these do not:', missing.join(', '))
  window.addEventListener('resize', () => {
    fit()
    frame()
    show(now)
  })
  // A link may start at a moment: #t=22.5. In the hash, not the query, so it never makes the page a different page for
  // its comments.
  const linked = () => Number(new URLSearchParams(location.hash.slice(1)).get('t'))
  const from = linked()
  show(Number.isFinite(from) && from > 0 ? from * 1000 : 0)
  // A link to another moment of the same video, followed on the page, goes there.
  window.addEventListener('hashchange', () => {
    const at = linked()
    if (Number.isFinite(at) && at >= 0) {
      pause()
      show(at * 1000)
    }
  })
  // For filming: the export seeks frame by frame and waits for this.
  window.__video = { duration, seek: show, unmatched: missing }
}

export const player = {
  ready: start(),
  get video() {
    return video
  },
  // When each step of video.json starts, and its camera move and drawing, in milliseconds.
  get steps() {
    return planned.steps
  },
  get duration() {
    return duration
  },
  get now() {
    return now
  },
  load(next) {
    load(next)
    show(now)
  },
  seek(ms) {
    pause()
    show(ms)
  },
  watch: (watcher) => watchers.add(watcher),
  // The page's own animations, and where the camera is at a moment, for a picture of one.
  get animations() {
    return animations
  },
  cameraTransform
}
