// Films this video into an MP4, frame by frame, on a computer with Chrome and FFmpeg (template.md: "An MP4"). Nothing
// runs in real time: each frame is the page shown at its moment, so a slow machine makes a slow export, never a jumpy
// one.
//
//   node tools/export.mjs <out.mp4> [<folder>]

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findChrome } from './chrome.mjs'
import { SIZE, openFilm } from './film.mjs'

const FPS = 30
const SCALE = 1.5 // 1920 by 1080

const [out, folder = fileURLToPath(new URL('..', import.meta.url))] = process.argv.slice(2)
if (!out) {
  console.error('Usage: node tools/export.mjs <out.mp4> [<folder>]')
  process.exit(2)
}
const chrome = findChrome()
if (!chrome) {
  console.error('There is no Chrome on this computer. Install one, or set CHROME=<path to one>.')
  process.exit(1)
}

const film = await openFilm(resolve(folder), chrome, SCALE)
try {
  await film.start()
  if (!film.drawings) throw new Error('video.cool.computer did not answer, so the drawings cannot be filmed. Run this again.')
  const { duration, problems } = await film.run(() => ({ duration: window.__video.duration, problems: window.__video.problems() }))
  for (const problem of problems) console.warn(problem)

  // The same moment must look the same whatever was shown before it. A page that moves something on its own clock does
  // not, and its film would flicker.
  const digest = async (ms) => createHash('sha256').update(await film.shot(ms)).digest('hex')
  const probes = [0.2, 0.5, 0.8].map((part) => Math.round(duration * part))
  const first = []
  for (const ms of probes) first.push(await digest(ms))
  const moved = []
  for (const [index, ms] of [...probes.entries()].reverse()) if ((await digest(ms)) !== first[index]) moved.unshift(ms)
  if (moved.length) console.warn(`The page looked different at ${moved.map((ms) => `${(ms / 1000).toFixed(1)} s`).join(', ')} when shown twice: something on it moves on its own clock, and the film may flicker there.`)

  const ffmpeg = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] })
  const done = new Promise((resolve, reject) => {
    ffmpeg.on('error', reject)
    ffmpeg.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))))
  })
  let failed = null // ffmpeg stopping early ends the filming, with its reason
  done.catch((error) => (failed = error))
  ffmpeg.stdin.on('error', () => {})
  const frames = Math.ceil((duration / 1000) * FPS)
  for (let frame = 0; frame < frames && !failed; frame++) {
    const picture = await film.shot((frame * 1000) / FPS)
    if (!ffmpeg.stdin.write(picture)) await Promise.race([once(ffmpeg.stdin, 'drain'), done])
    if (frame % (FPS * 5) === 0) console.log(`${Math.round((frame / frames) * 100)}%`)
  }
  ffmpeg.stdin.end()
  await done
  console.log(`${out}: ${(duration / 1000).toFixed(1)} s, ${SIZE.width * SCALE} by ${SIZE.height * SCALE}`)
} finally {
  await film.close()
}
