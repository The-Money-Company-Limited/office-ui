import { cornerOffsets } from './lattice.mjs'

// A displacement at a grid node couples only to the 3 × 3 × 3 neighborhood.
// Store full 3 × 3 blocks and leave fixed or unused degrees of freedom at zero.
export function solve(grid, stiffness, axis, end, direction, force) {
  const { nodes, cells, corners } = grid
  const { fixed, rhs, fixedCenter, loadCenter } = boundary(grid, axis, end, direction, force)

  const slots = nodes * 27
  const column = new Int32Array(slots).fill(-1)
  const blocks = new Float64Array(slots * 9)
  const inverse = new Float64Array(nodes * 3)
  // The central slot in a 3³ neighborhood is 13. Offset it by each
  // column's corner index relative to the row corner in the same brick.
  const local = cornerOffsets([1, 3, 9])
  for (const cell of cells) {
    for (let a = 0; a < 8; a++) {
      const row = cell + corners[a]
      if (fixed[row]) continue
      for (let b = 0; b < 8; b++) {
        const node = cell + corners[b]
        if (fixed[node]) continue
        const slot = row * 27 + 13 + local[b] - local[a]
        column[slot] = node * 3
        const block = stiffness[a][b]
        for (let i = 0; i < 9; i++) blocks[9 * slot + i] += block[i]
      }
    }
  }

  for (let row = 0; row < nodes; row++) {
    const slot = row * 27 + 13
    if (column[slot] < 0) continue
    for (let d = 0; d < 3; d++) inverse[3 * row + d] = 1 / blocks[slot * 9 + 4 * d]
  }

  function apply(vector, out) {
    for (let row = 0; row < nodes; row++) {
      let x = 0, y = 0, z = 0
      for (let slot = 27 * row; slot < 27 * row + 27; slot++) {
        const i = column[slot]
        if (i < 0) continue
        const dx = vector[i], dy = vector[i + 1], dz = vector[i + 2]
        const b = 9 * slot
        x += blocks[b] * dx + blocks[b + 1] * dy + blocks[b + 2] * dz
        y += blocks[b + 3] * dx + blocks[b + 4] * dy + blocks[b + 5] * dz
        z += blocks[b + 6] * dx + blocks[b + 7] * dy + blocks[b + 8] * dz
      }
      out[3 * row] = x
      out[3 * row + 1] = y
      out[3 * row + 2] = z
    }
  }
  return { ...conjugateGradient(apply, inverse, rhs), fixedCenter, loadCenter }
}

function boundary({ cells, size, stride, corners, nodes, origin, step }, axis, end, direction, force) {
  const low = [], high = []
  function coordinate(node, i) {
    return Math.floor(node / stride[i]) % (size[i] + 1)
  }
  for (const cell of cells) {
    for (const offset of corners) {
      const node = cell + offset
      const layer = coordinate(node, axis)
      if (layer === 0) low.push(node)
      if (layer === size[axis]) high.push(node)
    }
  }
  if (!low.length || !high.length) throw Error('The grid misses an end of this part. Choose another axis.')

  // Uniform traction. Each patch contributes equally to its four nodes.
  // Count shared nodes once per patch for both the load and the area centres.
  const fixed = new Uint8Array(nodes)
  const rhs = new Float64Array(3 * nodes)
  const [support, load] = end === 'low' ? [low, high] : [high, low]
  for (const node of support) fixed[node] = 1
  for (const node of load) rhs[3 * node + direction] += force / load.length
  function center(face) {
    return origin.map((value, i) => {
      const sum = face.reduce((total, node) => total + coordinate(node, i), 0)
      return value + step[i] * sum / face.length
    })
  }
  return { fixed, rhs, fixedCenter: center(support), loadCenter: center(load) }
}

// Bound work even on thin, poorly conditioned structures.
const maxIterations = 1100
const tolerance = 1e-6

// Jacobi-preconditioned conjugate gradients on the free displacements.
function conjugateGradient(apply, inverse, rhs) {
  const displacement = new Float64Array(rhs.length)
  const r = rhs.slice(), p = new Float64Array(rhs.length), q = new Float64Array(rhs.length)
  const reference = dot(rhs, rhs)
  let previous = 0
  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    let rho = 0
    for (let i = 0; i < r.length; i++) rho += r[i] * r[i] * inverse[i]
    const beta = iteration === 1 ? 0 : rho / previous
    for (let i = 0; i < r.length; i++) p[i] = inverse[i] * r[i] + beta * p[i]
    previous = rho
    apply(p, q)
    const curvature = dot(p, q)
    if (!(curvature > 0)) break
    const alpha = rho / curvature
    for (let i = 0; i < r.length; i++) {
      displacement[i] += alpha * p[i]
      r[i] -= alpha * q[i]
    }
    if (dot(r, r) <= reference * tolerance ** 2) {
      // Check the true residual to catch accumulated roundoff.
      apply(displacement, q)
      for (let i = 0; i < r.length; i++) r[i] = rhs[i] - q[i]
      const residual = Math.sqrt(dot(r, r) / reference)
      if (residual <= tolerance) return { displacement, residual, iterations: iteration }
    }
  }
  throw Error('The load estimate did not converge. Try a shorter span or a simpler solid.')
}

function dot(a, b) {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i]
  return sum
}
