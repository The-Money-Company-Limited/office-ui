import { defaults } from '../cad/parameters.mjs'

export async function fingerprint() {
  const response = await fetch('model.mjs')
  if (!response.ok) throw Error('The model source is missing. Republish the complete folder.')
  const hash = await crypto.subtle.digest('SHA-256', await response.arrayBuffer())
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}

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
  let worker

  // The UI waits for one transaction at a time. While dragging, only the latest input is queued.
  return function run(job) {
    const { values, fraction, format } = job
    if (cache && !format && Object.keys(defaults).every(k => defaults[k] === values[k])) {
      if (fraction === undefined) return Promise.resolve(cache.solid)
      if (fraction === 0.5) return Promise.resolve(cache.section)
    }
    worker ??= new Worker(new URL('../cad/worker.mjs', import.meta.url), { type: 'module' })
    return new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data.result)
      worker.onerror = () => {
        worker.terminate()
        worker = null
        reject(Error('The CAD engine could not start. Check your connection and reload.'))
      }
      worker.postMessage(job)
    })
  }
}
