const directions = {
  x: { x: 1, y: 0, z: 0 },
  y: { x: 0, y: 1, z: 0 },
  z: { x: 0, y: 0, z: 1 },
}

const point = ([x, y, z = 0]) => ({ x, y, z })

// The model and plate layout use the same right-handed, Z-up frame.
export function rotate(k, shape, axis, degrees, center = [0, 0, 0]) {
  if (!Object.hasOwn(directions, axis)) throw Error('Choose the x, y or z axis.')
  if (!Number.isFinite(degrees) || !Array.isArray(center) || ![2, 3].includes(center.length) || !center.every(Number.isFinite)) {
    throw Error('Rotate by an angle in degrees around a point [x, y, z].')
  }
  const line = { direction: directions[axis], point: point(center) }
  return k.rotate(shape, line, degrees * Math.PI / 180)
}

export function shapes(k) {
  function move(body, x, y, z) {
    if (![x, y, z].every(Number.isFinite)) throw Error('Move by finite distances along x, y and z.')
    return k.translate(body, x, y, z)
  }

  function box(width, depth, height, x = 0, y = 0, z = 0) {
    if (![width, depth, height].every(n => Number.isFinite(n) && n > 0)) {
      throw Error('A box needs positive width, depth and height.')
    }
    return move(k.makeBox(width, depth, height), x, y, z)
  }

  function cylinder(radius, height, x = 0, y = 0, z = 0, axis = 'z') {
    if (![radius, height].every(n => Number.isFinite(n) && n > 0)) {
      throw Error('A cylinder needs a positive radius and height.')
    }
    let body = k.makeCylinder(radius, height)
    if (axis === 'x') body = rotate(k, body, 'y', 90)
    else if (axis === 'y') body = rotate(k, body, 'x', -90)
    else if (axis !== 'z') throw Error('Cylinders point along +x, +y or +z.')
    return move(body, x, y, z)
  }

  function roundBox(width, depth, height, radius, x = 0, y = 0, z = 0) {
    if (!(radius > 0 && 2 * radius < Math.min(width, depth))) {
      throw Error('The corner radius must be less than half the shorter side.')
    }
    const block = box(width, depth, height, x, y, z)
    const vertical = k.getSubShapes(block, 'edge').filter(edge => {
      const bounds = k.getBoundingBox(edge)
      return bounds.zmax - bounds.zmin > height / 2
    })
    return k.fillet(block, vertical, radius)
  }

  function prism(outline, height, z = 0) {
    if (!Number.isFinite(height) || height <= 0) throw Error('A prism needs a positive height.')
    if (!Array.isArray(outline) || outline.length < 3 || !Number.isFinite(z) ||
        !outline.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) {
      throw Error('A profile needs at least three [x, y] corners and a finite starting height.')
    }
    const corners = outline.map(([x, y]) => ({ x, y, z }))
    const lines = corners.map((a, i) => k.makeLineEdge(a, corners[(i + 1) % corners.length]))
    return k.extrude(k.makeFace(k.makeWire(lines)), 0, 0, height)
  }

  return {
    k, box, roundBox, move, cylinder, prism,
    rotate: (shape, axis, degrees, center) => rotate(k, shape, axis, degrees, center),
    union: (base, ...solids) => k.unifySameDomain(solids.reduce((shape, next) => k.fuse(shape, next), base)),
    cut: (base, ...tools) => tools.reduce((shape, tool) => k.cut(shape, tool), base),
  }
}
