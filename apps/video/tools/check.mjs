// Looks at this video before anyone else does: one picture of every step as it ends, and what is wrong with it, each
// with what to do about it.
//
//   node tools/check.mjs [<folder>]
//
// It uses the Chrome this computer has (or CHROME=<path>), and installs nothing. Without one it checks video.json alone.

import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findChrome } from './chrome.mjs'
import { openFilm } from './film.mjs'

const folder = resolve(process.argv[2] ?? fileURLToPath(new URL('..', import.meta.url)))
const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

function print(steps, problems) {
  console.log(`${steps.length} steps, ${clock(steps.at(-1)?.until ?? 0)}\n`)
  steps.forEach(({ at, until, say }, index) => console.log(`${String(index + 1).padStart(3)}  ${clock(at)}  ${((until - at) / 1000).toFixed(1).padStart(4)} s  ${say || '(says nothing)'}`))
  console.log(problems.length ? `\nTo fix:\n${problems.map((problem) => `- ${problem}`).join('\n')}` : '\nNothing to fix.')
  if (problems.length) process.exitCode = 1
}

let video
try {
  video = JSON.parse(await readFile(join(folder, 'video.json'), 'utf8'))
} catch (error) {
  console.error(`${join(folder, 'video.json')}: ${error.message}`)
  process.exit(1)
}

// Without a browser to look with, only video.json can be checked.
async function readOnly(why) {
  const { faults, plan } = await import('../player/plan.js')
  print(plan(video).steps.map(({ step, ...timing }) => ({ ...timing, say: step.say })), faults(video))
  console.log(`\nOnly video.json was checked, not the page: ${why}`)
}

// look makes the sheet: each step as it ends, with its number and when it starts.
async function look(film, steps) {
  const shots = []
  for (const { settled } of steps) shots.push((await film.shot(settled)).toString('base64'))
  const columns = steps.length > 8 ? 3 : 2
  const width = columns === 3 ? 520 : 760
  const height = Math.round((width * 9) / 16)
  await film.size(columns * (width + 16) + 16, Math.ceil(steps.length / columns) * (height + 44) + 16, 1)
  await film.run((shots, width, height) => {
    document.open()
    document.write(`<body style="margin:16px 0 0 16px;display:flex;flex-wrap:wrap;gap:16px;background:#fff;font:16px system-ui">${shots.map(({ png, label }) => `<figure style="margin:0;width:${width}px"><figcaption style="height:28px">${label}</figcaption><img width="${width}" height="${height}" style="display:block;outline:1px solid #ccc" src="data:image/png;base64,${png}"></figure>`).join('')}`)
    document.close()
    return Promise.all([...document.images].map((image) => image.decode()))
  }, shots.map((png, index) => ({ png, label: `${index + 1} &nbsp; ${clock(steps[index].at)}` })), width, height)
  const sheet = join(await mkdtemp(join(tmpdir(), 'video-check-')), 'steps.png')
  await writeFile(sheet, await film.sheet())
  return sheet
}

const chrome = findChrome()
const film = chrome && (await openFilm(folder, chrome, 1).catch((error) => {
  readOnly(`Chrome could not start here (${error.message}). In a sandbox, run this again outside it.`)
}))
if (!chrome) await readOnly('there is no Chrome on this computer. Set CHROME=<path to one>, or look at the published video.')
if (film) {
  try {
    await film.start()
    const { steps, problems } = await film.run(() => ({ steps: window.__video.steps, problems: window.__video.problems() }))
    const sheet = await look(film, steps)
    print(steps, [...problems, ...film.errors()])
    if (!film.drawings) console.log('\nThe drawings could not be shown: video.cool.computer did not answer.')
    console.log(`\nLook at every step: ${sheet}`)
  } catch (error) {
    console.error([error.message, ...film.errors()].join('\n'))
    process.exitCode = 1
  } finally {
    await film.close()
  }
}
