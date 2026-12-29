import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import { build, createBuilder } from 'vite'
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
      route?: string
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
  rendered: Pick<RenderedResult, 'html' | 'styleTags' | 'scriptTags'>,
  clientEntryFile: string,
  run: (context: {
    container: HTMLElement
    waitForCondition: typeof waitForCondition
  }) => Promise<void>,
  mountOptions: { namespace?: string; route?: string } = {},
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
      ...mountOptions,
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
})

interface MergedChunksFixtureApp {
  tmpDir: string
  clientOutDir: string
  ssrOutDir: string
  defaultManifestPath: string
  manifestCopyPath: string
  ssrEntryFile: string
  clientEntryFile: string
}

type SharedFixtureRoute = 'sub-only' | 'inlined'

interface SharedFixtureSsrEntry {
  renderRoute(
    manifestFile: string,
    route: SharedFixtureRoute,
  ): {
    html: string
    chunks: string[]
    styleTags: string
    scriptTags: string
    linkTags: string
    autoEntrypoints: string[]
  }
}

type ManualGroupRoute = 'grouped-a' | 'grouped-b'

interface ManualGroupSsrEntry {
  renderRoute(
    manifestFile: string,
    route: ManualGroupRoute,
  ): {
    html: string
    chunks: string[]
    styleTags: string
    scriptTags: string
    linkTags: string
    autoEntrypoints: string[]
  }
}

const SHARED_CHUNK_FIXTURE_FILES: Record<string, string> = {
  'shared-dep.css': `.shared-dep { font-weight: 700; }\n`,
  'sharedDep.ts': `import './shared-dep.css'
export const SHARED_DEP_LABEL = 'Transitive Dep OK'
`,
  'shared-helper.css': `.shared-helper { letter-spacing: 1px; }\n`,
  'sharedHelper.ts': `import './shared-helper.css'
export const HELPER_TAG = 'HelperTag'
`,
  'shared-widget.css': `.shared-widget { color: crimson; }\n`,
  'SharedWidget.tsx': `import { SHARED_DEP_LABEL } from './sharedDep'
import './shared-widget.css'

export default function SharedWidget() {
  return (
    <div data-testid="shared-widget" className="shared-widget shared-dep">
      {\`Shared Widget (\${SHARED_DEP_LABEL})\`}
    </div>
  )
}
`,
  'sub-page.css': `.sub-page { padding: 12px; }\n`,
  'SubPage.tsx': `import loadable from '@loadable-vite/component'
import './sub-page.css'

const SharedWidget = loadable(() => import('./SharedWidget'))

export default function SubPage() {
  return (
    <article data-testid="sub-page" className="sub-page">
      <SharedWidget />
    </article>
  )
}
`,
  'parent-a.css': `.parent-a { background: beige; }\n`,
  'ParentA.tsx': `import loadable from '@loadable-vite/component'
import SharedWidget from './SharedWidget'
import { HELPER_TAG } from './sharedHelper'
import './parent-a.css'

const SubPage = loadable(() => import('./SubPage'))

export default function ParentA({ showSub = false }: { showSub?: boolean }) {
  return (
    <section data-testid="parent-a" className="parent-a" data-helper={HELPER_TAG}>
      <SharedWidget />
      {showSub && <SubPage />}
    </section>
  )
}
`,
  'parent-b.css': `.parent-b { background: lavender; }\n`,
  'ParentB.tsx': `import SharedWidget from './SharedWidget'
import { HELPER_TAG } from './sharedHelper'
import './parent-b.css'

export default function ParentB() {
  return (
    <section data-testid="parent-b" className="parent-b" data-helper={HELPER_TAG}>
      <SharedWidget />
    </section>
  )
}
`,
  'dep-consumer.css': `.dep-consumer { color: teal; }\n`,
  'DepConsumer.tsx': `import { SHARED_DEP_LABEL } from './sharedDep'
import './dep-consumer.css'

export default function DepConsumer() {
  return (
    <div data-testid="dep-consumer" className="dep-consumer">
      {SHARED_DEP_LABEL}
    </div>
  )
}
`,
  'inlined-banner.css': `.inlined-banner { padding: 4px; }\n`,
  'InlinedBanner.tsx': `import './inlined-banner.css'

export const BANNER_VERSION = 'v1'

export default function InlinedBanner() {
  return (
    <header data-testid="inlined-banner" className="inlined-banner">
      {\`Inlined Banner \${BANNER_VERSION}\`}
    </header>
  )
}
`,
  'App.tsx': `import loadable from '@loadable-vite/component'
import { BANNER_VERSION } from './InlinedBanner'

const ParentA = loadable(() => import('./ParentA'))
const ParentB = loadable(() => import('./ParentB'))
const DepConsumer = loadable(() => import('./DepConsumer'))
const InlinedBanner = loadable(() => import('./InlinedBanner'))

export type AppRoute = 'parent-a' | 'parent-b' | 'dep-consumer' | 'inlined'

export function App({ route }: { route: AppRoute }) {
  return (
    <main data-banner-version={BANNER_VERSION}>
      {route === 'parent-a' && <ParentA showSub />}
      {route === 'parent-b' && <ParentB />}
      {route === 'dep-consumer' && <DepConsumer />}
      {route === 'inlined' && <InlinedBanner />}
    </main>
  )
}
`,
  'entry-client.tsx': `import { hydrateRoot } from 'react-dom/client'
import { loadableReady } from '@loadable-vite/component'
import { App, type AppRoute } from './App'

export async function mount(
  container: HTMLElement,
  options: { route: AppRoute; onRecoverableError?: (error: unknown) => void },
) {
  await loadableReady()
  return hydrateRoot(container, <App route={options.route} />, {
    onRecoverableError: options.onRecoverableError,
  })
}
`,
  'entry-server.tsx': `import { renderToString } from 'react-dom/server'
import { ChunkExtractor } from '@loadable-vite/server'
import { App } from './App'
import SubPage from './SubPage'

export function renderRoute(manifestFile: string, route: 'sub-only' | 'inlined') {
  const autoExtractor = new ChunkExtractor({ manifestFile })
  const extractor = new ChunkExtractor({
    manifestFile,
    entrypoints: 'src/entry-client.tsx',
    publicPath: '/',
  })
  const element = route === 'sub-only' ? <SubPage /> : <App route="inlined" />
  const html = renderToString(extractor.collectChunks(element))
  return {
    html,
    chunks: extractor.chunks,
    styleTags: extractor.getStyleTags(),
    scriptTags: extractor.getScriptTags({ type: 'module' }),
    linkTags: extractor.getLinkTags(),
    autoEntrypoints: autoExtractor.entrypoints,
  }
}
`,
}

