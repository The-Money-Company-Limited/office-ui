// A fit study. The screw and guide are smooth so their clearances are visible.
export const title = 'Bench vise'
export const dimensions = {
  opening: ['Jaw opening', 24, 4, 46, 1],
  width: ['Jaw width', 48, 40, 64, 1],
  bore: ['Mounting holes', 6, 4, 8, 0.5],
}

// One entry per part in assembly order. Positions illustrate the fit, not a fastening system.
export const instructions = [
  ['frame', 'Set the frame on its broad base with the tall fixed jaw on the left. The two raised rails face up.'],
  ['fixed-pad', 'Align the first pad with the two holes on the inside of the fixed jaw. The wider recesses face the gap.'],
  ['moving-jaw', 'Rest the dark jaw across both rails. Face the round spindle socket toward the right bearing.'],
  ['moving-pad', 'Align the second pad with the moving jaw so the two recessed faces oppose each other. Check the gap.'],
  ['handwheel', 'Hold the wheel outside the right bearing with its wide recess facing outward. Centre the bore on the bearing.'],
  ['spindle', 'Pass the narrow end through the wheel and bearing into the moving jaw. The head sits in the recess. These smooth surfaces show fit only. There are no threads or fasteners.'],
]

export function build({ k, box, roundBox, cylinder, prism, rotate, move, union, cut, part, measure }, { width, bore }) {
  const side = width / 2
  const jaw = -31
  const slide = ['opening', 1, 0, 0]
  const shaft = (r, length, x) => cylinder(r, length, x, 0, 19, 'x')
  function cast(w, d, h, r, x, y, z) {
    const blank = roundBox(w, d, h, r, x, y, z)
    const rim = k.getSubShapes(blank, 'edge').filter(edge => k.getBoundingBox(edge).zmin > z + h - 0.001)
    return k.fillet(blank, rim, 0.9)
  }

  const padHoles = x => [8 - side, side - 8].map(y => cylinder(1.3, 10, x, y, 32, 'x'))
  const holes = []
  for (const x of [-49, 49]) {
    for (const y of [-side - 7, side + 7]) {
      holes.push(cylinder(bore / 2, 10, x, y, -1), cylinder(bore / 2 + 1.5, 4, x, y, 5))
    }
  }
  const foot = cut(cast(124, width + 28, 8, 7, -62, -side - 14, 0), ...holes)
  const fixed = cut(cast(16, width, 31, 2, -55, -side, 8), ...padHoles(-48))
  const bearing = cut(cast(15, width - 10, 23, 3, 39, 5 - side, 8), shaft(5.25, 17, 38))
  const ways = [-side + 5, side - 10].map(y => box(78, 5, 3, -39, y, 8))
  part('frame', union(foot, fixed, bearing, ...ways), { color: '#85929d' })

  const block = cut(cast(16, width, 28, 2, jaw, -side, 11), shaft(5.25, 7, jaw + 10), ...padHoles(jaw - 1))
  part('moving-jaw', block, { slide, color: '#505d67', explode: [0, 0, 26] })

  function pad(x, recess) {
    const blank = roundBox(4, width, 14, 0.75, x, -side, 25)
    const holes = [8 - side, side - 8].flatMap(y => [
      cylinder(1.75, 6, x - 1, y, 32, 'x'),
      cylinder(3.2, 3, recess, y, 32, 'x'),
    ])
    return cut(blank, ...holes)
  }
  const left = pad(-39, -37)
  part('fixed-pad', left, { color: '#fa6a29', explode: [2, -18, 28], print: [0, -90, 0] })
  const right = part('moving-pad', pad(jaw - 4, jaw - 5), { slide, color: '#fa6a29', explode: [-1, 10, 56], print: [0, 90, 0] })

  const stem = jaw + 11
  const hub = jaw + 94
  const wheelDepth = 14
  const headDepth = 3
  const shoulder = hub + wheelDepth - headDepth
  const hexagon = Array.from({ length: 6 }, (_, i) => {
    const a = i * Math.PI / 3
    return [2.9 * Math.cos(a), 2.9 * Math.sin(a)]
  })
  // Seat the spindle head in the wheel. Print the spindle head down and the wheel recess up.
  const socket = move(rotate(prism(hexagon, headDepth + 3), 'y', 90), shoulder - 2, 0, 19)
  const stock = union(shaft(4.9, shoulder - stem, stem), shaft(9.5, headDepth, shoulder))
  const spindle = part('spindle', cut(stock, socket), { slide, color: '#bfcace', explode: [138, 0, 0], print: [0, 90, 0] })
  const flutes = Array.from({ length: 12 }, (_, i) => {
    const a = i * Math.PI / 6
    return cylinder(2.5, wheelDepth + 2, hub - 1, Math.sin(a) * 15, 19 + Math.cos(a) * 15, 'x')
  })
  const wheel = cut(shaft(14, wheelDepth, hub), shaft(5, wheelDepth + 2, hub - 1),
    shaft(10, headDepth + 1, shoulder), ...flutes)
  part('handwheel', wheel, { slide, color: '#ed5c21', explode: [19, 0, 0], print: [0, -90, 0] })
  measure('Between pads', k.distanceBetween(left, right))
  measure('Shaft clearance', k.distanceBetween(bearing, spindle))
}
