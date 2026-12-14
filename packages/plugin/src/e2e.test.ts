import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import { build } from 'vite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadableVitePlugin } from './index.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../../..')

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fs.rm(dir, { recursive: true, force: true })
  }
})

interface ViteManifestChunk {
  file: string
  css?: string[]
  isEntry?: boolean
  isDynamicEntry?: boolean
  imports?: string[]
  dynamicImports?: string[]
}

type ViteManifest = Record<string, ViteManifestChunk>

interface FixtureApp {
  tmpDir: string
  clientOutDir: string
  ssrOutDir: string
  manifestCopyPath: string
  manifestJson: ViteManifest
  clientEntryFile: string
  ssrEntryFile: string
}

interface RenderOptions {
  namespace?: string
  publicPath?: string
}

interface RenderedResult {
  html: string
  earlyMainScripts: string[]
  chunks: string[]
  styleTags: string
  scriptTags: string
  linkTags: string
}

interface SsrEntry {
  renderSync(manifestFile: string, options?: RenderOptions): RenderedResult
  renderStream(manifestFile: string, options?: RenderOptions): Promise<RenderedResult>
}

interface ClientRoot {
  unmount(): void
}

interface ClientEntry {
  mount(
    container: HTMLElement,
    options?: {
      namespace?: string
      onRecoverableError?: (error: unknown) => void
    },
  ): Promise<ClientRoot>
}

const FIXTURE_FILES: Record<string, string> = {
  'shared.css': `.shared-theme { font-family: sans-serif; }\n`,
  'shared.ts': `import './shared.css'
export const SHARED_PREFIX = 'AggreGate'
`,
  'app.css': `.app-shell { padding: 8px; }\n`,
  'mathLib.ts': `export function add(a: number, b: number): number {
  return a + b
}
`,
  'leaf.css': `.leaf-box { color: green; }\n`,
  'Leaf.tsx': `import { useState } from 'react'
import loadable from '@loadable-vite/component'
import './leaf.css'

const MathLib = loadable.lib(() => import('./mathLib'))

export default function Leaf({ label }: { label: string }) {
  const [count, setCount] = useState(0)
  return (
    <div className="leaf-box">
      <span data-testid="leaf-label">{label}</span>
      <MathLib>{lib => <span data-testid="lib-sum">{lib.add(2, 3)}</span>}</MathLib>
      <button
        type="button"
        data-testid="counter-btn"
        onClick={() => setCount(c => c + 1)}
      >
        Count: {count}
      </button>
    </div>
  )
}
`,
  'child.css': `.child-box { border: 1px solid blue; }\n`,
  'Child.tsx': `import loadable from '@loadable-vite/component'
import './child.css'

const Leaf = loadable(() => import('./Leaf'))

export function Child({ label }: { label: string }) {
  return (
    <section className="child-box">
      <Leaf label={label} />
    </section>
  )
}
`,
  'parent.css': `.parent-box { margin: 4px; }\n`,
  'Parent.tsx': `import loadable from '@loadable-vite/component'
import { SHARED_PREFIX } from './shared'
import './parent.css'

const Child = loadable(() => import('./Child'), {
  resolveComponent: m => m.Child,
})

export default function Parent() {
  return (
    <div data-testid="parent" className="parent-box">
      <span data-testid="shared-prefix">{SHARED_PREFIX}</span>
      <Child label="Nested OK" />
    </div>
  )
}
`,
  'client-only.css': `.client-only { color: purple; }\n`,
  'ClientOnly.tsx': `import './client-only.css'

export default function ClientOnly() {
  return (
    <span data-testid="client-only" className="client-only">
      Client Only Loaded
    </span>
  )
}
`,
  'App.tsx': `import loadable from '@loadable-vite/component'
import { SHARED_PREFIX } from './shared'
import './app.css'

const Parent = loadable(() => import('./Parent'))
const ClientOnly = loadable(() => import('./ClientOnly'), {
  ssr: false,
  fallback: <span data-testid="client-fallback">Client Loading...</span>,
})

export function App() {
  return (
    <main className="app-shell" data-prefix={SHARED_PREFIX}>
      <Parent />
      <ClientOnly />
    </main>
  )
}
`,
  'entry-client.tsx': `import { hydrateRoot } from 'react-dom/client'
import { loadableReady } from '@loadable-vite/component'
import { App } from './App'

export interface MountOptions {
  namespace?: string
  onRecoverableError?: (error: unknown) => void
}

export async function mount(container: HTMLElement, options: MountOptions = {}) {
  await loadableReady(undefined, { namespace: options.namespace })
  return hydrateRoot(container, <App />, {
    onRecoverableError: options.onRecoverableError,
  })
}
`,
  'entry-server.tsx': `import { PassThrough } from 'node:stream'
import { renderToPipeableStream, renderToString } from 'react-dom/server'
import { ChunkExtractor } from '@loadable-vite/server'
import { App } from './App'

export interface RenderOptions {
  namespace?: string
  publicPath?: string
}

export function renderSync(manifestFile: string, options: RenderOptions = {}) {
  const extractor = new ChunkExtractor({
    manifestFile,
    entrypoints: 'src/entry-client.tsx',
    publicPath: options.publicPath ?? '/',
    namespace: options.namespace,
  })
  const earlyMainScripts = extractor.getMainAssets('script').map(a => a.url)
  const html = renderToString(extractor.collectChunks(<App />))
  return {
    html,
    earlyMainScripts,
    chunks: extractor.chunks,
    styleTags: extractor.getStyleTags(),
    scriptTags: extractor.getScriptTags({ type: 'module' }),
    linkTags: extractor.getLinkTags(),
  }
}

export function renderStream(manifestFile: string, options: RenderOptions = {}) {
  const extractor = new ChunkExtractor({
    manifestFile,
    entrypoints: 'src/entry-client.tsx',
    publicPath: options.publicPath ?? '/',
    namespace: options.namespace,
  })
  const earlyMainScripts = extractor.getMainAssets('script').map(a => a.url)
  const jsx = extractor.collectChunks(<App />)

  return new Promise<{
    html: string
    earlyMainScripts: string[]
    chunks: string[]
    styleTags: string
    scriptTags: string
    linkTags: string
  }>((resolve, reject) => {
    const stream = new PassThrough()
    let html = ''
    let styleTags = ''
    let scriptTags = ''
    let linkTags = ''

    stream.on('data', chunk => {
      html += chunk.toString('utf8')
    })
    stream.on('end', () => {
      resolve({
        html,
        earlyMainScripts,
        chunks: extractor.chunks,
        styleTags,
        scriptTags,
        linkTags,
      })
    })
    stream.on('error', reject)

    const { pipe } = renderToPipeableStream(jsx, {
      onShellReady() {
        styleTags = extractor.getStyleTags()
        scriptTags = extractor.getScriptTags({ type: 'module' })
        linkTags = extractor.getLinkTags()
        pipe(stream)
      },
      onShellError: reject,
      onError: reject,
    })
  })
}
`,
}