const MANUAL_GROUP_FIXTURE_FILES: Record<string, string> = {
  'shared-dep.css': `.shared-dep { font-weight: 700; }\n`,
  'sharedDep.ts': `import './shared-dep.css'
export const SHARED_DEP_LABEL = 'Transitive Dep OK'
`,
  'dep-consumer.css': `.dep-consumer { color: teal; }\n`,
  'DepConsumer.tsx': `import { SHARED_DEP_LABEL } from './sharedDep'
import './dep-consumer.css'

export default function DepConsumer() {
  return <div className="dep-consumer">{SHARED_DEP_LABEL}</div>
}
`,
  'grouped-a.css': `.grouped-a { color: navy; }\n`,
  'GroupedA.tsx': `import { SHARED_DEP_LABEL } from './sharedDep'
import './grouped-a.css'

export default function GroupedA() {
  return (
    <div data-testid="grouped-a" className="grouped-a">
      {\`Grouped A OK (\${SHARED_DEP_LABEL})\`}
    </div>
  )
}
`,
  'grouped-b.css': `.grouped-b { color: olive; }\n`,
  'GroupedB.tsx': `import './grouped-b.css'

export default function GroupedB() {
  return (
    <div data-testid="grouped-b" className="grouped-b">
      Grouped B OK
    </div>
  )
}
`,
  'App.tsx': `import loadable from '@loadable-vite/component'

const GroupedA = loadable(() => import('./GroupedA'))
const GroupedB = loadable(() => import('./GroupedB'))
const DepConsumer = loadable(() => import('./DepConsumer'))

export type GroupRoute = 'grouped-a' | 'grouped-b' | 'dep-consumer'

export function App({ route }: { route: GroupRoute }) {
  return (
    <main>
      {route === 'grouped-a' && <GroupedA />}
      {route === 'grouped-b' && <GroupedB />}
      {route === 'dep-consumer' && <DepConsumer />}
    </main>
  )
}
`,
  'entry-client.tsx': `import { hydrateRoot } from 'react-dom/client'
import { loadableReady } from '@loadable-vite/component'
import { App, type GroupRoute } from './App'

export async function mount(
  container: HTMLElement,
  options: { route: GroupRoute; onRecoverableError?: (error: unknown) => void },
) {
  await loadableReady()
  return hydrateRoot(container, <App route={options.route} />, {
    onRecoverableError: options.onRecoverableError,
  })
}
`,
  'entry-server.tsx': `import { renderToString } from 'react-dom/server'
import { ChunkExtractor } from '@loadable-vite/server'
import { App, type GroupRoute } from './App'

export function renderRoute(manifestFile: string, route: GroupRoute) {
  const autoExtractor = new ChunkExtractor({ manifestFile })
  const extractor = new ChunkExtractor({
    manifestFile,
    entrypoints: 'src/entry-client.tsx',
    publicPath: '/',
  })
  const html = renderToString(extractor.collectChunks(<App route={route} />))
  return {
    html,
    chunks: extractor.chunks,
    styleTags: extractor.getStyleTags(),
    scriptTags: extractor.getScriptTags({ type: 'module' }),
    linkTags: extractor.getLinkTags(),
    autoEntrypoints: autoExtractor.entrypoints,
  }
}
`,
}

