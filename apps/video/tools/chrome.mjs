// A Chrome with nothing installed for it: the one this computer already has, spoken to over a pipe.

import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

const APPS = ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Brave Browser', 'Google Chrome Canary']
const COMMANDS = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'chrome.exe', 'msedge.exe']
const CACHES = ['.cache/puppeteer', '.cache/ms-playwright', 'Library/Caches/ms-playwright']
const BINARIES = new Set(['chrome-headless-shell', 'headless_shell', 'chrome', 'Google Chrome for Testing', 'Chromium'])

// Where browser tools keep the ones they download.
function cached(folder, depth = 6) {
  if (!depth || !existsSync(folder)) return null
  for (const entry of readdirSync(folder, { withFileTypes: true }).sort((one, other) => other.name.localeCompare(one.name, 'en', { numeric: true }))) {
    const path = join(folder, entry.name)
    if (entry.isFile() && BINARIES.has(entry.name)) return path
    const found = entry.isDirectory() ? cached(path, depth - 1) : null
    if (found) return found
  }
  return null
}

// findChrome is the browser to use, or null: CHROME when it is set, an installed one, or one a browser tool downloaded.
export function findChrome() {
  if (process.env.CHROME) return process.env.CHROME
  const windows = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean)
  const places = [
    ...APPS.map((name) => `/Applications/${name}.app/Contents/MacOS/${name}`),
    ...(process.env.PATH || '').split(delimiter).flatMap((folder) => COMMANDS.map((command) => join(folder, command))),
    ...windows.flatMap((folder) => [join(folder, 'Google/Chrome/Application/chrome.exe'), join(folder, 'Microsoft/Edge/Application/msedge.exe')])
  ]
  return places.find((place) => existsSync(place)) ?? CACHES.map((folder) => cached(join(homedir(), folder))).find(Boolean) ?? null
}

// openPage starts the browser, out of sight and with a profile of its own, and answers its one page.
export async function openPage(chrome, { width, height, scale = 1 }) {
  const profile = await mkdtemp(join(tmpdir(), 'video-chrome-'))
  // Anything the page loads from the internet goes through this computer's proxy; the page itself is served here.
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy
  const browser = spawn(chrome, [
    '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--font-render-hinting=none',
    ...(process.getuid?.() === 0 || process.platform === 'linux' ? ['--no-sandbox'] : []),
    ...(proxy ? [`--proxy-server=${proxy}`, '--proxy-bypass-list=127.0.0.1;localhost'] : []),
    'about:blank'
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  const [, , , input, output] = browser.stdio

  let id = 0
  const waiting = new Map()
  const errors = [] // what went wrong on the page: a script that threw, a file that is not there
  const fail = (error) => {
    for (const { reject } of waiting.values()) reject(error)
    waiting.clear()
  }
  let rest = ''
  output.setEncoding('utf8').on('data', (chunk) => {
    const messages = (rest + chunk).split('\0')
    rest = messages.pop()
    for (const message of messages.map((each) => JSON.parse(each))) {
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
      if (message.method === 'Log.entryAdded' && message.params.entry.source === 'network' && message.params.entry.level === 'error') errors.push(`${message.params.entry.url}: ${message.params.entry.text}`)
      const call = waiting.get(message.id)
      waiting.delete(message.id)
      if (message.error) call?.reject(new Error(message.error.message))
      else call?.resolve(message.result)
    }
  })
  input.on('error', fail)
  browser.on('error', fail).on('exit', () => fail(new Error(`${chrome} closed`)))
  const call = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject })
    input.write(JSON.stringify({ id, method, params, sessionId }) + '\0')
  })

  const { targetId } = await call('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true })
  const send = (method, params) => call(method, params, sessionId)
  const size = (width, height, scale) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
  await Promise.all([size(width, height, scale), send('Runtime.enable'), send('Log.enable')])

  // run evaluates a function in the page.
  async function run(work, ...args) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: `(${work})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  return {
    size, run, errors,
    go: (url) => send('Page.navigate', { url }),
    until: async (test, message, ms = 20000) => {
      for (const end = Date.now() + ms; ; await new Promise((resolve) => setTimeout(resolve, 50))) {
        if (await run(test).catch(() => false)) return
        if (Date.now() > end) throw new Error(message)
      }
    },
    shot: async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'),
    close: async () => {
      if (browser.exitCode === null && browser.signalCode === null) {
        const gone = new Promise((resolve) => browser.once('exit', resolve))
        call('Browser.close').catch(() => {})
        await gone
      }
      await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
    }
  }
}