async function buildFixtureApp(): Promise<FixtureApp> {
  const tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'loadable-vite-e2e-')),
  )
  tempDirs.push(tmpDir)

  const srcDir = path.join(tmpDir, 'src')
  await fs.mkdir(srcDir, { recursive: true })
  await fs.writeFile(path.join(tmpDir, 'package.json'), `${JSON.stringify({ type: 'module' }, null, 2)}\n`)

  await Promise.all(
    Object.entries(FIXTURE_FILES).map(([fileName, content]) =>
      fs.writeFile(path.join(srcDir, fileName), content),
    ),
  )

  const clientOutDir = path.join(tmpDir, 'dist/client')
  const ssrOutDir = path.join(tmpDir, 'dist/server')
  // Keep the manifest copy OUTSIDE ssrOutDir: the SSR build empties its outDir.
  const manifestCopyPath = path.join(tmpDir, 'dist/loadable-manifest.json')

  const sharedAlias = {
    '@loadable-vite/component': path.resolve(repoRoot, 'packages/component/src/index.ts'),
    '@loadable-vite/server': path.resolve(repoRoot, 'packages/server/src/index.ts'),
    react: path.resolve(repoRoot, 'node_modules/react'),
    'react-dom': path.resolve(repoRoot, 'node_modules/react-dom'),
  }

  // Real Vite 8 client build (modulePreload left at its real default).
  await build({
    root: tmpDir,
    logLevel: 'silent',
    resolve: { alias: sharedAlias },
    plugins: [loadableVitePlugin({ manifestOutput: manifestCopyPath })],
    build: {
      outDir: clientOutDir,
      rolldownOptions: {
        input: path.join(srcDir, 'entry-client.tsx'),
        preserveEntrySignatures: 'exports-only',
      },
    },
  })

  // Real Vite 8 SSR build, bundled so Node resolves all deps from the temp project.
  await build({
    root: tmpDir,
    logLevel: 'silent',
    resolve: { alias: sharedAlias },
    ssr: { noExternal: true },
    plugins: [loadableVitePlugin()],
    build: {
      ssr: path.join(srcDir, 'entry-server.tsx'),
      outDir: ssrOutDir,
    },
  })

  const manifestJson = JSON.parse(
    await fs.readFile(manifestCopyPath, 'utf8'),
  ) as ViteManifest
  const clientEntry = manifestJson['src/entry-client.tsx']

  if (!clientEntry) {
    throw new Error('E2E fixture: client entry missing from Vite manifest')
  }

  return {
    tmpDir,
    clientOutDir,
    ssrOutDir,
    manifestCopyPath,
    manifestJson,
    clientEntryFile: path.join(clientOutDir, clientEntry.file),
    ssrEntryFile: path.join(ssrOutDir, 'entry-server.js'),
  }
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 2000,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs

  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise(resolve => setTimeout(resolve, 10))
  }

  return predicate()
}

