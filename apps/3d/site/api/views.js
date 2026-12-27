import { DurableObject } from 'cloudflare:workers'

const lifetime = 30 * 24 * 60 * 60 * 1000
const maxBytes = 4096
const maxViews = 4096
const perMinute = 12

// One object per artifact. A link never changes what the next visitor opens by default.
export class Design extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec('CREATE TABLE IF NOT EXISTS views (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, data TEXT NOT NULL)')
    this.sql.exec('CREATE INDEX IF NOT EXISTS expiry ON views (expires)')
  }

  readView(id) {
    const [row] = this.sql.exec('SELECT data FROM views WHERE id = ? AND expires > ?', id, Date.now()).toArray()
    return row ? JSON.parse(row.data) : null
  }

  async saveView(view) {
    const now = Date.now()
    const expires = now + lifetime
    // Check the rolling window and insert together, before yielding to another request.
    const [limit] = this.sql.exec(
      'SELECT expires FROM views WHERE expires > ? ORDER BY expires DESC LIMIT 1 OFFSET ?',
      expires - 60000, perMinute - 1
    ).toArray()
    if (limit) return { retryAfter: Math.ceil((limit.expires - expires + 60000) / 1000) }

    this.sql.exec('DELETE FROM views WHERE expires <= ?', now)
    const { count } = this.sql.exec('SELECT COUNT(*) AS count FROM views').one()
    if (count >= maxViews) return { retryAfter: Math.ceil((this.#nextExpiry() - now) / 1000) }

    const bytes = crypto.getRandomValues(new Uint8Array(16))
    const id = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
    // Issue the insert and first alarm before yielding so storage commits them together.
    this.sql.exec('INSERT INTO views (id, expires, data) VALUES (?, ?, ?)', id, expires, JSON.stringify(view))
    if (!count) await this.ctx.storage.setAlarm(expires)
    return { id }
  }

  async alarm() {
    this.sql.exec('DELETE FROM views WHERE expires <= ?', Date.now())
    const next = this.#nextExpiry()
    if (next !== null) await this.ctx.storage.setAlarm(next)
  }

  #nextExpiry() {
    return this.sql.exec('SELECT MIN(expires) AS next FROM views').one().next
  }
}

export default {
  async fetch(request, env) {
    const { origin, pathname } = new URL(request.url)
    const match = /^\/api\/views\/([A-Za-z0-9_-]{22})$/.exec(pathname)
    if (!match && pathname !== '/api/views') return missing()
    const method = match ? 'GET' : 'POST'
    if (request.method !== method) return json(405, { error: `Use ${method} for this address.` }, { Allow: method })
    if (!env.DESIGN) return json(503, { error: 'Open the live site to share a view.' })
    try {
      const design = env.DESIGN.getByName('model')
      if (match) {
        const view = await design.readView(match[1])
        return view ? json(200, view) : missing()
      }

      if (request.headers.get('origin') !== origin) return json(403, { error: 'Share a view from the site itself.' })
      const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
      if (type !== 'application/json') return json(415, { error: 'Send the view as application/json.' })
      const view = await readBody(request)
      if (view instanceof Response) return view
      if (!validView(view)) return json(400, { error: 'Check the model, dimensions and camera before sharing.' })
      const result = await design.saveView(view)
      if (result.retryAfter) {
        return json(429, { error: 'This site has reached its limit for shared views. Try again later.' }, { 'Retry-After': String(result.retryAfter) })
      }
      return json(201, result)
    } catch {
      return json(503, { error: 'Shared views are unavailable right now. Try again later.' })
    }
  },
}

function json(status, data, headers) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', ...headers } })
}

function missing() {
  return json(404, { error: 'This view has expired or the link is incorrect.' })
}

async function readBody(request) {
  const tooLarge = () => json(413, { error: `A shared view can contain up to ${maxBytes} bytes.` })
  if (Number(request.headers.get('content-length')) > maxBytes) return tooLarge()
  if (!request.body) return null
  const bytes = new Uint8Array(maxBytes)
  let length = 0
  for await (const chunk of request.body) {
    if (length + chunk.byteLength > maxBytes) return tooLarge()
    bytes.set(chunk, length)
    length += chunk.byteLength
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)))
  } catch {
    return json(400, { error: 'The view must be valid JSON.' })
  }
}

const fields = ['model', 'values', 'view', 'camera', 'selected', 'point', 'amount', 'face']
const modes = ['assembled', 'exploded', 'section', 'print']

function validView(data) {
  if (!data || typeof data !== 'object' || Object.keys(data).some(key => !fields.includes(key))) return false
  const { model, values, view, camera, selected, point, amount, face } = data
  if (typeof model !== 'string' || !/^[0-9a-f]{64}$/.test(model) || !modes.includes(view)) return false
  if (!values || typeof values !== 'object' || Array.isArray(values)) return false
  const params = Object.entries(values)
  if (params.length > 24) return false
  for (const [name, value] of params) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(name) || !Number.isFinite(value)) return false
    if (name === 'prototype' || Object.hasOwn(Object.prototype, name)) return false
  }
  if (!Number.isFinite(amount) || amount < 0 || amount > 1) return false
  if (view === 'section' && (amount < 0.01 || amount > 0.99)) return false
  if (face !== undefined && (!point || !Number.isSafeInteger(face) || face < 0)) return false
  if (selected !== undefined && (typeof selected !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(selected))) return false
  if (point !== undefined && (!selected || !vector(point, 3))) return false
  return vector(camera, 4) && Math.abs(Math.hypot(...camera.slice(0, 3)) - 1) <= 0.001 && camera[3] >= 0.5 && camera[3] <= 6
}

function vector(value, length) {
  return Array.isArray(value) && value.length === length && value.every(Number.isFinite)
}
