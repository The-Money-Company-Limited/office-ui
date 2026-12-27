import { kernelURL, loadKernel } from './kernel.mjs'
import { design } from './parameters.mjs'
import { assemble } from './assembly.mjs'
import { preview } from './preview.mjs'
import { exportFile } from './export.mjs'

let kernel, key, model, recipe

self.onmessage = async ({ data: { values, fraction, format, source } }) => {
  try {
    recipe ??= design(await import(source))
    if (!kernel) {
      const response = await fetch(kernelURL)
      if (!response.ok) throw Error('Could not load the CAD engine. Check your connection.')
      kernel = await loadKernel(await response.arrayBuffer())
    }
    const next = JSON.stringify(values)
    if (next !== key) {
      model = assemble(kernel, recipe, values)
      key = next
    }
    if (format) {
      const bytes = exportFile(kernel, model, format)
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