const JSDOM_GLOBAL_KEYS = [
  'window',
  'document',
  'HTMLElement',
  'Node',
  'Element',
  'Event',
  'MouseEvent',
] as const

function installJsdomGlobals(dom: JSDOM): () => void {
  const globalScope = globalThis as unknown as Record<string, unknown>
  const previous = new Map<string, unknown>()

  for (const key of JSDOM_GLOBAL_KEYS) {
    previous.set(key, globalScope[key])
    globalScope[key] = key === 'window' ? dom.window : dom.window[key]
  }

  return () => {
    for (const key of JSDOM_GLOBAL_KEYS) {
      globalScope[key] = previous.get(key)
    }
  }
}

async function withJsdomHydration(
  rendered: RenderedResult,
  clientEntryFile: string,
  run: (context: {
    container: HTMLElement
    waitForCondition: typeof waitForCondition
  }) => Promise<void>,
  mountOptions: { namespace?: string } = {},
) {
  const dom = new JSDOM(
    `<!doctype html><html><head>${rendered.styleTags}</head><body><div id="root">${rendered.html}</div>${rendered.scriptTags}</body></html>`,
    { url: 'http://localhost/' },
  )

  // Vite 8's real `__vitePreload` appends CSS <link> elements and waits for
  // their `load` event. JSDOM never fetches external stylesheets, so settle the
  // append in a microtask (the helper attaches its listener synchronously).
  const head = dom.window.document.head
  const originalAppendChild = head.appendChild.bind(head)
  head.appendChild = ((node: Node) => {
    const appended = originalAppendChild(node)
    const link = appended as HTMLLinkElement

    if (link.tagName === 'LINK' && link.rel === 'stylesheet') {
      queueMicrotask(() => {
        link.dispatchEvent(new dom.window.Event('load'))
      })
    }

    return appended
  }) as typeof head.appendChild

  const restoreGlobals = installJsdomGlobals(dom)
  const consoleErrorSpy = vi.spyOn(console, 'error')
  const recoverableErrors: unknown[] = []
  let consoleErrors: unknown[][] = []
  let root: ClientRoot | undefined

  try {
    const clientEntry = (await import(pathToFileURL(clientEntryFile).href)) as ClientEntry
    const container = dom.window.document.getElementById('root')

    if (!container) {
      throw new Error('E2E fixture: missing #root hydration container')
    }

    root = await clientEntry.mount(container, {
      namespace: mountOptions.namespace,
      onRecoverableError: error => recoverableErrors.push(error),
    })

    await run({ container, waitForCondition })
  } finally {
    try {
      root?.unmount()
    } finally {
      consoleErrors = [...consoleErrorSpy.mock.calls]
      consoleErrorSpy.mockRestore()
      restoreGlobals()
      dom.window.close()
    }
  }

  return { recoverableErrors, consoleErrors }
}

const REQUIRED_CHUNKS = [
  'src/Parent.tsx',
  'src/Child.tsx',
  'src/Leaf.tsx',
  'src/mathLib.ts',
]

function expectedRequiredChunksScript(namespace = ''): string {
  return `<script id="${namespace}__LOADABLE_REQUIRED_CHUNKS__" type="application/json">${JSON.stringify(REQUIRED_CHUNKS)}</script>`
}

interface LazyCrashFixtureApp {
  tmpDir: string
  clientOutDir: string
  ssrOutDir: string
  manifestCopyPath: string
  ssrEntryFile: string
}

interface LazyCrashSsrEntry {
  renderRoute(
    manifestFile: string,
    route: 'safe' | 'map',
  ): {
    html: string
    chunks: string[]
    scriptTags: string
  }
}

const LAZY_CRASH_FIXTURE_FILES: Record<string, string> = {
  'browserOnlyDep.ts': `if (typeof window === 'undefined') {
  throw new Error('window is not defined')
}
export const MAP_READY = true
`,
  'CrashMap.tsx': `import { MAP_READY } from './browserOnlyDep'
export default function CrashMap() {
  return <div data-testid="crash-map">Map {String(MAP_READY)}</div>
}
`,
  'ClientOnlyCrash.tsx': `throw new Error('client-only window is not defined')
export default function ClientOnlyCrash() {
  return <span>ClientOnlyCrash</span>
}
`,
  'SafePage.tsx': `export default function SafePage() {
  return <div data-testid="safe-page">Safe Page OK</div>
}
`,
  'App.tsx': `import loadable from '@loadable-vite/component'

const SafePage = loadable(() => import('./SafePage'))
const CrashMap = loadable(() => import('./CrashMap'))
const ClientOnlyCrash = loadable(() => import('./ClientOnlyCrash'), {
  ssr: false,
  fallback: <span data-testid="client-crash-fallback">Client Fallback</span>,
})

export function App({ route }: { route: 'safe' | 'map' }) {
  return (
    <main>
      {route === 'safe' ? <SafePage /> : <CrashMap />}
      <ClientOnlyCrash />
    </main>
  )
}
`,
  'entry-client.tsx': `import { App } from './App'
export { App }
`,
  'entry-server.tsx': `import { renderToString } from 'react-dom/server'
import { ChunkExtractor } from '@loadable-vite/server'
import { App } from './App'

export function renderRoute(manifestFile: string, route: 'safe' | 'map') {
  const extractor = new ChunkExtractor({
    manifestFile,
    entrypoints: 'src/entry-client.tsx',
    publicPath: '/',
  })
  const html = renderToString(extractor.collectChunks(<App route={route} />))
  return {
    html,
    chunks: extractor.chunks,
    scriptTags: extractor.getScriptTags({ type: 'module' }),
  }
}
`,
}

