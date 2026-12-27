// Never clip the shapes used for export. A cut includes its own planar faces.
export function preview(k, assembly, fraction) {
  const { parts, bounds, measurements, bed, instructions } = assembly
  const mark = k.checkpoint()
  try {
    const cut = fraction === undefined ? null : bounds.ymin + (bounds.ymax - bounds.ymin) * fraction
    const box = cut === null ? null : k.makeBoxFromCorners(
      { x: bounds.xmin - 1, y: cut, z: bounds.zmin - 1 },
      { x: bounds.xmax + 1, y: bounds.ymax + 1, z: bounds.zmax + 1 }
    )
    let vertices = 0, triangles = 0
    // Number the preview in file order when names repeat. Leave the export names intact.
    const numbered = new Set(parts.map(p => p.name)).size !== parts.length
    const pieces = parts.map(({ shape, ...part }, index) => {
      if (numbered) part.name = (index + 1) + '. ' + part.name
      const b = part.bounds
      if (box !== null) {
        if (b.ymax <= cut + 1e-7) return part
        if (b.ymin < cut) shape = k.common(shape, box)
        if (!k.subShapeCount(shape, 'solid')) return part
      }
      const mesh = tessellate(k, shape)
      vertices += mesh.positions.length / 3
      triangles += mesh.indices.length / 3
      // Bound edge construction on the UI thread, even for a file with few curved faces.
      if (vertices > 250000 || triangles > 200000) {
        throw Error('The preview exceeds 250,000 vertices or 200,000 triangles. Simplify curved details or open fewer parts.')
      }
      return { ...part, mesh }
    })
    return { parts: pieces, bounds, measurements, bed, cut, instructions }
  } finally {
    k.releaseSince(mark)
  }
}

function tessellate(k, shape) {
  const { positions, normals, indices, faceGroups, faceGroupsIndexed } =
    k.meshShape(shape, { linearDeflection: 0.03, angularDeflection: 0.18 })
  const faces = k.getSubShapes(shape, 'face')
  const surfaces = Array.from(faceGroupsIndexed, (index, i) => {
    const face = faces[index]
    const type = k.surfaceType(face)
    // OCCT reports offsets in the index buffer. Three.js picks a triangle number.
    const start = faceGroups[3 * i] / 3
    const count = faceGroups[3 * i + 1] / 3
    const group = { start, count, type }
    if (type === 'plane' || type === 'cylinder') {
      const data = k.surfaceData(face)
      group.origin = data.location
      group.direction = data.normal ?? data.axis
      if (type === 'cylinder') group.diameter = 2 * data.radius
    }
    return group
  })
  return { positions, normals, indices, surfaces }
}
