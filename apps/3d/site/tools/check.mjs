#!/usr/bin/env node
// Run inside an editable Cool 3D copy. Nothing in this directory needs npm install.
import { createHash } from 'node:crypto'
import { mkdir, readFile, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { kernelURL, loadKernel } from '../cad/kernel.mjs'
import { design } from '../cad/parameters.mjs'
import { assemble } from '../cad/assembly.mjs'
import { preview } from '../cad/preview.mjs'
import { exportFile } from '../cad/export.mjs'
import { prepareExports, writeNew } from './exports.mjs'

const site = await realpath(fileURLToPath(new URL('..', import.meta.url)))
const extra = process.argv[3]
if (process.argv.length > 4 || (extra && extra !== 'views.svg' && !/^[a-z][a-z0-9-]{0,63}\.stl$/.test(extra))) {
  throw Error('Use node tools/check.mjs OUTPUT [views.svg or PART.stl].')
}
const names = ['result.step', 'result.3mf', 'views.png', extra].filter(Boolean)
const output = await prepareExports(site, process.argv[2], names)
const api = join(site, 'api')
await mkdir(api, { recursive: true })
if (await realpath(api) !== api) throw Error('Keep the api directory inside the design folder.')
const service = join(api, 'views.js')
await rm(service, { force: true })
const cache = join(site, 'preview.gz')
await rm(cache, { force: true })
await rm(join(site, 'views.png'), { force: true })

const modelFile = join(site, 'model.mjs')
const source = await readFile(modelFile)
const hash = createHash('sha256').update(source).digest('hex')
const recipe = design(await import('data:text/javascript;base64,' + source.toString('base64')))
const { defaults, fields } = recipe
const k = await loadKernel(await readFile(kernelURL))
try {
  const model = assemble(k, recipe, defaults)
  const { parts, bounds } = model
  const ids = parts.map(p => p.id).join(', ')
  const size = ['x', 'y', 'z'].map(a => mm(bounds[a + 'max'] - bounds[a + 'min']))
  console.log(model.title, size.join(' × ') + ' mm', defaults)
  for (const p of parts) {
    const options = []
    if (p.supports === 'auto') options.push('auto supports')
    if (p.brimWidth) options.push(p.brimWidth + ' mm outer brim')
    const request = options.length ? ' · 3MF requests ' + options.join(' and ') + ' in PrusaSlicer' : ''
    console.log(' ', p.id, mm(p.volume) + ' mm³' + request)
  }
  lengths(model)

  const solid = preview(k, model)
  const section = preview(k, model, 0.5)
  const data = gzipSync(JSON.stringify({ hash, solid, section }, compact))
  const step = exportFile(k, model, 'step')
  const print = exportFile(k, model, '3mf')
  const additional = extra && exportFile(k, model, extra === 'views.svg' ? 'svg' : extra)
  const all = k.makeCompound(parts.map(p => p.shape))
  const drawing = await k.toMultiviewPNG(all, { width: 420, height: 320, strokeWidth: 1.5 })

  for (const { key, value, min, max } of fields) {
    for (const n of [min, max]) {
      if (n === value) continue
      const variant = assemble(k, recipe, { ...defaults, [key]: n })
      if (variant.parts.map(p => p.id).join(', ') !== ids) throw Error('Keep the same part ids and order at every size.')
      exportFile(k, variant, '3mf')
      console.log(key + ' = ' + n + ' mm passed')
      lengths(variant)
    }
  }
  const checked = {
    hash, parts: parts.map(p => p.id),
    fields: fields.map(({ key, min, max, step }) => ({ key, min, max, step })),
  }
  const worker = await readFile(join(site, 'tools/views.txt'), 'utf8')
  if (!(await readFile(modelFile)).equals(source)) {
    throw Error('The model changed while checking it. Run the check again.')
  }
  await Promise.all([
    extra && writeNew(join(output, extra), additional),
    writeNew(join(output, 'result.step'), step),
    writeNew(join(output, 'result.3mf'), print),
    writeNew(join(output, 'views.png'), drawing),
    writeNew(join(site, 'views.png'), drawing),
    writeNew(cache, data),
  ])
  // cool.json requires the worker. Only a complete check should be publishable.
  await writeNew(service, 'const checkedModel = ' + JSON.stringify(checked) + '\n' + worker)
  console.log('Valid solids, no overlaps. Default STEP reopened. Print meshes closed at default and individual limits.')
  console.log('Updated preview.gz. Wrote ' + names.join(', ') + ' to', output)
} catch (error) {
  console.error('Check failed.', error.message)
  process.exitCode = 1
} finally {
  k[Symbol.dispose]()
}

function compact(_, value) {
  return ArrayBuffer.isView(value) ? Array.from(value, mm) : value
}

function mm(n) {
  return +n.toFixed(5)
}

function lengths(model) {
  for (const [label, length] of model.measurements) console.log(' ', label, mm(length) + ' mm')
}