async function buildLazyCrashFixtureApp({
  ssrFormat,
}: {
  ssrFormat: 'esm' | 'cjs'
}): Promise<LazyCrashFixtureApp> {
  const tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'loadable-vite-lazy-crash-')),
  )
  tempDirs.push(tmpDir)

  const srcDir = path.join(tmpDir, 'src')
  await fs.mkdir(srcDir, { recursive: true })
  await fs.writeFile(
    path.join(tmpDir, 'package.json'),
    `${JSON.stringify({ type: 'module' }, null, 2)}\n`,
  )

  await Promise.all(
    Object.entries(LAZY_CRASH_FIXTURE_FILES).map(([fileName, content]) =>
      fs.writeFile(path.join(srcDir, fileName), content),
    ),
  )

  const clientOutDir = path.join(tmpDir, 'dist/client')
  const ssrOutDir = path.join(tmpDir, 'dist/server')
  // Keep the manifest copy OUTSIDE ssrOutDir: the SSR build empties its outDir.
  const manifestCopyPath = path.join(tmpDir, 'dist/loadable-manifest.json')

  const sharedAlias = {
    '@loadable-vite/component': path.resolve(repoRoot, 'packages/component/src/index.ts'),
    '@loadable-vite/server': path.resolve(repoRoot, 'packages/server/src/index.ts'),
    react: path.resolve(repoRoot, 'node_modules/react'),
    'react-dom': path.resolve(repoRoot, 'node_modules/react-dom'),
  }

  await build({
    root: tmpDir,
    logLevel: 'silent',
    resolve: { alias: sharedAlias },
    plugins: [loadableVitePlugin({ manifestOutput: manifestCopyPath })],
    build: {
      outDir: clientOutDir,
      rolldownOptions: {
        input: path.join(srcDir, 'entry-client.tsx'),
        preserveEntrySignatures: 'exports-only',
      },
    },
  })

  await build({
    root: tmpDir,
    logLevel: 'silent',
    resolve: { alias: sharedAlias },
    ssr: { noExternal: true },
    plugins: [loadableVitePlugin()],
    build: {
      ssr: path.join(srcDir, 'entry-server.tsx'),
      outDir: ssrOutDir,
      minify: false,
      ...(ssrFormat === 'cjs'
        ? {
            rolldownOptions: {
              output: {
                format: 'cjs' as const,
                entryFileNames: 'ssr.cjs',
                codeSplitting: false,
              },
            },
          }
        : {}),
    },
  })

  return {
    tmpDir,
    clientOutDir,
    ssrOutDir,
    manifestCopyPath,
    ssrEntryFile: path.join(
      ssrOutDir,
      ssrFormat === 'cjs' ? 'ssr.cjs' : 'entry-server.js',
    ),
  }
}

interface CodeSplittingConsumerFixture {
  tmpDir: string
  clientOutDir: string
  vendorBundlePath: string
  vendorSource: string
}

const CODE_SPLITTING_FILES: Record<string, string> = {
  'shared-counter.ts': `export function countLabel(count: number): string {
  return 'Count: ' + count
}
`,
  'shared-format.ts': `export function formatTitle(value: string): string {
  return value.toUpperCase()
}
`,
  'shared-badge.tsx': `import React from 'react'
import { countLabel } from './shared-counter'
import { formatTitle } from './shared-format'

export function SharedBadge({ label, count }: { label: string; count: number }) {
  return (
    <span data-testid="shared-badge">
      {formatTitle(label)}: {countLabel(count)}
    </span>
  )
}
`,
  'gamma.lazy.tsx': `import React from 'react'
import { countLabel } from './shared-counter'

export function Gamma() {
  return <span data-testid="gamma">{countLabel(3)}</span>
}
`,
  'alpha.lazy.tsx': `import React from 'react'
import loadable from '@loadable-vite/component'
import { SharedBadge } from './shared-badge'

const Gamma = loadable(() => import('./gamma.lazy'))

export function Alpha() {
  return (
    <section data-testid="alpha">
      <SharedBadge label="alpha" count={1} />
      <Gamma />
    </section>
  )
}
`,
  'beta.lazy.tsx': `import React from 'react'
import loadable from '@loadable-vite/component'
import { SharedBadge } from './shared-badge'

const Gamma = loadable(() => import('./gamma.lazy'))

export function Beta() {
  return (
    <section data-testid="beta">
      <SharedBadge label="beta" count={2} />
      <Gamma />
    </section>
  )
}
`,
  'entry-a.tsx': `import React from 'react'
import { Alpha } from './alpha.lazy'

export function App() {
  return <Alpha />
}
`,
  'entry-b.tsx': `import React from 'react'
import { Beta } from './beta.lazy'

export function App() {
  return <Beta />
}
`,
}

