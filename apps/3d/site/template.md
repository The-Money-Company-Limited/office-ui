# Make a model in Cool 3D

Replace **model.mjs**. That is the only file a design needs. Use the three required exports below. Work in millimetres with Z up.

```js
export const title = 'Drill guide'
export const dimensions = { pitch: ['Hole spacing', 24, 16, 40, 1] }

export function build({ roundBox, cylinder, cut, part }, { pitch }) {
  const stock = roundBox(pitch + 16, 16, 6, 3)
  const holes = [8, pitch + 8].map(x => cylinder(2, 8, x, 8, -1))
  part('guide', cut(stock, ...holes), { color: '#548a94' })
}
```

Each editable dimension is `key: [label, default, min, max, step]`. Start at min and choose a step that reaches the default and max. Keep related features on one control. Use `{}` for a fixed design.

## Build the assembled solids

Destructure the operations you need from the first argument. Each operation returns a new shape handle.

- `box(width, depth, height, x=0, y=0, z=0)` starts at the minimum corner. `roundBox(width, depth, height, radius, x=0, y=0, z=0)` rounds the four vertical edges.
- `cylinder(radius, height, x=0, y=0, z=0, axis='z')` starts at the centre of the first face and grows along positive x, y or z. Halve diameters.
- `prism([[x,y], …], height, z=0)` extrudes a closed polygon. Omit the repeated first point.
- `union(first, ...others)`, `cut(stock, ...tools)`, `move(shape, dx, dy, dz)`, `rotate(shape, 'x'|'y'|'z', degrees, [px,py,pz])`. The pivot defaults to the origin. Extend through-cut tools past both faces.
- `part('stable-id', shape, options)` adds one connected solid and returns its placed shape. Give separate parts unique lowercase ids. They may touch. Keep the same ids and order across all settings. Throw an Error with a useful correction for an invalid combination.
- All part options are optional. Use `{ name: 'Guide pin', color: '#ed652a', explode: [0,0,30], print: [0,90,0] }`. Explode is a displacement in mm. Print rotates in degrees about X, then Y, then Z. The bed layout is automatic. For a rigid slider, supply the shape at zero and add `slide: ['travel',1,0,0]` to translate it along X by the travel parameter. Apply each translation once.
- Pick a broad, flat base for each part. When a long overhang would print in midair, first try another orientation. If the overhang remains, add `supports: 'auto'` to that part’s options. This asks PrusaSlicer to generate supports for it in the 3MF.
- For a tall, narrow part that must stand on a small end, such as a vertical guide pin, add `brim: 'outer'` to that part’s options. This asks PrusaSlicer for a removable 3 mm rim around the first layer to help it stick. The preview shows the part itself. Check the brim and supports in the slicer before printing. Omit either option to keep the slicer’s setting. Other slicers may ignore these requests.
- `measure('Clearance', k.distanceBetween(a,b))` displays a length from the CAD kernel. Pick working faces if the parts touch elsewhere. For advanced operations use `k`, the [occt-wasm 5.29.0](https://github.com/andymai/occt-wasm/tree/v5.29.0) kernel. Keep model.mjs self-contained. Build synchronously without imports or I/O. Never retain handles across builds.

## Show how the parts fit

For an assembly with a known sequence, add an optional `instructions` export to `model.mjs`. Include every part id exactly once, in order. Use one short, specific instruction per part. For a model with parts named `plate` and `pin`, for example,

```js
export const instructions = [
  ['plate', 'Lay the flat face down with the recessed hole facing up.'],
  ['pin', 'Slide the narrow end into the hole until the shoulder sits in the recess.'],
]
```

**Guide** shows each part in its final position with earlier parts dimmed. Check the actual insertion path and any required hardware separately. Omit the export if you only know the parts, and Guide will list them in file order. Print the list for dimensions, volumes and illustrations.

## Work in the browser

- **Open** a local STEP file or start a plate or disc. Use a single .step or .stp file up to 8 MiB with up to 32 closed solids, 4,096 faces and 1 m² of curved surfaces. Remove loose geometry and resolve overlaps first. A preview can contain up to 250,000 vertices and 200,000 triangles across all parts. STEP keeps assembled shapes and placements. Dimensions, construction history and print settings belong to the source design. Local models stay in the tab. Export before closing them.
- **Cut** removes material from one part along X, Y or Z. Choose a plane or cylinder on the part, or enter the two offsets from its original minimum corner. Set the circle diameter or rectangle size. The cut goes through the part and must leave one solid. Edit or remove a cut in Design. Each configuration can keep up to 12. Recheck clearances after a cut. The original custom measurements are hidden while cuts are present.
- **Export → 3MF** lets you request a 3 mm outer brim for narrow parts or automatic supports for overhangs, including on an imported STEP. Each export starts with the design’s settings. Clear a box to use the slicer’s setting. These choices affect only that download. Inspect the first layer and supports in PrusaSlicer. Other slicers may ignore these settings.
- **Test** runs on one solid at a time. Drop uses the print orientation, a tilt and a rigid floor. It shows motion without damage. Static load fixes one end of a chosen axis and spreads the force over the opposite end. Enter the material’s Young’s modulus in MPa. This coarse, linear finite element estimate assumes uniform material, small movements and Poisson’s ratio 0.30. Switch from the smooth surface to the cell grid to inspect what the solver used. Grid movement is magnified by the indicated factor. Check the grid size and volume error. Thin features can disappear. The estimate excludes joints and infill and cannot establish a safe load.

## Check and publish

From this folder, run `node tools/check.mjs ..` (Node 22+). Run only code you trust. The command checks solids, overlap and print meshes at the default and each dimension’s limits separately. It reopens default STEP, regenerates the preview and the sharing Worker for this model, and writes **result.step**, **result.3mf** and **views.png** in the parent folder. It moves previous files with those names to a new previous-3d folder before checking. For an additional drawing or print file, run `node tools/check.mjs .. views.svg` or `node tools/check.mjs .. guide.stl` using the part id. Deliver only filenames listed by the successful run. Other STL or SVG files in a shared folder may belong to a different design. Check any critical combinations, clearances, travel or manufacturing constraints separately.

If the user asked only for a file, return the requested export and stop. For an online model, publish the whole folder to the new private copy with `cool publish . --computer <id>`, using its returned computer id. Inspect the result. The browser rebuilds edits locally. STEP keeps the assembled geometry. Keep the source for its parameters. On the published design, Share view saves the dimensions, through cuts and view for up to 30 days with the site’s existing permissions. Local files and test results stay in the tab. Changing model.mjs invalidates those links.

This software uses facilities of the Open CASCADE Technology software. Keep [the notices and source links](notices.html) with the copy.
