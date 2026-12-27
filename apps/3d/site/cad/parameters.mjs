export function design({ title, dimensions, build, instructions }) {
  if (!printable(title)) throw Error('Give the model a printable title.')
  if (!dimensions || typeof dimensions !== 'object' || Array.isArray(dimensions) || typeof build !== 'function') {
    throw Error('Export dimensions and a build function from model.mjs.')
  }
  const fields = Object.entries(dimensions).map(field)
  if (fields.length > 24) throw Error('Choose up to 24 dimensions to edit.')
  const defaults = Object.fromEntries(fields.map(d => [d.key, d.value]))
  return { title: title.trim(), build, fields, defaults, instructions }
}

// Labels must survive STEP, XML and the browser.
export function printable(value) {
  return typeof value === 'string' && value.trim().length > 0 && !/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/u.test(value)
}

function field([key, spec]) {
  if (!/^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(key) || key in Object.prototype || key === 'prototype') {
    throw Error('Choose a simple parameter name instead of ' + key + '.')
  }
  if (!Array.isArray(spec) || spec.length !== 5) throw Error(key + ' needs [label, value, min, max, step].')
  const [label, value, min, max, step] = spec
  if (!printable(label) || ![min, max, step, value].every(Number.isFinite)
      || min >= max || value < min || value > max || step <= 0 || step > max - min) {
    throw Error(key + ' needs a label, an initial value in range and a positive step.')
  }
  if (!onStep(value, min, step) || !onStep(max, min, step)) {
    throw Error('Choose a step for ' + label + ' that reaches both its default and maximum from the minimum.')
  }
  return { key, label, value, min, max, step }
}

function onStep(n, min, step) {
  const ticks = Math.round((n - min) / step)
  const offset = ticks * step
  const tolerance = 8 * Number.EPSILON * Math.max(Math.abs(n), Math.abs(min), Math.abs(offset))
  return Number.isSafeInteger(ticks) && Math.abs(n - (min + offset)) <= tolerance
}

export function validate(fields, values) {
  if (!values || Array.isArray(values) || typeof values !== 'object' || Object.keys(values).length !== fields.length) {
    throw Error('Use exactly the dimensions in this model.')
  }
  for (const { key, label, min, max, step } of fields) {
    const n = Object.hasOwn(values, key) ? values[key] : undefined
    if (!Number.isFinite(n) || n < min || n > max || !onStep(n, min, step)) {
      throw Error(label + ' must be between ' + min + ' and ' + max + ' mm in steps of ' + step + ' mm.')
    }
  }
}
