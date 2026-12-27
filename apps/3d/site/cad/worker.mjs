import { kernelURL, loadKernel } from './kernel.mjs'
import { design } from './parameters.mjs'
import { assemble } from './assembly.mjs'
import { preview } from './preview.mjs'
import { exportFile } from './export.mjs'
import { stock } from './stock.mjs'
import { readStep } from './read-step.mjs'

let kernel, key, model, recipe

async function open({ source, file, blank, title }) {
  if (file) {
    const bytes = await file.arrayBuffer()
    return design({ title, dimensions: {}, build: ({ k, part }) => readStep(k, bytes, part) })
  }
  if (blank) return stock(blank)
  return design(await import(source))
}

self.onmessage = async ({ data }) => {
  const { values, cuts, fraction, format } = data
  try {
    recipe ??= await open(data)
    if (!kernel) {
      const response = await fetch(kernelURL)
      if (!response.ok) throw Error('Could not load the CAD engine. Check your connection.')
      kernel = await loadKernel(await response.arrayBuffer())
    }
    const next = JSON.stringify([values, cuts])
    if (next !== key) {
      model = assemble(kernel, recipe, values, cuts)
      key = next
    }
    if (format) {
      const bytes = exportFile(kernel, model, format, data.slicer)
      self.postMessage({ result: bytes }, [bytes.buffer])
    } else {
      const result = preview(kernel, model, fraction)
      const buffers = result.parts.flatMap(({ mesh }) => mesh
        ? [mesh.positions.buffer, mesh.normals.buffer, mesh.indices.buffer] : [])
      self.postMessage({ result }, buffers)
    }
  } catch (error) {
    // A failed rebuild can invalidate the old handles and leave new ones allocated.
    key = model = undefined
    kernel?.releaseAll()
    self.postMessage({ error: error.message || 'Could not build the solid. Check the dimensions.' })
  }
}
