import { machine, validateCuts } from './cuts.mjs'
import { shapes } from './shapes.mjs'
import { printable, validate } from './parameters.mjs'
import { outerBrim, plate } from './plate.mjs'

const colors = ['#bec8cc', '#ec652e', '#475564', '#e1ac4b', '#78aba6']

export function assemble(k, { build, title, fields, instructions }, values, cuts = []) {
  validate(fields, values)
  k.releaseAll()
  const tools = shapes(k)
  const parts = []
  const measurements = []
  const ids = new Set()

  function part(id, handle, options = {}) {
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(id) || ids.has(id)) {
      throw Error('Each part needs a unique lower-case id. Check ' + id + '.')
    }
    ids.add(id)
    const {
      name = id[0].toUpperCase() + id.slice(1).replaceAll('-', ' '),
      color = colors[parts.length % colors.length],
      print = [0, 0, 0],
      explode, slide, supports, brim,
    } = options
    if (!printable(name) || typeof color !== 'string' || !/^#[a-f\d]{6}$/i.test(color)) {
      throw Error('Give ' + id + ' a printable name and a six-digit hex color.')
    }
    if (supports !== undefined && supports !== 'auto') {
      throw Error("Use supports: 'auto' for " + id + ' or leave it out to keep the slicer settings.')
    }
    if (brim !== undefined && brim !== 'outer') {
      throw Error("Use brim: 'outer' for " + id + ' or leave it out to keep the slicer settings.')
    }
    if (!vector(print) || (explode !== undefined && !vector(explode))) {
      throw Error('Use three numbers for the print and explode vectors of ' + id + '.')
    }

    // A slide owns the translation. Both the solid and its drag preview use this vector.
    if (slide !== undefined) {
      if (!Array.isArray(slide) || typeof slide[0] !== 'string' || !Object.hasOwn(values, slide[0]) || !vector(slide.slice(1))) {
        throw Error('Use [parameter, dx, dy, dz] for the slide on ' + id + '.')
      }
      handle = k.translate(handle, ...slide.slice(1).map(v => v * values[slide[0]]))
    }
    const bodies = k.getSubShapes(handle, 'solid')
    if (bodies.length !== 1 || !k.isValid(handle)) {
      throw Error(name + ' must be one valid solid. Join connected shapes or declare separate parts.')
    }
    const shape = bodies[0]
    const volume = k.getVolume(shape)
    if (!(volume > 0) || !Number.isFinite(volume)) throw Error('Check the volume of ' + name + '.')
    const bounds = k.getBoundingBox(shape)
    const brimWidth = brim === 'outer' ? outerBrim : undefined
    const piece = { id, name, shape, volume, color, explode, print, bounds, slide, supports, brimWidth }
    parts.push(piece)
    return shape
  }

  function measure(label, mm) {
    if (!printable(label) || !Number.isFinite(mm)) {
      throw Error('A measurement needs a label and a finite length in mm.')
    }
    measurements.push([label, mm])
  }

  build({ ...tools, part, measure }, Object.freeze({ ...values }))
  if (!parts.length) throw Error('Call part(id, shape) to include a solid in the assembly.')
  validateCuts(cuts, [...ids])
  for (const [i, p] of parts.entries()) {
    const changes = cuts.filter(c => c.part === p.id)
    if (changes.length) {
      p.stock = p.bounds
      const result = machine(k, tools, p.shape, p.stock, changes)
      p.shape = k.getSubShapes(result, 'solid')[0]
      p.bounds = k.getBoundingBox(p.shape)
      p.volume = k.getVolume(p.shape)
      if (!Number.isFinite(p.volume) || p.volume <= 0) throw Error('The cut leaves no solid material.')
    }
    const { x, y, z } = k.getCenterOfMass(p.shape)
    p.center = [x, y, z]
    p.inertia = k.getInertia(p.shape)
    for (let j = 0; j < i; j++) checkFit(k, parts[j], p)
  }
  if (instructions !== undefined) {
    const remaining = new Set(ids)
    if (!Array.isArray(instructions) || instructions.length !== parts.length ||
        !instructions.every(row => Array.isArray(row) && row.length === 2 && remaining.delete(row[0]) && printable(row[1])) ||
        remaining.size) {
      throw Error('Give each part exactly one [id, instruction] in assembly order.')
    }
  }
  const bounds = combinedBounds(parts.map(part => part.bounds))
  const stride = bounds.zmax - bounds.zmin + 6
  parts.forEach((p, i) => { p.explode ??= [0, 0, i * stride] })
  // User cuts can invalidate distances measured by the original build function.
  return { title, parts, bounds, measurements: cuts.length ? [] : measurements, instructions, bed: plate(k, parts) }
}

function vector(values) {
  return Array.isArray(values) && values.length === 3 && values.every(Number.isFinite)
}

function checkFit(k, a, b) {
  // Shared edges and seated faces are expected. Only overlapping material is a clash.
  if (['x', 'y', 'z'].some(axis =>
    a.bounds[axis + 'max'] <= b.bounds[axis + 'min'] || b.bounds[axis + 'max'] <= a.bounds[axis + 'min'])) return
  const mark = k.checkpoint()
  try {
    const intersection = k.common(a.shape, b.shape)
    if (!k.subShapeCount(intersection, 'solid')) return
    const overlap = k.getVolume(intersection)
    const tolerance = Math.min(1e-6, Math.min(a.volume, b.volume) * 1e-8)
    if (!Number.isFinite(overlap) || Math.abs(overlap) > tolerance) {
      throw Error(a.name + ' and ' + b.name + ' overlap. Check the dimensions where they meet.')
    }
  } finally {
    k.releaseSince(mark)
  }
}

function combinedBounds(boxes) {
  const result = {}
  for (const axis of ['x', 'y', 'z']) {
    result[axis + 'min'] = Math.min(...boxes.map(b => b[axis + 'min']))
    result[axis + 'max'] = Math.max(...boxes.map(b => b[axis + 'max']))
  }
  return result
}
