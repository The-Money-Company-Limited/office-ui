import * as T from '../vendor/display.mjs'
import { body, dispose, floor } from './part.mjs'
import { orbit } from './camera.mjs'

export function scene(canvas, picked) {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.toneMapping = T.NeutralToneMapping
  renderer.toneMappingExposure = 0.91
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  const world = new T.Scene()
  const parts = new T.Group(), ground = new T.Group(), helpers = new T.Group()
  world.add(parts, ground, helpers)
  const key = illuminate(world, renderer)
  const ray = new T.Raycaster()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const rig = orbit(canvas, requestDraw)
  let mode, model, press, markers = [], animation, drawing, lift = 0
  const { camera } = rig
  const overlay = canvas.nextElementSibling
  const axes = document.querySelectorAll('#axes g')
  const scale = document.querySelector('#scale')

  function requestDraw() {
    drawing ??= requestAnimationFrame(() => {
      drawing = undefined
      renderer.render(world, camera)
      annotate()
    })
  }

  new ResizeObserver(() => {
    if (!canvas.clientWidth || !canvas.clientHeight) return
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
    rig.fit()
  }).observe(canvas)

  function show(data, view, amount) {
    cancelAnimationFrame(animation)
    animation = press = undefined
    dispose(helpers)
    const swap = data === model && mode !== view && ['assembled', 'exploded'].includes(view) &&
      ['assembled', 'exploded'].includes(mode) && !reduced.matches
    const target = view === 'exploded' ? amount : 0
    const b = data.bounds
    const span = Math.max(b.xmax - b.xmin, b.ymax - b.ymin, b.zmax - b.zmin)
    if (data !== model) {
      dispose(parts)
      for (const part of data.parts) {
        if (!part.mesh) continue
        const object = body(part, data.cut, span)
        object.userData.part = part
        parts.add(object)
      }
    }
    if (data !== model || mode !== view) {
      dispose(ground)
      ground.add(floor(data, view, span))
    }
    mode = view
    model = data
    const start = lift
    place(target)
    const end = new T.Box3().setFromObject(parts)
    if (end.isEmpty()) throw Error('No solid at this section. Move the cut to another position.')
    if (view === 'print') end.expandByObject(ground)
    // Keep the cut plane and separation sliders in a fixed frame.
    if (view === 'section' || view === 'exploded') {
      end.expandByPoint(new T.Vector3(b.xmin, b.ymin, b.zmin))
      end.expandByPoint(new T.Vector3(b.xmax, b.ymax, b.zmax))
      if (view === 'exploded') {
        place(1)
        end.expandByObject(parts)
        place(target)
      }
    }
    light(end)
    if (!swap) return rig.frame(end, view)

    place(start)
    const initial = rig.framing()
    const begin = performance.now()
    function step(time) {
      // Exact step response for a unit mass, stiffness 540, damping 41.
      const t = Math.max(0, time - begin) / 1000
      const w = Math.sqrt(540 - 20.5 ** 2)
      const f = t >= 0.3 ? 1 : 1 - Math.exp(-20.5 * t) * (Math.cos(w * t) + 20.5 / w * Math.sin(w * t))
      place(start + (target - start) * f)
      rig.frame(new T.Box3(initial.min.clone().lerp(end.min, f), initial.max.clone().lerp(end.max, f)), view)
      animation = t < 0.3 ? requestAnimationFrame(step) : undefined
    }
    animation = requestAnimationFrame(step)
  }

  function light(box) {
    const center = box.getCenter(new T.Vector3())
    const radius = box.getSize(new T.Vector3()).length()
    key.target.position.copy(center)
    key.position.copy(center).add(new T.Vector3(-1, -1.5, 3).multiplyScalar(radius))
    const shadow = key.shadow.camera
    shadow.left = shadow.bottom = -radius * 0.65
    shadow.right = shadow.top = radius * 0.65
    shadow.near = radius
    shadow.far = radius * 6
    shadow.updateProjectionMatrix()
    key.shadow.normalBias = radius / 3000
  }

  // Reuse the renderer and orbit controls. Each tool gets fresh objects for its annotations.
  function study(data) {
    markers = []
    show({ ...data }, 'assembled', 0)
    return {
      objects: parts.children, ground, helpers, draw: requestDraw, illustrate,
      frame(box) {
        light(box)
        rig.frame(box, 'assembled')
      },
    }
  }

  // Render the printable guide only when the browser asks for it. Keep one camera across the steps.
  function illustrate(rows, arrange) {
    const original = renderer.getSize(new T.Vector2())
    const camera = rig.illustration(1.6)
    try {
      renderer.setSize(384, 240, false)
      for (const [index, row] of Array.from(rows).entries()) {
        arrange(index)
        renderer.render(world, camera)
        const image = document.createElement('canvas')
        image.width = 384
        image.height = 240
        image.getContext('2d').drawImage(canvas, 0, 0, image.width, image.height)
        row.prepend(image)
      }
    } finally {
      renderer.setSize(original.x, original.y, false)
      requestDraw()
    }
  }

  function place(fraction) {
    lift = fraction
    for (const object of parts.children) {
      const p = object.userData.part
      if (mode === 'print') {
        object.rotation.set(...p.print.map(n => n * Math.PI / 180), 'ZYX')
        object.position.fromArray(p.bed)
      } else {
        object.rotation.set(0, 0, 0)
        object.position.fromArray(p.explode).multiplyScalar(fraction)
      }
    }
  }

  function slide(from, to) {
    if (mode !== 'assembled' || !model) return
    cancelAnimationFrame(animation)
    animation = press = undefined
    if (lift) place(0)
    const changed = Object.keys(from).filter(key => from[key] !== to[key])
    if (!changed.every(key => model.parts.some(p => p.slide?.[0] === key))) to = from
    for (const object of parts.children) {
      const motion = object.userData.part.slide
      if (!motion) continue
      const [key, x, y, z] = motion
      object.position.set(x, y, z).multiplyScalar(to[key] - from[key])
    }
    rig.frame(new T.Box3().setFromObject(parts), mode)
  }

  function highlight(id, points) {
    markers = points
    for (const object of parts.children) {
      const shade = object.material
      shade.color.set(object.userData.part.color)
      const active = object.name === id
      if (id && !active) shade.color.lerp(white, 0.52)
      shade.emissive.setHex(active ? 0x271305 : 0)
      object.children[0].material.opacity = active ? 0.58 : 0.18
    }
    requestDraw()
  }

  canvas.addEventListener('pointerdown', event => {
    press = model && animation === undefined && event.isPrimary && event.button === 0 ? event : null
  })
  function moved(event) {
    return !press || event.pointerId !== press.pointerId || Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > 5
  }
  canvas.addEventListener('pointermove', event => { if (moved(event)) press = null })
  canvas.addEventListener('pointercancel', () => { press = null })
  canvas.addEventListener('pointerup', event => {
    const dragged = moved(event)
    press = null
    if (dragged) return
    const b = canvas.getBoundingClientRect()
    const pos = new T.Vector2(2 * (event.clientX - b.left) / b.width - 1, 1 - 2 * (event.clientY - b.top) / b.height)
    ray.setFromCamera(pos, camera)
    const [hit] = ray.intersectObjects(parts.children.filter(o => o.visible), false)
    if (!hit) return picked()
    const { object, point, faceIndex } = hit
    const { id, mesh } = object.userData.part
    const face = mesh.surfaces.findIndex(s => faceIndex >= s.start && faceIndex < s.start + s.count)
    picked({ id, point: object.worldToLocal(point.clone()).toArray(), face: face < 0 ? undefined : face })
  })

  function position({ id, point }) {
    return parts.getObjectByName(id)?.localToWorld(new T.Vector3(...point))
  }

  function annotate() {
    if (!model) return
    const w = canvas.clientWidth, h = canvas.clientHeight
    const mm = (camera.right - camera.left) / camera.zoom / w
    const unit = 10 ** Math.floor(Math.log10(mm * 80))
    const mmLength = [5, 2, 1].find(n => n * unit <= mm * 80) * unit
    scale.style.width = mmLength / mm + 'px'
    scale.textContent = +mmLength.toPrecision(3) + ' mm'
    axes.forEach((axis, i) => {
      const v = new T.Vector3().setComponent(i, 1).transformDirection(camera.matrixWorldInverse)
      axis.firstElementChild.setAttribute('x2', v.x * 23)
      axis.firstElementChild.setAttribute('y2', -v.y * 23)
      axis.lastElementChild.setAttribute('x', v.x * 33)
      axis.lastElementChild.setAttribute('y', -v.y * 33)
    })
    const pts = markers.map(position).filter(Boolean).map(p => p.project(camera))
    overlay.replaceChildren()
    if (pts.length === 2) {
      const line = document.createElementNS(overlay.namespaceURI, 'line')
      pts.forEach((p, i) => {
        line.setAttribute('x' + (i + 1), (1 + p.x) * w / 2)
        line.setAttribute('y' + (i + 1), (1 - p.y) * h / 2)
      })
      overlay.append(line)
    }
    for (const p of pts) {
      const marker = document.createElementNS(overlay.namespaceURI, 'circle')
      marker.setAttribute('cx', (1 + p.x) * w / 2)
      marker.setAttribute('cy', (1 - p.y) * h / 2)
      marker.setAttribute('r', 5)
      overlay.append(marker)
    }
  }

  return { show, slide, study, highlight, position, home: rig.home, zoom: rig.zoom, pose: rig.pose, restore: rig.restore }
}

const white = new T.Color(0xffffff)

function illuminate(world, renderer) {
  const room = new T.RoomEnvironment()
  const pmrem = new T.PMREMGenerator(renderer)
  world.environment = pmrem.fromScene(room, 0.045).texture
  world.environmentIntensity = 0.92
  room.dispose()
  pmrem.dispose()
  const key = new T.DirectionalLight(0xfff6e8, 2.4)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.bias = -0.0001
  key.shadow.radius = 4
  const rim = new T.DirectionalLight(0xe5edff, 1.8)
  rim.position.set(88, 26, 42)
  world.add(key, key.target, rim, new T.HemisphereLight(0xffffff, 0xd1c6b4, 0.45))
  return key
}
