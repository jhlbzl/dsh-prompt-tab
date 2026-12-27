import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { watch as watchFs } from 'node:fs'
import { Script } from 'node:vm'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const lib = join(root, 'lib')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const watching = process.argv.includes('--watch')
const define = { 'process.env.NODE_ENV': '"production"' }

async function buildHost() {
  await build({
    absWorkingDir: root,
    entryPoints: ['src/index.ts'],
    outfile: 'lib/index.js',
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    packages: 'external',
    sourcemap: false,
    minify: false,
    legalComments: 'none',
    define,
    logLevel: 'silent',
  })
}

async function buildClient() {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['src/client.ts'],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: ['es2022'],
    external: ['react', 'react/jsx-runtime'],
    jsx: 'automatic',
    jsxDev: false,
    sourcemap: false,
    minify: true,
    treeShaking: true,
    legalComments: 'none',
    define,
    logLevel: 'silent',
  })
  if (result.outputFiles.length !== 1) throw new Error('expected one client bundle output')
  const body = result.outputFiles[0].text
  const wrapped = [
    'window.__ModuleLoader__.load({',
    `  id: ${JSON.stringify(pkg.name)},`,
    '  factory(require) {',
    '    var module = { exports: {} };',
    '    var exports = module.exports;',
    body,
    '    return module.exports;',
    '  },',
    '});',
    '',
  ].join('\n')
  new Script(wrapped, { filename: 'lib/client.js' })
  await writeFile(join(lib, 'client.js'), wrapped, 'utf8')
  return wrapped.length
}

async function buildAll() {
  const started = performance.now()
  await rm(lib, { recursive: true, force: true })
  await mkdir(lib, { recursive: true })
  await buildHost()
  const clientBytes = await buildClient()
  console.log(`[build] ${pkg.name}@${pkg.version}: lib/index.js + lib/client.js (${clientBytes} bytes) in ${Math.round(performance.now() - started)}ms`)
}

await buildAll()

if (watching) {
  let timer = null
  const schedule = () => {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      buildAll().catch(err => console.error('[build] failed:', err))
    }, 120)
  }
  watchFs(join(root, 'src'), { recursive: true }, schedule)
  console.log('[build] watching src/ for changes...')
}
