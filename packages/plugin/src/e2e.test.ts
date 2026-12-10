import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { JSDOM } from 'jsdom'
import { build } from 'vite'
import { describe, it, expect, afterEach } from 'vitest'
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

describe('@loadable-vite E2E — Vite 8 client + SSR build + hydration', () => {
  it('builds a real Vite 8 app with nested lazy components, extracts manifest assets, renders SSR, and hydrates with 0 errors', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'loadable-vite-e2e-'))
    tempDirs.push(tmpDir)

    const srcDir = path.join(tmpDir, 'src')
    await fs.mkdir(srcDir, { recursive: true })

    await fs.writeFile(
      path.join(srcDir, 'child.css'),
      '.child-box { color: green; }\n',
    )
    await fs.writeFile(
      path.join(srcDir, 'Child.tsx'),
      `import './child.css'
export function Child({ label }: { label: string }) {
  return <span className="child-box">{label}</span>
}
`,
    )
    await fs.writeFile(
      path.join(srcDir, 'Parent.tsx'),
      `import loadable from '@loadable-vite/component'
const Child = loadable(() => import('./Child'), {
  resolveComponent: m => m.Child,
})
export default function Parent() {
  return (
    <div data-testid="parent">
      <Child label="Nested OK" />
    </div>
  )
}
`,
    )
    await fs.writeFile(
      path.join(srcDir, 'App.tsx'),
      `import loadable from '@loadable-vite/component'
const Parent = loadable(() => import('./Parent'))
export function App() {
  return (
    <main>
      <Parent />
    </main>
  )
}
`,
    )
    await fs.writeFile(
      path.join(srcDir, 'entry-client.tsx'),
      `import { hydrateRoot } from 'react-dom/client'
import { loadableReady } from '@loadable-vite/component'
import { App } from './App'

export async function mount(
  container: HTMLElement,
  onRecoverableError?: (error: unknown) => void,
) {
  await loadableReady()
  return hydrateRoot(container, <App />, { onRecoverableError })
}
`,
    )
    await fs.writeFile(
      path.join(srcDir, 'entry-server.tsx'),
      `import { renderToString } from 'react-dom/server'
import { ChunkExtractor } from '@loadable-vite/server'
import { App } from './App'

export function render(manifestFile: string) {
  const extractor = new ChunkExtractor({
    manifestFile,
    entrypoints: 'src/entry-client.tsx',
    publicPath: '/assets/',
  })
  const html = renderToString(extractor.collectChunks(<App />))
  return {
    html,
    chunks: extractor.chunks,
    styleTags: extractor.getStyleTags(),
    scriptTags: extractor.getScriptTags(),
    linkTags: extractor.getLinkTags(),
  }
}
`,
    )

    const clientOutDir = path.join(tmpDir, 'dist/client')
    const ssrOutDir = path.join(tmpDir, 'dist/server')
    const manifestCopyPath = path.join(ssrOutDir, 'manifest.json')

    const sharedAlias = {
      '@loadable-vite/component': path.resolve(repoRoot, 'packages/component/src/index.ts'),
      '@loadable-vite/server': path.resolve(repoRoot, 'packages/server/src/index.ts'),
      react: path.resolve(repoRoot, 'node_modules/react'),
      'react-dom': path.resolve(repoRoot, 'node_modules/react-dom'),
    }

    // 1. Real Vite 8 client build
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

    // 2. Real Vite 8 SSR build (bundled single file so Node resolves deps from tmpDir cleanly)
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

    // 3. Execute real SSR bundle against generated manifest.json
    const ssrEntry = await import(pathToFileURL(path.join(ssrOutDir, 'entry-server.js')).href)
    const rendered = ssrEntry.render(manifestCopyPath)

    expect(rendered.html).toContain('Nested OK')
    expect(rendered.chunks).toEqual(['src/Parent.tsx', 'src/Child.tsx'])
    expect(rendered.styleTags).toContain('.css')
    expect(rendered.scriptTags).toContain('["src/Parent.tsx","src/Child.tsx"]')
    expect(rendered.scriptTags).toContain('type="module"')
    expect(rendered.scriptTags).not.toContain(' async')
    expect(rendered.linkTags).toContain('rel="modulepreload"')

    // 4. Hydrate the built client bundle against the real SSR HTML in JSDOM
    const manifestJson = JSON.parse(await fs.readFile(manifestCopyPath, 'utf8')) as Record<
      string,
      { file: string }
    >
    const clientEntryFile = path.join(clientOutDir, manifestJson['src/entry-client.tsx']!.file)
    const dom = new JSDOM(
      `<!doctype html><html><body><div id="root">${rendered.html}</div>${rendered.scriptTags}</body></html>`,
      { url: 'http://localhost/' },
    )

    const prevWindow = globalThis.window
    const prevDocument = globalThis.document
    globalThis.window = dom.window as unknown as Window & typeof globalThis
    globalThis.document = dom.window.document

    try {
      const clientEntry = await import(pathToFileURL(clientEntryFile).href)
      const recoverableErrors: unknown[] = []
      const container = dom.window.document.getElementById('root')!
      const root = await clientEntry.mount(container, (err: unknown) => recoverableErrors.push(err))
      await new Promise(resolve => setTimeout(resolve, 20))

      expect(recoverableErrors).toEqual([])
      expect(container.querySelector('.child-box')?.textContent).toBe('Nested OK')
      root.unmount()
    } finally {
      globalThis.window = prevWindow
      globalThis.document = prevDocument
      dom.window.close()
    }
  })
})
