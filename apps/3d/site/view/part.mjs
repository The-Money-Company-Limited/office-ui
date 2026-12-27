import * as T from '../vendor/display.mjs'

export function body({ id, mesh, color }, cut, span) {
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(mesh.positions, 3))
  geometry.setAttribute('normal', new T.Float32BufferAttribute(mesh.normals, 3))
  geometry.setIndex(new T.Uint32BufferAttribute(mesh.indices, 1))
  const material = new T.MeshStandardMaterial({ color, roughness: 0.41, metalness: 0.43 })
  if (cut !== null) hatch(material, cut, span)
  const object = new T.Mesh(geometry, material)
  object.name = id
  object.receiveShadow = object.castShadow = true
  const edges = new T.LineSegments(new T.EdgesGeometry(geometry, 30),
    new T.LineBasicMaterial({ color: 0x171e24, transparent: true, opacity: 0.18 }))
  object.add(edges)
  return object
}

// Only the newly exposed planar faces receive the section pattern.
function hatch(material, cut, span) {
  material.onBeforeCompile = shader => {
    shader.uniforms.section = { value: new T.Vector2(cut, span) }
    shader.vertexShader = 'varying vec3 point, outward;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\npoint = position; outward = normal;')
    shader.fragmentShader = 'varying vec3 point, outward; uniform vec2 section;\n' + shader.fragmentShader.replace(
      '#include <opaque_fragment>', `
        if (abs(point.y - section.x) < section.y * 0.000001 && outward.y < -0.9999) {
          float phase = (point.x + point.z) * 65.0 / section.y;
          float line = abs(fract(phase) - 0.5);
          float aa = min(fwidth(phase) * 0.5, 0.1);
          outgoingLight *= 0.42 + 0.68 * smoothstep(0.10 - aa, 0.10 + aa, line);
        }
        #include <opaque_fragment>`)
  }
}

export function dispose(group) {
  group.traverse(node => {
    node.geometry?.dispose()
    node.material?.map?.dispose()
    node.material?.dispose()
  })
  group.clear()
}

export function floor(model, mode, span) {
  const print = mode === 'print'
  const { bed, bounds } = model
  const w = print ? bed.width + 8 : span * 3
  const d = print ? bed.depth + 8 : span * 3
  const plane = new T.Mesh(new T.PlaneGeometry(w, d), new T.ShadowMaterial({ opacity: print ? 0.14 : 0.09 }))
  plane.receiveShadow = true
  if (print) {
    const grid = new T.Mesh(new T.PlaneGeometry(w, d), new T.MeshBasicMaterial({
      map: gridTexture(w, d), toneMapped: false,
    }))
    grid.position.z = -span * 0.0002
    plane.add(grid)
  } else {
    plane.position.set((bounds.xmin + bounds.xmax) / 2, (bounds.ymin + bounds.ymax) / 2, bounds.zmin)
  }
  plane.position.z -= span * 0.0001
  return plane
}

function gridTexture(w, d) {
  const scale = 2048 / Math.max(w, d)
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(w * scale)
  canvas.height = Math.ceil(d * scale)
  const ctx = canvas.getContext('2d')
  ctx.scale(scale, scale)
  ctx.fillStyle = '#fcfdfc'
  ctx.fillRect(0, 0, w, d)
  ctx.strokeStyle = '#bec5c8'
  ctx.lineWidth = 2 / scale
  ctx.beginPath()
  for (let x = 10; x < w; x += 10) {
    ctx.moveTo(x, 0)
    ctx.lineTo(x, d)
  }
  for (let y = d - 10; y > 0; y -= 10) {
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
  }
  ctx.stroke()
  ctx.lineWidth = 6 / scale
  ctx.strokeRect(0, 0, w, d)
  return new T.CanvasTexture(canvas)
}
