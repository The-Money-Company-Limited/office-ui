// Coordinates are measured from the uncut part's minimum corner, in millimetres.
export const planes = { x: ['y', 'z'], y: ['x', 'z'], z: ['x', 'y'] }
export const cutLimit = 12

export function validateCuts(cuts, parts) {
  if (!Array.isArray(cuts) || cuts.length > cutLimit) throw Error('Use up to ' + cutLimit + ' cuts.')
  for (const cut of cuts) {
    if (!cut || !parts.includes(cut.part) || !Object.hasOwn(planes, cut.axis) || typeof cut.axis !== 'string') {
      throw Error('Choose a part and the X, Y or Z axis.')
    }
    const sizes = Object.hasOwn(cut, 'diameter') ? [cut.diameter] : [cut.width, cut.height]
    if (Object.keys(cut).length !== sizes.length + 4 ||
        ![cut.u, cut.v].every(n => Number.isFinite(n) && n >= 0 && n <= 100000) ||
        !sizes.every(n => Number.isFinite(n) && n >= 0.05 && n <= 100000)) {
      throw Error('Use positive cut sizes of at least 0.05 mm and offsets inside the part bounds.')
    }
  }
}

// The tool extends beyond both faces to avoid leaving coincident caps.
export function tool(bounds, cut) {
  const { axis, diameter, u, v } = cut
  const [a, b] = planes[axis]
  const span = key => bounds[key + 'max'] - bounds[key + 'min']
  if (u > span(a) + 1e-5 || v > span(b) + 1e-5) throw Error('Place the cut centre inside the bounds of the part.')
  const size = { [axis]: span(axis) + 2, [a]: diameter ?? cut.width, [b]: diameter ?? cut.height }
  const centre = {
    [axis]: bounds[axis + 'min'] + span(axis) / 2,
    [a]: bounds[a + 'min'] + u,
    [b]: bounds[b + 'min'] + v,
  }
  const xyz = ['x', 'y', 'z']
  return { size: xyz.map(key => size[key]), centre: xyz.map(key => centre[key]) }
}

export function machine(k, shapes, shape, bounds, cuts) {
  for (const cut of cuts) {
    const { size, centre } = tool(bounds, cut)
    const corner = centre.map((n, i) => n - size[i] / 2)
    let cutter
    if (cut.diameter) {
      const i = 'xyz'.indexOf(cut.axis)
      centre[i] = corner[i]
      cutter = shapes.cylinder(cut.diameter / 2, size[i], ...centre, cut.axis)
    } else {
      cutter = shapes.box(...size, ...corner)
    }
    const next = k.cut(shape, cutter)
    if (k.subShapeCount(next, 'solid') !== 1 || !k.isValid(next)) {
      throw Error('This cut splits or removes the part. Reduce it or move the centre.')
    }
    if (!(k.getVolume(shape) - k.getVolume(next) > 1e-8)) {
      throw Error('This cut removes no material. Move it or increase its size.')
    }
    shape = next
  }
  return shape
}
