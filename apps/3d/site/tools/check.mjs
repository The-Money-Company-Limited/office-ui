#!/usr/bin/env node
// Run inside an editable Cool 3D copy. Nothing in this directory needs npm install.
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { kernelURL, loadKernel } from '../cad/kernel.mjs'
import { design } from '../cad/parameters.mjs'
import { assemble } from '../cad/assembly.mjs'
import { preview } from '../cad/preview.mjs'
import { exportFile } from '../cad/export.mjs'

const site = await realpath(fileURLToPath(new URL('..', import.meta.url)))
const extra = process.argv[3]
if (process.argv.length > 4 || (extra && extra !== 'views.svg' && !/^[a-z][a-z0-9-]{0,63}\.stl$/.test(extra))) {
  throw Error('Use node tools/check.mjs OUTPUT [views.svg or PART.stl].')
}
const output = process.argv[2] ? resolve(process.argv[2]) : await mkdtemp(join(tmpdir(), '3d-exports-'))
// Reject even a missing path through a symlink into the site before creating directories.
let parent = output
while (true) {
  try {
    outside(await realpath(parent))
    break
  } catch (error) {
    if (error.code !== 'ENOENT' || parent === dirname(parent)) throw error
    parent = dirname(parent)
  }
}
await mkdir(output, { recursive: true })
outside(await realpath(output))
const cache = join(site, 'preview.gz')
await rm(cache, { force: true })
await rm(join(site, 'views.png'), { force: true })

const source = await readFile(join(site, 'model.mjs'))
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
  for (const p of parts) console.log(' ', p.id, mm(p.volume) + ' mm³')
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
  await Promise.all([
    extra && writeFile(join(output, extra), additional),
    writeFile(join(output, 'result.step'), step),
    writeFile(join(output, 'result.3mf'), print),
    writeFile(join(output, 'views.png'), drawing),
    writeFile(join(site, 'views.png'), drawing),
    writeFile(cache, data),
  ])
  console.log('Valid solids, no overlaps. Default STEP reopened. Print meshes closed at default and individual limits.')
  console.log('Updated preview.gz. Exports and views.png in', output)
} catch (error) {
  console.error('Check failed.', error.message)
  process.exitCode = 1
} finally {
  k[Symbol.dispose]()
}

function outside(folder) {
  const path = relative(site, folder)
  if (path !== '..' && !path.startsWith('..' + sep)) throw Error('Write exports outside the site, e.g. node tools/check.mjs ..')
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
