// The stage as it is at a moment: which scene is on, what has appeared in it, where the page's own animations are and
// where the camera looks. All of it is worked out from the moment alone, so any moment can follow any other, and a copy
// of the stage (film.js) can be held at one moment while the stage shows another.

import { CAMERA_MS, REVEAL_MS, SCENE_MS, STAGGER_MS, list, plan } from './plan.js'

export const WIDTH = 1280
export const HEIGHT = 720
const FILL = 0.74 // how much of the stage what the camera looks at takes up
const CLOSEST = 1.5
const HOME = { x: 0, y: 0, zoom: 1 }
const LATE = 1e7 // later than any animation's end

const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const easeOut = (t) => 1 - Math.pow(1 - t, 3)
const calm = window.matchMedia('(prefers-reduced-motion: reduce)')

export function find(root, selector) {
  try {
    return [...root.querySelectorAll(selector)]
  } catch {
    return []
  }
}

const scenesOf = (main) => [...main.children].filter((child) => child.matches('section'))
const sceneOf = (main, element) => scenesOf(main).find((scene) => scene.contains(element)) ?? null
const wanted = (step) => [...list(step.show), ...list(step.look), ...list(step.marks).map((mark) => mark.el)].filter(Boolean)

// cast reads the video against the page: for each step, the scene it plays in (the one that holds what it names, or the
// one before it) and what appears in it.
function cast(main, video) {
  const scenes = scenesOf(main)
  let scene = scenes[0] ?? null
  return list(video.steps).map((step) => {
    const named = wanted(step).flatMap((selector) => find(main, selector))
    const before = scene
    scene = (named.length && sceneOf(main, named[0])) || scene
    return { scene, changes: scene !== before, shows: list(step.show).flatMap((selector) => find(main, selector)).filter((element) => !scenes.includes(element)) }
  })
}

const endOf = (animation) => {
  const end = animation.effect.getComputedTiming().endTime
  return Number.isFinite(end) ? end : 0
}
const targetOf = (animation) => animation.effect.target

// contentBox is where an element's own content is: a line of code is as wide as its words, not as the panel it is in.
function contentBox(element) {
  if (!element.childNodes.length || element.closest('svg')) return element.getBoundingClientRect()
  const range = document.createRange()
  range.selectNodeContents(element)
  const box = range.getBoundingClientRect()
  return box.width && box.height ? box : element.getBoundingClientRect()
}

