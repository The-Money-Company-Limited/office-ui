import { randomUUID } from 'node:crypto'
import { link, lstat, mkdir, mkdtemp, open, realpath, rename, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'

// Preserve earlier results before checking. A failed build must never look ready to deliver.
export async function prepareExports(site, directory, names) {
  const output = directory ? resolve(directory) : await mkdtemp(join(tmpdir(), '3d-exports-'))
  let parent = output
  while (true) {
    try {
      outside(site, await realpath(parent))
      break
    } catch (error) {
      if (error.code !== 'ENOENT' || parent === dirname(parent)) throw error
      parent = dirname(parent)
    }
  }
  await mkdir(output, { recursive: true })
  const folder = await realpath(output)
  outside(site, folder)

  const prior = []
  // Other STL files can belong to another job, even when they share this output folder.
  for (const name of names) {
    try {
      const stat = await lstat(join(folder, name))
      if (!stat.isFile()) throw Error('Choose a fresh export folder. ' + name + ' is not a regular file.')
      prior.push(name)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  if (prior.length) {
    const backup = await mkdtemp(join(folder, 'previous-3d-'))
    console.log('Saving earlier files in', backup)
    for (const name of prior) await rename(join(folder, name), join(backup, name))
  }
  return folder
}

function outside(site, folder) {
  const path = relative(site, folder)
  if (path !== '..' && !path.startsWith('..' + sep)) throw Error('Write exports outside the site, e.g. node tools/check.mjs ..')
}

// Link a completed file into place. A competing export or symlink wins without being overwritten.
export async function writeNew(file, data) {
  const folder = dirname(file)
  if (await realpath(folder) !== folder) throw Error('The output folder changed during the build.')
  const temp = join(folder, '.cool-' + randomUUID() + '.tmp')
  const handle = await open(temp, 'wx')
  try {
    await handle.writeFile(data).finally(() => handle.close())
    await link(temp, file)
  } finally {
    await unlink(temp)
  }
}
