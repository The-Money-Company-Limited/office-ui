import { OcctKernel } from '../vendor/occt.mjs'

export const kernelURL = new URL('../vendor/kernel.gz', import.meta.url)

export async function loadKernel(bytes) {
  const decoded = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return OcctKernel.init({ wasm: await new Response(decoded).arrayBuffer() })
}