async function buildCodeSplittingConsumerFixture(): Promise<CodeSplittingConsumerFixture> {
  const tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'loadable-vite-code-splitting-')),
  )
  tempDirs.push(tmpDir)

  const srcDir = path.join(tmpDir, 'src')
  await fs.mkdir(srcDir, { recursive: true })
  await fs.writeFile(
    path.join(tmpDir, 'package.json'),
    `${JSON.stringify({ type: 'module' }, null, 2)}\n`,
  )
  await Promise.all(
    Object.entries(CODE_SPLITTING_FILES).map(([fileName, content]) =>
      fs.writeFile(path.join(srcDir, fileName), content),
    ),
  )

  // Self-contained on a fresh checkout: make the single-file vendor bundle from
  // source instead of depending on a previous `npm run build`.
  const vendorBundlePath = path.join(tmpDir, 'vendor-loadable-component.js')
  await build({
    configFile: false,
    root: repoRoot,
    logLevel: 'silent',
    build: {
      outDir: tmpDir,
      emptyOutDir: false,
      sourcemap: false,
      minify: false,
      target: 'es2022',
      lib: {
        entry: path.resolve(repoRoot, 'packages/component/src/index.ts'),
        formats: ['es'],
        fileName: () => 'vendor-loadable-component.js',
      },
      rolldownOptions: {
        // Keep the forbidden specifiers external so that a regression leaves
        // them as visible imports instead of silently inlining CJS copies.
        external: [
          'react',
          'react/jsx-runtime',
          'hoist-non-react-statics',
          'react-is',
        ],
      },
    },
  })

  const vendorSource = await fs.readFile(vendorBundlePath, 'utf8')

  const clientOutDir = path.join(tmpDir, 'dist/client')
  await build({
    configFile: false,
    root: tmpDir,
    logLevel: 'silent',
    // Classic JSX keeps the consumer's own JSX from importing react/jsx-runtime;
    // any such import in the output therefore comes from the component vendor.
    oxc: { jsx: { runtime: 'classic' } },
    resolve: {
      alias: {
        '@loadable-vite/component': vendorBundlePath,
        react: path.resolve(repoRoot, 'node_modules/react'),
      },
    },
    build: {
      outDir: clientOutDir,
      rolldownOptions: {
        input: {
          'entry-a': path.join(srcDir, 'entry-a.tsx'),
          'entry-b': path.join(srcDir, 'entry-b.tsx'),
        },
        external: ['react', 'react-is'],
        output: {
          format: 'es',
          codeSplitting: {
            groups: [
              {
                name: 'shared-common',
                test: /\.(?:[cm]?js|jsx|ts|tsx)$/,
                tags: ['$initial'],
                priority: 10,
                minShareCount: 2,
                maxModuleSize: 5_000,
                maxSize: 150_000,
                includeDependenciesRecursively: false,
              },
            ],
          },
        },
      },
    },
  })

  return { tmpDir, clientOutDir, vendorBundlePath, vendorSource }
}

