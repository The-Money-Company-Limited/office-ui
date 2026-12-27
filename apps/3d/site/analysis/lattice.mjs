// Target roughly 6000 bricks before rounding. Keep four layers through a
// plate and cap long beams so both the stencil and solver work stay bounded.
const budget = 6000
const minimumLayers = 4
const longestEdge = 72

// Trilinear bricks on a regular grid. Cells use their low corner's node index.
// The extra node plane on each axis also prevents wrapping in the flood fill.
export function lattice({ mesh, volume }) {
  const { positions, indices } = mesh ?? {}
  if (!Number.isFinite(volume) || volume <= 0 || !positions?.length || !indices?.length) {
    throw Error('Select one complete solid for the load estimate.')
  }
  if (positions.length > 750000 || indices.length > 600000) throw complex()
  if (positions.length % 3 || indices.length % 3 || !positions.every(Number.isFinite) ||
      !indices.every(i => Number.isInteger(i) && i >= 0 && i < positions.length / 3)) {
    throw Error('Choose a complete solid with a valid triangular surface.')
  }
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    const axis = i % 3
    lo[axis] = Math.min(lo[axis], positions[i])
    hi[axis] = Math.max(hi[axis], positions[i])
  }
  const span = hi.map((max, i) => max - lo[i])
  // Account for plates, where the shortest dimension hits the layer floor.
  const [width, depth, height] = [...span].sort((a, b) => b - a)
  const target = Math.max(width / longestEdge, Math.sqrt(width * depth * minimumLayers / budget),
    Math.cbrt(width * depth * height / budget))
  const size = span.map(length => Math.max(minimumLayers, Math.round(length / target)))
  const step = span.map((length, i) => length / size[i])
  if (!step.every(v => v > 0 && Number.isFinite(v)) || Math.max(...step) > 5 * Math.min(...step)) {
    throw Error('This part is too thin for the load grid. Try a thicker solid.')
  }

  const [nx, ny, nz] = size
  const stride = [1, nx + 1, (nx + 1) * (ny + 1)]
  const nodes = stride[2] * (nz + 1)
  const corners = cornerOffsets(stride)
  const points = Float64Array.from(positions, (value, i) => (value - lo[i % 3]) / step[i % 3])
  const filled = fill(points, indices, size, stride, nodes)
  const cells = connected(filled, stride)
  // Reject a poor volume match. Passing this check cannot resolve sub-cell features.
  const difference = cells.length * step[0] * step[1] * step[2] / volume - 1
  if (!Number.isFinite(difference) || Math.abs(difference) > 0.15) {
    throw Error('The grid misses too much of this shape. Try a simpler solid with thicker features.')
  }
  return { size, step, stride, origin: lo, nodes, cells, corners, points, filled, difference }
}

// Binary order with X changing fastest, shared by the grid and solver stencil.
export function cornerOffsets([x, y, z]) {
  return [0, x, y, x + y, z, z + x, z + y, x + y + z]
}

function complex() {
  return Error('This surface is too detailed for a load estimate. Try a simpler part.')
}

