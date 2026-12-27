import { strToU8 } from '../vendor/zip.mjs'

export function step(k, { title, parts }) {
  const doc = k.createXCAFDocument()
  try {
    const shape = k.makeCompound(parts.map(p => p.shape))
    const root = doc.addShape(shape, { name: title, assembly: true })
    const children = doc.getChildren(root)
    if (children.length !== parts.length) throw Error('STEP is missing a part. Check the assembled bodies.')
    children.forEach((label, i) => {
      const ref = doc.getReferredLabel(label)
      doc.setName(ref, parts[i].name)
      doc.setColor(ref, parts[i].color.slice(1).match(/../g).map(linear))
    })
    const source = doc.exportSTEP({ unit: 'mm', schema: 'AP214' })
    const readback = k.importStep(source)
    const expected = parts.map(p => p.volume).sort((a, b) => a - b)
    const actual = k.getSubShapes(readback, 'solid').map(s => k.getVolume(s)).sort((a, b) => a - b)
    if (!k.isValid(readback) || actual.length !== parts.length ||
        actual.some((v, i) => !Number.isFinite(v) || Math.abs(v - expected[i]) > 1e-6 * expected[i])) {
      throw Error('A body changed when the STEP file reopened. Check the design.')
    }
    return strToU8(source)
  } finally {
    doc.close()
  }
}

function linear(hex) {
  const value = parseInt(hex, 16) / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}
