// Isolate the numerical solver so switching parts or tests can cancel it immediately.
self.onmessage = async ({ data: { kind, part, settings } }) => {
  try {
    if (kind === 'load') {
      const { estimate } = await import('./elasticity.mjs')
      const result = estimate(part, settings)
      const { positions, offsets, stress } = result.skin
      self.postMessage({ result }, [result.stress.buffer, positions.buffer, offsets.buffer, stress.buffer])
    } else {
      const { drop } = await import('./drop.mjs')
      self.postMessage({ result: await drop(part, settings) })
    }
  } catch (error) {
    self.postMessage({ error: error.message || 'The test could not run on this part.' })
  }
}
