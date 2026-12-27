import * as T from '../vendor/display.mjs'

const start = new T.Vector3(1.1, -1.65, 1.04).normalize()
const presets = {
  assembled: start,
  exploded: start,
  section: new T.Vector3(0.14, -1, 0.14).normalize(),
  print: new T.Vector3(0, -0.18, 1).normalize(),
}

export function orbit(canvas, draw) {
  const camera = new T.OrthographicCamera()
  camera.up.set(0, 0, 1)
  camera.position.copy(start)
  const controls = new T.OrbitControls(camera, canvas)
  controls.enablePan = false
  controls.minZoom = 0.5
  controls.maxZoom = 6
  controls.rotateSpeed = 0.75
  controls.zoomSpeed = 0.7
  controls.addEventListener('change', fit)
  let bounds = new T.Box3(), mode

  function orient(unit) {
    const radius = bounds.getSize(new T.Vector3()).length()
    bounds.getCenter(controls.target)
    camera.near = radius / 100
    camera.far = radius * 8
    camera.position.copy(controls.target).addScaledVector(unit, radius * 3)
    controls.update()
  }

  function projected(size, forward, aspect) {
    const extent = axis => Math.abs(size.x * axis.x) + Math.abs(size.y * axis.y) + Math.abs(size.z * axis.z)
    const right = camera.up.clone().cross(forward).normalize()
    const up = forward.clone().cross(right).normalize()
    return Math.max(extent(up), extent(right) / aspect)
  }

  function illustration(aspect) {
    const lens = camera.clone()
    const size = bounds.getSize(new T.Vector3())
    const centre = bounds.getCenter(new T.Vector3())
    lens.zoom = 1
    lens.position.copy(centre).addScaledVector(start, 3 * size.length())
    lens.lookAt(centre)
    lens.bottom = -(lens.top = projected(size, start, aspect) * 0.55)
    lens.left = -(lens.right = lens.top * aspect)
    lens.updateProjectionMatrix()
    return lens
  }

  function fit() {
    if (bounds.isEmpty() || !canvas.clientWidth || !canvas.clientHeight) return
    // Keep a steady scale while orbiting until the projected part would leave the frame.
    const size = bounds.getSize(new T.Vector3())
    const aspect = canvas.clientWidth / canvas.clientHeight
    const height = Math.max(0.62 * projected(size, presets[mode], aspect), 0.54 * projected(size, direction(), aspect), size.length() * 0.26)
    camera.left = -(camera.right = height * aspect)
    camera.bottom = -(camera.top = height)
    camera.updateProjectionMatrix()
    draw()
  }

  function home() {
    if (bounds.isEmpty()) return
    camera.zoom = 1
    orient(presets[mode])
    fit()
  }

  function direction() {
    return camera.position.clone().sub(controls.target).normalize()
  }

  function frame(next, view) {
    const same = mode === view || (['assembled', 'exploded'].includes(mode) && ['assembled', 'exploded'].includes(view))
    bounds = next
    mode = view
    if (!same) return home()
    orient(direction())
    fit()
  }

  function zoom(factor) {
    camera.zoom = Math.max(controls.minZoom, Math.min(controls.maxZoom, camera.zoom * factor))
    camera.updateProjectionMatrix()
    draw()
  }

  canvas.addEventListener('keydown', event => {
    const delta = { ArrowLeft: [-0.16, 0], ArrowRight: [0.16, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] }[event.key]
    if (delta) {
      const v = direction()
      const a = Math.atan2(v.y, v.x) + delta[0]
      const b = Math.max(0.01, Math.min(Math.PI - 0.01, Math.acos(v.z) + delta[1]))
      orient(new T.Vector3(Math.sin(b) * Math.cos(a), Math.sin(b) * Math.sin(a), Math.cos(b)))
    } else if (event.key === '+' || event.key === '=') zoom(1.16)
    else if (event.key === '-') zoom(1 / 1.16)
    else if (event.key === 'Home' || event.key === '0') home()
    else return
    event.preventDefault()
  })

  function restore([x, y, z, zoom]) {
    camera.zoom = zoom
    orient(new T.Vector3(x, y, z).normalize())
    fit()
  }

  return { camera, home, zoom, frame, fit, restore, illustration, framing: () => bounds.clone(), pose: () => [...direction().toArray(), camera.zoom] }
}