async function buildCustomFixtureApp(
  prefix: string,
  files: Record<string, string>,
  extraClientOutput?: Record<string, unknown>,
): Promise<MergedChunksFixtureApp> {
  const tmpDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), prefix)),
  )
  tempDirs.push(tmpDir)

  const srcDir = path.join(tmpDir, 'src')
  await fs.mkdir(srcDir, { recursive: true })
  await fs.writeFile(
    path.join(tmpDir, 'package.json'),
    `${JSON.stringify({ type: 'module' }, null, 2)}\n`,
  )

  await Promise.all(
    Object.entries(files).map(([fileName, content]) =>
      fs.writeFile(path.join(srcDir, fileName), content),
    ),
  )

  const clientOutDir = path.join(tmpDir, 'dist/client')
  const ssrOutDir = path.join(tmpDir, 'dist/server')
  const defaultManifestPath = path.join(clientOutDir, '.vite/manifest.json')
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
        ...(extraClientOutput ? { output: extraClientOutput } : {}),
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
    },
  })

  const manifestJson = JSON.parse(
    await fs.readFile(defaultManifestPath, 'utf8'),
  ) as ViteManifest
  const clientEntry = manifestJson['src/entry-client.tsx']

  if (!clientEntry) {
    throw new Error('Custom fixture: client entry missing from Vite manifest')
  }

  return {
    tmpDir,
    clientOutDir,
    ssrOutDir,
    defaultManifestPath,
    manifestCopyPath,
    clientEntryFile: path.join(clientOutDir, clientEntry.file),
    ssrEntryFile: path.join(ssrOutDir, 'entry-server.js'),
  }
}

