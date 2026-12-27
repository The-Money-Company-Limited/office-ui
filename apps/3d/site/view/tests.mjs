import { showLoad, showDrop } from './results.mjs'
import { releasePose } from '../analysis/drop.mjs'
import { segments } from './segments.mjs'
import { fill } from './dimensions.mjs'

const $ = id => document.getElementById(id)
const select = segments($('experiments'))
const drop = $('experiments').querySelector('[data-experiment=drop]')
const load = $('experiments').querySelector('[data-experiment=load]')
const number = n => Number(n.toPrecision(3)).toString()

export function tests({ stage, model, part }) {
  const form = $('simulation')
  const run = $('run-test')
  const info = $('test-info')
  const range = $('time')
  const play = $('play')
  const plot = $('plot')
  let piece, worker, timer, animation, kind = 'drop'

  function stop() {
    worker?.terminate()
    worker = undefined
    clearTimeout(timer)
    pause()
    run.textContent = kind === 'drop' ? 'Run drop' : 'Estimate load'
  }

  function choose(id) {
    piece = model.parts.find(p => p.id === id)
    part.value = piece.id
    const span = k => piece.bounds[k + 'max'] - piece.bounds[k + 'min']
    const [axis] = ['x', 'y', 'z'].sort((a, b) => span(b) - span(a))
    $('clamp').value = axis + '-low'
    $('pull').value = axis === 'z' ? 'x' : 'z'
  }

  function settings() {
    if (kind === 'drop') return { height: $('height').valueAsNumber, tilt: $('tilt').valueAsNumber }
    const [axis, end] = $('clamp').value.split('-')
    return {
      axis, end, direction: $('pull').value,
      force: $('force').valueAsNumber, modulus: $('modulus').valueAsNumber,
    }
  }

  function isolate() {
    return stage.study({ ...model, parts: [piece], bounds: piece.bounds })
  }

  function clear() {
    stop()
    info.textContent = ''
    $('result').hidden = true
    plot.onchange = range.oninput = play.onclick = null
  }

  function update() {
    clear()
    $('tool-caption').textContent = (kind === 'drop' ? 'Drop · ' : 'Static load · ') + piece.name
    const scene = isolate()
    if (kind === 'drop' && !form.matches(':valid')) return
    try {
      const options = settings()
      if (kind === 'load') showLoad(scene, options)
      else showDrop(scene, piece, [releasePose(piece, options)])(0)
    } catch (error) {
      info.textContent = error.message
    }
  }

  function mode(next) {
    kind = next
    const falling = kind === 'drop'
    select(falling ? drop : load)
    $('drop-fields').hidden = $('drop-fields').disabled = !falling
    $('load-fields').hidden = $('load-fields').disabled = falling
    $('playback').hidden = !falling
    $('legend').hidden = falling
    $('scope').textContent = falling
      ? 'Rigid body under gravity at 9.81 m/s². Uniform density, friction 0.5 and restitution 0.2. No air drag or rolling resistance. Playback at half speed.'
      : 'Approximate linear elasticity for a uniform solid with Poisson’s ratio 0.30 and small movements. Thin details can disappear. Excludes joints and infill. This is not a strength rating.'
    update()
  }

  function discardResult() {
    if ($('result').hidden) clear()
    else update()
  }

  function solve(event) {
    event.preventDefault()
    if (worker) {
      stop()
      info.textContent = 'Test cancelled.'
      return
    }
    discardResult()
    const options = settings()
    const current = worker = new Worker(new URL('../analysis/worker.mjs', import.meta.url), { type: 'module' })
    run.textContent = 'Cancel test'
    info.textContent = kind === 'drop' ? 'Calculating the motion…' : 'Solving the load case…'
    function fail(text) {
      if (worker !== current) return
      stop()
      info.textContent = text
    }
    timer = setTimeout(() => fail('This test took too long. Try a simpler solid.'), 20000)
    current.onerror = () => fail('The test could not start. Check your connection and try again.')
    current.onmessage = ({ data: { result, error } }) => {
      if (worker !== current) return
      if (error) return fail(error)
      stop()
      $('result').hidden = false
      if (kind === 'drop') motion(result)
      else {
        stressPlot(options, result)
        $('peak').textContent = number(result.peak)
        readings([
          ['Peak cell stress', number(result.peak) + ' MPa'],
          ['Max movement', number(result.deflection) + ' mm'],
          ['Grid cells', String(result.elements)],
          ['Largest cell edge', number(result.pitch) + ' mm'],
          ['Grid volume error', number(Math.abs(result.volumeError) * 100) + '%'],
        ])
      }
    }
    current.postMessage({ kind, settings: options, part: piece })
  }

  function stressPlot(options, result) {
    const b = piece.bounds
    const length = b[options.axis + 'max'] - b[options.axis + 'min']
    // Aim for a visible change of at most a tenth of the span.
    const scale = result.deflection > 0 ? Math.max(1, Math.floor(0.1 * length / result.deflection)) : 1
    plot.value = 'part'
    plot.options[2].textContent = 'Movement ×' + scale
    plot.onchange = () => {
      const factor = plot.value === 'part' ? undefined : plot.value === 'grid' ? 0 : scale
      $('tool-caption').textContent = (factor ? 'Movement ×' + scale : 'Static load') + ' · ' + piece.name
      showLoad(isolate(), options, result, factor)
      info.textContent = {
        part: 'The colours interpolate cell estimates over the surface. The model stays at its original shape.',
        grid: 'Each face shows the stress at the centre of its cell. Check which features the grid missed.',
        motion: 'Grid movement is magnified ×' + scale + '. The arrow marks the original load. The movement value is unscaled.',
      }[plot.value]
    }
    plot.onchange()
  }

  function readings(rows) {
    $('metrics').replaceChildren()
    for (const [name, value] of rows) {
      const dt = document.createElement('dt'), dd = document.createElement('dd')
      dt.textContent = name
      dd.textContent = value
      $('metrics').append(dt, dd)
    }
  }

  function pause() {
    cancelAnimationFrame(animation)
    animation = undefined
    play.textContent = 'Play'
  }

  function motion({ frames, fps, impactTime, impactSpeed, settled }) {
    const show = showDrop(isolate(), piece, frames)
    const last = frames.length - 1
    let shown
    range.max = last
    function seek(index) {
      if (index === shown) return
      shown = index
      show(index)
      range.value = index
      fill(range)
      const t = (index / fps).toFixed(2) + ' s'
      $('clock').textContent = t
      range.setAttribute('aria-valuetext', t)
      if (index === last) play.textContent = 'Replay'
    }
    function start() {
      if (animation !== undefined) return pause()
      play.textContent = 'Pause'
      const first = range.valueAsNumber === last ? 0 : range.valueAsNumber
      const begin = performance.now()
      function tick(time) {
        const frame = Math.min(last, first + Math.round(Math.max(0, time - begin) * fps / 2000))
        if (frame === last) pause()
        else animation = requestAnimationFrame(tick)
        seek(frame)
      }
      tick(begin)
    }
    readings([['First contact', number(impactTime) + ' s'], ['Impact speed', number(impactSpeed) + ' m/s']])
    info.textContent = settled ? 'The part came to rest in the simulation.' : 'The part was still moving at 3 seconds.'
    play.onclick = start
    range.oninput = () => { pause(); seek(range.valueAsNumber) }
    seek(0)
    if (!document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches) start()
  }

  function visibility() { if (document.hidden && animation !== undefined) pause() }
  document.addEventListener('visibilitychange', visibility)
  part.onchange = () => { choose(part.value); update() }
  drop.onclick = () => mode('drop')
  load.onclick = () => mode('load')
  // Cancel stale calculations immediately. Rebuild the preview once the edit is committed.
  form.oninput = event => {
    if (event.target.tagName !== 'SELECT') discardResult()
  }
  form.onchange = event => {
    if (kind === 'drop' || event.target.tagName === 'SELECT') update()
  }
  form.onsubmit = solve
  choose(part.value)
  mode('drop')
  return {
    close() {
      stop()
      document.removeEventListener('visibilitychange', visibility)
      form.oninput = form.onchange = form.onsubmit = plot.onchange = play.onclick = range.oninput = drop.onclick = load.onclick = null
    },
  }
}
