import { fields } from './source.mjs'
import { validate } from '../cad/parameters.mjs'

async function request(path, init) {
  const response = await fetch('api/views' + path, init)
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw Error('Open the live site to use shared views.')
  }
  const data = await response.json()
  if (!response.ok) throw Error(data.error || 'Shared views are unavailable. Try again later.')
  return data
}

export async function saveView(data) {
  const { id } = await request('', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  const url = new URL('./', location.href)
  url.searchParams.set('v', id)
  return url.href
}

export async function readView(model) {
  const id = new URL(location.href).searchParams.get('v')
  if (id === null) return
  if (!/^[A-Za-z0-9_-]{22}$/.test(id)) throw Error('The view link is incomplete.')
  const state = await request('/' + id)
  if (state.model !== model) throw Error('The model has changed since this view was saved.')
  validate(fields, state.values)
  if (state.camera[3] < 0.5 || state.camera[3] > 6 ||
      (state.view === 'section' && (state.amount < 0.01 || state.amount > 0.99))) {
    throw Error('This view is outside the model’s viewing range.')
  }
  return state
}
