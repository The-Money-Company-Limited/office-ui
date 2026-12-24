// A part of the video, of any length, picked on the timeline the way words are picked in a text: press to go to a
// moment, drag to pick from there to here, pull an end to change it, press elsewhere to let go of it. While a part is
// picked, the buttons that are already there are about it: Play plays it, Copy link links to it, Comment comments on it.

import { clock, isTyping, make } from './controls.js'

const LEAST_MS = 500
const STEP_MS = 500 // for Shift and an arrow
const DRAG_PX = 5
const NEAR_PX = 7
const HEAD_PX = 10

// changed is called when another part is picked, or none is any more.
export function createPick(video, controls, changed) {
  const { timeline, track, place, momentAt } = controls
  const ends = [make('i'), make('i')]
  const frame = track.appendChild(make('div', { className: 'pick', hidden: true }, ...ends))
  let part = null
  let fixed = 0 // the end that stays while the other one moves

  function set(next) {
    part = next
    frame.hidden = !part
    if (part) {
      frame.style.left = `${place(part.at)}%`
      frame.style.width = `${place(part.until) - place(part.at)}%`
    }
    changed()
  }

  // The picture follows the end that moves. At the later end that is the last moment in the part, not the first after it.
  function stretch(ms) {
    const [at, until] = ms < fixed ? [ms, fixed] : [fixed, ms]
    set(until - at < LEAST_MS ? null : { at, until })
    video.hold(ms > fixed ? ms - 1 : ms)
  }

  // An end that comes near to where a step begins goes there, so whole steps are as easy to pick as anything between.
  function endAt(x) {
    const ms = momentAt(x)
    const near = (NEAR_PX / timeline.offsetWidth) * video.duration
    return [...video.steps.map(({ at }) => at), video.duration].find((edge) => Math.abs(edge - ms) < near) ?? Math.round(ms / 100) * 100
  }

  // A press goes to its moment, and a drag picks from there. The playhead itself is dragged to look through the video,
  // which plays on, when it was playing, once it is let go.
  timeline.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.defaultPrevented) return
    const from = event.clientX
    const box = timeline.getBoundingClientRect()
    const wasPlaying = video.playing
    const end = ends.indexOf(event.target)
    const onHead = end < 0 && Math.abs(box.left + (place(video.now) / 100) * box.width - from) < HEAD_PX
    let picking = end >= 0
    if (picking) fixed = end === 0 ? part.until : part.at
    else {
      fixed = endAt(from)
      video.seek(momentAt(from))
    }
    timeline.setPointerCapture(event.pointerId)

    const move = ({ clientX: x }) => {
      if (onHead) return video.seek(momentAt(x))
      if (!picking && Math.abs(x - from) < DRAG_PX) return
      picking = true
      document.body.classList.add('is-picking')
      stretch(endAt(x))
      if (part) controls.point(x, `${clock(part.at)} – ${clock(part.until)}`)
    }
    const drop = () => {
      timeline.removeEventListener('pointermove', move)
      timeline.removeEventListener('lostpointercapture', drop)
      document.body.classList.remove('is-picking')
      if (picking) controls.point(null)
      if (wasPlaying && !part) video.play()
    }
    timeline.addEventListener('pointermove', move)
    timeline.addEventListener('lostpointercapture', drop)
  })

  // Shift and an arrow pick from the moment shown, as they do in a text.
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || isTyping(event) || document.body.classList.contains('is-editing')) return
    const by = { ArrowLeft: -STEP_MS, ArrowRight: STEP_MS }[event.key]
    if (event.key === 'Escape' && part) set(null)
    else if (event.shiftKey && by) {
      if (!part) fixed = Math.round(video.now / 100) * 100
      const moving = !part ? fixed : part.at === fixed ? part.until : part.at
      stretch(Math.min(video.duration, Math.max(0, moving + by)))
    } else return
    event.preventDefault()
  })

  return {
    get part() { return part },
    set(next) {
      fixed = next.at
      set(next)
    },
    clear() {
      if (part) set(null)
    }
  }
}
