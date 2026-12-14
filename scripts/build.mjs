#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const tscBin = path.join(repoRoot, 'node_modules/typescript/bin/tsc')

const packages = [
  {
    name: 'component',
    dir: 'packages/component',
    external: ['react', 'hoist-non-react-statics'],
  },
  {
    name: 'server',
    dir: 'packages/server',
    external: ['react', '@loadable-vite/component', /^node:/],
  },
  {
    name: 'plugin',
    dir: 'packages/plugin',
    external: ['vite', 'magic-string', /^node:/],
  },
]

if (process.argv.includes('--clean')) {
  execFileSync(
    process.execPath,
    [tscBin, '--build', 'tsconfig.build.json', '--clean'],
    { cwd: repoRoot, stdio: 'inherit' },
  )

  for (const pkg of packages) {
    await rm(path.resolve(repoRoot, pkg.dir, 'dist'), {
      recursive: true,
      force: true,
    })
  }

  process.exit(0)
}

// Vite empties each dist/ itself (emptyOutDir), so no manual rm is needed.
for (const pkg of packages) {
  const pkgDir = path.resolve(repoRoot, pkg.dir)

  await build({
    configFile: false,
    root: pkgDir,
    logLevel: 'silent',
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      copyPublicDir: false,
      sourcemap: true,
      minify: false,
      target: 'es2022',
      lib: {
        entry: 'src/index.ts',
        formats: ['es'],
        fileName: 'index',
      },
      rolldownOptions: {
        external: pkg.external,
      },
    },
  })
}

// Emit .d.ts + .d.ts.map into the freshly emptied dist/ directories.
execFileSync(
  process.execPath,
  [tscBin, '--build', 'tsconfig.build.json', '--force'],
  { cwd: repoRoot, stdio: 'inherit' },
)
