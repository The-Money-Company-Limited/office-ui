import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Run the generated release with the bindings declared in its own cool.json.
export async function release(site, mode = 'live') {
  const declaration = JSON.parse(await readFile(join(site, 'cool.json'), 'utf8'))
  const [name] = declaration.objects
  const contents = await readFile(join(site, declaration.functions), 'utf8')
  const config = {
    name: 'cad', compatibilityDate: '2026-07-13',
    manifest: { mainModule: 'views.js', modules: { 'views.js': { type: 'esm', contents } } },
    exports: { [name]: { type: 'durable-object', storage: 'sqlite' } },
    env: mode === 'live' ? { [name.toUpperCase()]: { type: 'durable-object', worker: 'cad', exportName: name } } : {},
  }
  return { cf: false, logRequests: false, unsafeInspectDurableObjects: true, workers: [{ config }] }
}