describe('@loadable-vite E2E — shared, manual-grouped, and entry-inlined loadable targets (issue #10)', () => {
  it(
    'resolves CSS, JS, and transitive imports for a loadable() target folded into a shared chunk without codeSplitting config',
    async () => {
      const fixture = await buildCustomFixtureApp(
        'loadable-vite-shared-chunk-',
        SHARED_CHUNK_FIXTURE_FILES,
      )
      const defaultManifest = JSON.parse(
        await fs.readFile(fixture.defaultManifestPath, 'utf8'),
      ) as ViteManifest
      const copiedManifest = JSON.parse(
        await fs.readFile(fixture.manifestCopyPath, 'utf8'),
      ) as ViteManifest

      // Confirm Rolldown folded SharedWidget into a shared non-dynamic chunk (an `_*.js` key exists).
      const sharedChunkKeys = Object.keys(defaultManifest).filter(
        key => key.startsWith('_') && key.endsWith('.js'),
      )
      expect(sharedChunkKeys.length).toBeGreaterThan(0)

      // Both .vite/manifest.json and manifestOutput must contain the shared loadable target.
      expect(defaultManifest['src/SharedWidget.tsx']).toBeDefined()
      expect(copiedManifest['src/SharedWidget.tsx']).toEqual(
        defaultManifest['src/SharedWidget.tsx'],
      )

      const sharedEntry = defaultManifest['src/SharedWidget.tsx']!
      expect(sharedEntry.file).toMatch(/\.js$/)
      expect(sharedEntry.isDynamicEntry).toBe(true)
      expect(sharedEntry.isEntry).toBeUndefined()

      const ssrEntry = (await import(
        pathToFileURL(fixture.ssrEntryFile).href
      )) as SharedFixtureSsrEntry

      // Render ONLY SubPage -> SharedWidget (ParentA and ParentB are not rendered).
      const rendered = ssrEntry.renderRoute(fixture.manifestCopyPath, 'sub-only')

      expect(rendered.html).toContain('Shared Widget (Transitive Dep OK)')
      expect(rendered.chunks).toEqual(['src/SharedWidget.tsx'])
      expect(rendered.autoEntrypoints).toEqual(['src/entry-client.tsx'])

      // Both SharedWidget's own CSS and its transitive sharedDep CSS must be emitted.
      const styleHrefs = [...rendered.styleTags.matchAll(/href="([^"]+)"/g)].map(
        match => match[1]!,
      )
      const cssContents = await Promise.all(
        styleHrefs.map(href =>
          fs.readFile(path.join(fixture.clientOutDir, href.replace(/^\//, '')), 'utf8'),
        ),
      )
      const combinedCss = cssContents.join('\n')
      expect(combinedCss).toContain('.shared-widget')
      expect(combinedCss).toContain('.shared-dep')
      expect(combinedCss).not.toContain('.parent-a')
      expect(combinedCss).not.toContain('.parent-b')

      // Transitive dep CSS must precede SharedWidget's CSS when split into separate files.
      const depCssIdx = cssContents.findIndex(css => css.includes('.shared-dep'))
      const widgetCssIdx = cssContents.findIndex(css => css.includes('.shared-widget'))
      expect(depCssIdx).toBeGreaterThanOrEqual(0)
      expect(widgetCssIdx).toBeGreaterThanOrEqual(0)
      expect(depCssIdx).toBeLessThanOrEqual(widgetCssIdx)

      // SharedWidget's JS chunk must be included in script tags and modulepreload links.
      expect(rendered.scriptTags).toContain(sharedEntry.file)
      expect(rendered.linkTags).toContain(sharedEntry.file)
      expect(rendered.linkTags).toContain('rel="preload" as="style"')
    },
    30_000,
  )

  it(
    'resolves CSS, JS, and transitive imports for loadable() targets merged into a manual codeSplitting group',
    async () => {
      const fixture = await buildCustomFixtureApp(
        'loadable-vite-manual-group-',
        MANUAL_GROUP_FIXTURE_FILES,
        {
          codeSplitting: {
            groups: [
              {
                name: 'ui-group',
                test: /src[\\/](GroupedA|GroupedB)\.(tsx|css)$/,
              },
            ],
          },
        },
      )
      const defaultManifest = JSON.parse(
        await fs.readFile(fixture.defaultManifestPath, 'utf8'),
      ) as ViteManifest
      const copiedManifest = JSON.parse(
        await fs.readFile(fixture.manifestCopyPath, 'utf8'),
      ) as ViteManifest

      expect(defaultManifest['src/GroupedA.tsx']).toBeDefined()
      expect(defaultManifest['src/GroupedB.tsx']).toBeDefined()
      expect(copiedManifest['src/GroupedA.tsx']).toEqual(defaultManifest['src/GroupedA.tsx'])
      expect(copiedManifest['src/GroupedB.tsx']).toEqual(defaultManifest['src/GroupedB.tsx'])

      // Both targets should point to the same manual ui-group chunk.
      expect(defaultManifest['src/GroupedA.tsx']!.file).toMatch(/ui-group-[^/]+\.js$/)
      expect(defaultManifest['src/GroupedB.tsx']!.file).toBe(
        defaultManifest['src/GroupedA.tsx']!.file,
      )
      expect(defaultManifest['src/GroupedA.tsx']!.isDynamicEntry).toBe(true)
      expect(defaultManifest['src/GroupedB.tsx']!.isDynamicEntry).toBe(true)

      const ssrEntry = (await import(
        pathToFileURL(fixture.ssrEntryFile).href
      )) as ManualGroupSsrEntry

      for (const [route, expectedText, expectedChunk, expectedTestId, expectedCssSelectors] of [
        [
          'grouped-a',
          'Grouped A OK (Transitive Dep OK)',
          'src/GroupedA.tsx',
          'grouped-a',
          ['.grouped-a', '.shared-dep'],
        ],
        ['grouped-b', 'Grouped B OK', 'src/GroupedB.tsx', 'grouped-b', ['.grouped-b']],
      ] as const) {
        const rendered = ssrEntry.renderRoute(fixture.manifestCopyPath, route)

        expect(rendered.html).toContain(expectedText)
        expect(rendered.chunks).toEqual([expectedChunk])
        expect(rendered.autoEntrypoints).toEqual(['src/entry-client.tsx'])

        const styleHrefs = [...rendered.styleTags.matchAll(/href="([^"]+)"/g)].map(
          match => match[1]!,
        )
        const cssContents = await Promise.all(
          styleHrefs.map(href =>
            fs.readFile(path.join(fixture.clientOutDir, href.replace(/^\//, '')), 'utf8'),
          ),
        )
        const combinedCss = cssContents.join('\n')
        for (const selector of expectedCssSelectors) {
          expect(combinedCss).toContain(selector)
        }
        expect(rendered.scriptTags).toContain(defaultManifest[expectedChunk]!.file)
        expect(rendered.linkTags).toContain(defaultManifest[expectedChunk]!.file)

        const hydration = await withJsdomHydration(
          rendered,
          fixture.clientEntryFile,
          async ({ container }) => {
            // Allow React 18's async hydrateRoot commit to complete before unmounting.
            await new Promise(resolve => setTimeout(resolve, 20))
            expect(
              container.querySelector(`[data-testid="${expectedTestId}"]`)?.textContent,
            ).toBe(expectedText)
          },
          { route },
        )
        expect(hydration.recoverableErrors).toEqual([])
        expect(hydration.consoleErrors).toEqual([])
      }
    },
    30_000,
  )

  it(
    'resolves a loadable() target inlined into the entry chunk without marking it as isEntry or duplicating assets',
    async () => {
      const fixture = await buildCustomFixtureApp(
        'loadable-vite-entry-inlined-',
        SHARED_CHUNK_FIXTURE_FILES,
      )
      const defaultManifest = JSON.parse(
        await fs.readFile(fixture.defaultManifestPath, 'utf8'),
      ) as ViteManifest

      const entryChunk = defaultManifest['src/entry-client.tsx']!
      const inlinedEntry = defaultManifest['src/InlinedBanner.tsx']

      expect(inlinedEntry).toBeDefined()
      expect(inlinedEntry!.file).toBe(entryChunk.file)
      expect(inlinedEntry!.isDynamicEntry).toBe(true)
      expect(inlinedEntry!.isEntry).toBeUndefined()

      const ssrEntry = (await import(
        pathToFileURL(fixture.ssrEntryFile).href
      )) as SharedFixtureSsrEntry
      const rendered = ssrEntry.renderRoute(fixture.manifestCopyPath, 'inlined')

      expect(rendered.html).toContain('Inlined Banner v1')
      expect(rendered.chunks).toEqual(['src/InlinedBanner.tsx'])
      expect(rendered.autoEntrypoints).toEqual(['src/entry-client.tsx'])

      // Entry script URL must appear only once (no duplicate <script> tags).
      const scriptSrcs = [...rendered.scriptTags.matchAll(/src="([^"]+)"/g)].map(
        match => match[1]!,
      )
      expect(new Set(scriptSrcs).size).toBe(scriptSrcs.length)
      expect(scriptSrcs).toContain(`/${entryChunk.file}`)

      // InlinedBanner CSS must be present once.
      const styleHrefs = [...rendered.styleTags.matchAll(/href="([^"]+)"/g)].map(
        match => match[1]!,
      )
      expect(new Set(styleHrefs).size).toBe(styleHrefs.length)
      const cssContents = await Promise.all(
        styleHrefs.map(href =>
          fs.readFile(path.join(fixture.clientOutDir, href.replace(/^\//, '')), 'utf8'),
        ),
      )
      expect(cssContents.join('\n')).toContain('.inlined-banner')

      const hydration = await withJsdomHydration(
        rendered,
        fixture.clientEntryFile,
        async ({ container }) => {
          await new Promise(resolve => setTimeout(resolve, 20))
          expect(
            container.querySelector('[data-testid="inlined-banner"]')?.textContent,
          ).toBe('Inlined Banner v1')
        },
        { route: 'inlined' },
      )
      expect(hydration.recoverableErrors).toEqual([])
      expect(hydration.consoleErrors).toEqual([])
    },
    30_000,
  )

  it(
    'augments Vite 8 BuildEnvironment.manifest via createBuilder() even when build.manifest is false and handles multi-environment buildApp()',
    async () => {
      const tmpDir = await fs.realpath(
        await fs.mkdtemp(path.join(os.tmpdir(), 'loadable-vite-env-api-')),
      )
      tempDirs.push(tmpDir)

      const srcDir = path.join(tmpDir, 'src')
      await fs.mkdir(srcDir, { recursive: true })
      await fs.writeFile(
        path.join(tmpDir, 'package.json'),
        `${JSON.stringify({ type: 'module' }, null, 2)}\n`,
      )
      await Promise.all(
        Object.entries(MANUAL_GROUP_FIXTURE_FILES).map(([fileName, content]) =>
          fs.writeFile(path.join(srcDir, fileName), content),
        ),
      )

      const sharedAlias = {
        '@loadable-vite/component': path.resolve(repoRoot, 'packages/component/src/index.ts'),
        '@loadable-vite/server': path.resolve(repoRoot, 'packages/server/src/index.ts'),
        react: path.resolve(repoRoot, 'node_modules/react'),
        'react-dom': path.resolve(repoRoot, 'node_modules/react-dom'),
      }

      // 1) manifest: false — BuildEnvironment.manifest in memory must still be augmented.
      const memoryBuilder = await createBuilder({
        root: tmpDir,
        logLevel: 'silent',
        resolve: { alias: sharedAlias },
        plugins: [loadableVitePlugin({ manifest: false })],
        environments: {
          client: {
            build: {
              outDir: path.join(tmpDir, 'dist-mem/client'),
              rolldownOptions: {
                input: path.join(srcDir, 'entry-client.tsx'),
                preserveEntrySignatures: 'exports-only',
                output: {
                  codeSplitting: {
                    groups: [
                      {
                        name: 'ui-group',
                        test: /src[\\/](GroupedA|GroupedB)\.(tsx|css)$/,
                      },
                    ],
                  },
                },
              },
            },
          },
          ssr: {
            build: {
              outDir: path.join(tmpDir, 'dist-mem/server'),
              ssr: path.join(srcDir, 'entry-server.tsx'),
            },
          },
        },
      })

      await memoryBuilder.buildApp()

      const clientManifest = memoryBuilder.environments.client?.manifest
      expect(clientManifest).toBeDefined()
      expect(clientManifest?.['src/GroupedA.tsx']).toMatchObject({
        src: 'src/GroupedA.tsx',
        isDynamicEntry: true,
      })
      expect(clientManifest?.['src/GroupedB.tsx']).toMatchObject({
        src: 'src/GroupedB.tsx',
        isDynamicEntry: true,
      })
      expect(clientManifest?.['src/GroupedA.tsx']?.file).toMatch(/ui-group-[^/]+\.js$/)

      // 2) manifestOutput with multi-environment buildApp(): SSR environment must not fail writeBundle.
      const manifestCopyPath = path.join(tmpDir, 'dist-app/loadable-manifest.json')
      const appBuilder = await createBuilder({
        root: tmpDir,
        logLevel: 'silent',
        resolve: { alias: sharedAlias },
        plugins: [loadableVitePlugin({ manifestOutput: manifestCopyPath })],
        environments: {
          client: {
            build: {
              outDir: path.join(tmpDir, 'dist-app/client'),
              rolldownOptions: {
                input: path.join(srcDir, 'entry-client.tsx'),
                preserveEntrySignatures: 'exports-only',
                output: {
                  codeSplitting: {
                    groups: [
                      {
                        name: 'ui-group',
                        test: /src[\\/](GroupedA|GroupedB)\.(tsx|css)$/,
                      },
                    ],
                  },
                },
              },
            },
          },
          ssr: {
            build: {
              outDir: path.join(tmpDir, 'dist-app/server'),
              ssr: path.join(srcDir, 'entry-server.tsx'),
            },
          },
        },
      })

      await appBuilder.buildApp()

      const copied = JSON.parse(
        await fs.readFile(manifestCopyPath, 'utf8'),
      ) as ViteManifest
      expect(copied['src/GroupedA.tsx']?.file).toMatch(/ui-group-[^/]+\.js$/)
      expect(copied['src/GroupedB.tsx']?.file).toBe(copied['src/GroupedA.tsx']?.file)
    },
    30_000,
  )
})
