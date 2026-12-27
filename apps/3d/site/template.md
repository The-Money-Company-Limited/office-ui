# Make a model in Cool 3D

Replace **model.mjs**. That is the only file a design needs. Use three named exports and millimetres, Z up. For example,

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

## Check and publish

From this folder, run `node tools/check.mjs ..` (Node 22+). Run only code you trust. The command checks solids, overlap and print meshes at the default and each dimension’s limits separately. It reopens default STEP, regenerates the preview and the sharing Worker for this model, and writes **result.step**, **result.3mf** and **views.png** in the parent folder. It moves previous files with those names to a new previous-3d folder before checking. For an additional drawing or print file, run `node tools/check.mjs .. views.svg` or `node tools/check.mjs .. guide.stl` using the part id. Deliver only filenames listed by the successful run. Other STL or SVG files in a shared folder may belong to a different design. Check any critical combinations, clearances, travel or manufacturing constraints separately.

If the user asked only for a file, return the requested export and stop. For an online model, publish the whole folder to the new private copy with `cool publish . --computer <id>`, using its returned computer id. Inspect the result. The browser rebuilds edits locally. STEP keeps the assembled geometry. Keep the source for its parameters. Share view saves a configuration for 30 days with the site’s existing permissions. Changing model.mjs invalidates those links.

This software uses facilities of the Open CASCADE Technology software. Keep [the notices and source links](notices.html) with the copy.
