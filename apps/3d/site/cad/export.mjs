import { strToU8 } from '../vendor/zip.mjs'
import { step } from './step.mjs'
import { stl, print3mf } from './printing.mjs'

export function exportFile(k, model, format, slicer) {
  const mark = k.checkpoint()
  try {
    if (format === 'step') return step(k, model)
    if (format === '3mf') return print3mf(k, model, slicer)
    if (format === 'svg') {
      const all = k.makeCompound(model.parts.map(p => p.shape))
      return strToU8(k.toMultiviewSVG(all, { width: 620, height: 470, strokeWidth: 1.35 }))
    }
    const part = model.parts.find(p => format === p.id + '.stl')
    if (!part) throw Error('Select a part or a file format.')
    return stl(k, part)
  } finally {
    k.releaseSince(mark)
  }
}
