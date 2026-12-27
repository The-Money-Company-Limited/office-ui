import { defaults, source } from './source.mjs'

// The small default meshes open without loading WebAssembly. A changed recipe invalidates both.
export async function readPreview(hash) {
  try {
    const response = await fetch('preview.gz')
    if (response.ok) {
      const data = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json()
      if (data.hash === hash) return data
    }
  } catch {
    // An interrupted download can still be regenerated locally from the exact model.
  }
}

export function engine(cache) {
  let worker, full

  // The UI waits for one transaction at a time. While dragging, only the latest input is queued.
  return function run(job) {
    const { values, fraction, format } = job
    if (!format && fraction === undefined && full?.values === values) {
      return Promise.resolve(full.mesh)
    }
    if (cache && !format && Object.keys(defaults).every(k => defaults[k] === values[k])) {
      if (fraction === undefined) return Promise.resolve(cache.solid)
      if (fraction === 0.5) return Promise.resolve(cache.section)
    }
    worker ??= new Worker(new URL('../cad/worker.mjs', import.meta.url), { type: 'module' })
    return new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => {
        if (data.error) return reject(Error(data.error))
        if (!format && fraction === undefined) full = { values, mesh: data.result }
        resolve(data.result)
      }
      worker.onerror = () => {
        worker.terminate()
        worker = null
        reject(Error('The CAD engine could not start. Check your connection and reload.'))
      }
      worker.postMessage({ ...job, source })
    })
  }
}
