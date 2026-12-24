// The video as a film: its page on this computer, without the controls, at any moment. For check.mjs and export.mjs.

import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { openPage } from './chrome.mjs'

const TEMPLATE = 'https://video.cool.computer/'
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2', '.woff': 'font/woff' }

// get reads a URL with curl, which goes through this computer's proxy as other programs do (Node's own fetch does not).
const get = async (url, headers = []) => (await promisify(execFile)('curl', ['-fsSL', '--max-time', '20', ...headers.flatMap((header) => ['-H', header]), url], { maxBuffer: 16 << 20 })).stdout

// The drawings are drawn by the Cool Computers comment script, as on the site: this is the one sites are served today.
async function commentScript() {
  const page = await get(TEMPLATE, ['sec-fetch-dest: document', 'accept: text/html'])
  return get(/<script src="([^"]+\/__cool\/comments\.[0-9a-f]+\.js)"/.exec(page)[1])
}

// Comments off, and a document version, as a video site is served: the script draws the video's drawings and shows no
// comment controls.
const TAG = '<script src="/__cool/comments.js" data-comments="off" data-document-version="1"></script>'

async function serve(folder) {
  const script = await commentScript().catch(() => null)
  const root = resolve(folder) + sep
  const server = createServer(async (request, response) => {
    try {
      const path = decodeURIComponent(new URL(request.url, 'http://local').pathname)
      if (path === '/__cool/comments.js') return response.writeHead(200, { 'content-type': 'text/javascript' }).end(script)
      const file = resolve(root, path === '/' ? 'index.html' : `.${path}`)
      if (!file.startsWith(root)) throw new Error('outside the video')
      let body = await readFile(file)
      if (path === '/' && script) body = Buffer.from(body.toString('utf8').replace(/<head>/i, (head) => head + TAG))
      response.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream' }).end(body)
    } catch {
      response.writeHead(404).end()
    }
  })
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
  return { url: `http://127.0.0.1:${server.address().port}/`, drawings: script !== null, close: () => server.close() }
}

export const SIZE = { width: 1280, height: 720 }

export async function openFilm(folder, chrome, scale) {
  const site = await serve(folder)
  const page = await openPage(chrome, { ...SIZE, scale })
  const close = async () => {
    await page.close()
    site.close()
  }
  try {
    await page.go(site.url)
    await page.until(() => Boolean(window.__video), 'the video did not start: is player/player.js on the page, and video.json beside it?')
    await page.run(() => {
      document.body.classList.add('is-film')
      window.dispatchEvent(new Event('resize'))
    })
  } catch (error) {
    await close()
    throw error
  }
  return {
    run: page.run, size: page.size, close,
    sheet: page.shot,
    drawings: site.drawings,
    // shot is the film at a moment, once the comment script has drawn it.
    shot: async (ms) => {
      await page.run((at) => new Promise((resolve) => {
        window.__video.seek(at)
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      }), ms)
      return page.shot()
    }
  }
}
