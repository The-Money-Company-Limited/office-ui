import { design } from './parameters.mjs'

export function stock(kind) {
  const fields = { height: ['Thickness', 10, 1, 200, 0.5] }
  if (kind === 'plate') return design({
    title: 'Plate',
    dimensions: { width: ['Width', 100, 5, 400, 0.5], depth: ['Depth', 50, 5, 400, 0.5], ...fields },
    build({ box, part }, { width, depth, height }) {
      part('plate', box(width, depth, height))
    },
  })
  if (kind === 'disc') return design({
    title: 'Disc',
    dimensions: { diameter: ['Diameter', 60, 5, 400, 0.5], ...fields },
    build({ cylinder, part }, { diameter, height }) {
      part('disc', cylinder(diameter / 2, height))
    },
  })
  throw Error('Choose a plate or a disc.')
}
