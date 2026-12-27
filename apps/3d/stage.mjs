// Ship one self-contained, editable site. Only this build needs npm packages.
import { build } from 'esbuild'
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const here = fileURLToPath(new URL('.', import.meta.url))
const destination = process.argv[2] ? resolve(process.argv[2]) : await mkdtemp(join(tmpdir(), 'cool-3d-'))
const vendor = join(destination, 'vendor')
const notices = join(vendor, 'licenses')
const occt = join(here, 'node_modules/occt-wasm')

await mkdir(destination, { recursive: true })
if ((await readdir(destination)).length) throw Error('Stage the template in an empty directory.')
await cp(join(here, 'site'), destination, { recursive: true })
await mkdir(notices, { recursive: true })
await Promise.all([
  // The checker prefixes this bundle with the checked model's data. No CAD code runs at the edge.
  build({
    stdin: {
      contents: `import { Design, serve } from './views.mjs'
        export { Design }
        export default { fetch: (request, env) => serve(request, env, checkedModel) }`,
      resolveDir: here,
    },
    platform: 'neutral',
    external: ['cloudflare:workers'],
    format: 'esm',
    bundle: true,
    outfile: join(destination, 'tools/views.txt'),
  }),
  bundle('display', `
    export {
      ArrowHelper, Box3, BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight, EdgesGeometry, Euler, Float32BufferAttribute,
      Group, HemisphereLight, LineBasicMaterial, LineSegments, Matrix3, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial,
      NeutralToneMapping, OrthographicCamera, PCFShadowMap, PlaneGeometry, PMREMGenerator, Quaternion, Raycaster, Scene, ShadowMaterial,
      Uint32BufferAttribute, Vector2, Vector3, WebGLRenderer
    } from 'three'
    export { OrbitControls } from 'three/addons/controls/OrbitControls.js'
    export { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
  `),
  bundle('rapier', "export { default } from '@dimforge/rapier3d-compat'"),
  copyFile(join(here, 'node_modules/@dimforge/rapier3d-compat/LICENSE'), join(notices, 'rapier.txt')),
  bundle('zip', "export { zipSync, strToU8 } from 'fflate'"),
  bundle('occt', "export { OcctKernel } from 'occt-wasm'", ['./occt-wasm.js']),
  copyFile(join(occt, 'dist/occt-wasm.js'), join(vendor, 'occt-wasm.js')),
  copyFile(join(here, 'node_modules/three/LICENSE'), join(notices, 'three.txt')),
  copyFile(join(here, 'node_modules/fflate/LICENSE'), join(notices, 'fflate.txt')),
  ...['LICENSE-MIT', 'LICENSE-APACHE', 'LICENSE_LGPL_21.txt', 'OCCT_LGPL_EXCEPTION.txt', 'LICENSE_RAPIDJSON.txt', 'SOURCE.txt']
    .map(name => copyFile(join(occt, name), join(notices, name))),
])
const binary = await readFile(join(occt, 'dist/occt-wasm.wasm'))
await writeFile(join(vendor, 'kernel.gz'), gzipSync(binary, { level: 9 }))
console.log(destination)

function bundle(name, contents, external = []) {
  return build({
    stdin: { contents, resolveDir: here },
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    minify: true,
    external,
    outfile: join(vendor, name + '.mjs'),
  })
}
