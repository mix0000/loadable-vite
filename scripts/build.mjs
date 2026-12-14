#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')

const packageNames = ['component', 'server', 'plugin']

const packages = [
  {
    name: 'component',
    entry: 'packages/component/src/index.ts',
    outDir: 'packages/component/dist',
    external: ['react', 'hoist-non-react-statics'],
  },
  {
    name: 'server',
    entry: 'packages/server/src/index.ts',
    outDir: 'packages/server/dist',
    external: ['react', '@loadable-vite/component', /^node:/],
  },
  {
    name: 'plugin',
    entry: 'packages/plugin/src/index.ts',
    outDir: 'packages/plugin/dist',
    external: ['vite', 'magic-string', /^node:/],
  },
]

async function removeBuildArtifacts() {
  await Promise.all(
    packageNames.map(async name => {
      await rm(path.join(repoRoot, `packages/${name}/dist`), {
        recursive: true,
        force: true,
      })
      await rm(path.join(repoRoot, `packages/${name}/tsconfig.tsbuildinfo`), {
        force: true,
      })
    }),
  )
}

function assertSingleFileBundle(pkg, files) {
  const jsFiles = files.filter(file => file.endsWith('.js'))
  const strayJsFiles = jsFiles.filter(file => file !== 'index.js')
  const declarationFiles = files.filter(file => file.endsWith('.d.ts'))

  if (!files.includes('index.js')) {
    throw new Error(`[build] ${pkg.name}: missing dist/index.js`)
  }

  if (!files.includes('index.js.map')) {
    throw new Error(`[build] ${pkg.name}: missing dist/index.js.map`)
  }

  if (strayJsFiles.length > 0) {
    throw new Error(
      `[build] ${pkg.name}: expected a single JS bundle, found: ${jsFiles.join(', ')}`,
    )
  }

  if (declarationFiles.length === 0) {
    throw new Error(`[build] ${pkg.name}: no .d.ts declarations were emitted`)
  }
}

if (process.argv.includes('--clean')) {
  await removeBuildArtifacts()
  console.log('[build] removed packages/{component,server,plugin}/dist + tsbuildinfo')
  process.exit(0)
}

await removeBuildArtifacts()

// Emit .d.ts + .d.ts.map via the project references build. Running tsc through
// process.execPath avoids Windows shell/cmd shim quirks.
const tscBin = path.join(repoRoot, 'node_modules/typescript/bin/tsc')
execFileSync(process.execPath, [tscBin, '--build', 'tsconfig.build.json'], {
  cwd: repoRoot,
  stdio: 'inherit',
})

for (const pkg of packages) {
  await build({
    configFile: false,
    root: repoRoot,
    logLevel: 'silent',
    build: {
      outDir: path.resolve(repoRoot, pkg.outDir),
      emptyOutDir: false,
      sourcemap: true,
      minify: false,
      target: 'es2022',
      lib: {
        entry: path.resolve(repoRoot, pkg.entry),
        formats: ['es'],
        fileName: () => 'index.js',
      },
      rolldownOptions: {
        external: pkg.external,
      },
    },
  })

  const outDir = path.resolve(repoRoot, pkg.outDir)
  const files = await readdir(outDir)
  assertSingleFileBundle(pkg, files)

  console.log(`[build] ${pkg.name}: dist/index.js + ${files.filter(f => f.endsWith('.d.ts')).length} .d.ts files`)
}

console.log('[build] done')
