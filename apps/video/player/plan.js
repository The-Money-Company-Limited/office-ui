// video.json read into moments: when each step starts and ends, when its sentence is said, when the camera moves and
// when the pen draws. Nobody writes a time. A step lasts as long as it takes to read its sentence and to see what it
// does, so a step can be moved, changed or taken out and every other one still fits.
//
// This is the one place that knows video.json. It touches no page: the times something on the page needs are given to it.

export const FIELDS = ['say', 'show', 'look', 'marks', 'seconds']

export const SCENE_MS = 420 // one scene gives way to the next
export const REVEAL_MS = 520 // something appears
export const STAGGER_MS = 90 // between things that appear together
export const CAMERA_MS = 900
const READ = { base: 1100, letter: 66 } // about fifteen letters a second, and a moment to look up at the picture
const REST_MS = 600 // after the last thing moved, before the next step
const SHORTEST_MS = 1800
const END_MS = 900 // the last step stays a little longer
const WORD_MS = 70 // a sentence arrives a word at a time...
const SAYING_MS = 1300 // ...and is all there by then

export const list = (value) => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value])

// How long the pen takes over a drawing: it flies in, draws each mark (a shape in about a second, words at about a letter
// every 160 ms, a picture shape by shape), and leaves. The comment script holds the exact paces.
export function penMs(marks) {
  const drawing = marks.reduce((sum, mark) => sum + (mark.write ? 400 + 160 * mark.write.length : mark.svg ? 220 * (mark.svg.match(/<[a-z]/g) || []).length : 900), 0)
  return 950 + Math.min(drawing, 9000) + 900
}

const readMs = (say) => (say ? READ.base + READ.letter * say.length : 0)

// plan answers the steps with their moments, in milliseconds, and how long each lasts by itself (`length`). `page` says what only the page knows of a step: whether
// it changes the scene (`scene`), moves the camera (`camera`), makes something appear (`shows`, how many) and how long
// the page's own animations in it run (`motion`).
export function plan(video, page = () => ({})) {
  let at = 0
  const steps = list(video.steps).map((step, index) => {
    const { scene = false, camera = false, shows = 0, motion = 0 } = page(step, index)
    const marks = list(step.marks)
    const settled = scene ? SCENE_MS : 0
    const shown = shows ? settled + REVEAL_MS + STAGGER_MS * (shows - 1) : settled
    const close = camera ? settled + CAMERA_MS : settled
    const pen = marks.length ? { at: at + Math.max(shown, close) + 150, length: penMs(marks) } : null
    const own = Math.max(readMs(step.say), pen ? pen.at - at + pen.length + 300 : 0, motion ? settled + motion + REST_MS : 0, Math.max(shown, close) + REST_MS, SHORTEST_MS)
    const length = Math.round(step.seconds > 0 ? step.seconds * 1000 : own)
    const timing = { index, step, at, until: at + length, length, appears: at + (scene ? SCENE_MS / 2 : 0), camera: at + (scene ? SCENE_MS : 0), pen }
    at += length
    return timing
  })
  if (steps.length) steps.at(-1).until += END_MS
  return { steps, duration: steps.at(-1)?.until ?? 0 }
}

// said is how far a sentence of some words has come: for each word, 0 (not there yet) to 1. The first step is the
// video's cover, so its sentence is there from the start.
export function said({ index, appears }, words, ms) {
  if (index === 0) return () => 1
  const pace = Math.min(WORD_MS, SAYING_MS / words)
  return (word) => Math.min(1, Math.max(0, (ms - appears - word * pace) / 260))
}

// faults is what is wrong with video.json itself, each as a sentence that says what to do.
export function faults(video) {
  if (!Array.isArray(video.steps) || !video.steps.length) return ['video.json has no steps. Give it "steps": [{ "say": "…" }].']
  return video.steps.flatMap((step, index) => {
    const name = `Step ${index + 1}`
    if (typeof step !== 'object' || step === null) return [`${name} is ${JSON.stringify(step)}. Write it as { "say": "…" }.`]
    const unknown = Object.keys(step).filter((field) => !FIELDS.includes(field))
    return [
      ...unknown.map((field) => `${name} has "${field}", which a step does not take. It takes ${FIELDS.join(', ')} (template.md).`),
      ...(step.say && step.say.length > 140 ? [`${name} says ${step.say.length} letters. Say it in 140 or make it two steps.`] : []),
      ...(step.seconds !== undefined && !(typeof step.seconds === 'number' && step.seconds > 0) ? [`${name} has "seconds": ${JSON.stringify(step.seconds)}. Give a number over 0, or leave it out.`] : []),
      ...list(step.marks).filter((mark) => !mark.el).map(() => `${name} has a mark without "el", the element it is drawn on.`)
    ]
  })
}