function importSpecifiersOf(source: string): string[] {
  const specifiers: string[] = []
  const staticImport =
    /(?:^|[;\n}])\s*(?:import|export)\s*(?:[^;'"]*?from\s*)?["']([^"']+)["']/g

  for (const match of source.matchAll(staticImport)) {
    specifiers.push(match[1]!)
  }

  return specifiers
}

function findChunkCycle(graph: Map<string, string[]>): string[] | null {
  const state = new Map<string, 1 | 2>()
  const stack: string[] = []

  const visit = (node: string): string[] | null => {
    state.set(node, 1)
    stack.push(node)

    for (const next of graph.get(node) ?? []) {
      const nextState = state.get(next)

      if (nextState === 1) {
        return [...stack.slice(stack.indexOf(next)), next]
      }

      if (nextState === undefined) {
        const cycle = visit(next)
        if (cycle) return cycle
      }
    }

    state.set(node, 2)
    stack.pop()
    return null
  }

  for (const node of graph.keys()) {
    if (!state.has(node)) {
      const cycle = visit(node)
      if (cycle) return cycle
    }
  }

  return null
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

async function listFilesRecursively(
  dir: string,
  prefix = '',
): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const files: string[] = []

  for (const entry of entries) {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name

    if (entry.isDirectory()) {
      files.push(
        ...(await listFilesRecursively(path.join(dir, entry.name), relativePath)),
      )
    } else {
      files.push(relativePath)
    }
  }

  return files
}

describe('@loadable-vite E2E — Vite 8 client + SSR build + hydration', () => {
  it(
    'builds a real Vite 8 app with 3-level nested lazy components, resolveComponent, loadable.lib, ssr: false, and CSS ordering (renderToString + hydration + interactivity)',
    async () => {
      const fixture = await buildFixtureApp()
      const ssrEntry = (await import(
        pathToFileURL(fixture.ssrEntryFile).href
      )) as SsrEntry
      const rendered = ssrEntry.renderSync(fixture.manifestCopyPath)

      // Real renderToString output: all synchronous loadables rendered, client-only kept at fallback.
      expect(rendered.html).toContain('AggreGate')
      expect(rendered.html).toContain('Nested OK')
      expect(rendered.html).toContain('data-testid="lib-sum">5<')
      expect(rendered.html).toMatch(/Count: (?:<!-- -->)?0/)
      expect(rendered.html).toContain('Client Loading...')
      expect(rendered.html).not.toContain('Client Only Loaded')

      // Multi-wave nested chunk discovery, in render order.
      expect(rendered.chunks).toEqual(REQUIRED_CHUNKS)
      expect(rendered.chunks).not.toContain('src/ClientOnly.tsx')

      // CSS links: shared + entry + every lazy style, never the ssr:false chunk.
      expect(rendered.styleTags).toMatch(/\/shared-[^"/]+\.css/)
      expect(rendered.styleTags).toMatch(/\/entry-client-[^"/]+\.css/)
      expect(rendered.styleTags).toMatch(/\/Parent-[^"/]+\.css/)
      expect(rendered.styleTags).toMatch(/\/Child-[^"/]+\.css/)
      expect(rendered.styleTags).toMatch(/\/Leaf-[^"/]+\.css/)
      expect(rendered.styleTags).not.toMatch(/\/ClientOnly-[^"/]+\.css/)

      const styleHrefs = [...rendered.styleTags.matchAll(/href="([^"]+)"/g)].map(
        match => match[1]!,
      )
      const indexOfStyle = (pattern: RegExp): number =>
        styleHrefs.findIndex(href => pattern.test(href))

      const sharedCssIndex = indexOfStyle(/\/shared-[^"/]+\.css$/)
      const entryCssIndex = indexOfStyle(/\/entry-client-[^"/]+\.css$/)
      const parentCssIndex = indexOfStyle(/\/Parent-[^"/]+\.css$/)
      const childCssIndex = indexOfStyle(/\/Child-[^"/]+\.css$/)
      const leafCssIndex = indexOfStyle(/\/Leaf-[^"/]+\.css$/)

      expect(sharedCssIndex).toBeGreaterThanOrEqual(0)
      expect(entryCssIndex).toBeGreaterThan(sharedCssIndex)
      expect(parentCssIndex).toBeGreaterThan(sharedCssIndex)
      expect(childCssIndex).toBeGreaterThan(sharedCssIndex)
      expect(leafCssIndex).toBeGreaterThan(sharedCssIndex)

      // Script tags: required-chunks JSON + non-async module scripts.
      expect(rendered.scriptTags).toContain(expectedRequiredChunksScript())
      expect(rendered.scriptTags).toContain('type="module"')
      expect(rendered.scriptTags).not.toContain(' async')
      expect(rendered.scriptTags).not.toContain('type="module" type="module"')
      expect(rendered.scriptTags).not.toContain('type="application/json" type="module"')

      // Link tags: every style preload precedes the first modulepreload.
      expect(rendered.linkTags).toContain('rel="preload" as="style"')
      expect(rendered.linkTags).toContain('rel="modulepreload"')

      const firstModulePreloadIndex = rendered.linkTags.indexOf('rel="modulepreload"')
      const lastStylePreloadIndex = rendered.linkTags.lastIndexOf(
        'rel="preload" as="style"',
      )
      expect(firstModulePreloadIndex).toBeGreaterThanOrEqual(0)
      expect(lastStylePreloadIndex).toBeLessThan(firstModulePreloadIndex)

      const hydration = await withJsdomHydration(
        rendered,
        fixture.clientEntryFile,
        async ({ container, waitForCondition }) => {
          expect(
            container.querySelector('[data-testid="leaf-label"]')?.textContent,
          ).toBe('Nested OK')
          expect(
            container.querySelector('[data-testid="lib-sum"]')?.textContent,
          ).toBe('5')

          const clientOnlyLoaded = await waitForCondition(
            () =>
              container.querySelector('[data-testid="client-only"]')?.textContent ===
              'Client Only Loaded',
          )
          expect(clientOnlyLoaded).toBe(true)

          const counter = container.querySelector<HTMLButtonElement>(
            '[data-testid="counter-btn"]',
          )
          expect(counter).not.toBeNull()
          expect(counter?.textContent).toBe('Count: 0')

          counter!.click()

          const counterUpdated = await waitForCondition(
            () =>
              container.querySelector('[data-testid="counter-btn"]')?.textContent ===
              'Count: 1',
          )
          expect(counterUpdated).toBe(true)
        },
      )

      expect(hydration.recoverableErrors).toEqual([])
      expect(hydration.consoleErrors).toEqual([])
    },
    30_000,
  )

  it(
    'supports streaming SSR (renderToPipeableStream + onShellReady) with early main asset lookup and zero-error hydration',
    async () => {
      const fixture = await buildFixtureApp()
      const ssrEntry = (await import(
        pathToFileURL(fixture.ssrEntryFile).href
      )) as SsrEntry
      const rendered = await ssrEntry.renderStream(fixture.manifestCopyPath)

      // Looked up before rendering: entry/shared assets only, no lazy chunks.
      expect(rendered.earlyMainScripts.length).toBeGreaterThan(0)

      for (const lazyName of ['Parent', 'Child', 'Leaf', 'mathLib', 'ClientOnly']) {
        expect(rendered.earlyMainScripts.some(url => url.includes(lazyName))).toBe(
          false,
        )
      }

      expect(rendered.html).toContain('Nested OK')
      expect(rendered.html).toContain('Client Loading...')
      expect(rendered.chunks).toEqual(REQUIRED_CHUNKS)
      expect(rendered.styleTags).toContain('.css')
      expect(rendered.scriptTags).toContain(expectedRequiredChunksScript())

      for (const chunk of REQUIRED_CHUNKS) {
        expect(rendered.scriptTags).toContain(`"${chunk}"`)
      }

      const hydration = await withJsdomHydration(
        rendered,
        fixture.clientEntryFile,
        async ({ container, waitForCondition }) => {
          const clientOnlyLoaded = await waitForCondition(
            () =>
              container.querySelector('[data-testid="client-only"]')?.textContent ===
              'Client Only Loaded',
          )
          expect(clientOnlyLoaded).toBe(true)

          const counter = container.querySelector<HTMLButtonElement>(
            '[data-testid="counter-btn"]',
          )
          expect(counter).not.toBeNull()

          counter!.click()

          const counterUpdated = await waitForCondition(
            () =>
              container.querySelector('[data-testid="counter-btn"]')?.textContent ===
              'Count: 1',
          )
          expect(counterUpdated).toBe(true)
        },
      )

      expect(hydration.recoverableErrors).toEqual([])
      expect(hydration.consoleErrors).toEqual([])
    },
    30_000,
  )

  it(
    'supports custom namespace end-to-end across ChunkExtractor and loadableReady',
    async () => {
      const fixture = await buildFixtureApp()
      const ssrEntry = (await import(
        pathToFileURL(fixture.ssrEntryFile).href
      )) as SsrEntry
      const rendered = ssrEntry.renderSync(fixture.manifestCopyPath, {
        namespace: 'agg',
        publicPath: '/static/',
      })

      expect(rendered.scriptTags).toContain(
        '<script id="agg__LOADABLE_REQUIRED_CHUNKS__" type="application/json">',
      )
      expect(rendered.scriptTags).toContain(expectedRequiredChunksScript('agg'))
      expect(rendered.styleTags).toContain('href="/static/')
      expect(rendered.scriptTags).toContain('src="/static/')

      const hydration = await withJsdomHydration(
        rendered,
        fixture.clientEntryFile,
        async ({ container, waitForCondition }) => {
          expect(
            container.querySelector('[data-testid="leaf-label"]')?.textContent,
          ).toBe('Nested OK')
          expect(
            container.querySelector('[data-testid="lib-sum"]')?.textContent,
          ).toBe('5')

          // Let the post-hydration ssr:false update settle before unmounting,
          // so unmount never lands as an "early update" on the fresh root.
          const clientOnlyLoaded = await waitForCondition(
            () =>
              container.querySelector('[data-testid="client-only"]')?.textContent ===
              'Client Only Loaded',
          )
          expect(clientOnlyLoaded).toBe(true)
        },
        { namespace: 'agg' },
      )

      expect(hydration.recoverableErrors).toEqual([])
      expect(hydration.consoleErrors).toEqual([])
    },
    30_000,
  )

  it(
    'defers unrendered and { ssr: false } browser-only lazy modules on ESM SSR startup',
    async () => {
      const fixture = await buildLazyCrashFixtureApp({ ssrFormat: 'esm' })
      const ssrEntry = (await import(
        pathToFileURL(fixture.ssrEntryFile).href
      )) as LazyCrashSsrEntry
      const ssrSource = await fs.readFile(fixture.ssrEntryFile, 'utf8')

      // The ssr: false module throws at top level; it must be fully excluded so
      // merely importing the SSR entry never evaluates (or even contains) it.
      expect(ssrSource).not.toContain('client-only window is not defined')

      const rendered = ssrEntry.renderRoute(fixture.manifestCopyPath, 'safe')
      expect(rendered.html).toContain('Safe Page OK')
      expect(rendered.html).toContain('Client Fallback')
      expect(rendered.chunks).toEqual(['src/SafePage.tsx'])

      // CrashMap + its transitive browser-only dep are only required lazily when
      // actually rendered, so an unrendered route never executes them.
      expect(() => ssrEntry.renderRoute(fixture.manifestCopyPath, 'map')).toThrow(
        'window is not defined',
      )
    },
    30_000,
  )

  it(
    'defers unrendered and { ssr: false } browser-only lazy modules on CJS SSR startup (codeSplitting: false)',
    async () => {
      const fixture = await buildLazyCrashFixtureApp({ ssrFormat: 'cjs' })
      const requireCjs = createRequire(import.meta.url)
      const ssrEntry = requireCjs(fixture.ssrEntryFile) as LazyCrashSsrEntry
      const ssrSource = await fs.readFile(fixture.ssrEntryFile, 'utf8')

      expect(ssrSource).not.toContain('client-only window is not defined')

      const rendered = ssrEntry.renderRoute(fixture.manifestCopyPath, 'safe')
      expect(rendered.html).toContain('Safe Page OK')
      expect(rendered.html).toContain('Client Fallback')
      expect(rendered.chunks).toEqual(['src/SafePage.tsx'])

      expect(() => ssrEntry.renderRoute(fixture.manifestCopyPath, 'map')).toThrow(
        'window is not defined',
      )
    },
    30_000,
  )

  it(
    'regression: single-file component ESM bundle keeps a maxModuleSize consumer free of circular chunks and react/jsx-runtime',
    async () => {
      const fixture = await buildCodeSplittingConsumerFixture()
      const { vendorSource } = fixture

      // 1. The component vendor bundle is plain ESM and depends only on `react`.
      expect(vendorSource).not.toContain('react/jsx-runtime')
      expect(vendorSource).not.toContain('hoist-non-react-statics')
      expect(vendorSource).not.toContain('react-is')
      expect(importSpecifiersOf(vendorSource)).toEqual(['react'])

      // Built-dist hygiene, when `npm run build` has already produced dist.
      const builtComponentDist = path.resolve(
        repoRoot,
        'packages/component/dist/index.js',
      )
      if (await pathExists(builtComponentDist)) {
        const builtSource = await fs.readFile(builtComponentDist, 'utf8')
        expect(builtSource).not.toContain('react/jsx-runtime')
        expect(importSpecifiersOf(builtSource)).toEqual(['react'])
      }

      const builtServerDist = path.resolve(repoRoot, 'packages/server/dist/index.js')
      if (await pathExists(builtServerDist)) {
        const builtSource = await fs.readFile(builtServerDist, 'utf8')
        expect(builtSource).not.toContain('react/jsx-runtime')
      }

      // 2. Real Vite 8 consumer build using the dashboard-sdk codeSplitting config.
      const chunkFiles = (await listFilesRecursively(fixture.clientOutDir)).filter(
        file => file.endsWith('.js'),
      )
      expect(chunkFiles.length).toBeGreaterThan(1)

      const chunkSources = new Map<string, string>()
      await Promise.all(
        chunkFiles.map(async file => {
          chunkSources.set(
            file,
            await fs.readFile(path.join(fixture.clientOutDir, ...file.split('/')), 'utf8'),
          )
        }),
      )

      const graph = new Map<string, string[]>()
      const componentChunks = new Set<string>()

      for (const [file, source] of chunkSources) {
        expect(source, `${file} must not import react/jsx-runtime`).not.toContain(
          'react/jsx-runtime',
        )

        const specifiers = importSpecifiersOf(source)
        expect(specifiers, `${file} forbidden imports`).not.toContain(
          'react/jsx-runtime',
        )
        expect(specifiers, `${file} forbidden imports`).not.toContain(
          'hoist-non-react-statics',
        )
        expect(specifiers, `${file} forbidden imports`).not.toContain('react-is')

        if (source.includes('__chunkExtractor')) {
          componentChunks.add(file)
        }

        const edges: string[] = []

        for (const specifier of specifiers) {
          if (!specifier.startsWith('.')) continue

          const [cleanSpecifier] = specifier.split(/[?#]/)
          const resolved = path.posix.normalize(
            path.posix.join(path.posix.dirname(file), cleanSpecifier!),
          )

          if (chunkSources.has(resolved)) {
            edges.push(resolved)
          }
        }

        graph.set(file, edges)
      }

      // The component runtime is really in the consumer output...
      expect(componentChunks.size).toBeGreaterThan(0)
      // ...and the generated chunk graph is acyclic (the historical
      // `TypeError: u is not a function` was caused by circular chunks).
      expect(findChunkCycle(graph)).toBeNull()
    },
    30_000,
  )
})
