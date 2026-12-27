import { zipSync, strToU8 } from '../vendor/zip.mjs'
import { onBed } from './plate.mjs'

// STL and 3MF share one checked mesh in print orientation.
function mesh(k, part) {
  const object = onBed(k, part)
  if (Math.abs(k.getBoundingBox(object).zmin) > 1e-5) throw Error(part.name + ' must touch the bed.')
  const { positions, indices } = k.tessellate(object, { linearDeflection: 0.01, angularDeflection: 0.13 })
  const vertices = [], triangles = []
  const index = new Map(), edges = new Map()

  // CAD faces can split vertices along seams. Weld only within the same body.
  function vertex(i) {
    const xyz = Array.from(positions.subarray(3 * i, 3 * i + 3), v => +v.toFixed(5))
    const key = xyz.join(' ')
    if (!index.has(key)) {
      index.set(key, vertices.length)
      vertices.push(xyz)
    }
    return index.get(key)
  }

  let volume = 0
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [vertex(indices[i]), vertex(indices[i + 1]), vertex(indices[i + 2])]
    // At a sphere's pole or a cone's apex OCCT repeats the same vertex.
    // The remaining triangles must still close and agree with the solid volume.
    if (new Set(tri).size !== 3) continue
    const [a, b, c] = tri.map(id => vertices[id])
    const normal = cross(subtract(b, a), subtract(c, a))
    const length = Math.hypot(...normal)
    if (!Number.isFinite(length) || !length) throw Error('Check the triangular faces on ' + part.name + '.')
    volume += a.reduce((sum, v, axis) => sum + v * normal[axis], 0) / 6
    triangles.push({ tri, normal: normal.map(n => n / length) })
    for (let j = 0; j < 3; j++) {
      const from = tri[j], to = tri[(j + 1) % 3]
      const key = from < to ? from + ',' + to : to + ',' + from
      const direction = from < to ? 1 : 2
      const previous = edges.get(key) ?? 0
      if (previous & direction) throw Error('Check ' + part.name + ' for repeated edges.')
      edges.set(key, previous | direction)
    }
  }
  if (!triangles.length || [...edges.values()].some(n => n !== 3)) {
    throw Error(part.name + ' has an open boundary. Close the solid before printing.')
  }
  if (Math.abs(volume - part.volume) > 0.005 * part.volume) {
    throw Error('The print mesh changes the volume of ' + part.name + ' by more than 0.5%. Check small features.')
  }
  // A chord can miss the lowest point of a curved face by a few microns.
  const bottom = vertices.reduce((z, p) => Math.min(z, p[2]), Infinity)
  for (const v of vertices) v[2] = +(v[2] - bottom).toFixed(5)
  return { vertices, triangles }
}

function subtract(a, b) {
  return a.map((v, i) => v - b[i])
}

function cross([a, b, c], [x, y, z]) {
  return [b * z - c * y, c * x - a * z, a * y - b * x]
}

export function stl(k, part) {
  const { vertices, triangles } = mesh(k, part)
  const bytes = new Uint8Array(84 + 50 * triangles.length)
  const file = new DataView(bytes.buffer)
  file.setUint32(80, triangles.length, true)
  let cursor = 84
  const vector = v => {
    for (const number of v) {
      file.setFloat32(cursor, number, true)
      cursor += 4
    }
  }
  for (const { tri, normal } of triangles) {
    vector(normal)
    for (const id of tri) vector(vertices[id])
    cursor += 2
  }
  return bytes
}

const xml = '<?xml version="1.0" encoding="UTF-8"?>'
const entries = {
  '[Content_Types].xml': strToU8(xml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="application/xml"/></Types>'),
  '_rels/.rels': strToU8(xml + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="r1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
}

// PrusaSlicer reads object settings by 3MF id and a zero-based, inclusive range of faces.
// Omitted options keep the slicer's settings for that part.
function slicerObject(id, name, count, { supports, brimWidth }) {
  let settings = ''
  if (supports === 'auto') {
    settings += '<metadata type="object" key="support_material" value="1"/><metadata type="object" key="support_material_auto" value="1"/>'
  }
  if (brimWidth) {
    settings += `<metadata type="object" key="brim_width" value="${brimWidth}"/><metadata type="object" key="brim_type" value="outer_only"/>`
  }
  return `<object id="${id}"><metadata type="object" key="name" value="${name}"/>${settings}` +
    `<volume firstid="0" lastid="${count - 1}"><metadata type="volume" key="name" value="${name}"/></volume></object>`
}

export function print3mf(k, { parts, bed }, slicer) {
  const build = [], objects = [], settings = []
  parts.forEach((part, index) => {
    const { vertices, triangles } = mesh(k, part)
    const id = index + 1
    const points = vertices.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('')
    const faces = triangles.map(({ tri: [a, b, c] }) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('')
    const name = part.name.replace(/[&<>"]/g, key => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[key])
    settings.push(slicerObject(id, name, triangles.length, slicer ? slicer.get(part.id) : part))
    objects.push(`<object id="${id}" type="model" name="${name}"><mesh><vertices>${points}</vertices><triangles>${faces}</triangles></mesh></object>`)
    build.push(`<item objectid="${id}" transform="1 0 0 0 1 0 0 0 1 ${bed.width / 2 + 4} ${bed.depth / 2 + 4} 0"/>`)
  })
  const source = xml + '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">' +
    '<resources>' + objects.join('') + '</resources><build>' + build.join('') + '</build></model>'
  return zipSync({
    ...entries,
    '3D/3dmodel.model': strToU8(source),
    'Metadata/Slic3r_PE_model.config': strToU8(xml + '<config>' + settings.join('') + '</config>'),
  })
}
