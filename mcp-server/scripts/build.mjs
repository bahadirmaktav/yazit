// Tek dosyalık bundle + dağıtım arşivleri:
//   dist/yazit-mcp.js   node_modules'süz çalıştırılabilir
//   dist/yazit-mcp.tgz  npm paketi  → npx -y <YAZIT_URL>/mcp/yazit-mcp.tgz
//   dist/yazit-mcp.zip  elle kurulum → node <klasör>/yazit-mcp.js
// Backend bu iki arşivi /mcp/ altından sunar.
import { execSync } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import archiver from 'archiver'
import { build } from 'esbuild'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))

await rm(dist, { recursive: true, force: true })
await mkdir(dist, { recursive: true })

const bundle = join(dist, 'yazit-mcp.js')
await build({
  entryPoints: [join(root, 'src/index.ts')],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'esm',
  minify: false,
  legalComments: 'none',
  define: { __VERSION__: JSON.stringify(pkg.version) },
  // Bundle'a giren CommonJS bağımlılıklar için require
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
})

const readme = `# yazit-mcp ${pkg.version}

Yazit MCP sunucusu. Gerekli ortam değişkenleri:

  YAZIT_URL    Yazit API adresi (ör. https://yazit.sirket.local/api)
  YAZIT_TOKEN  Yazit → "Asistana bağla" sayfasından oluşturulan token (yzt_...)

Elle kurulum: bu klasördeki yazit-mcp.js dosyasını istemcinize şu komutla tanıtın:

  node <bu-klasör>/yazit-mcp.js

Node.js 18 veya üstü gerekir.
`

// npm paketi: bağımlılıksız package.json + bundle
const stage = join(dist, 'package')
await mkdir(stage, { recursive: true })
await cp(bundle, join(stage, 'yazit-mcp.js'))
await writeFile(join(stage, 'README.md'), readme)
await writeFile(join(stage, 'package.json'), JSON.stringify({
  name: pkg.name,
  version: pkg.version,
  description: pkg.description,
  type: 'module',
  bin: { 'yazit-mcp': 'yazit-mcp.js' },
  files: ['yazit-mcp.js', 'README.md'],
  engines: pkg.engines,
}, null, 2))
const packed = execSync(`npm pack --silent --pack-destination "${dist}"`, { cwd: stage, encoding: 'utf8' })
  .trim().split(/\r?\n/).pop()
await cp(join(dist, packed), join(dist, 'yazit-mcp.tgz'))
await rm(join(dist, packed))
await rm(stage, { recursive: true, force: true })

// ZIP
await new Promise((resolve, reject) => {
  const out = createWriteStream(join(dist, 'yazit-mcp.zip'))
  const zip = archiver('zip', { zlib: { level: 9 } })
  out.on('close', resolve)
  zip.on('error', reject)
  zip.pipe(out)
  zip.file(bundle, { name: 'yazit-mcp/yazit-mcp.js' })
  zip.append(readme, { name: 'yazit-mcp/README.md' })
  zip.finalize()
})

await writeFile(join(dist, 'version.json'), JSON.stringify({ version: pkg.version }))
console.log(`yazit-mcp ${pkg.version} → dist/ (yazit-mcp.js, .tgz, .zip)`)
