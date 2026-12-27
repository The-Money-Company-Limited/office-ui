import { design } from '../cad/parameters.mjs'

// The tab and its lazy worker import the very same bytes, even if the site is republished.
const response = await fetch('model.mjs', { cache: 'no-store' })
if (!response.ok) throw Error('The model source is missing. Republish the complete folder.')
const bytes = await response.arrayBuffer()
const digest = await crypto.subtle.digest('SHA-256', bytes)
export const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
const source = URL.createObjectURL(new Blob([bytes], { type: 'text/javascript' }))
const { title, fields, defaults } = design(await import(source))
export const published = { title, fields, defaults, source, hash }
