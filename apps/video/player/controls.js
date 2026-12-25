// The controls: the timeline, a part for each step, and one line of buttons under it that leaves its middle to the
// Comment bar. While the video plays and the pointer rests, they step out of the picture.


const IDLE_MS = 2200
const ICONS = {
  play: '<path fill="currentColor" stroke="none" d="M8 5.2v13.6a.9.9 0 0 0 1.37.77l11-6.8a.9.9 0 0 0 0-1.54l-11-6.8A.9.9 0 0 0 8 5.2Z"/>',
  pause: '<g fill="currentColor" stroke="none"><rect x="6.5" y="4.5" width="4" height="15" rx="1.2"/><rect x="13.5" y="4.5" width="4" height="15" rx="1.2"/></g>',
  replay: '<path d="M4.5 12a7.5 7.5 0 1 0 2.6-5.7L4.5 8.6"/><path d="M4.5 4.2v4.4h4.4"/>',
  back: '<path d="m14.5 6-6 6 6 6"/>',
  next: '<path d="m9.5 6 6 6-6 6"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 1 0-5.7-5.7l-.9.9"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 1 0 11 18.7l.9-.9"/>',
  done: '<path d="m5.5 12.5 4.2 4.2 8.8-9.4"/>',
  enter: '<path d="M9 4.5H4.5V9M15 4.5h4.5V9M9 19.5H4.5V15M15 19.5h4.5V15"/>',
  leave: '<path d="M4.5 9H9V4.5M19.5 9H15V4.5M4.5 15H9v4.5M19.5 15H15v4.5"/>'
}
export const icon = (name) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? name}</svg>`
export const clock = (ms) => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')

export const make = (tag, props = {}, ...children) => {
  const element = Object.assign(document.createElement(tag), props)
  element.append(...children)
  return element
}
// name says what a button does now, and shows it.
const name = (element, label, sign) => {
  if (element.title === label) return
  element.title = label
  element.setAttribute('aria-label', label)
  element.innerHTML = icon(sign)
}
export const button = (label, sign, press) => {
  const element = make('button', { type: 'button' })
  name(element, label, sign)
  element.addEventListener('click', press)
  return element
}
export const isTyping = ({ target }) => target instanceof HTMLElement && Boolean(target.closest('input, textarea, select, [contenteditable]:focus'))

export function createControls(video) {
  const parts = make('div', { className: 'parts' })
  const dots = make('div', { className: 'dots' })
  const head = make('div', { className: 'head' })
  const tip = make('div', { className: 'tip', inert: true })
  const track = make('div', { className: 'track' }, parts, dots, head)
  const timeline = make('div', { id: 'timeline', tabIndex: 0 }, track, tip)
  timeline.setAttribute('role', 'slider')
  timeline.setAttribute('aria-label', 'Timeline')
  timeline.setAttribute('aria-valuemin', '0')

  const playButton = button('Play', 'play', video.toggle)
  const time = make('span', { className: 'time' })
  const linkButton = button('Copy link', 'link', copyLink)
  const screenButton = button('Full screen', 'enter', fullScreen)
  const right = make('div', { className: 'right' }, linkButton, screenButton)
  const line = make('div', { className: 'line' }, button('Back', 'back', video.back), playButton, button('Next', 'next', video.next), time, right)
  const element = make('div', { className: 'controls' }, timeline, line)
  element.setAttribute('role', 'group')
  element.setAttribute('aria-label', 'Video')

  // Before the first play the picture is the video's cover: its first step, whole, and one button that says how long
  // it takes. A link to a part of the video opens on that part, and the button plays it.
  const start = make('button', { type: 'button', className: 'start' })
  start.addEventListener('click', () => video.play())
  let coverAt = 0
  function cover(part) {
    coverAt = part ? part.at : 0
    start.innerHTML = `${icon('play')}<span>Play</span> ${part ? `${clock(part.at)} – ${clock(part.until)}` : clock(video.duration)}`
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The timeline.

  const place = (ms) => (video.duration ? Math.min(1, Math.max(0, ms / video.duration)) * 100 : 0)
  const momentAt = (x) => {
    const box = timeline.getBoundingClientRect()
    return Math.min(1, Math.max(0, (x - box.left) / box.width)) * video.duration
  }

  function load() {
    while (parts.children.length > video.steps.length) parts.lastChild.remove()
    video.steps.forEach(({ at, until }, index) => {
      const part = parts.children[index] ?? parts.appendChild(make('div', { className: 'part' }, make('div', { className: 'bar' }, make('i'))))
      part.style.left = `${place(at)}%`
      part.style.width = `${place(until) - place(at)}%`
    })
    timeline.setAttribute('aria-valuemax', String(Math.round(video.duration / 1000)))
    cover(null)
    mark()
  }

  let shown = ''
  function draw() {
    const { now, playing, duration, steps, index, part } = video
    const ended = !playing && duration > 0 && now >= duration
    const state = playing ? 'pause' : ended ? 'replay' : 'play'
    if (shown !== state) {
      shown = state
      document.body.classList.toggle('is-playing', playing)
      wake()
    }
    document.body.classList.toggle('has-part', part !== null)
    name(playButton, { pause: 'Pause', replay: 'Play again', play: part ? 'Play this part' : 'Play' }[state], state)
    if (!copied) name(linkButton, part ? 'Copy link to this part' : 'Copy link', 'link')
    time.innerHTML = part ? `${clock(part.at)} – ${clock(part.until)}` : `${clock(now)}<span> / ${clock(duration)}</span>`
    steps.forEach(({ at, until }, order) => {
      const part = parts.children[order]
      part.classList.toggle('is-on', order === index)
      part.style.setProperty('--done', String(Math.min(1, Math.max(0, (now - at) / (until - at)))))
    })
    head.style.left = `${place(now)}%`
    timeline.setAttribute('aria-valuenow', String(Math.round(now / 1000)))
    timeline.setAttribute('aria-valuetext', `${clock(now)}. ${steps[index]?.step.say ?? ''}`)
    if (playing || now !== coverAt) {
      start.classList.add('is-gone')
      start.inert = true
    }
  }

  // Under the pointer: what is said there, or what the editor has to say. Nowhere (null) puts it away.
  function point(x, text) {
    if (x === null) return tip.classList.remove('is-shown')
    const ms = momentAt(x)
    if (text) tip.textContent = text
    else tip.replaceChildren(make('b', { textContent: clock(ms) }), ` ${video.steps.findLast((each) => each.at <= ms)?.step.say ?? ''}`)
    const box = timeline.getBoundingClientRect()
    const half = tip.offsetWidth / 2
    tip.style.left = `${Math.min(box.width - half, Math.max(half, x - box.left))}px`
    tip.classList.add('is-shown')
  }

  timeline.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse' && !document.body.classList.contains('is-editing')) point(event.clientX)
  })
  timeline.addEventListener('pointerleave', () => point(null))

  // A dot at each moment a comment is about, and a line along each stretch. Pressing a dot goes there, where its pin is.
  let marked = { moments: [], stretches: [] }
  function mark(comments = marked) {
    marked = comments
    const lines = (comments.stretches || []).map(({ at, until }) => {
      const stretch = make('i')
      stretch.style.left = `${place(at)}%`
      stretch.style.width = `${place(until) - place(at)}%`
      return stretch
    })
    const buttons = comments.moments.map((ms) => {
      const dot = make('button', { type: 'button' })
      dot.style.left = `${place(ms)}%`
      dot.setAttribute('aria-label', `Comment at ${clock(ms)}`)
      dot.addEventListener('pointerdown', (event) => event.stopPropagation())
      dot.addEventListener('click', () => video.seek(ms))
      return dot
    })
    dots.replaceChildren(...lines, ...buttons)
  }

  // changed lights up the parts that are not as this person last saw them.
  function changed(indexes) {
    for (const index of indexes) {
      const part = parts.children[index]
      part.classList.add('is-new')
      part.addEventListener('animationend', () => part.classList.remove('is-new'), { once: true })
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The line.

  let copied = 0
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(video.address())
    } catch {
      return
    }
    name(linkButton, 'Copied', 'done')
    clearTimeout(copied)
    copied = setTimeout(() => {
      copied = 0
      draw()
    }, 1600)
  }

  function fullScreen() {
    const asked = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
    asked.catch(() => {})
  }
  document.addEventListener('fullscreenchange', () => {
    const full = Boolean(document.fullscreenElement)
    name(screenButton, full ? 'Exit full screen' : 'Full screen', full ? 'leave' : 'enter')
  })
  if (!document.fullscreenEnabled) screenButton.hidden = true

  let idle = 0
  function wake() {
    document.body.classList.remove('is-resting')
    clearTimeout(idle)
    if (video.playing && !element.matches(':hover, :focus-within')) idle = setTimeout(() => document.body.classList.add('is-resting'), IDLE_MS)
  }
  for (const type of ['pointermove', 'pointerdown', 'keydown']) document.addEventListener(type, wake, { passive: true })
  element.addEventListener('pointerleave', wake)

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || isTyping(event)) return
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
    if (key === ' ' || key === 'k') {
      // Space on a focused button presses it; anywhere else it plays and pauses.
      if (key === ' ' && event.target instanceof HTMLButtonElement) return
      video.toggle()
    } else if (key === 'ArrowRight' || key === 'l') video.next()
    else if (key === 'ArrowLeft' || key === 'j') video.back()
    else if (key === 'Home') video.seek(0)
    else if (key === 'End') video.seek(video.duration)
    else if (key === 'f') fullScreen()
    else return
    event.preventDefault()
  })

  return { element, start, timeline, track, parts, right, time, place, momentAt, load, cover, draw, point, mark, changed }
}
