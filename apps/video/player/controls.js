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
export const button = (label, name, press) => {
  const element = make('button', { type: 'button', title: label, innerHTML: icon(name) })
  element.setAttribute('aria-label', label)
  element.addEventListener('click', press)
  return element
}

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
  // it takes.
  const start = make('button', { type: 'button', className: 'start' })
  start.addEventListener('click', () => video.play())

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
    start.innerHTML = `${icon('play')}<span>Play</span> ${clock(video.duration)}`
    mark()
  }

  let shown = ''
  function draw() {
    const { now, playing, duration, steps, index } = video
    const ended = !playing && duration > 0 && now >= duration
    const state = playing ? 'pause' : ended ? 'replay' : 'play'
    if (shown !== state) {
      shown = state
      document.body.classList.toggle('is-playing', playing)
      playButton.innerHTML = icon(state)
      playButton.title = { pause: 'Pause', replay: 'Play again', play: 'Play' }[state]
      playButton.setAttribute('aria-label', playButton.title)
      wake()
    }
    time.innerHTML = `${clock(now)}<span> / ${clock(duration)}</span>`
    steps.forEach(({ at, until }, order) => {
      const part = parts.children[order]
      part.classList.toggle('is-on', order === index)
      part.style.setProperty('--done', String(Math.min(1, Math.max(0, (now - at) / (until - at)))))
    })
    head.style.left = `${place(now)}%`
    timeline.setAttribute('aria-valuenow', String(Math.round(now / 1000)))
    timeline.setAttribute('aria-valuetext', `${clock(now)}. ${steps[index]?.step.say ?? ''}`)
    if (playing || now > 0) start.classList.add('is-gone')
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

  // Scrubbing: the picture follows the pointer; a video that was playing plays on when it lets go.
  let resume = false
  timeline.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.defaultPrevented) return
    resume = video.playing
    timeline.setPointerCapture(event.pointerId)
    video.seek(momentAt(event.clientX))
  })
  timeline.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse' && !document.body.classList.contains('is-editing')) point(event.clientX)
    if (timeline.hasPointerCapture(event.pointerId) && !event.defaultPrevented) video.seek(momentAt(event.clientX))
  })
  timeline.addEventListener('pointerup', (event) => {
    if (!timeline.hasPointerCapture(event.pointerId)) return
    timeline.releasePointerCapture(event.pointerId)
    if (resume) video.play()
    resume = false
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

  async function copyLink() {
    const seconds = Math.round(video.now / 100) / 10
    const url = location.origin + location.pathname + (seconds > 0 && video.now < video.duration ? `#t=${seconds}` : '')
    try {
      await navigator.clipboard.writeText(url)
    } catch {
      return
    }
    linkButton.innerHTML = icon('done')
    linkButton.title = 'Copied'
    linkButton.setAttribute('aria-label', 'Copied')
    setTimeout(() => {
      linkButton.innerHTML = icon('link')
      linkButton.title = 'Copy link'
      linkButton.setAttribute('aria-label', 'Copy link')
    }, 1600)
  }

  function fullScreen() {
    const asked = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
    asked.catch(() => {})
  }
  document.addEventListener('fullscreenchange', () => {
    const full = Boolean(document.fullscreenElement)
    screenButton.innerHTML = icon(full ? 'leave' : 'enter')
    screenButton.title = full ? 'Exit full screen' : 'Full screen'
    screenButton.setAttribute('aria-label', screenButton.title)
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
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]:focus')) return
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

  return { element, start, timeline, track, parts, right, time, load, draw, point, mark, changed }
}
