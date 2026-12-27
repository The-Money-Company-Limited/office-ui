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

// Each document owns one CAD worker. Closing a file releases its kernel and file bytes.
export function engine({ source, file, blank, title, defaults }, cache) {
  let worker, full, pending

  function stop(reason = 'Cancelled.') {
    worker?.terminate()
    worker = undefined
    pending?.(Error(reason))
  }

  async function run({ state, fraction, format, slicer }) {
    const { values, cuts } = state
    if (!format && fraction === undefined && full?.state === state) return full.mesh
    if (cache && !format && !cuts.length && Object.entries(defaults).every(([k, v]) => values[k] === v)) {
      if (fraction === undefined) return cache.solid
      if (fraction === 0.5) return cache.section
    }
    if (pending) throw Error('Wait for the previous operation to finish.')
    worker ??= new Worker(new URL('../cad/worker.mjs', import.meta.url), { type: 'module' })
    const timer = setTimeout(() => stop('The CAD engine took too long. Try fewer parts or simpler details.'), 45000)
    try {
      const data = await new Promise((resolve, reject) => {
        pending = reject
        worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data.result)
        worker.onerror = () => stop('Could not run the CAD engine. Check the file and your connection.')
        worker.onmessageerror = () => stop('Could not read the CAD result.')
        worker.postMessage({ values, cuts, fraction, format, slicer, source, file, blank, title })
      })
      if (!format && fraction === undefined) full = { state, mesh: data }
      return data
    } finally {
      pending = undefined
      clearTimeout(timer)
    }
  }

  return { run, stop }
}
