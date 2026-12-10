import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'
import { describe, it, expect, afterEach } from 'vitest'
import { loadableVitePlugin } from './index.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('@loadable-vite E2E — Vite 8 client + SSR build + hydration', () => {
  it('builds a real Vite 8 app with nested lazy components, extracts manifest assets, and renders synchronously on SSR', async () => {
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

export async function mount(container: HTMLElement) {
  await loadableReady()
  return hydrateRoot(container, <App />)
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
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../../..')

    const sharedAlias = {
      '@loadable-vite/component': path.resolve(repoRoot, 'packages/component/src/index.ts'),
      '@loadable-vite/server': path.resolve(repoRoot, 'packages/server/src/index.ts'),
    }

    // 1. Real Vite 8 client build
    await build({
      root: tmpDir,
      logLevel: 'silent',
      resolve: { alias: sharedAlias },
      plugins: [loadableVitePlugin({ manifestOutput: manifestCopyPath })],
      build: {
        outDir: clientOutDir,
        rollupOptions: {
          input: path.join(srcDir, 'entry-client.tsx'),
        },
      },
    })

    // 2. Real Vite 8 SSR build
    await build({
      root: tmpDir,
      logLevel: 'silent',
      resolve: { alias: sharedAlias },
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
  })
})
