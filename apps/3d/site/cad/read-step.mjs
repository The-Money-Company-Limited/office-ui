import { printable } from './parameters.mjs'

export const maxStepBytes = 8 * 1024 * 1024
const maxBodies = 32
const maxFaces = 4096
const maxCurvedArea = 1_000_000 // mm²
const maxDepth = 16

// Read XCAF occurrences, including every placement of a shared part or subassembly.
export function readStep(k, data, part) {
  const doc = openDocument(k, data)
  const bodies = []
  let faces = 0, curvedArea = 0
  try {
    for (const root of doc.getRoots()) visit(root, [])
  } finally {
    doc.close()
  }
  if (!bodies.length) throw Error('Export a STEP file containing at least one closed solid.')
  for (const [i, { shape, name, color }] of bodies.entries()) {
    part('body-' + (i + 1), shape, { name: name ?? 'Body ' + (i + 1), color })
  }

  function visit(label, ancestors, inheritedColor) {
    if (ancestors.length >= maxDepth || ancestors.includes(label)) {
      throw Error('Flatten the STEP assembly to at most ' + maxDepth + ' levels.')
    }
    const prototype = doc.getReferredLabel(label) ?? label
    const instance = doc.getLabelInfo(label)
    const source = prototype === label ? instance : doc.getLabelInfo(prototype)
    const color = colorOf(instance) ?? colorOf(source) ?? inheritedColor
    const path = [label, ...ancestors]
    if (source.isAssembly) {
      const children = doc.getChildren(prototype)
      if (!children.length) throw Error('An assembly is empty. Include all parts in one STEP file.')
      for (const child of children) visit(child, path, color)
      return
    }
    if (source.shapeHandle === null) throw Error('A part is missing. Include all parts in one STEP file.')
    const name = nameOf(instance) ?? nameOf(source)
    // A single product may group several solids with their own names and colors.
    const labels = k.isSolid(source.shapeHandle) ? [] : doc.getSubShapes(prototype)
      .map(tag => doc.getLabelInfo(tag))
      .filter(item => item.shapeHandle !== null && k.isSolid(item.shapeHandle))
    collect(source.shapeHandle, path, { name, color, labels }, 0)
  }

  function collect(shape, path, metadata, depth) {
    if (k.isCompound(shape) || k.isCompSolid(shape)) {
      if (depth >= maxDepth) throw Error('Simplify the nested groups in this STEP file.')
      const members = k.iterShapes(shape)
      if (!members.length) throw Error('Remove empty groups from the STEP file.')
      for (const member of members) collect(member, path, metadata, depth + 1)
      return
    }
    if (!k.isSolid(shape)) throw Error('Export only closed solids. Remove loose surfaces, lines and points.')
    if (bodies.length >= maxBodies) throw Error('Open up to ' + maxBodies + ' solids at a time.')
    faces += k.subShapeCount(shape, 'face')
    if (faces > maxFaces) throw Error('Simplify the design to at most ' + maxFaces + ' faces.')
    // A single sphere can exhaust the mesher at print tolerance, before we can count triangles.
    for (const face of k.getSubShapes(shape, 'face')) {
      if (k.surfaceType(face) === 'plane') continue
      curvedArea += Math.abs(k.getSurfaceArea(face))
      if (!Number.isFinite(curvedArea) || curvedArea > maxCurvedArea) {
        throw Error('Open at most 1 m² of curved surfaces at a time. Check the STEP units or open fewer parts.')
      }
    }

    const label = metadata.labels.find(item => k.isSame(item.shapeHandle, shape))
    const name = nameOf(label) ?? metadata.name
    const color = colorOf(label) ?? metadata.color
    // A prototype lives in its local coordinates. Apply the innermost placement first.
    for (const id of path) {
      if (doc.getReferredLabel(id) !== null) shape = k.transform(shape, doc.getLocation(id))
    }
    if (Object.values(k.getBoundingBox(shape)).some(n => !Number.isFinite(n) || Math.abs(n) > 100000)) {
      throw Error('Check the STEP units and move the model within 100 m of the origin.')
    }
    bodies.push({ shape, name, color })
  }
}

function openDocument(k, data) {
  if (!(data instanceof ArrayBuffer) || !data.byteLength) throw Error('Choose a nonempty STEP file.')
  if (data.byteLength > maxStepBytes) throw Error('Choose a STEP file up to 8 MiB.')
  const source = new TextDecoder().decode(data).trim()
  const end = 'END-ISO-10303-21;'
  if (!source.startsWith('ISO-10303-21;') || !source.endsWith(end) ||
      source.slice(0, -end.length).includes(end) || source.includes('\0')) {
    throw Error('Choose one complete STEP file with a .step or .stp extension.')
  }
  try {
    return k.importXCAFFromSTEP(source)
  } catch {
    throw Error('Could not read this STEP file. Export the solid parts in a single file and try again.')
  }
}

function nameOf(info) {
  if (!info || !printable(info.name)) return
  const name = info.name.trim()
  if (/^(?:=>\[|Open CASCADE STEP translator )/.test(name) || (info.isComponent && /^\d+$/.test(name))) return
  return Array.from(name.slice(0, 192)).slice(0, 96).join('')
}

function colorOf(info) {
  if (!info?.hasColor) return
  return '#' + info.color.map(n => Math.round(255 * n).toString(16).padStart(2, '0')).join('')
}