// createPicture holds one tree of the stage, the real one or a copy, at moments. `animations` are the page's own in it.
// `timing` is the plan, and each of its steps' `frame` is where the camera is to look.
export function createPicture(main, animations) {
  const scenes = scenesOf(main)
  let timing = { steps: [], duration: 0 }
  let actors = [] // { element, at }: hidden until then
  let moving = [] // { animation, at }: the page's own animations and the ones that make things appear
  let made = []
  for (const animation of animations) animation.pause()

  function take(video, planned) {
    timing = planned
    for (const animation of made) animation.cancel()
    for (const { element } of actors) element.style.visibility = ''
    const parts = cast(main, video)
    const appears = new Map()
    const scenesAt = new Map()
    parts.forEach(({ scene, shows }, index) => {
      const { at, appears: from } = timing.steps[index]
      if (scene && !scenesAt.has(scene)) scenesAt.set(scene, index === 0 ? 0 : at + SCENE_MS / 2)
      shows.forEach((element, order) => {
        if (!appears.has(element)) appears.set(element, { at: from + order * STAGGER_MS, index })
      })
    })
    // An animation of the page starts when what it is on appears: the nearest thing a step shows, or else its scene.
    const startOf = (element) => {
      for (let each = element; each && each !== main; each = each.parentElement) {
        if (appears.has(each)) return appears.get(each).at
        if (scenesAt.has(each)) return scenesAt.get(each)
      }
      return 0
    }
    const animated = new Set(animations.filter((animation) => !animation.effect.pseudoElement).map(targetOf))
    // What appears rises into place, unless it has an animation of its own. The first step is the video's cover: what it
    // shows is there from the start.
    made = [...appears].filter(([element, { index }]) => index > 0 && !animated.has(element)).map(([element]) => {
      const rise = calm.matches ? {} : { translate: '0 14px' }
      const animation = element.animate([{ opacity: 0, ...rise }, {}], { duration: REVEAL_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' })
      animation.pause()
      return animation
    })
    actors = [...appears].map(([element, { at, index }]) => ({ element, at: index === 0 ? 0 : at }))
    moving = [...animations, ...made].map((animation) => ({ animation, at: startOf(targetOf(animation)) }))
  }

  function stepAt(ms) {
    let index = 0
    while (index + 1 < timing.steps.length && timing.steps[index + 1].at <= ms) index++
    return index
  }

  function cameraAt(ms) {
    const index = stepAt(ms)
    const step = timing.steps[index]
    if (!step) return HOME
    const to = step.frame ?? HOME
    if (index === 0) return to
    const before = timing.steps[index - 1].frame ?? HOME
    // A new scene is seen whole first; the one before keeps its camera until it is gone.
    if (step.changes && ms < step.appears) return before
    const from = step.changes ? HOME : before
    const part = calm.matches ? 1 : easeInOut(clamp((ms - step.camera) / CAMERA_MS, 0, 1))
    return { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part, zoom: from.zoom + (to.zoom - from.zoom) * part }
  }

  function hold(ms) {
    for (const { animation, at } of moving) animation.currentTime = ms - at
    for (const { element, at } of actors) element.style.visibility = ms < at ? 'hidden' : ''
    const index = stepAt(ms)
    const step = timing.steps[index]
    if (step && scenes.length) {
      const leaving = step.changes && index > 0 ? timing.steps[index - 1].scene : null
      const half = SCENE_MS / 2
      const out = leaving === null ? 0 : 1 - clamp((ms - step.at) / half, 0, 1)
      const into = leaving === null ? 1 : easeOut(clamp((ms - step.at - half) / half, 0, 1))
      scenes.forEach((scene, order) => {
        const opacity = order === step.scene ? into : order === leaving ? out : 0
        scene.style.opacity = opacity === 1 ? '' : String(opacity)
        scene.style.visibility = opacity > 0 ? '' : 'hidden'
      })
    }
    const { x, y, zoom } = cameraAt(ms)
    main.style.transform = zoom === 1 && !x && !y ? 'none' : `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${zoom.toFixed(4)})`
  }

  return { take, hold, stepAt }
}

// createStage puts the page's <main> on a stage and answers how to load a video on it.
export function createStage(main) {
  const element = document.createElement('div')
  element.className = 'stage'
  main.replaceWith(element)
  element.append(main)
  const animations = main.getAnimations({ subtree: true }).filter((animation) => animation.effect && targetOf(animation))
  const picture = createPicture(main, animations)

  // framed is where the camera must be to look at some elements: in the middle of the stage and as large as fits, but
  // never past the stage's edges. They are measured where they end up, with everything on the page done.
  function framed(elements) {
    const home = element.getBoundingClientRect()
    const scale = home.width / WIDTH
    const boxes = elements.map(contentBox).filter((box) => box.width && box.height)
    if (!boxes.length) return HOME
    const left = (Math.min(...boxes.map((box) => box.left)) - home.left) / scale
    const top = (Math.min(...boxes.map((box) => box.top)) - home.top) / scale
    const width = (Math.max(...boxes.map((box) => box.right)) - home.left) / scale - left
    const height = (Math.max(...boxes.map((box) => box.bottom)) - home.top) / scale - top
    const zoom = clamp(Math.min((WIDTH * FILL) / width, (HEIGHT * FILL) / height), 1, CLOSEST)
    return {
      x: clamp(WIDTH / 2 - (left + width / 2) * zoom, WIDTH - WIDTH * zoom, 0),
      y: clamp(HEIGHT / 2 - (top + height / 2) * zoom, HEIGHT - HEIGHT * zoom, 0),
      zoom
    }
  }

  let video = { steps: [] }
  let timing = { steps: [], duration: 0 }

  function load(next) {
    video = next
    const parts = cast(main, video)
    const looks = parts.map((_, index) => list(video.steps[index].look).flatMap((selector) => find(main, selector)))
    const same = (one, other) => one.length === other.length && one.every((each, index) => each === other[index])
    // The step an animation of the page starts in: the first that shows what it is on, or its scene.
    const first = new Map()
    parts.forEach(({ scene, shows }, index) => {
      for (const each of [...shows, scene]) if (each && !first.has(each)) first.set(each, index)
    })
    const beginsIn = (target) => {
      for (let each = target; each && each !== main; each = each.parentElement) if (first.has(each)) return first.get(each)
      return 0
    }
    timing = plan(video, (step, index) => {
      const { changes, shows } = parts[index]
      const motion = Math.max(0, ...animations.filter((animation) => beginsIn(targetOf(animation)) === index).map(endOf))
      return {
        scene: changes && index > 0,
        camera: looks[index].length > 0 ? changes || index === 0 || !same(looks[index], looks[index - 1]) : index > 0 && !changes && looks[index - 1].length > 0,
        shows: index === 0 ? 0 : shows.length,
        motion
      }
    })
    const scenes = scenesOf(main)
    timing.steps.forEach((each, index) => Object.assign(each, { scene: scenes.indexOf(parts[index].scene), changes: parts[index].changes && index > 0 }))
    picture.take(video, timing)
    measure(looks)
  }

  function measure(looks = list(video.steps).map((step) => list(step.look).flatMap((selector) => find(main, selector)))) {
    picture.hold(LATE)
    main.style.transform = 'none'
    timing.steps.forEach((each, index) => {
      each.frame = looks[index].length ? framed(looks[index]) : null
    })
  }

  // problems is what is wrong between video.json and the page, each as a sentence that says what to do.
  function problems() {
    const found = []
    const scenes = scenesOf(main)
    const shownIn = new Map()
    timing.steps.forEach(({ step, index }) => {
      for (const each of list(step.show).flatMap((selector) => find(main, selector))) if (!shownIn.has(each)) shownIn.set(each, index)
    })
    timing.steps.forEach(({ step, index, scene, at, until, pen }) => {
      const name = `Step ${index + 1}`
      for (const selector of [...list(step.show), ...list(step.look)]) {
        if (!find(main, selector).length) found.push(`${name}: nothing on the page matches "${selector}".`)
      }
      for (const selector of list(step.marks).map((mark) => mark.el).filter(Boolean)) {
        const matches = find(main, selector)
        if (matches.length !== 1) {
          found.push(`${name} draws on "${selector}", which matches ${matches.length || 'no'} elements. It must match exactly one.`)
          continue
        }
        if (scenes.length && sceneOf(main, matches[0]) !== scenes[scene]) found.push(`${name} draws on "${selector}", which is in another scene than the rest of the step.`)
        for (let each = matches[0]; each && each !== main; each = each.parentElement) {
          if (shownIn.get(each) > index) found.push(`${name} draws on "${selector}", which only appears in step ${shownIn.get(each) + 1}.`)
        }
      }
      if (pen && pen.at + pen.length - 900 > until) found.push(`${name} is ${((until - at) / 1000).toFixed(1)} s long, too short for its drawing. Leave "seconds" out.`)
    })
    picture.hold(LATE)
    main.style.transform = 'none'
    const home = element.getBoundingClientRect()
    const scale = home.width / WIDTH
    const rooms = scenes.length ? scenes : [main]
    rooms.forEach((room) => {
      const name = scenes.length ? `Scene ${room.id ? '#' + room.id : scenes.indexOf(room) + 1}` : 'The page'
      if (scenes.length && !timing.steps.some((each) => scenes[each.scene] === room)) found.push(`${name} is never on: no step names anything in it.`)
      let past = 0
      const small = new Set()
      for (const each of room.querySelectorAll('*')) {
        const box = each.getBoundingClientRect()
        if (!box.width || !box.height) continue
        past = Math.max(past, (box.right - home.right) / scale, (box.bottom - home.bottom) / scale, (home.left - box.left) / scale, (home.top - box.top) / scale)
        const words = [...each.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())
        if (words && !each.closest('svg') && parseFloat(getComputedStyle(each).fontSize) < 18) small.add(each.textContent.trim().slice(0, 24))
      }
      if (past > 2) found.push(`${name} runs ${Math.round(past)} px past the picture's edge (it is ${WIDTH} by ${HEIGHT}).`)
      if (small.size) found.push(`${name} has text under 18 px, too small in a video: ${[...small].slice(0, 3).map((text) => `"${text}"`).join(', ')}.`)
    })
    return found
  }

  return { element, main, animations, load, measure, problems, hold: picture.hold, stepAt: picture.stepAt, get timing() { return timing }, get video() { return video } }
}
