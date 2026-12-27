import { DurableObject } from 'cloudflare:workers'
import { validateCuts } from './site/cad/cuts.mjs'
import { validate } from './site/cad/parameters.mjs'

const day = 24 * 60 * 60 * 1000
const lifetime = 30 * day
const maxBytes = 4096
const maxViews = 4096
const perMinute = 36
const perAddress = [[60000, 12], [day, 64]]

// One object per artifact. A link never changes what the next visitor opens by default.
export class Design extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec('CREATE TABLE IF NOT EXISTS views (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, data TEXT NOT NULL)')
    this.sql.exec('CREATE INDEX IF NOT EXISTS expiry ON views (expires)')
    this.sql.exec('CREATE TABLE IF NOT EXISTS quota (source TEXT NOT NULL, issued INTEGER NOT NULL)')
    this.sql.exec('CREATE INDEX IF NOT EXISTS per_source ON quota (source, issued)')
    this.sql.exec('CREATE INDEX IF NOT EXISTS by_time ON quota (issued)')
  }

  readView(id) {
    const [row] = this.sql.exec('SELECT data FROM views WHERE id = ? AND expires > ?', id, Date.now()).toArray()
    return row ? JSON.parse(row.data) : null
  }

  saveView(view, source) {
    // Cool forwards alarms to the object's host at the end of this transaction.
    return this.ctx.storage.transaction(async txn => {
      const now = Date.now()
      const retryAfter = this.#limit(now, source)
      if (retryAfter) return { retryAfter }

      this.#expire(now)
      const { count } = this.sql.exec('SELECT COUNT(*) AS count FROM views').one()
      if (count >= maxViews) return { retryAfter: Math.ceil((this.#nextExpiry() - now) / 1000) }

      const firstSource = !this.sql.exec('SELECT 1 FROM quota LIMIT 1').toArray().length
      const bytes = crypto.getRandomValues(new Uint8Array(16))
      const id = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
      this.sql.exec('INSERT INTO quota (source, issued) VALUES (?, ?)', source, now)
      this.sql.exec('INSERT INTO views (id, expires, data) VALUES (?, ?, ?)', id, now + lifetime, JSON.stringify(view))
      if (firstSource) await txn.setAlarm(Math.min(this.#nextExpiry(), now + day))
      return { id }
    })
  }

  #limit(now, source) {
    for (const [window, max] of perAddress) {
      const [row] = this.sql.exec(
        'SELECT issued FROM quota WHERE source = ? AND issued > ? ORDER BY issued DESC LIMIT 1 OFFSET ?',
        source, now - window, max - 1
      ).toArray()
      if (row) return Math.ceil((row.issued + window - now) / 1000)
    }
    const [limit] = this.sql.exec(
      'SELECT issued FROM quota WHERE issued > ? ORDER BY issued DESC LIMIT 1 OFFSET ?',
      now - 60000, perMinute - 1
    ).toArray()
    return limit && Math.ceil((limit.issued + 60000 - now) / 1000)
  }

  #expire(now) {
    this.sql.exec('DELETE FROM views WHERE expires <= ?', now)
    this.sql.exec('DELETE FROM quota WHERE issued <= ?', now - day)
  }

  alarm() {
    return this.ctx.storage.transaction(async txn => {
      const now = Date.now()
      this.#expire(now)
      const next = this.#nextExpiry()
      if (next === null) return
      const { oldest } = this.sql.exec('SELECT MIN(issued) AS oldest FROM quota').one()
      await txn.setAlarm(oldest === null ? next : Math.min(next, oldest + day))
    })
  }

  #nextExpiry() {
    return this.sql.exec('SELECT MIN(expires) AS next FROM views').one().next
  }
}

export async function serve(request, env, model) {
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
      if (!view) return missing()
      if (view.model !== model.hash) return json(410, { error: 'The model has changed since this view was saved.' })
      return json(200, view)
    }

    if (request.headers.get('origin') !== origin) return json(403, { error: 'Share a view from the site itself.' })
    const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if (type !== 'application/json') return json(415, { error: 'Send the view as application/json.' })
    const view = await readBody(request)
    if (view instanceof Response) return view
    if (!validView(view, model)) return json(400, { error: 'Check the model, dimensions and camera before sharing.' })
    // The gateway replaces x-real-ip with the visitor address. Keep only a site-specific digest.
    const address = request.headers.get('x-real-ip') ?? request.headers.get('cf-connecting-ip') ?? 'unknown'
    const source = env.DESIGN.idFromName(origin + '/' + address).toString()
    const result = await design.saveView(view, source)
    if (result.retryAfter) {
      return json(429, { error: 'Too many views were shared recently. Try again later.' }, { 'Retry-After': String(result.retryAfter) })
    }
    return json(201, result)
  } catch {
    return json(503, { error: 'Shared views are unavailable right now. Try again later.' })
  }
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

const fields = ['model', 'values', 'view', 'camera', 'selected', 'point', 'amount', 'face', 'cuts']
const modes = ['assembled', 'exploded', 'section', 'print']

function validView(data, schema) {
  if (!data || typeof data !== 'object' || Object.keys(data).some(key => !fields.includes(key))) return false
  const { model, values, view, camera, selected, point, amount, face } = data
  if (model !== schema.hash || !modes.includes(view)) return false
  if (view === 'exploded' && schema.parts.length < 2) return false
  try {
    validate(schema.fields, values)
    if (data.cuts !== undefined) validateCuts(data.cuts, schema.parts)
  } catch {
    return false
  }
  if (!Number.isFinite(amount) || amount < 0 || amount > 1) return false
  if (view === 'section' && (amount < 0.01 || amount > 0.99)) return false
  if (face !== undefined && (!point || !Number.isSafeInteger(face) || face < 0)) return false
  if (selected !== undefined && !schema.parts.includes(selected)) return false
  if (point !== undefined && (!selected || !vector(point, 3))) return false
  return vector(camera, 4) && Math.abs(Math.hypot(...camera.slice(0, 3)) - 1) <= 0.001 && camera[3] >= 0.5 && camera[3] <= 6
}

function vector(value, length) {
  return Array.isArray(value) && value.length === length && value.every(Number.isFinite)
}