// Cast parallel rays through cell centres and toggle at each crossing. The small
// fixed offset keeps rays off common seams such as a box face's shared diagonal.
function fill(points, triangles, [nx, ny, nz], [, sy, sz], nodes) {
  const inside = new Uint8Array(nodes)
  const dy = 0.50000017
  const dz = 0.50000031
  let checks = 0
  for (let i = 0; i < triangles.length; i += 3) {
    const a = 3 * triangles[i], b = 3 * triangles[i + 1], c = 3 * triangles[i + 2]
    const ay = points[a + 1], az = points[a + 2]
    const by = points[b + 1], bz = points[b + 2]
    const cy = points[c + 1], cz = points[c + 2]
    const det = (by - ay) * (cz - az) - (cy - ay) * (bz - az)
    if (!det) continue
    const y0 = Math.ceil(Math.min(ay, by, cy) - dy), y1 = Math.floor(Math.max(ay, by, cy) - dy)
    const z0 = Math.ceil(Math.min(az, bz, cz) - dz), z1 = Math.floor(Math.max(az, bz, cz) - dz)
    // Many overlapping projections can exhaust a worker even on this small grid.
    checks += (y1 - y0 + 1) * (z1 - z0 + 1)
    if (checks > 6000000) throw complex()
    for (let z = z0; z <= z1; z++) {
      for (let y = y0; y <= y1; y++) {
        const u = ((y + dy - ay) * (cz - az) - (z + dz - az) * (cy - ay)) / det
        const v = ((z + dz - az) * (by - ay) - (y + dy - ay) * (bz - az)) / det
        if (u < 0 || v < 0 || u + v > 1) continue
        const x = points[a] + u * (points[b] - points[a]) + v * (points[c] - points[a])
        inside[Math.round(x) + y * sy + z * sz] ^= 1
      }
    }
  }

  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      const start = z * sz + y * sy
      for (let x = 1; x <= nx; x++) inside[start + x] ^= inside[start + x - 1]
      if (inside[start + nx]) throw Error('The load grid could not resolve a closed surface. Try a simpler solid.')
    }
  }
  return inside
}

function connected(filled, stride) {
  const first = filled.indexOf(1)
  if (first < 0) throw Error('The grid could not resolve this solid. Try a thicker part.')
  const cells = [first]
  filled[first] = 2
  const offsets = stride.flatMap(step => [step, -step])
  for (let head = 0; head < cells.length; head++) {
    for (const offset of offsets) {
      const next = cells[head] + offset
      if (filled[next] === 1) {
        filled[next] = 2
        cells.push(next)
      }
    }
  }
  if (filled.includes(1)) throw Error('The grid splits this part. Try a thicker connection between features.')
  return cells
}

// Smooth nearby cell-centre values onto the surface. A 1.5-cell radius
// covers the steps along sloping edges without crossing large empty gaps.
export function surfaceField({ points, stride, filled, size }, field) {
  const result = new Float32Array(points.length / 3)
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i] - 0.5, y = points[i + 1] - 0.5, z = points[i + 2] - 0.5
    let value = 0, total = 0
    for (let a = Math.max(0, Math.round(x) - 1); a <= x + 1.5 && a < size[0]; a++) {
      for (let b = Math.max(0, Math.round(y) - 1); b <= y + 1.5 && b < size[1]; b++) {
        for (let c = Math.max(0, Math.round(z) - 1); c <= z + 1.5 && c < size[2]; c++) {
          const cell = a + stride[1] * b + stride[2] * c
          if (!filled[cell]) continue
          const distance2 = (x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2
          const weight = Math.max(0, 1.5 ** 2 - distance2) ** 2
          value += weight * field[cell]
          total += weight
        }
      }
    }
    if (!total) throw Error('Some features are too small for the load grid. Try a simpler part.')
    result[i / 3] = value / total
  }
  return result
}

// Each exposed face carries its own cell's stress. Order the corners outwards
// so the same four vertices can draw the filled quad and its outline.
const faces = [
  [0, 4, 6, 2], [1, 3, 7, 5],
  [0, 1, 5, 4], [2, 6, 7, 3],
  [0, 2, 3, 1], [4, 5, 7, 6],
]

export function gridSkin({ cells, filled, corners, stride, size, step, origin }, field, displacement) {
  const neighbors = stride.flatMap(n => [-n, n])
  const positions = [], offsets = [], stress = []
  for (const cell of cells) {
    for (let f = 0; f < faces.length; f++) {
      if (filled[cell + neighbors[f]]) continue
      for (const vertex of faces[f]) {
        const node = cell + corners[vertex]
        for (let i = 0; i < 3; i++) {
          const coordinate = Math.floor(node / stride[i]) % (size[i] + 1)
          positions.push(origin[i] + coordinate * step[i])
          offsets.push(displacement[3 * node + i])
        }
        stress.push(field[cell])
      }
    }
  }
  return {
    positions: Float32Array.from(positions),
    offsets: Float32Array.from(offsets),
    stress: Float32Array.from(stress),
  }
}
