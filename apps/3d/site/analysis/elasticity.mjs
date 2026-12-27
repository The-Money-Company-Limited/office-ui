import { lattice, surfaceField, gridSkin } from './lattice.mjs'
import { solve } from './solve.mjs'

const axes = ['x', 'y', 'z']
const poisson = 0.3

// Static small-strain estimate for one isotropic solid. Distances in mm,
// forces in N and modulus in MPa. The fixture and load follow the grid faces.
export function estimate(part, { axis, end = 'low', direction, force, modulus }) {
  if (!axes.includes(axis) || !['low', 'high'].includes(end) || typeof direction !== 'string' || !/^-?[xyz]$/.test(direction)) {
    throw Error('Choose an end to clamp and the direction of the force.')
  }
  if (!Number.isFinite(force) || force < 0.01 || force > 100000) throw Error('Enter a force from 0.01 to 100000 N.')
  if (!Number.isFinite(modulus) || modulus < 1 || modulus > 1000000) throw Error('Enter a modulus from 1 to 1000000 MPa.')
  const grid = lattice(part)
  const { cells, step, corners } = grid
  const mu = modulus / (2 * (1 + poisson))
  const lambda = 2 * mu * poisson / (1 - 2 * poisson)
  const stiffness = element(step, lambda, mu)
  const along = axes.indexOf(axis)
  const applied = direction.startsWith('-') ? -force : force
  const { displacement, residual, iterations, fixedCenter, loadCenter } =
    solve(grid, stiffness, along, end, axes.indexOf(direction.at(-1)), applied)
  let peak = 0, deflection = 0
  for (let i = 0; i < displacement.length; i += 3) {
    deflection = Math.max(deflection, Math.hypot(displacement[i], displacement[i + 1], displacement[i + 2]))
  }
  // This is a scope limit for a linear preview, never a strength criterion.
  if (deflection > 0.05 * grid.size[along] * step[along]) {
    throw Error('Movement exceeds 5% of the span. Reduce the force for a small-deflection estimate.')
  }
  const field = new Float64Array(grid.nodes)
  const centre = gradients(step, [0, 0, 0])
  for (const cell of cells) {
    field[cell] = vonMises(cell, corners, centre, displacement, mu)
    peak = Math.max(peak, field[cell])
  }
  if (!Number.isFinite(Math.fround(peak)) || !Number.isFinite(deflection)) {
    throw Error('The load estimate exceeded its range. Check the dimensions and force.')
  }
  return {
    stress: surfaceField(grid, field), skin: gridSkin(grid, field, displacement), peak, deflection, elements: cells.length,
    pitch: Math.max(...step), residual, iterations, volumeError: grid.difference, fixedCenter, loadCenter,
  }
}

// Binary corner order with X changing fastest in reference coordinates.
const signs = Array.from({ length: 8 }, (_, node) => [1, 2, 4].map(bit => node & bit ? 1 : -1))

// Derivatives in mm include the reference-to-brick Jacobian.
function gradients(step, [x, y, z]) {
  return signs.map(([a, b, c]) => [
    a * (1 + b * y) * (1 + c * z) / (4 * step[0]),
    b * (1 + a * x) * (1 + c * z) / (4 * step[1]),
    c * (1 + a * x) * (1 + b * y) / (4 * step[2]),
  ])
}

// All bricks have the same stiffness. Integrate once using 2 × 2 × 2 Gauss
// points. Each block maps a node's three displacements to another's forces.
function element(step, lambda, mu) {
  const matrix = signs.map(() => signs.map(() => new Float64Array(9)))
  const weight = step[0] * step[1] * step[2] / 8
  for (const point of signs) {
    const grad = gradients(step, point.map(sign => sign / Math.sqrt(3)))
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        const a = grad[i], b = grad[j]
        const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
        for (let x = 0; x < 3; x++) {
          for (let y = 0; y < 3; y++) {
            const k = lambda * a[x] * b[y] + mu * (a[y] * b[x] + (x === y ? dot : 0))
            matrix[i][j][3 * x + y] += weight * k
          }
        }
      }
    }
  }
  return matrix
}

function vonMises(cell, corners, gradients, displacement, mu) {
  let xx = 0, yy = 0, zz = 0, xy = 0, yz = 0, xz = 0
  for (let i = 0; i < 8; i++) {
    const [x, y, z] = gradients[i]
    const n = 3 * (cell + corners[i])
    const u = displacement[n], v = displacement[n + 1], w = displacement[n + 2]
    xx += x * u
    yy += y * v
    zz += z * w
    xy += y * u + x * v
    yz += z * v + y * w
    xz += z * u + x * w
  }
  // The hydrostatic term cancels from each normal stress difference.
  const normal = (xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2
  return mu * Math.sqrt(2 * normal + 3 * (xy ** 2 + yz ** 2 + xz ** 2))
}
