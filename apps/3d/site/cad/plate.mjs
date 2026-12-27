import { rotate } from './shapes.mjs'

// Two neighbouring parts can each request this much room for an outer brim.
export const outerBrim = 3
const gap = outerBrim * 2
const axes = ['x', 'y', 'z']

// Pack footprints in rows. The preview and the manufacturing exports use these exact placements.
export function plate(k, parts) {
  const rows = parts.map(part => {
    const mark = k.checkpoint()
    try {
      const bounds = k.getBoundingBox(orient(k, part))
      return { part, bounds, width: bounds.xmax - bounds.xmin, depth: bounds.ymax - bounds.ymin }
    } finally {
      k.releaseSince(mark)
    }
  })
  rows.sort((a, b) => b.depth - a.depth)
  const area = rows.reduce((sum, box) => sum + (box.width + gap) * (box.depth + gap), 0)
  const width = Math.max(...rows.map(box => box.width), Math.sqrt(area) * 1.65)
  let x = 0, y = 0, rowDepth = 0, used = 0
  for (const box of rows) {
    if (x && x + box.width > width) {
      x = 0
      y += rowDepth + gap
      rowDepth = 0
    }
    const b = box.bounds
    box.part.bed = [x - b.xmin, y - b.ymin, -b.zmin]
    used = Math.max(used, x + box.width)
    rowDepth = Math.max(rowDepth, box.depth)
    x += box.width + gap
  }
  const depth = y + rowDepth
  for (const part of parts) {
    part.bed[0] -= used / 2
    part.bed[1] -= depth / 2
  }
  return { width: used, depth }
}

function orient(k, part) {
  return part.print.reduce((body, angle, i) =>
    angle === 0 ? body : rotate(k, body, axes[i], angle), part.shape)
}

export function onBed(k, part) {
  return k.translate(orient(k, part), ...part.bed)
}
